import { charWidth, strWidth } from '../../lib/text'
import { tokenize, showKey } from './keys'
import { Macros, namedRegister, Registers, type RegisterContent } from './registers'
import { blockSlice, cellWidth, displayColumn, splitColumn } from './block'
import { compile, replacer } from './regex'
import { Pos, cls, firstNonBlank, wordFwd, wordEnd, wordBack, paraFwd, paraBack, matchPair, textObject } from './motions'

export type VimMode = 'normal' | 'insert' | 'visual' | 'visual-line' | 'visual-block' | 'command' | 'search' | 'replace'

export interface VimOptions {
  /** 绝对路径，'' 表示无名缓冲区 */
  path: string
  /** null = 新文件 */
  content: string | null
  rows: number
  cols: number
  /** 保存：返回 null 成功，返回字符串为错误信息 */
  onSave: (path: string, content: string) => string | null
  /** 显示用路径（如把 /home/user 换成 ~） */
  displayPath?: (abs: string) => string
}

interface Snapshot {
  lines: string[]
  r: number
  c: number
  marks: Map<string, Pos>
}
interface Register extends RegisterContent {
  blockWidth?: number
}
interface MotionResult {
  pos: Pos
  linewise: boolean
  inclusive: boolean
}
type Parsed = 'need' | 'bad' | { run: () => void; change: boolean; log: boolean }
type MotionToken = { key: string; arg?: string; len: number }

/* ---------------- 配色 ---------------- */
const RESET = '\x1b[0m'
const TEXT = '\x1b[38;2;215;221;232m'
const COMMENT = '\x1b[38;2;100;116;139m'
const TILDE = '\x1b[38;2;51;65;85m'
const LN = '\x1b[38;2;71;85;105m'
const LN_CUR = '\x1b[38;2;148;163;184m'
const VISUAL_BG = '\x1b[48;2;30;58;95m'
const SEARCH = '\x1b[48;2;120;53;15m\x1b[38;2;253;230;138m'
const ERR = '\x1b[48;2;185;28;28m\x1b[38;2;254;242;242m'
const MODE_INSERT = '\x1b[1;38;2;34;211;238m'
const MODE_VISUAL = '\x1b[1;38;2;167;139;250m'
const MODE_REPLACE = '\x1b[1;38;2;251;191;36m'
const DIM = '\x1b[38;2;100;116;139m'

const SHIFTWIDTH = 4
const TABSTOP = 8
const enc = new TextEncoder()
const bytes = (s: string) => enc.encode(s).length

function splitContent(s: string | null): string[] {
  if (!s) return ['']
  const t = s.endsWith('\n') ? s.slice(0, -1) : s
  return t.split('\n')
}

const isDigit = (k: string) => k.length === 1 && k >= '0' && k <= '9'
const SIMPLE_MOTIONS = new Set(['h', 'j', 'k', 'l', '<Left>', '<Right>', '<Up>', '<Down>', '<BS>', ' '])

export class VimSession {
  private L: string[]
  private r = 0
  private c = 0
  private want = 0
  private top = 0
  private left = 0
  private rows: number
  private cols: number
  private _mode: VimMode = 'normal'
  private _done = false
  private _log: string[] = []
  private pending: string[] = []
  private registers = new Registers<Register>({ text: '', linewise: false })
  private targetRegister = '"'
  private macros = new Macros()
  private macroUndoSaved = false
  private marks = new Map<string, Pos>()
  private get reg(): Register {
    const name = this.targetRegister
    if (namedRegister(name)) this.emit('register:read:' + name.toLowerCase())
    return this.registers.read(name)
  }
  private set reg(value: Register) {
    const name = this.targetRegister
    this.registers.write(name, value)
    if (namedRegister(name)) this.emit('register:write:' + name.toLowerCase())
  }
  private withRegister(name: string, run: () => void) {
    const prev = this.targetRegister
    this.targetRegister = name
    try { run() } finally { this.targetRegister = prev }
  }
  private undoStack: Snapshot[] = []
  private redoStack: Snapshot[] = []
  private savedText: string
  private path: string
  private newFile: boolean
  private msg: { text: string; err: boolean } | null = null
  private optNumber = false
  private optHls = true
  private optIc = false
  private hlActive = false
  private lastSearch: { pat: string; fwd: boolean } | null = null
  private lastFind: { key: string; ch: string } | null = null
  // 命令行
  private cmd = ''
  private cmdPos = 0
  private cmdType: ':' | '/' | '?' = ':'
  private cmdHist: string[] = []
  private searchHist: string[] = []
  private histIdx = -1
  // 可视模式
  private vAnchor: Pos = { r: 0, c: 0 }
  private blockInsert: { row: number; end: number; col: number; prefix: string; suffix: string; append: boolean; toEol: boolean } | null = null
  // . 重复
  private dotRec: string[] | null = null
  private lastChange: string[] = []
  private replaying = false
  // R 替换模式的原字符（退格恢复）
  private replaceStack: (string | null)[] = []
  private opts: VimOptions

  constructor(opts: VimOptions) {
    this.opts = opts
    this.rows = Math.max(3, opts.rows)
    this.cols = Math.max(20, opts.cols)
    this.path = opts.path
    this.newFile = opts.content === null
    this.L = splitContent(opts.content)
    this.savedText = this.text()
    if (opts.path) {
      this._log.push('open:' + opts.path)
      const name = this.disp(opts.path)
      this.msg = { text: this.newFile ? `"${name}" [New]` : `"${name}" ${this.L.length}L, ${bytes(opts.content ?? '')}B`, err: false }
    }
  }

  /* ================= 公共接口 ================= */
  get done() {
    return this._done
  }
  get mode() {
    return this._mode
  }
  get log() {
    return this._log
  }
  get pendingKeys() {
    return this.pending.map(showKey).join('')
  }
  /** 当前缓冲区内容（测试用） */
  get content() {
    return this.text()
  }
  get cursor(): Pos {
    return { r: this.r, c: this.c }
  }

  feed(data: string) {
    for (const k of tokenize(data)) {
      if (this._done) return
      if (this.macros.recording && k === 'q' && this._mode === 'normal' && !this.pending.length) {
        const name = this.macros.recording
        this.registers.write(name, this.macros.finish(), false)
        this.emit('macro:record:' + name.toLowerCase())
        continue
      }
      this.macros.record(k)
      this.key(k)
    }
  }

  resize(rows: number, cols: number) {
    this.rows = Math.max(3, rows)
    this.cols = Math.max(20, cols)
  }

  /* ================= 工具 ================= */
  private disp(p: string) {
    return this.opts.displayPath ? this.opts.displayPath(p) : p
  }
  private text(): string {
    if (this.L.length === 1 && this.L[0] === '') return ''
    return this.L.join('\n') + '\n'
  }
  private get line() {
    return this.L[this.r]
  }
  private clampNormal() {
    this.r = Math.max(0, Math.min(this.r, this.L.length - 1))
    const len = this.L[this.r].length
    this.c = Math.max(0, Math.min(this.c, Math.max(0, len - 1)))
  }
  private setMsg(text: string, err = false) {
    this.msg = { text, err }
    if (err && /^E\d+:/.test(text)) this.macros.stop()
  }
  private saveUndo() {
    if (this.macros.playing && this.macroUndoSaved) return
    this.pushUndo(this.snapshot())
  }
  private snapshot(): Snapshot {
    return { lines: this.L.slice(), r: this.r, c: this.c, marks: new Map(this.marks) }
  }
  private pushUndo(snapshot: Snapshot) {
    if (this.macros.playing) {
      if (this.macroUndoSaved) return
      this.macroUndoSaved = true
    }
    this.undoStack.push(snapshot)
    if (this.undoStack.length > 1000) this.undoStack.shift()
    this.redoStack = []
  }
  private spliceLines(at: number, remove: number, ...insert: string[]) {
    const delta = insert.length - remove
    if (delta) {
      for (const [name, pos] of this.marks) {
        if (pos.r < at) continue
        if (pos.r >= at + remove) this.marks.set(name, { r: pos.r + delta, c: pos.c })
        else if (pos.r >= at + insert.length) this.marks.delete(name)
      }
    }
    this.L.splice(at, remove, ...insert)
  }
  private emit(e: string) {
    this._log.push(e)
    if (this._log.length > 5000) this._log.splice(0, 1000)
  }
  private get textH() {
    return this.rows - 1
  }

  /* ================= 按键分发 ================= */
  private key(k: string) {
    if (k === '<Ignore>') return
    if (this.dotRec && !this.replaying && (this._mode === 'insert' || this._mode === 'replace')) this.dotRec.push(k)
    switch (this._mode) {
      case 'normal':
        return this.normalKey(k)
      case 'insert':
        return this.insertKey(k)
      case 'replace':
        return this.replaceKey(k)
      case 'visual':
      case 'visual-line':
      case 'visual-block':
        return this.visualKey(k)
      case 'command':
      case 'search':
        return this.cmdKey(k)
    }
  }

  /* ================= 普通模式 ================= */
  private normalKey(k: string) {
    if ((k === '<Esc>' || k === '<C-c>') && this.pending.length) {
      this.pending = []
      return
    }
    if (k === '<Esc>') return
    if (!this.pending.length && !isDigit(k)) this.msg = null
    this.pending.push(k)
    const res = this.parseNormal(this.pending)
    if (res === 'need') return
    const keys = this.pending
    this.pending = []
    if (res === 'bad') return
    const before = this.replaying
    res.run()
    if (res.log) this.emit('normal:' + keys.join(''))
    if (res.change && !before) {
      if (this._mode === 'insert' || this._mode === 'replace') this.dotRec = [...keys]
      else this.lastChange = [...keys]
    }
  }

  private parseCount(keys: string[], i: number): { n: number; i: number; has: boolean } {
    let s = ''
    while (i < keys.length && isDigit(keys[i]) && !(keys[i] === '0' && s === '')) s += keys[i++]
    return { n: s ? Number(s) : 1, i, has: s !== '' }
  }

  private parseMotion(keys: string[], j: number): 'need' | 'bad' | MotionToken {
    if (j >= keys.length) return 'need'
    const k = keys[j]
    if (k === "'" || k === '`') {
      if (j + 1 >= keys.length) return 'need'
      return namedRegister(keys[j + 1]) ? { key: k, arg: keys[j + 1], len: 2 } : 'bad'
    }
    if ('fFtT'.includes(k) && k.length === 1) {
      if (j + 1 >= keys.length) return 'need'
      const ch = keys[j + 1]
      if (ch === '<Esc>' || ch.length > 1) return 'bad'
      return { key: k, arg: ch, len: 2 }
    }
    if (k === 'g') {
      if (j + 1 >= keys.length) return 'need'
      const n = keys[j + 1]
      if (n === 'g' || n === 'e' || n === '_') return { key: 'g' + n, len: 2 }
      return 'bad'
    }
    const single = ['h', 'j', 'k', 'l', '<Left>', '<Right>', '<Up>', '<Down>', '<BS>', ' ', 'w', 'b', 'e', 'W', 'B', 'E', '0', '^', '$', 'G',
      '{', '}', '%', 'H', 'M', 'L', 'n', 'N', ';', ',', '<Home>', '<End>', '<CR>', '+', '-', '_', '*', '#']
    if (single.includes(k)) return { key: k, len: 1 }
    return 'bad'
  }

  private parseNormal(keys: string[]): Parsed {
    const { n, i, has } = this.parseCount(keys, 0)
    if (i >= keys.length) return 'need'
    const k = keys[i]
    const ok = (run: () => void, change = false, log = true): Parsed => ({ run, change, log })
    if (k === '"') {
      if (i + 1 >= keys.length) return 'need'
      const name = keys[i + 1]
      if (!namedRegister(name) && name !== '"' && name !== '_') return 'bad'
      const cmd = this.parseNormal([...keys.slice(0, i), ...keys.slice(i + 2)])
      if (cmd === 'need' || cmd === 'bad') return cmd
      return { ...cmd, run: () => this.withRegister(name, cmd.run) }
    }

    // 操作符
    if (k === 'd' || k === 'y' || k === 'c' || k === '>' || k === '<') {
      const c2 = this.parseCount(keys, i + 1)
      if (c2.i >= keys.length) return 'need'
      const count = n * c2.n
      const hasCount = has || c2.has
      const m = keys[c2.i]
      const change = k !== 'y'
      if (m === k) return ok(() => this.opLines(k, count), change)
      if (m === 'i' || m === 'a') {
        if (c2.i + 1 >= keys.length) return 'need'
        const obj = keys[c2.i + 1]
        return ok(() => this.opTextObj(k, m === 'i', obj), change)
      }
      const mt = this.parseMotion(keys, c2.i)
      if (mt === 'need' || mt === 'bad') return mt
      if (c2.i + mt.len !== keys.length) return 'bad'
      return ok(() => this.opMotion(k, mt, count, hasCount), change)
    }

    const rest = keys.length - i
    const simple = (len: number, run: () => void, change = false, log = true): Parsed => (rest < len ? 'need' : rest > len ? 'bad' : ok(run, change, log))

    switch (k) {
      case 'q':
      case '@':
      case 'm': {
        if (rest < 2) return 'need'
        const name = keys[i + 1]
        if (!namedRegister(name) && !(k === '@' && name === '@')) return 'bad'
        return simple(2, () => {
          if (k === 'q') {
            if (!this.macros.playing) this.macros.start(name)
          } else if (k === 'm') {
            this.marks.set(name, this.cursor)
            this.emit('mark:set:' + name)
          } else this.playMacro(name, n)
        })
      }
      case 'i':
        return simple(1, () => this.startInsert(this.c), true)
      case 'a':
        return simple(1, () => this.startInsert(Math.min(this.c + 1, this.line.length)), true)
      case 'I':
        return simple(1, () => this.startInsert(/\S/.test(this.line) ? firstNonBlank(this.line) : this.line.length), true)
      case 'A':
        return simple(1, () => this.startInsert(this.line.length), true)
      case 'o':
      case 'O':
        return simple(1, () => {
          this.saveUndo()
          const at = k === 'o' ? this.r + 1 : this.r
          this.spliceLines(at, 0, '')
          this.r = at
          this.enterInsert(0)
        }, true)
      case 's':
        return simple(1, () => this.opMotion('c', { key: 'l', len: 1 }, n, has), true)
      case 'S':
        return simple(1, () => this.opLines('c', n), true)
      case 'C':
        return simple(1, () => this.opMotion('c', { key: '$', len: 1 }, n, has), true)
      case 'D':
        return simple(1, () => this.opMotion('d', { key: '$', len: 1 }, n, has), true)
      case 'Y':
        return simple(1, () => this.opLines('y', n))
      case 'x':
        return simple(1, () => {
          if (!this.line.length) return
          this.opMotion('d', { key: 'l', len: 1 }, n, has)
        }, true)
      case 'X':
        return simple(1, () => {
          if (this.c === 0) return
          this.opMotion('d', { key: 'h', len: 1 }, n, has)
        }, true)
      case 'p':
      case 'P':
        return simple(1, () => this.paste(k === 'P', n), true)
      case 'u':
        return simple(1, () => this.undo())
      case '<C-r>':
        return simple(1, () => this.redo())
      case 'J':
        return simple(1, () => this.join(Math.max(2, n)), true)
      case '~':
        return simple(1, () => this.toggleCase(n), true)
      case 'r': {
        if (rest < 2) return 'need'
        const ch = keys[i + 1]
        if (ch === '<Esc>' || ch === '<C-c>') return 'bad'
        if (ch.length > 1 && ch !== '<CR>' && ch !== '<Tab>') return 'bad'
        return simple(2, () => this.replaceChars(ch === '<CR>' ? '\n' : ch === '<Tab>' ? '\t' : ch, n), true)
      }
      case 'R':
        return simple(1, () => {
          this.saveUndo()
          this.replaceStack = []
          this._mode = 'replace'
          this.msg = null
        }, true)
      case 'v':
      case 'V':
      case '<C-v>':
        return simple(1, () => {
          this.vAnchor = { r: this.r, c: this.c }
          this._mode = k === '<C-v>' ? 'visual-block' : k === 'v' ? 'visual' : 'visual-line'
          this.want = this.c
          this.msg = null
          this.emit(k === '<C-v>' ? 'visual:block' : 'visual')
        }, false, false)
      case ':':
        return simple(1, () => this.openCmd(':', has ? `.,.+${n - 1}` : ''), false, false)
      case '/':
      case '?':
        return simple(1, () => this.openCmd(k as '/' | '?', ''), false, false)
      case '.':
        return simple(1, () => this.dot(), false)
      case 'Z': {
        if (rest < 2) return 'need'
        const z = keys[i + 1]
        if (z === 'Z') return simple(2, () => this.exCommand('x'))
        if (z === 'Q') return simple(2, () => this.exCommand('q!'))
        return 'bad'
      }
      case 'z': {
        if (rest < 2) return 'need'
        const z = keys[i + 1]
        const map: Record<string, number> = { z: 0.5, '.': 0.5, t: 0, '<CR>': 0, b: 1, '-': 1 }
        if (map[z] === undefined) return 'bad'
        return simple(2, () => {
          this.top = Math.max(0, this.r - Math.floor((this.textH - 1) * map[z]))
          this.scrollPinned = true
        }, false, false)
      }
      case '<C-d>':
      case '<C-u>':
      case '<C-f>':
      case '<C-b>':
        return simple(1, () => {
          const half = Math.max(1, Math.floor(this.textH / 2))
          const amt = k === '<C-d>' ? half : k === '<C-u>' ? -half : k === '<C-f>' ? this.textH - 2 : -(this.textH - 2)
          this.r = Math.max(0, Math.min(this.L.length - 1, this.r + amt))
          this.top = Math.max(0, Math.min(Math.max(0, this.L.length - 1), this.top + amt))
          this.c = firstNonBlank(this.line)
          this.want = this.c
          this.scrollPinned = true
        }, false, false)
      case '<C-e>':
      case '<C-y>':
        return simple(1, () => {
          this.top = Math.max(0, Math.min(this.L.length - 1, this.top + (k === '<C-e>' ? n : -n)))
          if (this.r < this.top) this.r = this.top
          if (this.r > this.top + this.textH - 1) this.r = this.top + this.textH - 1
          this.clampNormal()
          this.scrollPinned = true
        }, false, false)
      case '<C-g>':
        return simple(1, () => {
          const name = this.path ? this.disp(this.path) : '[No Name]'
          const mod = this.text() !== this.savedText ? ' [Modified]' : ''
          this.setMsg(`"${name}"${mod} ${this.L.length} line${this.L.length === 1 ? '' : 's'} --${Math.round(((this.r + 1) * 100) / this.L.length)}%--`)
        }, false, false)
      case '<C-l>':
        return simple(1, () => {}, false, false)
    }

    // 纯移动
    const mt = this.parseMotion(keys, i)
    if (mt === 'need' || mt === 'bad') return mt
    if (i + mt.len !== keys.length) return 'bad'
    return ok(() => {
      const res = this.motion(mt, n, has, null)
      if (!res || (SIMPLE_MOTIONS.has(mt.key) && res.pos.r === this.r && res.pos.c === this.c)) {
        this.macros.stop()
        return
      }
      const keep = ['j', 'k', '<Up>', '<Down>'].includes(mt.key)
      this.r = res.pos.r
      this.c = res.pos.c
      this.clampNormal()
      if (mt.key === '$' || mt.key === '<End>') this.want = Infinity
      else if (!keep) this.want = this.c
    }, false, !SIMPLE_MOTIONS.has(mt.key))
  }

  private scrollPinned = false

  /* ---------------- 移动 ---------------- */
  private motion(mt: MotionToken, n: number, has: boolean, op: string | null): MotionResult | null {
    const L = this.L
    let r = this.r
    let c = this.c
    const len = () => L[r].length
    const R = (pos: Pos, linewise = false, inclusive = false): MotionResult => ({ pos, linewise, inclusive })
    switch (mt.key) {
      case "'":
      case '`': {
        const pos = this.marks.get(mt.arg!)
        if (!pos || pos.r >= L.length) {
          this.setMsg('E20: Mark not set', true)
          return null
        }
        const linewise = mt.key === "'"
        this.emit('mark:jump:' + mt.arg)
        return R({ r: pos.r, c: linewise ? firstNonBlank(L[pos.r]) : Math.min(pos.c, Math.max(0, L[pos.r].length - 1)) }, linewise)
      }
      case 'h':
      case '<Left>':
      case '<BS>':
        if (c === 0) return op ? null : R({ r, c })
        return R({ r, c: Math.max(0, c - n) })
      case 'l':
      case '<Right>':
      case ' ': {
        if (!L[r].length) return op ? null : R({ r, c })
        const lim = op ? len() : Math.max(0, len() - 1)
        if (!op && c >= lim) return R({ r, c })
        return R({ r, c: Math.min(lim, c + n) })
      }
      case 'j':
      case '<Down>':
      case 'k':
      case '<Up>': {
        const down = mt.key === 'j' || mt.key === '<Down>'
        const nr = down ? Math.min(L.length - 1, r + n) : Math.max(0, r - n)
        if (nr === r) return op ? null : R({ r, c })
        const maxc = Math.max(0, L[nr].length - 1)
        return R({ r: nr, c: Math.min(this.want, maxc) }, true)
      }
      case '<CR>':
      case '+':
      case '-':
      case '_': {
        const nr = mt.key === '-' ? Math.max(0, r - n) : mt.key === '_' ? Math.min(L.length - 1, r + n - 1) : Math.min(L.length - 1, r + n)
        if (nr === r && mt.key !== '_') return op ? null : R({ r, c })
        return R({ r: nr, c: firstNonBlank(L[nr]) }, true)
      }
      case 'w':
      case 'W': {
        const big = mt.key === 'W'
        let p: Pos = { r, c }
        for (let i = 0; i < n; i++) {
          const nx = wordFwd(L, p.r, p.c, big)
          if (op && nx.r > p.r && i === n - 1) {
            // 操作符 + w：最后一个单词在行尾时，不跨到下一行
            p = { r: p.r, c: L[p.r].length }
            break
          }
          p = nx
        }
        return R(p)
      }
      case 'e':
      case 'E': {
        let p: Pos = { r, c }
        for (let i = 0; i < n; i++) p = wordEnd(L, p.r, p.c, mt.key === 'E')
        return R(p, false, true)
      }
      case 'b':
      case 'B': {
        let p: Pos = { r, c }
        for (let i = 0; i < n; i++) p = wordBack(L, p.r, p.c, mt.key === 'B')
        return R(p)
      }
      case 'ge': {
        // 上一个单词结尾：简单实现
        let p: Pos = { r, c }
        for (let i = 0; i < n; i++) {
          const b = wordBack(L, p.r, p.c, false)
          const e = wordEnd(L, b.r, Math.max(0, b.c - 1), false)
          p = e.r < p.r || (e.r === p.r && e.c < p.c) ? e : b
        }
        return R(p, false, true)
      }
      case '0':
      case '<Home>':
        return R({ r, c: 0 })
      case '^':
        return R({ r, c: /\S/.test(L[r]) ? firstNonBlank(L[r]) : 0 })
      case '$':
      case '<End>': {
        r = Math.min(L.length - 1, r + n - 1)
        return R({ r, c: Math.max(0, L[r].length - 1) }, false, L[r].length > 0)
      }
      case 'g_': {
        r = Math.min(L.length - 1, r + n - 1)
        const m = /\S\s*$/.exec(L[r])
        return R({ r, c: m ? m.index : 0 }, false, true)
      }
      case 'G':
      case 'gg': {
        const nr = has ? Math.min(L.length - 1, Math.max(0, n - 1)) : mt.key === 'G' ? L.length - 1 : 0
        return R({ r: nr, c: firstNonBlank(L[nr]) }, true)
      }
      case '}':
      case '{': {
        let p: Pos = { r, c }
        for (let i = 0; i < n; i++) p = mt.key === '}' ? paraFwd(L, p.r) : paraBack(L, p.r)
        if (mt.key === '}' && p.r === L.length - 1 && L[p.r].trim() !== '' && op) p = { r: p.r, c: L[p.r].length }
        return R(p)
      }
      case '%': {
        if (has) {
          const nr = Math.min(L.length - 1, Math.max(0, Math.ceil((n * L.length) / 100) - 1))
          return R({ r: nr, c: firstNonBlank(L[nr]) }, true)
        }
        const p = matchPair(L, r, c)
        return p ? R(p, false, true) : null
      }
      case 'H':
      case 'M':
      case 'L': {
        const bottom = Math.min(L.length - 1, this.top + this.textH - 1)
        const nr =
          mt.key === 'H' ? Math.min(bottom, this.top + n - 1) : mt.key === 'L' ? Math.max(this.top, bottom - n + 1) : Math.floor((this.top + bottom) / 2)
        return R({ r: nr, c: firstNonBlank(L[nr]) }, true)
      }
      case 'f':
      case 'F':
      case 't':
      case 'T':
        this.lastFind = { key: mt.key, ch: mt.arg! }
        return this.findChar(mt.key, mt.arg!, n, false)
      case ';':
      case ',': {
        if (!this.lastFind) return null
        let key = this.lastFind.key
        if (mt.key === ',') key = key === 'f' ? 'F' : key === 'F' ? 'f' : key === 't' ? 'T' : 't'
        return this.findChar(key, this.lastFind.ch, n, true)
      }
      case 'n':
      case 'N': {
        if (!this.lastSearch) {
          this.setMsg('E35: No previous regular expression', true)
          return null
        }
        const fwd = mt.key === 'n' ? this.lastSearch.fwd : !this.lastSearch.fwd
        let p: Pos | null = { r, c }
        for (let i = 0; i < n && p; i++) p = this.searchFrom(this.lastSearch.pat, fwd, p, true)
        if (p) {
          this.hlActive = true
          if (!this.msg) this.setMsg((fwd ? '/' : '?') + this.lastSearch.pat)
        }
        return p ? R(p) : null
      }
      case '*':
      case '#': {
        const line = L[r]
        let s = c
        while (s < line.length && cls(line[s]) !== 1) s++
        if (s >= line.length) {
          this.setMsg('E348: No string under cursor', true)
          return null
        }
        let e = s
        while (s > 0 && cls(line[s - 1]) === 1) s--
        while (e + 1 < line.length && cls(line[e + 1]) === 1) e++
        const word = line.slice(s, e + 1).replace(/[.*[\]^$\\/~]/g, '\\$&')
        const pat = `\\<${word}\\>`
        const fwd = mt.key === '*'
        this.lastSearch = { pat, fwd }
        this.emit('search:' + pat)
        let p: Pos | null = { r, c: fwd ? c : s }
        for (let i = 0; i < n && p; i++) p = this.searchFrom(pat, fwd, p, true)
        if (p) {
          this.hlActive = true
          this.setMsg((fwd ? '/' : '?') + pat)
        }
        return p ? R(p) : null
      }
    }
    return null
  }

  private findChar(key: string, ch: string, n: number, repeat: boolean): MotionResult | null {
    const line = this.line
    let c = this.c
    if (key === 'f' || key === 't') {
      let from = c + 1
      if (key === 't' && repeat && line[c + 1] === ch) from = c + 2
      let found = -1
      for (let i = 0, p = from; i < n; i++) {
        found = line.indexOf(ch, p)
        if (found < 0) return null
        p = found + 1
      }
      c = key === 'f' ? found : found - 1
      return { pos: { r: this.r, c }, linewise: false, inclusive: true }
    }
    let from = c - 1
    if (key === 'T' && repeat && line[c - 1] === ch) from = c - 2
    let found = -1
    for (let i = 0, p = from; i < n; i++) {
      if (p < 0) return null
      found = line.lastIndexOf(ch, p)
      if (found < 0) return null
      p = found - 1
    }
    c = key === 'F' ? found : found + 1
    return { pos: { r: this.r, c }, linewise: false, inclusive: false }
  }

  /* ---------------- 搜索 ---------------- */
  private searchFrom(pat: string, fwd: boolean, from: Pos, wrapMsg: boolean): Pos | null {
    const re = compile(pat, 'g' + (this.optIc ? 'i' : ''))
    const L = this.L
    const N = L.length
    const matchesIn = (row: number): number[] => {
      const out: number[] = []
      re.lastIndex = 0
      let m: RegExpExecArray | null
      while ((m = re.exec(L[row])) !== null) {
        out.push(m.index)
        if (m[0].length === 0) re.lastIndex++
      }
      return out
    }
    if (fwd) {
      for (let i = 0; i <= N; i++) {
        const row = (from.r + i) % N
        const ms = matchesIn(row)
        const hit = i === 0 ? ms.find((x) => x > from.c) : i === N ? ms.find((x) => x <= from.c) : ms[0]
        if (hit !== undefined) {
          if (wrapMsg && (from.r + i >= N || (i === N))) this.setMsg('search hit BOTTOM, continuing at TOP', true)
          return { r: row, c: hit }
        }
      }
    } else {
      for (let i = 0; i <= N; i++) {
        const row = (((from.r - i) % N) + N) % N
        const ms = matchesIn(row)
        let hit: number | undefined
        if (i === 0) hit = [...ms].reverse().find((x) => x < from.c)
        else if (i === N) hit = [...ms].reverse().find((x) => x >= from.c)
        else hit = ms[ms.length - 1]
        if (hit !== undefined) {
          if (wrapMsg && (from.r - i < 0 || i === N)) this.setMsg('search hit TOP, continuing at BOTTOM', true)
          return { r: row, c: hit }
        }
      }
    }
    this.setMsg(`E486: Pattern not found: ${pat}`, true)
    return null
  }

  /* ---------------- 文本区间 ---------------- */
  private getText(a: Pos, b: Pos): string {
    const L = this.L
    if (a.r === b.r) return L[a.r].slice(a.c, b.c)
    let s = L[a.r].slice(a.c)
    for (let i = a.r + 1; i < b.r; i++) s += '\n' + L[i]
    return s + '\n' + L[b.r].slice(0, b.c)
  }
  private deleteText(a: Pos, b: Pos) {
    const L = this.L
    L[a.r] = L[a.r].slice(0, a.c) + L[b.r].slice(b.c)
    if (b.r > a.r) this.spliceLines(a.r + 1, b.r - a.r)
  }
  private insertText(at: Pos, text: string): Pos {
    const L = this.L
    const parts = text.split('\n')
    const line = L[at.r]
    const head = line.slice(0, at.c)
    const tail = line.slice(at.c)
    if (parts.length === 1) {
      L[at.r] = head + text + tail
      return { r: at.r, c: at.c + text.length }
    }
    const newLines = [head + parts[0], ...parts.slice(1, -1), parts[parts.length - 1] + tail]
    this.spliceLines(at.r, 1, ...newLines)
    return { r: at.r + parts.length - 1, c: parts[parts.length - 1].length }
  }

  /* ---------------- 操作符 ---------------- */
  private opMotion(op: string, mt: MotionToken, n: number, has: boolean) {
    const start: Pos = { r: this.r, c: this.c }
    // cw / cW：在单词上时等同于 ce（不包含后面的空格）
    if (op === 'c' && (mt.key === 'w' || mt.key === 'W') && cls(this.line[this.c], mt.key === 'W') !== 0) {
      const big = mt.key === 'W'
      let p: Pos = { r: this.r, c: this.c }
      const line = this.line
      const k = cls(line[p.c], big)
      while (p.c + 1 < line.length && cls(line[p.c + 1], big) === k) p.c++
      for (let i = 1; i < n; i++) p = wordEnd(this.L, p.r, p.c, big)
      this.applyRange(op, start, { r: p.r, c: p.c + 1 }, false)
      return
    }
    const res = this.motion(mt, n, has, op)
    if (!res) return
    let a = start
    let b = res.pos
    if (res.linewise) {
      this.applyLines(op, Math.min(a.r, b.r), Math.max(a.r, b.r))
      return
    }
    if (b.r < a.r || (b.r === a.r && b.c < a.c)) [a, b] = [b, a]
    if (res.inclusive) b = { r: b.r, c: Math.min(this.L[b.r].length, b.c + 1) }
    else if (b.c === 0 && b.r > a.r && mt.key !== 'w' && mt.key !== 'W') {
      // 排他性移动结束于行首：结束点改为上一行末尾；起点在首个非空字符之前则按行处理
      const pr = b.r - 1
      const fnb = /\S/.test(this.L[a.r]) ? firstNonBlank(this.L[a.r]) : 0
      if (a.c <= fnb) {
        this.applyLines(op, a.r, pr)
        return
      }
      b = { r: pr, c: this.L[pr].length }
    }
    this.applyRange(op, a, b, false)
  }

  private opTextObj(op: string, inner: boolean, obj: string) {
    const t = textObject(this.L, this.r, this.c, inner, obj)
    if (!t) return
    if (t.linewise) {
      this.applyLines(op, t.start.r, t.end.r)
      return
    }
    if (t.empty) {
      if (op === 'c') {
        this.saveUndo()
        this.r = t.start.r
        this.enterInsert(t.start.c)
      }
      return
    }
    this.applyRange(op, t.start, { r: t.end.r, c: t.end.c + 1 }, false)
  }

  private opLines(op: string, n: number) {
    const r2 = this.r + n - 1
    // 计数超过剩余行数时作用到最后一行
    this.applyLines(op, this.r, Math.min(this.L.length - 1, r2))
  }

  /** 按行操作 r1..r2（包含） */
  private applyLines(op: string, r1: number, r2: number) {
    const L = this.L
    const cnt = r2 - r1 + 1
    const text = L.slice(r1, r2 + 1).join('\n')
    switch (op) {
      case 'y':
        this.reg = { text, linewise: true }
        this.r = r1
        this.clampNormal()
        if (cnt > 2) this.setMsg(`${cnt} lines yanked`)
        return
      case 'd':
        this.saveUndo()
        this.reg = { text, linewise: true }
        this.spliceLines(r1, cnt)
        if (!L.length) L.push('')
        this.r = Math.min(r1, L.length - 1)
        this.c = /\S/.test(this.line) ? firstNonBlank(this.line) : 0
        this.want = this.c
        if (cnt > 2) this.setMsg(`${cnt} fewer lines`)
        return
      case 'c': {
        this.saveUndo()
        this.reg = { text, linewise: true }
        this.spliceLines(r1, cnt, '')
        this.r = r1
        this.enterInsert(0)
        return
      }
      case '>':
      case '<':
        this.saveUndo()
        for (let i = r1; i <= r2; i++) L[i] = this.shiftLine(L[i], op === '>')
        this.r = r1
        this.c = firstNonBlank(L[r1])
        this.want = this.c
        if (cnt > 2) this.setMsg(`${cnt} lines ${op}ed 1 time`)
        return
    }
  }

  private shiftLine(line: string, right: boolean): string {
    if (right) return line.length ? ' '.repeat(SHIFTWIDTH) + line : line
    if (line.startsWith('\t')) return line.slice(1)
    const m = /^ {1,4}/.exec(line)
    return m ? line.slice(m[0].length) : line
  }

  /** 按字符操作 [a, b) */
  private applyRange(op: string, a: Pos, b: Pos, fromVisual: boolean) {
    const text = this.getText(a, b)
    switch (op) {
      case 'y':
        this.reg = { text, linewise: false }
        this.r = a.r
        this.c = a.c
        this.clampNormal()
        this.want = this.c
        return
      case 'd':
        this.saveUndo()
        this.reg = { text, linewise: false }
        this.deleteText(a, b)
        this.r = a.r
        this.c = a.c
        this.clampNormal()
        this.want = this.c
        return
      case 'c':
        this.saveUndo()
        this.reg = { text, linewise: false }
        this.deleteText(a, b)
        this.r = a.r
        this.enterInsert(a.c)
        return
      case '>':
      case '<':
        this.applyLines(op, a.r, b.r)
        return
      case '~':
      case 'u':
      case 'U': {
        this.saveUndo()
        const conv = (s: string) =>
          op === 'u' ? s.toLowerCase() : op === 'U' ? s.toUpperCase() : [...s].map((ch) => (ch === ch.toUpperCase() ? ch.toLowerCase() : ch.toUpperCase())).join('')
        this.deleteText(a, b)
        this.insertText(a, conv(text))
        this.r = a.r
        this.c = a.c
        this.clampNormal()
        return
      }
    }
    void fromVisual
  }

  /* ---------------- 其他编辑命令 ---------------- */
  private paste(before: boolean, n: number, source = this.reg) {
    const { text, linewise, blockWidth } = source
    if (blockWidth !== undefined) {
      this.saveUndo()
      const col = displayColumn(this.line, before ? this.c : this.c + 1)
      text.split('\n').forEach((piece, offset) => {
        const row = this.r + offset
        const { left, right } = splitColumn(this.L[row] ?? '', col, true)
        const padded = piece + ' '.repeat(Math.max(0, blockWidth - displayColumn(piece)))
        this.L[row] = left + padded.repeat(Math.max(0, n - 1)) + (right ? padded : piece) + right
        if (!offset) this.c = left.length
      })
      this.clampNormal()
      this.want = this.c
      return
    }
    if (!text && !linewise) {
      this.setMsg('E353: Nothing in register "', true)
      return
    }
    this.saveUndo()
    if (linewise) {
      const lines = Array.from({ length: n }, () => text.split('\n')).flat()
      const at = before ? this.r : this.r + 1
      this.spliceLines(at, 0, ...lines)
      this.r = at
      this.c = /\S/.test(this.line) ? firstNonBlank(this.line) : 0
      if (lines.length > 2) this.setMsg(`${lines.length} more lines`)
    } else {
      const t = text.repeat(n)
      const col = before || !this.line.length ? this.c : this.c + 1
      const end = this.insertText({ r: this.r, c: col }, t)
      if (t.includes('\n')) {
        this.c = col
      } else {
        this.r = end.r
        this.c = end.c - 1
      }
      this.clampNormal()
    }
    this.want = this.c
  }

  private undo() {
    const s = this.undoStack.pop()
    if (!s) {
      this.setMsg('Already at oldest change')
      return
    }
    this.redoStack.push(this.snapshot())
    this.L = s.lines
    this.marks = s.marks
    this.r = s.r
    this.c = s.c
    this.clampNormal()
    this.setMsg(`1 change; before #${this.undoStack.length + 1}`)
  }
  private redo() {
    const s = this.redoStack.pop()
    if (!s) {
      this.setMsg('Already at newest change')
      return
    }
    this.undoStack.push(this.snapshot())
    this.L = s.lines
    this.marks = s.marks
    this.r = s.r
    this.c = s.c
    this.clampNormal()
    this.setMsg(`1 change; after #${this.undoStack.length}`)
  }

  private join(n: number) {
    if (this.r >= this.L.length - 1) return
    this.saveUndo()
    const cnt = Math.min(n - 1, this.L.length - 1 - this.r)
    let col = 0
    for (let i = 0; i < cnt; i++) {
      const cur = this.L[this.r].replace(/\s+$/, '')
      const next = this.L[this.r + 1].replace(/^\s+/, '')
      const sep = !next.length || next.startsWith(')') || !cur.length ? '' : ' '
      col = cur.length
      this.L[this.r] = cur + sep + next
      this.spliceLines(this.r + 1, 1)
    }
    this.c = col
    this.clampNormal()
  }

  private toggleCase(n: number) {
    if (!this.line.length) return
    this.saveUndo()
    const line = this.line
    const end = Math.min(line.length, this.c + n)
    const mid = [...line.slice(this.c, end)].map((ch) => (ch === ch.toUpperCase() ? ch.toLowerCase() : ch.toUpperCase())).join('')
    this.L[this.r] = line.slice(0, this.c) + mid + line.slice(end)
    this.c = end
    this.clampNormal()
  }

  private replaceChars(ch: string, n: number) {
    const line = this.line
    if (this.c + n > line.length) return
    this.saveUndo()
    if (ch === '\n') {
      this.spliceLines(this.r, 1, line.slice(0, this.c), line.slice(this.c + n))
      this.r++
      this.c = 0
      return
    }
    this.L[this.r] = line.slice(0, this.c) + ch.repeat(n) + line.slice(this.c + n)
    this.c = this.c + n - 1
  }

  private playMacro(name: string, count: number) {
    const outer = !this.macros.playing
    if (outer) this.macroUndoSaved = false
    try {
      const played = this.macros.play(name, count, (n) => this.registers.read(n), (k) => this.key(k), () => this.done)
      this.emit('macro:play:' + played)
    } catch (error) {
      if (!outer) throw error
      this.pending = []
      this.setMsg(error instanceof Error ? error.message : '宏回放已停止', true)
    }
  }

  private dot() {
    if (!this.lastChange.length) return
    this.replaying = true
    try {
      for (const k of this.lastChange) {
        if (this._done) break
        this.key(k)
      }
    } finally {
      this.replaying = false
    }
  }

  /* ================= 插入模式 ================= */
  private startInsert(col: number) {
    this.saveUndo()
    this.enterInsert(col)
  }
  private enterInsert(col: number) {
    this._mode = 'insert'
    this.c = col
    this.msg = null
    this.emit('insert')
  }

  private leaveInsert() {
    const block = this.blockInsert
    this.blockInsert = null
    if (block && this.r === block.row && this.line.startsWith(block.prefix) && this.line.endsWith(block.suffix)) {
      const inserted = this.line.slice(block.prefix.length, this.line.length - block.suffix.length)
      if (inserted) {
        for (let r = block.row + 1; r <= block.end; r++) {
          if (!block.append && displayColumn(this.L[r]) < block.col) continue
          const col = block.toEol ? displayColumn(this.L[r]) : block.col
          const { left, right } = splitColumn(this.L[r], col, block.append)
          this.L[r] = left + inserted + right
        }
      }
    }
    this._mode = 'normal'
    if (this.c > 0) this.c--
    this.clampNormal()
    this.want = this.c
    if (this.dotRec && !this.replaying) {
      this.lastChange = this.dotRec
      this.dotRec = null
    }
  }

  private insertKey(k: string) {
    const L = this.L
    if (this.pending[0] === '<C-r>') {
      this.pending = []
      if (namedRegister(k) || k === '"') {
        const reg = this.registers.read(k)
        const end = this.insertText(this.cursor, reg.text + (reg.linewise ? '\n' : ''))
        this.r = end.r
        this.c = end.c
        if (namedRegister(k)) this.emit('register:read:' + k.toLowerCase())
      }
      return
    }
    switch (k) {
      case '<C-r>':
        this.pending = [k]
        return
      case '<Esc>':
      case '<C-c>':
        return this.leaveInsert()
      case '<CR>': {
        const line = L[this.r]
        this.spliceLines(this.r + 1, 0, line.slice(this.c))
        L[this.r] = line.slice(0, this.c)
        this.r++
        this.c = 0
        return
      }
      case '<BS>':
        if (this.c > 0) {
          const line = L[this.r]
          L[this.r] = line.slice(0, this.c - 1) + line.slice(this.c)
          this.c--
        } else if (this.r > 0) {
          const prev = L[this.r - 1]
          L[this.r - 1] = prev + L[this.r]
          this.spliceLines(this.r, 1)
          this.r--
          this.c = prev.length
        }
        return
      case '<Del>':
        if (this.c < L[this.r].length) L[this.r] = L[this.r].slice(0, this.c) + L[this.r].slice(this.c + 1)
        else if (this.r < L.length - 1) {
          L[this.r] += L[this.r + 1]
          this.spliceLines(this.r + 1, 1)
        }
        return
      case '<Left>':
        if (this.c > 0) this.c--
        return
      case '<Right>':
        if (this.c < L[this.r].length) this.c++
        return
      case '<Up>':
      case '<Down>': {
        const nr = k === '<Up>' ? this.r - 1 : this.r + 1
        if (nr < 0 || nr >= L.length) return
        this.r = nr
        this.c = Math.min(this.c, L[nr].length)
        return
      }
      case '<Home>':
        this.c = 0
        return
      case '<End>':
        this.c = L[this.r].length
        return
      case '<Tab>':
        this.typeText('\t')
        return
      case '<C-w>': {
        const line = L[this.r]
        let s = this.c
        while (s > 0 && cls(line[s - 1]) === 0) s--
        if (s > 0) {
          const kk = cls(line[s - 1])
          while (s > 0 && cls(line[s - 1]) === kk) s--
        }
        L[this.r] = line.slice(0, s) + line.slice(this.c)
        this.c = s
        return
      }
      case '<C-u>': {
        const line = L[this.r]
        L[this.r] = line.slice(this.c)
        this.c = 0
        return
      }
    }
    if (k.length > 1 && k.startsWith('<')) return
    this.typeText(k)
  }

  private typeText(s: string) {
    const line = this.L[this.r]
    this.L[this.r] = line.slice(0, this.c) + s + line.slice(this.c)
    this.c += s.length
  }

  private replaceKey(k: string) {
    const L = this.L
    if (k === '<Esc>' || k === '<C-c>') return this.leaveInsert()
    if (k === '<BS>') {
      if (this.replaceStack.length && this.c > 0) {
        const orig = this.replaceStack.pop()!
        const line = L[this.r]
        this.c--
        L[this.r] = orig === null ? line.slice(0, this.c) + line.slice(this.c + 1) : line.slice(0, this.c) + orig + line.slice(this.c + 1)
      } else if (this.c > 0) this.c--
      return
    }
    if (k === '<CR>') {
      const line = L[this.r]
      this.spliceLines(this.r + 1, 0, line.slice(this.c))
      L[this.r] = line.slice(0, this.c)
      this.r++
      this.c = 0
      this.replaceStack = []
      return
    }
    if (k === '<Left>' || k === '<Right>') {
      this.c = Math.max(0, Math.min(L[this.r].length, this.c + (k === '<Left>' ? -1 : 1)))
      return
    }
    if (k.length > 1 && k.startsWith('<')) return
    const ch = k === '<Tab>' ? '\t' : k
    const line = L[this.r]
    if (this.c < line.length) {
      this.replaceStack.push(line[this.c])
      L[this.r] = line.slice(0, this.c) + ch + line.slice(this.c + 1)
    } else {
      this.replaceStack.push(null)
      L[this.r] = line + ch
    }
    this.c++
  }

  /* ================= 可视模式 ================= */
  private selection(): { a: Pos; b: Pos } {
    const p1 = this.vAnchor
    const p2 = { r: this.r, c: this.c }
    const before = p1.r < p2.r || (p1.r === p2.r && p1.c <= p2.c)
    return before ? { a: p1, b: p2 } : { a: p2, b: p1 }
  }

  private blockBounds() {
    const anchor = this.vAnchor
    const a = displayColumn(this.L[anchor.r], anchor.c)
    const b = displayColumn(this.line, this.c)
    const start = Math.min(a, b)
    const end = Math.max(a + cellWidth(this.L[anchor.r][anchor.c] ?? ' ', a), b + cellWidth(this.line[this.c] ?? ' ', b))
    return { first: Math.min(anchor.r, this.r), last: Math.max(anchor.r, this.r), start, end }
  }

  private editBlock(op: string, count = 1, replacement = '') {
    const { first, last, start, end } = this.blockBounds()
    const toEol = this.want === Infinity || op === 'D' || op === 'C'
    const source = op === 'p' || op === 'P' ? this.reg : null
    const copied = source?.text.split('\n')
    const append = op === 'A'
    const insert = append || op === 'I' || op === 'c' || op === 'C'
    const pieces: string[] = []
    let width = end - start
    if (op !== 'y') this.saveUndo()
    for (let r = first; r <= last; r++) {
      const line = this.L[r]
      const slice = blockSlice(line, start, toEol ? Infinity : end)
      pieces.push(slice.middle)
      if (toEol) width = Math.max(width, displayColumn(slice.middle))
      switch (op) {
        case 'p': case 'P': {
          const piece = source?.blockWidth === undefined && !source?.linewise ? source?.text : copied?.[r - first]
          this.L[r] = slice.left + (piece ?? '') + slice.right
          break
        }
        case '>': case '<': {
          const { left, right } = splitColumn(line, start)
          if (right) {
            const amount = Math.min(10000, count) * SHIFTWIDTH
            this.L[r] = left + (op === '>' ? ' '.repeat(amount) + right : right.slice(Math.min(right.match(/^ */)![0].length, amount)))
          }
          break
        }
        case 'r':
          this.L[r] = slice.left + replacement.repeat(displayColumn(slice.middle)) + slice.right
          break
        case 'd': case 'D': case 'c': case 'C':
          this.L[r] = slice.left + slice.right
          break
        case '~': case 'u': case 'U': {
          const chars = op === 'u' ? slice.middle.toLowerCase() : op === 'U' ? slice.middle.toUpperCase()
            : [...slice.middle].map(ch => ch === ch.toLowerCase() ? ch.toUpperCase() : ch.toLowerCase()).join('')
          this.L[r] = slice.left + chars + slice.right
          break
        }
      }
    }
    if (['y', 'd', 'D', 'c', 'C', 'p'].includes(op)) {
      const removed = { text: pieces.join('\n'), linewise: false, blockWidth: width }
      if (op === 'p') this.withRegister('"', () => { this.reg = removed })
      else this.reg = removed
    }
    this._mode = 'normal'
    this.r = first
    const col = append ? (toEol ? displayColumn(this.line) : end) : start
    const { left, right } = splitColumn(this.line, col, append)
    this.c = left.length
    if (insert) {
      this.L[first] = left + right
      this.blockInsert = { row: first, end: last, col, prefix: left, suffix: right, append, toEol: append && toEol }
      this.enterInsert(this.c)
    } else {
      this.clampNormal()
      this.want = this.c
    }
    this.emit('block:' + op)
  }

  private visualKey(k: string) {
    if (k === '<Esc>' || k === '<C-c>') {
      if (this.pending.length) {
        this.pending = []
        return
      }
      this.exitVisual()
      return
    }
    if (this.pending[0] === '"') {
      if (this.pending.length === 1) {
        if (namedRegister(k) || k === '_' || k === '"') this.pending.push(k)
        else this.pending = []
        return
      }
      const [, name, ...rest] = this.pending
      this.pending = rest
      this.withRegister(name, () => this.visualKey(k))
      if (this.pending.length) this.pending.unshift('"', name)
      return
    }
    if (!this.pending.length && k === '"') {
      this.pending.push(k)
      return
    }
    this.pending.push(k)
    const keys = this.pending
    const { n, i, has } = this.parseCount(keys, 0)
    if (i >= keys.length) return
    const key = keys[i]
    const done = () => {
      this.pending = []
    }
    if (this._mode === 'visual-block') {
      const op = key === 'x' || key === '<Del>' ? 'd' : key === 's' ? 'c' : key
      if (op === 'r') {
        if (!keys[i + 1]) return
        done()
        if (keys[i + 1].length === 1) this.editBlock('r', 1, keys[i + 1])
        return
      }
      if (['d', 'D', 'c', 'C', 'I', 'A', 'y', '~', 'u', 'U', 'p', 'P', '>', '<'].includes(op)) {
        done()
        this.editBlock(op, n)
        return
      }
    }
    const linewise = this._mode === 'visual-line'
    const { a, b } = this.selection()
    const applyOp = (op: string) => {
      done()
      this.emit('normal:v' + op)
      this._mode = 'normal'
      if (linewise || op === '>' || op === '<' || op === 'J') {
        if (op === 'J') {
          this.r = a.r
          this.join(Math.max(2, b.r - a.r + 1))
          return
        }
        this.applyLines(op, a.r, b.r)
      } else {
        const end = { r: b.r, c: Math.min(this.L[b.r].length, b.c + 1) }
        if (end.c === b.c && b.r < this.L.length - 1 && this.L[b.r].length === 0) {
          // 选中了空行：把换行也算进去
          this.applyRange(op, a, { r: b.r + 1, c: 0 }, true)
        } else this.applyRange(op, a, end, true)
      }
      if (this._mode === 'normal') this.clampNormal()
    }
    switch (key) {
      case 'd':
      case 'x':
      case '<Del>':
        return applyOp('d')
      case 'X':
      case 'D':
        this._mode = 'visual-line'
        return applyOp('d')
      case 'y':
        return applyOp('y')
      case 'Y':
        this._mode = 'visual-line'
        return applyOp('y')
      case 'c':
      case 's':
        return applyOp('c')
      case 'C':
      case 'S':
      case 'R':
        this._mode = 'visual-line'
        return applyOp('c')
      case '>':
      case '<':
      case '~':
      case 'u':
      case 'U':
      case 'J':
        return applyOp(key)
      case 'p':
      case 'P': {
        done()
        const source = this.reg
        this._mode = 'normal'
        this.withRegister('"', () => {
          if (linewise) this.applyLines('d', a.r, b.r)
          else this.applyRange('d', a, { r: b.r, c: Math.min(this.L[b.r].length, b.c + 1) }, true)
        })
        // 删除后光标落在原位置：行模式下若删到了文件末尾，要粘贴到下方
        const after = linewise ? a.r >= this.L.length : a.c >= this.line.length && this.line.length > 0
        this.paste(!after, 1, source)
        return
      }
      case 'o': {
        done()
        const t = this.vAnchor
        this.vAnchor = { r: this.r, c: this.c }
        this.r = t.r
        this.c = t.c
        return
      }
      case 'v':
      case 'V':
      case '<C-v>': {
        done()
        const target = key === '<C-v>' ? 'visual-block' : key === 'v' ? 'visual' : 'visual-line'
        if (this._mode === target) this.exitVisual()
        else this._mode = target
        return
      }
      case ':':
        done()
        this.openCmd(':', "'<,'>")
        return
      case 'i':
      case 'a': {
        if (keys.length < i + 2) return
        const obj = keys[i + 1]
        done()
        const t = textObject(this.L, this.r, this.c, key === 'i', obj)
        if (t && !t.empty) {
          this.vAnchor = t.start
          this.r = t.end.r
          this.c = t.end.c
        }
        return
      }
    }
    const mt = this.parseMotion(keys, i)
    if (mt === 'need') return
    done()
    if (mt === 'bad') return
    const res = this.motion(mt, n, has, null)
    if (!res) return
    this.r = res.pos.r
    this.c = res.pos.c
    this.clampNormal()
    if (!['j', 'k', '<Up>', '<Down>'].includes(mt.key)) this.want = mt.key === '$' ? Infinity : this.c
  }

  private exitVisual() {
    this._mode = 'normal'
    this.clampNormal()
  }

  /* ================= 命令行 ================= */
  private visualRange: { a: number; b: number } | null = null

  private openCmd(type: ':' | '/' | '?', initial: string) {
    if (type === ':' && initial === "'<,'>") {
      const { a, b } = this.selection()
      this.visualRange = { a: a.r, b: b.r }
      this.clampNormal()
    }
    this.cmdType = type
    this.cmd = initial
    this.cmdPos = initial.length
    this.histIdx = -1
    this._mode = type === ':' ? 'command' : 'search'
    this.msg = null
  }

  private cmdKey(k: string) {
    const hist = this.cmdType === ':' ? this.cmdHist : this.searchHist
    switch (k) {
      case '<Esc>':
      case '<C-c>':
        this._mode = 'normal'
        this.clampNormal()
        return
      case '<CR>': {
        const line = this.cmd
        this._mode = 'normal'
        if (line && hist[hist.length - 1] !== line) hist.push(line)
        if (this.cmdType === ':') this.exCommand(line)
        else this.doSearch(line, this.cmdType === '/')
        this.visualRange = null
        if (this._mode === 'normal') this.clampNormal()
        return
      }
      case '<BS>':
        if (!this.cmd.length) {
          this._mode = 'normal'
          this.clampNormal()
          return
        }
        if (this.cmdPos > 0) {
          this.cmd = this.cmd.slice(0, this.cmdPos - 1) + this.cmd.slice(this.cmdPos)
          this.cmdPos--
        }
        return
      case '<Del>':
        this.cmd = this.cmd.slice(0, this.cmdPos) + this.cmd.slice(this.cmdPos + 1)
        return
      case '<Left>':
        this.cmdPos = Math.max(0, this.cmdPos - 1)
        return
      case '<Right>':
        this.cmdPos = Math.min(this.cmd.length, this.cmdPos + 1)
        return
      case '<Home>':
      case '<C-b>':
        this.cmdPos = 0
        return
      case '<End>':
      case '<C-e>':
        this.cmdPos = this.cmd.length
        return
      case '<C-u>':
        this.cmd = this.cmd.slice(this.cmdPos)
        this.cmdPos = 0
        return
      case '<C-w>': {
        let s = this.cmdPos
        while (s > 0 && this.cmd[s - 1] === ' ') s--
        while (s > 0 && this.cmd[s - 1] !== ' ') s--
        this.cmd = this.cmd.slice(0, s) + this.cmd.slice(this.cmdPos)
        this.cmdPos = s
        return
      }
      case '<Up>':
      case '<Down>': {
        if (!hist.length) return
        if (k === '<Up>') this.histIdx = this.histIdx < 0 ? hist.length - 1 : Math.max(0, this.histIdx - 1)
        else this.histIdx = this.histIdx < 0 ? -1 : this.histIdx + 1
        if (this.histIdx >= hist.length) this.histIdx = -1
        this.cmd = this.histIdx < 0 ? '' : hist[this.histIdx]
        this.cmdPos = this.cmd.length
        return
      }
    }
    if (k === '<Tab>') k = '\t'
    if (k.length > 1 && k.startsWith('<')) return
    this.cmd = this.cmd.slice(0, this.cmdPos) + k + this.cmd.slice(this.cmdPos)
    this.cmdPos += k.length
  }

  private doSearch(pat: string, fwd: boolean) {
    if (!pat) {
      if (!this.lastSearch) {
        this.setMsg('E35: No previous regular expression', true)
        return
      }
      pat = this.lastSearch.pat
    }
    this.lastSearch = { pat, fwd }
    this.emit('search:' + pat)
    this.setMsg((fwd ? '/' : '?') + pat)
    const p = this.searchFrom(pat, fwd, { r: this.r, c: this.c }, true)
    this.hlActive = true
    if (p) {
      this.r = p.r
      this.c = p.c
      this.want = this.c
    }
  }

  /* ---------------- Ex 命令 ---------------- */
  private parseAddr(s: string, i: number): { line: number; i: number } | null {
    let line: number | null = null
    const ch = s[i]
    if (ch === '.') {
      line = this.r
      i++
    } else if (ch === '$') {
      line = this.L.length - 1
      i++
    } else if (ch === "'" && (s[i + 1] === '<' || s[i + 1] === '>')) {
      const vr = this.visualRange ?? { a: this.r, b: this.r }
      line = s[i + 1] === '<' ? vr.a : vr.b
      i += 2
    } else if (ch === "'" && s[i + 1] && this.marks.has(s[i + 1])) {
      line = this.marks.get(s[i + 1])!.r
      i += 2
    } else if (ch !== undefined && /[0-9]/.test(ch)) {
      const m = /^\d+/.exec(s.slice(i))!
      line = Number(m[0]) - 1
      i += m[0].length
    }
    // 偏移 +n / -n
    for (;;) {
      const m = /^([+-])(\d*)/.exec(s.slice(i))
      if (!m) break
      if (line === null) line = this.r
      line += (m[1] === '+' ? 1 : -1) * (m[2] ? Number(m[2]) : 1)
      i += m[0].length
    }
    return line === null ? null : { line, i }
  }

  private exCommand(raw: string) {
    let s = raw.replace(/^[\s:]+/, '').replace(/\s+$/, '')
    if (!s) return
    this.emit('ex:' + s)
    // 范围
    let r1: number | null = null
    let r2: number | null = null
    let i = 0
    if (s[0] === '%') {
      r1 = 0
      r2 = this.L.length - 1
      i = 1
    } else {
      const a1 = this.parseAddr(s, 0)
      if (a1) {
        r1 = r2 = a1.line
        i = a1.i
        if (s[i] === ',' || s[i] === ';') {
          const a2 = this.parseAddr(s, i + 1)
          if (a2) {
            r2 = a2.line
            i = a2.i
          } else i++
        }
      }
    }
    s = s.slice(i).trim()
    const hasRange = r1 !== null
    const last = this.L.length - 1
    if (hasRange) {
      if (r1! < 0 || r2! < 0 || r1! > last || r2! > last) {
        if (!s) {
          // :999 跳到最后一行
          const target = Math.max(0, Math.min(last, r2!))
          this.r = target
          this.c = firstNonBlank(this.line)
          this.want = this.c
          return
        }
        this.setMsg('E16: Invalid range', true)
        return
      }
      if (r1! > r2!) [r1, r2] = [r2, r1]
    }
    if (!s) {
      if (hasRange) {
        this.r = r2!
        this.c = /\S/.test(this.line) ? firstNonBlank(this.line) : 0
        this.want = this.c
      }
      return
    }
    const m = /^([a-zA-Z]+|[&~<>!])(!?)\s*(.*)$/.exec(s)
    if (!m) {
      this.setMsg(`E492: Not an editor command: ${raw.replace(/^:/, '')}`, true)
      return
    }
    let name = m[1]
    let bang = m[2] === '!'
    let arg = m[3]
    // s/a/b/ 这种：名字后面紧跟分隔符
    const sm = /^(s|substitute)([^a-zA-Z0-9\s"|].*)$/.exec(s)
    if (sm) {
      name = 's'
      bang = false
      arg = sm[2]
    }
    const lo = r1 ?? this.r
    const hi = r2 ?? this.r
    const is = (full: string, min: number) => name.length >= min && full.startsWith(name)

    if (is('write', 1) && name !== 'wq' && name !== 'wa' && name !== 'wqa' && name !== 'wqall') {
      this.write(arg)
      return
    }
    if (name === 'wq' || name === 'wqa' || name === 'wqall' || name === 'xa' || name === 'xall') {
      if (this.write(arg)) this.quit(true, false)
      return
    }
    if (is('xit', 1) || name === 'exit') {
      if (this.text() !== this.savedText || arg) {
        if (!this.write(arg)) return
      }
      this.quit(true, false)
      return
    }
    if (is('quit', 1) || name === 'qa' || name === 'qall' || name === 'quitall') {
      this.quit(bang, bang)
      return
    }
    if (name === 'wa' || name === 'wall') {
      this.write('')
      return
    }
    if (is('edit', 1)) {
      if (!bang && this.text() !== this.savedText) {
        this.setMsg('E37: No write since last change (add ! to override)', true)
        return
      }
      this.saveUndo()
      this.L = splitContent(this.savedText)
      this.clampNormal()
      const nm = this.path ? this.disp(this.path) : '[No Name]'
      this.setMsg(`"${nm}" ${this.L.length}L, ${bytes(this.savedText)}B`)
      return
    }
    if (is('set', 2)) {
      for (const opt of arg.split(/\s+/).filter(Boolean)) {
        const o = opt.replace(/[!?]$/, '')
        const toggle = opt.endsWith('!')
        const set = (k: 'optNumber' | 'optHls' | 'optIc', v: boolean) => (this[k] = toggle ? !this[k] : v)
        if (o === 'nu' || o === 'number') set('optNumber', true)
        else if (o === 'nonu' || o === 'nonumber') set('optNumber', false)
        else if (o === 'invnu' || o === 'invnumber') this.optNumber = !this.optNumber
        else if (o === 'hls' || o === 'hlsearch') set('optHls', true)
        else if (o === 'nohls' || o === 'nohlsearch') set('optHls', false)
        else if (o === 'ic' || o === 'ignorecase') set('optIc', true)
        else if (o === 'noic' || o === 'noignorecase') set('optIc', false)
        else if (/^(ts|tabstop|sw|shiftwidth|et|expandtab|ai|autoindent|syntax|ft|filetype|paste|nopaste|list|nolist|ruler|wrap|nowrap)(=.*)?$/.test(o)) continue
        else {
          this.setMsg(`E518: Unknown option: ${opt}`, true)
          return
        }
      }
      return
    }
    if (is('nohlsearch', 3)) {
      this.hlActive = false
      return
    }
    if (name === 's' || is('substitute', 2)) {
      this.substitute(lo, hi, arg)
      return
    }
    if (is('delete', 1)) {
      const cnt = /^\d+$/.test(arg) ? Number(arg) : 0
      this.applyLines('d', cnt ? hi : lo, cnt ? Math.min(last, hi + cnt - 1) : hi)
      return
    }
    if (is('yank', 1)) {
      this.applyLines('y', lo, hi)
      return
    }
    if (is('undo', 1)) {
      this.undo()
      return
    }
    if (is('redo', 3)) {
      this.redo()
      return
    }
    if (name === '>' || name === '<') {
      this.applyLines(name, lo, hi)
      return
    }
    if (is('join', 1)) {
      this.r = lo
      this.join(Math.max(2, hi - lo + 1))
      return
    }
    if (is('help', 1)) {
      this.setMsg('练习环境暂不支持 :help，输入 man vim 或看右侧速查卡', true)
      return
    }
    this.setMsg(`E492: Not an editor command: ${raw.replace(/^:/, '').trim()}`, true)
  }

  private resolve(p: string): string {
    if (p.startsWith('/')) return p
    const base = this.path ? this.path.slice(0, this.path.lastIndexOf('/')) || '/' : '/home/user'
    const stack = base.split('/').filter(Boolean)
    for (const seg of p.replace(/^~(?=\/|$)/, '/home/user').split('/')) {
      if (!seg || seg === '.') continue
      if (seg === '..') stack.pop()
      else stack.push(seg)
    }
    if (p.startsWith('~')) return '/' + stack.join('/')
    return '/' + stack.join('/')
  }

  /** 保存，成功返回 true */
  private write(arg: string): boolean {
    let target = this.path
    if (arg) target = arg.startsWith('~') ? '/home/user' + arg.slice(1) : this.resolve(arg)
    if (!target) {
      this.setMsg('E32: No file name', true)
      return false
    }
    const content = this.text()
    const err = this.opts.onSave(target, content)
    if (err) {
      this.setMsg(err, true)
      return false
    }
    this.emit('save:' + target)
    const isNew = target === this.path ? this.newFile : false
    if (!this.path || target === this.path) {
      this.path = target
      this.savedText = content
      this.newFile = false
    }
    const nLines = content === '' ? 0 : this.L.length
    this.setMsg(`"${this.disp(target)}" ${isNew ? '[New] ' : ''}${nLines}L, ${bytes(content)}B written`)
    return true
  }

  private quit(force: boolean, logBang: boolean) {
    if (!force && this.text() !== this.savedText) {
      this.setMsg('E37: No write since last change (add ! to override)', true)
      return
    }
    this._done = true
    this.emit(logBang ? 'quit!' : 'quit')
  }

  private substitute(r1: number, r2: number, arg: string) {
    if (!arg) {
      this.setMsg('E35: No previous regular expression', true)
      return
    }
    const d = arg[0]
    const parts: string[] = []
    let cur = ''
    for (let i = 1; i < arg.length; i++) {
      const ch = arg[i]
      if (ch === '\\' && arg[i + 1] === d) {
        cur += d
        i++
      } else if (ch === '\\' && i + 1 < arg.length) {
        cur += ch + arg[i + 1]
        i++
      } else if (ch === d && parts.length < 2) {
        parts.push(cur)
        cur = ''
      } else cur += ch
    }
    parts.push(cur)
    let [pat, rep = '', flags = ''] = parts
    flags = flags.trim()
    if (!pat) {
      if (!this.lastSearch) {
        this.setMsg('E35: No previous regular expression', true)
        return
      }
      pat = this.lastSearch.pat
    }
    const global = flags.includes('g') || flags.includes('c')
    const ic = flags.includes('i') || (this.optIc && !flags.includes('I'))
    const re = compile(pat, (global ? 'g' : '') + (ic ? 'i' : ''))
    const fn = replacer(rep)
    const snapshot = this.snapshot()
    let count = 0
    let lines = 0
    let lastRow = -1
    for (let row = r2; row >= r1; row--) {
      let n = 0
      const out = this.L[row].replace(re, (...a: unknown[]) => {
        n++
        return fn(...(a as [string, ...unknown[]]))
      })
      if (n) {
        count += n
        lines++
        const split = out.split('\n')
        this.spliceLines(row, 1, ...split)
        if (lastRow < 0) lastRow = row + split.length - 1
        else lastRow += split.length - 1
      }
    }
    this.lastSearch = { pat, fwd: true }
    if (!count) {
      if (!flags.includes('e')) this.setMsg(`E486: Pattern not found: ${pat}`, true)
      return
    }
    this.pushUndo(snapshot)
    this.r = Math.min(this.L.length - 1, lastRow)
    this.c = /\S/.test(this.line) ? firstNonBlank(this.line) : 0
    this.want = this.c
    this.hlActive = true
    if (count > 2 || lines > 2) this.setMsg(`${count} substitution${count === 1 ? '' : 's'} on ${lines} line${lines === 1 ? '' : 's'}`)
  }

  /* ================= 渲染 ================= */
  private dispCol(line: string, idx: number): number {
    let col = 0
    for (let i = 0; i < idx && i < line.length; i++) col += line[i] === '\t' ? TABSTOP - (col % TABSTOP) : charWidth(line[i])
    return col
  }

  render(): string {
    const textH = this.textH
    const L = this.L
    const nuW = this.optNumber ? Math.max(3, String(L.length).length) + 1 : 0
    const textW = Math.max(1, this.cols - nuW)
    const inCmd = this._mode === 'command' || this._mode === 'search'

    // 垂直滚动（scrolloff 3）
    const so = Math.min(3, Math.floor((textH - 1) / 2))
    if (this.scrollPinned) this.scrollPinned = false
    if (this.r < this.top + so) this.top = Math.max(0, this.r - so)
    if (this.r > this.top + textH - 1 - so) this.top = this.r - textH + 1 + so
    this.top = Math.max(0, Math.min(this.top, Math.max(0, L.length - 1)))
    if (this.top > this.r) this.top = this.r

    // 水平滚动（nowrap）
    const curLine = L[this.r]
    const cx = this.dispCol(curLine, this.c)
    const cw = this.c < curLine.length ? (curLine[this.c] === '\t' ? 1 : charWidth(curLine[this.c])) : 1
    if (cx < this.left) this.left = cx
    if (cx + cw > this.left + textW) this.left = cx + cw - textW
    if (this.left < 0) this.left = 0

    const hlRe = this.optHls && this.hlActive && this.lastSearch ? compile(this.lastSearch.pat, 'g' + (this.optIc ? 'i' : '')) : null
    const block = this._mode === 'visual-block' ? this.blockBounds() : null
    const vis = this._mode === 'visual' || this._mode === 'visual-line' ? this.selection() : null
    const vline = this._mode === 'visual-line'

    let out = '\x1b[?25l'
    for (let i = 0; i < textH; i++) {
      const row = this.top + i
      out += `\x1b[${i + 1};1H${RESET}`
      if (row >= L.length) {
        out += TILDE + '~' + RESET + '\x1b[K'
        continue
      }
      if (nuW) out += (row === this.r ? LN_CUR : LN) + String(row + 1).padStart(nuW - 1) + ' ' + RESET
      out += this.renderLine(row, textW, hlRe, vis, vline, block) + RESET + '\x1b[K'
    }

    // 状态行
    out += `\x1b[${this.rows};1H${RESET}`
    // 消息太长时像真 vim 一样占满整行，不再显示右侧标尺
    const longMsg = !inCmd && !!this.msg && strWidth(this.msg.text) > this.cols - 30
    const showRight = !inCmd && !longMsg && this.cols >= 40
    const leftW = showRight ? this.cols - 30 : this.cols
    if (inCmd) out += TEXT + this.cmdType + this.cmd + RESET
    else if (this.msg) out += (this.msg.err ? ERR : TEXT) + truncate(this.msg.text, leftW) + RESET
    else if (this._mode === 'insert') out += MODE_INSERT + '-- INSERT --' + RESET
    else if (this._mode === 'replace') out += MODE_REPLACE + '-- REPLACE --' + RESET
    else if (this._mode === 'visual') out += MODE_VISUAL + '-- VISUAL --' + RESET
    else if (block) out += MODE_VISUAL + '-- VISUAL BLOCK --' + RESET
    else if (this._mode === 'visual-line') out += MODE_VISUAL + '-- VISUAL LINE --' + RESET
    out += '\x1b[K'
    if (showRight) {
      const pk = this.pendingKeys || (this.macros.recording ? 'recording @' + this.macros.recording : '')
      if (pk) out += `\x1b[${this.rows};${this.cols - 28}H` + DIM + pk.slice(-12) + RESET
      const ruler = curLine.length === 0 ? '0-1' : `${this.c + 1}${cx + 1 !== this.c + 1 ? '-' + (cx + 1) : ''}`
      out += `\x1b[${this.rows};${this.cols - 17}H` + DIM + `${this.r + 1},${ruler}` + RESET
      const pos = L.length <= textH ? 'All' : this.top === 0 ? 'Top' : this.top + textH >= L.length ? 'Bot' : `${Math.floor((this.top * 100) / (L.length - textH))}%`
      out += `\x1b[${this.rows};${this.cols - 3}H` + DIM + pos + RESET
    }

    // 光标
    let cy: number
    let ccol: number
    if (inCmd) {
      cy = this.rows
      ccol = 1 + strWidth(this.cmdType + this.cmd.slice(0, this.cmdPos))
    } else {
      cy = this.r - this.top + 1
      ccol = nuW + cx - this.left + 1
    }
    const shape = this._mode === 'insert' || inCmd ? '\x1b[6 q' : this._mode === 'replace' ? '\x1b[4 q' : '\x1b[2 q'
    out += `\x1b[${cy};${Math.max(1, Math.min(this.cols, ccol))}H${shape}\x1b[?25h`
    return out
  }

  private renderLine(row: number, width: number, hlRe: RegExp | null, vis: { a: Pos; b: Pos } | null, vline: boolean, block: ReturnType<VimSession['blockBounds']> | null): string {
    const line = this.L[row]
    const base = /^\s*(#|\/\/|;|--)/.test(line) ? COMMENT : TEXT
    let marks: Uint8Array | null = null
    if (hlRe && line.length) {
      hlRe.lastIndex = 0
      let m: RegExpExecArray | null
      while ((m = hlRe.exec(line)) !== null) {
        if (!m[0].length) {
          hlRe.lastIndex++
          continue
        }
        marks ??= new Uint8Array(line.length)
        marks.fill(1, m.index, m.index + m[0].length)
      }
    }
    let visEnd = -1
    let visAll = false
    if (vis && row >= vis.a.r && row <= vis.b.r) {
      if (vline) visAll = true
      const s = vline ? 0 : row === vis.a.r ? vis.a.c : 0
      const e = vline ? line.length - 1 : row === vis.b.r ? vis.b.c : line.length
      if (line.length) {
        marks ??= new Uint8Array(line.length)
        marks.fill(2, s, Math.min(line.length, e + 1))
      }
      visEnd = e
      if (!vline && row < vis.b.r) visAll = true
    }
    let out = base
    let cur = 0
    let col = 0
    const left = this.left
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]
      const w = ch === '\t' ? TABSTOP - (col % TABSTOP) : charWidth(ch)
      if (col + w <= left) {
        col += w
        continue
      }
      if (col - left + w > width) break
      const inBlock = block && row >= block.first && row <= block.last && col + w > block.start && (this.want === Infinity || col < block.end)
      const style = inBlock ? 2 : marks ? marks[i] : 0
      if (style !== cur) {
        out += RESET + (style === 2 ? base + VISUAL_BG : style === 1 ? SEARCH : base)
        cur = style
      }
      if (col < left) out += ' '.repeat(col + w - left)
      else out += ch === '\t' ? ' '.repeat(w) : ch
      col += w
    }
    // 可视选择包含行尾（空行 / 跨行选择）时，显示一个高亮空格
    if ((visAll || (vis && line.length === 0 && visEnd >= 0)) && col - left < width) out += RESET + VISUAL_BG + ' '
    return out
  }
}

function truncate(s: string, w: number): string {
  if (strWidth(s) <= w) return s
  let out = ''
  let cw = 0
  for (const ch of s) {
    const x = charWidth(ch)
    if (cw + x > w - 1) break
    out += ch
    cw += x
  }
  return out + '…'
}
