/**
 * Shell 解释器：执行 parser.ts 产出的语法树。
 *
 * - 展开：变量 / ${} 参数展开 / $() 命令替换 / $(()) 算术 / ~ / 分词 / 通配符
 * - 复合命令：if / for / for((;;)) / while / until / case / { } / ( ) / 函数 / (( )) / [[ ]]
 * - 重定向：> >> < 2> 2>&1 &> << <<< /dev/null
 * - 内置命令：read test [ break continue return exit shift set unset local let eval source printf type command ...
 * - 脚本执行：./x.sh（需要执行权限）、bash x.sh、sh -c '...'、source x.sh，位置参数 $1 $@ $#
 * - 保护：循环 / 总执行步数上限，防止死循环把页面卡死
 */
import type { Shell, IO, RunResult } from './shell'
import { commands } from './commands'
import { commandHelp, HelpRequested } from './commands/util'
import { type Node, type Word, type WordPart, type Redir, parseScript, ParseError, lexWordString, globSource, globToRegex } from './parser'
import { evalArith, ArithError, type ArithEnv } from './arith'
import { FsError, getNode, sortedChildren, USER, HOME, sizeOf, type FSNode } from './fs'
import { closest, stripAnsi } from '../lib/text'

/* ============================== 基础设施 ============================== */

export interface Sink {
  w: (s: string) => void
  tty: boolean
}

export class Reader {
  pos = 0
  constructor(public buf: string | null) {}
  readLine(): string | null {
    if (this.buf === null || this.pos >= this.buf.length) return null
    const e = this.buf.indexOf('\n', this.pos)
    const line = e < 0 ? this.buf.slice(this.pos) : this.buf.slice(this.pos, e)
    this.pos = e < 0 ? this.buf.length : e + 1
    return line
  }
  rest(): string | null {
    if (this.buf === null) return null
    const r = this.buf.slice(this.pos)
    this.pos = this.buf.length
    return r
  }
}

export interface Ctx {
  out: Sink
  err: Sink
  inp: Reader
}

class BreakSig {
  constructor(public n: number) {}
}
class ContinueSig {
  constructor(public n: number) {}
}
class ReturnSig {
  constructor(public code: number) {}
}
export class ExitSig {
  constructor(public code: number) {}
}
export class LimitError extends Error {}
/** 展开阶段的致命错误（如 ${x:?msg}、错误的替换），终止当前命令 */
class ExpandError extends Error {}

export const MAX_STEPS = 50000
export const MAX_LOOP = 10000

const HINT = (s: string) => `\x1b[0m\x1b[38;2;148;163;184m  ↳ ${s}\x1b[0m\n`
const CMD = (s: string) => `\x1b[1;38;2;34;211;238m${s}\x1b[0m\x1b[38;2;148;163;184m`
const NULL_SINK: Sink = { w: () => {}, tty: false }
const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

interface Frame {
  args: string[]
  name: string
  locals?: Map<string, string | undefined>
}

type Builtin = (it: Interp, args: string[], ctx: Ctx, name: string) => number

/* ============================== 解释器 ============================== */

export class Interp {
  steps = 0
  loopDepth = 0
  funcDepth = 0
  scriptDepth = 0
  sourceDepth = 0
  subshellDepth = 0
  frames: Frame[] = [{ args: [], name: 'bash' }]
  functions = new Map<string, Node>()
  arrays = new Map<string, string[]>()
  /** 最近一次命令替换的退出码（只有赋值的命令用它作为状态） */
  private substStatus: number | undefined
  result!: RunResult

  constructor(public sh: Shell) {}

  /* ---------------- 变量 ---------------- */
  get frame(): Frame {
    return this.frames[this.frames.length - 1]
  }
  getVar(name: string): string | undefined {
    const f = this.frame
    switch (name) {
      case '?':
        return this.sh.env['?'] ?? '0'
      case '#':
        return String(f.args.length)
      case '@':
      case '*':
        return f.args.join(' ')
      case '$':
        return '3021'
      case '!':
        return ''
      case '-':
        return 'hB'
      case '0':
        return f.name
      case 'RANDOM':
        return String(Math.floor(Math.random() * 32768))
      case 'PWD':
        return this.sh.cwd
    }
    if (/^\d+$/.test(name)) return f.args[Number(name) - 1]
    const arr = this.arrays.get(name)
    if (arr) return arr[0]
    return this.sh.env[name]
  }
  setVar(name: string, value: string) {
    const arr = this.arrays.get(name)
    if (arr) arr[0] = value
    else this.sh.env[name] = value
    if (name === 'PWD') return
  }
  unsetVar(name: string) {
    delete this.sh.env[name]
    this.arrays.delete(name)
  }
  private arithEnv: ArithEnv = {
    get: (n) => this.getVar(n) ?? '',
    set: (n, v) => this.setVar(n, v),
  }
  arith(src: string, ctx: Ctx): number {
    return evalArith(this.expandString(src, ctx), this.arithEnv)
  }

  /* ---------------- 展开 ---------------- */

  /** 把一段文本（$(( )) 内部、here-doc 正文）中的 $ 和 ` 展开，不分词不加通配 */
  expandString(src: string, ctx: Ctx): string {
    if (!/[$`]/.test(src)) return src
    return this.expandWord(lexWordString(src, true), ctx, false, false).join(' ')
  }

  private cmdSubst(src: string, ctx: Ctx): string {
    let buf = ''
    const sink: Sink = { w: (s) => (buf += s), tty: false }
    const code = this.subshell(() => this.runSource(src, { out: sink, err: ctx.err, inp: ctx.inp }, { name: 'bash' }))
    this.substStatus = code
    return stripAnsi(buf).replace(/\n+$/, '')
  }

  private paramList(part: Extract<WordPart, { t: 'var' }>): string[] | null {
    const { name, index } = part
    if ((name === '@' || name === '*') && !index) return this.frame.args
    if (index === '@' || index === '*') return this.arrays.get(name) ?? (this.sh.env[name] !== undefined ? [this.sh.env[name]] : [])
    return null
  }

  private paramScalar(part: Extract<WordPart, { t: 'var' }>, ctx: Ctx): string | undefined {
    const { name, index } = part
    if (index !== undefined && index !== '@' && index !== '*') {
      const arr = this.arrays.get(name)
      const i = this.arith(index, ctx)
      if (arr) return arr[i < 0 ? arr.length + i : i]
      return i === 0 ? this.sh.env[name] : undefined
    }
    return this.getVar(name)
  }

  /** 计算一个 ${...}/$var 片段：返回字符串，或（"$@" 这类）字符串列表 */
  private paramValue(part: Extract<WordPart, { t: 'var' }>, ctx: Ctx): string | string[] {
    const list = this.paramList(part)
    if (part.len) {
      if (list) return String(list.length)
      return String([...(this.paramScalar(part, ctx) ?? '')].length)
    }
    const arg = () => this.expandWord(lexWordString(part.arg ?? ''), ctx, false, false).join(' ')
    const raw = list ? (list.length ? list.join(' ') : undefined) : this.paramScalar(part, ctx)
    if (!part.op) return list ?? raw ?? ''
    const val = raw ?? ''
    const isNull = raw === undefined || raw === ''
    switch (part.op) {
      case ':-':
        return isNull ? arg() : list ?? val
      case '-':
        return raw === undefined ? arg() : list ?? val
      case ':=':
      case '=':
        if (part.op === ':=' ? isNull : raw === undefined) {
          const v = arg()
          this.setVar(part.name, v)
          return v
        }
        return val
      case ':+':
        return isNull ? '' : arg()
      case '+':
        return raw === undefined ? '' : arg()
      case ':?':
      case '?':
        if (part.op === ':?' ? isNull : raw === undefined) throw new ExpandError(`${part.name}: ${arg() || 'parameter null or not set'}`)
        return val
      case '#':
      case '##': {
        const re = new RegExp('^(?:' + globSource(arg(), true) + ')$')
        if (part.op === '#') {
          for (let i = 0; i <= val.length; i++) if (re.test(val.slice(0, i))) return val.slice(i)
        } else for (let i = val.length; i >= 0; i--) if (re.test(val.slice(0, i))) return val.slice(i)
        return val
      }
      case '%':
      case '%%': {
        const re = new RegExp('^(?:' + globSource(arg(), true) + ')$')
        if (part.op === '%') {
          for (let i = val.length; i >= 0; i--) if (re.test(val.slice(i))) return val.slice(0, i)
        } else for (let i = 0; i <= val.length; i++) if (re.test(val.slice(i))) return val.slice(0, i)
        return val
      }
      case '/':
      case '//':
      case '/#':
      case '/%': {
        const a = part.arg ?? ''
        let k = 0
        while (k < a.length && a[k] !== '/') k += a[k] === '\\' ? 2 : 1
        const pat = this.expandWord(lexWordString(a.slice(0, k)), ctx, false, false).join(' ')
        const rep = k < a.length ? this.expandWord(lexWordString(a.slice(k + 1)), ctx, false, false).join(' ') : ''
        if (!pat) return val
        const src = globSource(pat, true)
        const re = new RegExp((part.op === '/#' ? '^' : '') + '(?:' + src + ')' + (part.op === '/%' ? '$' : ''), part.op === '//' ? 'g' : '')
        return val.replace(re, () => rep)
      }
      case ':': {
        const [o, l] = (part.arg ?? '').split(':')
        const chars = [...val]
        let off = this.arith(o || '0', ctx)
        if (off < 0) off = Math.max(0, chars.length + off)
        if (l === undefined) return chars.slice(off).join('')
        let len = this.arith(l, ctx)
        if (len < 0) return chars.slice(off, chars.length + len).join('')
        return chars.slice(off, off + len).join('')
      }
      case '^^':
        return val.toUpperCase()
      case '^':
        return val.charAt(0).toUpperCase() + val.slice(1)
      case ',,':
        return val.toLowerCase()
      case ',':
        return val.charAt(0).toLowerCase() + val.slice(1)
    }
    return val
  }

  /**
   * 展开一个词：split=true 时对未加引号的展开结果分词，glob=true 时做通配符匹配
   */
  expandWord(w: Word, ctx: Ctx, split = true, glob = true): string[] {
    interface F {
      s: string
      glob: boolean
      started: boolean
    }
    const fields: F[] = []
    let cur: F = { s: '', glob: false, started: false }
    const push = () => {
      if (cur.started || cur.s !== '') fields.push(cur)
      cur = { s: '', glob: false, started: false }
    }
    const addSplit = (value: string) => {
      const pieces = value.split(/[ \t\n]+/)
      pieces.forEach((piece, i) => {
        if (i > 0) push()
        if (piece) {
          cur.s += piece
          cur.started = true
          if (/[*?[]/.test(piece)) cur.glob = true
        }
      })
    }
    for (const part of w.parts) {
      switch (part.t) {
        case 'lit':
          cur.s += part.v
          cur.started = true
          if (!part.q && /[*?[]/.test(part.v)) cur.glob = true
          break
        case 'tilde':
          cur.s += HOME
          cur.started = true
          break
        case 'var': {
          const v = this.paramValue(part, ctx)
          if (Array.isArray(v)) {
            // "$@" / "${arr[@]}"：每个元素一个字段
            if (part.q && (part.name === '@' || part.index === '@')) {
              v.forEach((item, i) => {
                if (i > 0) push()
                cur.s += item
                cur.started = true
              })
              if (!v.length && !cur.s) cur.started = false
            } else if (part.q) {
              cur.s += v.join(' ')
              cur.started = true
            } else if (split) addSplit(v.join(' '))
            else cur.s += v.join(' ')
          } else if (part.q) {
            cur.s += v
            cur.started = true
          } else if (split) addSplit(v)
          else {
            cur.s += v
            if (v) cur.started = true
          }
          break
        }
        case 'cmd':
        case 'arith': {
          let v: string
          if (part.t === 'cmd') v = this.cmdSubst(part.src, ctx)
          else {
            try {
              v = String(this.arith(part.src, ctx))
            } catch (e) {
              if (e instanceof ArithError) throw new ExpandError(`${part.src.trim()}: ${e.message}`)
              throw e
            }
          }
          if (part.q) {
            cur.s += v
            cur.started = true
          } else if (split) addSplit(v)
          else {
            cur.s += v
            if (v) cur.started = true
          }
          break
        }
      }
    }
    push()
    if (!glob) return fields.map((f) => f.s)
    return fields.flatMap((f) => (f.glob ? this.globExpand(f.s) : [f.s]))
  }

  /** 把词展开成「模式」正则源码：未加引号的部分按通配符解释，加引号的部分按字面（case / [[ == ]] 用） */
  patternSource(w: Word, ctx: Ctx): string {
    let src = ''
    for (const part of w.parts) {
      if (part.t === 'lit') src += part.q ? reEscape(part.v) : globSource(part.v, true)
      else if (part.t === 'tilde') src += reEscape(HOME)
      else {
        const v = this.expandWord({ parts: [part], raw: '', quoted: part.q }, ctx, false, false).join(' ')
        src += part.q ? reEscape(v) : globSource(v, true)
      }
    }
    return src
  }

  globExpand(pattern: string): string[] {
    const sh = this.sh
    const isAbs = pattern.startsWith('/')
    const segs = pattern.split('/').filter((s, i) => s !== '' || i === 0)
    let paths: string[] = [isAbs ? '/' : '']
    for (let i = isAbs ? 1 : 0; i < segs.length; i++) {
      const seg = segs[i]
      const next: string[] = []
      for (const base of paths) {
        if (!/[*?[]/.test(seg)) {
          next.push(base === '' ? seg : base === '/' ? '/' + seg : base + '/' + seg)
          continue
        }
        const dir = getNode(sh.root, sh.abs(base || '.'))
        if (!dir || dir.type !== 'dir') continue
        const re = globToRegex(seg)
        for (const c of sortedChildren(dir)) {
          if (c.name.startsWith('.') && !seg.startsWith('.')) continue
          if (re.test(c.name)) next.push(base === '' ? c.name : base === '/' ? '/' + c.name : base + '/' + c.name)
        }
      }
      paths = next
    }
    const existing = paths.filter((p) => getNode(sh.root, sh.abs(p)))
    return existing.length ? existing : [pattern]
  }

  private words(ws: Word[], ctx: Ctx): string[] {
    return ws.flatMap((w) => braceExpand(w).flatMap((x) => this.expandWord(x, ctx)))
  }

  /* ---------------- 子 shell ---------------- */
  subshell<T>(fn: () => T): T {
    const sh = this.sh
    const saved = {
      cwd: sh.cwd,
      oldpwd: sh.oldpwd,
      env: { ...sh.env },
      arrays: new Map([...this.arrays].map(([k, v]) => [k, [...v]])),
      functions: new Map(this.functions),
      frames: this.frames.map((f) => ({ ...f, args: [...f.args] })),
    }
    this.subshellDepth++
    try {
      return fn()
    } finally {
      this.subshellDepth--
      sh.cwd = saved.cwd
      sh.oldpwd = saved.oldpwd
      const q = sh.env['?']
      sh.env = saved.env
      sh.env['?'] = q
      this.arrays = saved.arrays
      this.functions = saved.functions
      this.frames = saved.frames
    }
  }

  /* ---------------- 执行入口 ---------------- */

  /** 解析并执行一段脚本文本 */
  runSource(src: string, ctx: Ctx, opts: { name?: string; args?: string[]; script?: boolean; source?: boolean } = {}): number {
    let ast: Node
    try {
      ast = parseScript(src)
    } catch (e) {
      if (e instanceof ParseError) {
        const where = opts.script || opts.source ? `${opts.name}: ` : '-bash: '
        ctx.err.w(`${where}${e.message}\n`)
        return 2
      }
      throw e
    }
    if (opts.args) this.frames.push({ args: opts.args, name: opts.name ?? this.frame.name })
    if (opts.script) this.scriptDepth++
    if (opts.source) this.sourceDepth++
    try {
      return this.exec(ast, ctx)
    } catch (e) {
      if (opts.script && e instanceof ExitSig) return e.code
      if (opts.source && e instanceof ReturnSig) return e.code
      throw e
    } finally {
      if (opts.args) this.frames.pop()
      if (opts.script) this.scriptDepth--
      if (opts.source) this.sourceDepth--
    }
  }

  private tick() {
    if (++this.steps > MAX_STEPS) throw new LimitError(`执行步数超过 ${MAX_STEPS} 步`)
  }

  exec(node: Node, ctx: Ctx): number {
    switch (node.k) {
      case 'list': {
        let s = 0
        for (const item of node.items) {
          s = this.exec(item, ctx)
          this.sh.env['?'] = String(s)
        }
        return s
      }
      case 'andor': {
        let s = this.exec(node.first, ctx)
        for (const r of node.rest) {
          this.sh.env['?'] = String(s)
          if ((r.op === '&&' && s === 0) || (r.op === '||' && s !== 0)) s = this.exec(r.node, ctx)
        }
        return s
      }
      case 'pipeline':
        return this.execPipeline(node, ctx)
      case 'simple':
        return this.execSimple(node, ctx)
      case 'func':
        this.functions.set(node.name, node.body)
        return 0
      default:
        return this.withRedirs(node.redirs, ctx, (c) => this.execCompound(node, c))
    }
  }

  private execPipeline(node: Extract<Node, { k: 'pipeline' }>, ctx: Ctx): number {
    let status = 0
    if (node.cmds.length === 1) status = this.exec(node.cmds[0], ctx)
    else {
      let inp = ctx.inp
      node.cmds.forEach((cmd, i) => {
        const last = i === node.cmds.length - 1
        let buf = ''
        const out: Sink = last ? ctx.out : { w: (s) => (buf += s), tty: false }
        // 管道中的每一段都在子 shell 中运行（和 bash 一样：管道里改的变量不会影响外面）
        status = this.subshell(() => this.exec(cmd, { out, err: ctx.err, inp }))
        if (!last) inp = new Reader(stripAnsi(buf))
      })
    }
    return node.bang ? (status === 0 ? 1 : 0) : status
  }

  private loopGuard(n: number) {
    if (n > MAX_LOOP) throw new LimitError(`循环超过 ${MAX_LOOP} 次`)
    this.tick()
  }

  /** 循环体：处理 break / continue */
  private loopBody(body: Node, ctx: Ctx): 'break' | 'continue' | number {
    try {
      return this.exec(body, ctx)
    } catch (e) {
      if (e instanceof BreakSig) {
        if (e.n > 1) throw new BreakSig(e.n - 1)
        return 'break'
      }
      if (e instanceof ContinueSig) {
        if (e.n > 1) throw new ContinueSig(e.n - 1)
        return 'continue'
      }
      throw e
    }
  }

  private execCompound(node: Node, ctx: Ctx): number {
    switch (node.k) {
      case 'group':
        if (node.subshell) {
          return this.subshell(() => {
            try {
              return this.exec(node.body, ctx)
            } catch (e) {
              if (e instanceof ExitSig) return e.code
              throw e
            }
          })
        }
        return this.exec(node.body, ctx)
      case 'if': {
        for (const b of node.branches) if (this.exec(b.cond, ctx) === 0) return this.exec(b.body, ctx)
        return node.else ? this.exec(node.else, ctx) : 0
      }
      case 'for': {
        const items = node.words ? this.words(node.words, ctx) : [...this.frame.args]
        let status = 0
        this.loopDepth++
        try {
          let n = 0
          for (const item of items) {
            this.loopGuard(++n)
            this.setVar(node.name, item)
            const r = this.loopBody(node.body, ctx)
            if (r === 'break') break
            if (typeof r === 'number') status = r
          }
        } finally {
          this.loopDepth--
        }
        return status
      }
      case 'cfor': {
        let status = 0
        this.loopDepth++
        try {
          if (node.init.trim()) this.arith(node.init, ctx)
          let n = 0
          while (!node.cond.trim() || this.arith(node.cond, ctx) !== 0) {
            this.loopGuard(++n)
            const r = this.loopBody(node.body, ctx)
            if (r === 'break') break
            if (typeof r === 'number') status = r
            if (node.step.trim()) this.arith(node.step, ctx)
          }
        } catch (e) {
          if (e instanceof ArithError) {
            ctx.err.w(`-bash: ((: ${e.message}\n`)
            return 1
          }
          throw e
        } finally {
          this.loopDepth--
        }
        return status
      }
      case 'while': {
        let status = 0
        this.loopDepth++
        try {
          let n = 0
          for (;;) {
            this.loopGuard(++n)
            const c = this.exec(node.cond, ctx)
            if (node.until ? c === 0 : c !== 0) break
            const r = this.loopBody(node.body, ctx)
            if (r === 'break') break
            if (typeof r === 'number') status = r
          }
        } finally {
          this.loopDepth--
        }
        return status
      }
      case 'case': {
        const v = this.expandWord(node.word, ctx, false, false).join(' ')
        for (const item of node.items)
          for (const p of item.patterns) if (new RegExp('^(?:' + this.patternSource(p, ctx) + ')$').test(v)) return this.exec(item.body, ctx)
        return 0
      }
      case 'arith':
        try {
          return this.arith(node.src, ctx) !== 0 ? 0 : 1
        } catch (e) {
          if (e instanceof ArithError) {
            ctx.err.w(`-bash: ((: ${node.src.trim()}: ${e.message}\n`)
            return 1
          }
          throw e
        }
      case 'dbracket':
        this.result.commands.push(['[[', ...node.words.map((w) => w.raw)])
        return this.evalDbracket(node.words, ctx)
    }
    return 0
  }

  /* ---------------- 重定向 ---------------- */

  private withRedirs(redirs: Redir[], ctx: Ctx, fn: (c: Ctx) => number): number {
    if (!redirs.length) return fn(ctx)
    const fds: [Reader, Sink, Sink] = [ctx.inp, ctx.out, ctx.err]
    const finals: (() => void)[] = []
    const sh = this.sh
    const fileSink = (path: string, append: boolean): Sink => {
      if (path === '/dev/null') return NULL_SINK
      if (path === '/dev/stdout') return fds[1]
      if (path === '/dev/stderr') return fds[2]
      sh.writeFile(path, '', append) // bash 会先创建 / 清空目标文件
      let buf = ''
      finals.push(() => {
        if (buf) sh.writeFile(path, stripAnsi(buf), true)
      })
      return { w: (s) => (buf += s), tty: false }
    }
    try {
      for (const r of redirs) {
        const target = r.target ? this.expandWord(r.target, ctx, false, false).join(' ') : ''
        switch (r.op) {
          case '>':
          case '>|':
          case '>>':
            if (r.fd === 1 || r.fd === 2) fds[r.fd] = fileSink(target, r.op === '>>')
            break
          case '&>':
          case '&>>':
            fds[1] = fds[2] = fileSink(target, r.op === '&>>')
            break
          case '<':
            fds[0] = new Reader(sh.readFile(target))
            break
          case '<<':
            fds[0] = new Reader(r.heredoc!.expand ? this.expandString(r.heredoc!.body, ctx) : r.heredoc!.body)
            break
          case '<<<':
            fds[0] = new Reader(target + '\n')
            break
          case '>&':
            if (target === '1' || target === '2') {
              if (r.fd === 1 || r.fd === 2) fds[r.fd] = fds[Number(target) as 1 | 2]
            } else if (target !== '-') fds[1] = fds[2] = fileSink(target, false)
            break
          case '<&':
            break
        }
      }
    } catch (e) {
      if (e instanceof FsError) {
        const t = redirs.map((r) => (r.target ? r.target.raw : '')).find(Boolean) ?? ''
        ctx.err.w(`-bash: ${this.expandWord(lexWordString(t), ctx, false, false).join(' ')}: ${e.message}\n`)
        return 1
      }
      if (e instanceof ExpandError) {
        ctx.err.w(`-bash: ${e.message}\n`)
        return 1
      }
      throw e
    }
    try {
      return fn({ inp: fds[0], out: fds[1], err: fds[2] })
    } finally {
      for (const f of finals) {
        try {
          f()
        } catch (e) {
          if (!(e instanceof FsError)) throw e
          ctx.err.w(`-bash: ${e.message}\n`)
        }
      }
    }
  }

  /* ---------------- 简单命令 ---------------- */

  private execSimple(node: Extract<Node, { k: 'simple' }>, ctx: Ctx): number {
    this.tick()
    this.substStatus = undefined
    let argv: string[]
    let assigns: { name: string; index?: string; value: string; array?: string[]; append: boolean }[]
    try {
      argv = this.words(node.words, ctx)
      assigns = node.assigns.map((a) => ({
        name: a.name,
        index: a.index,
        append: a.append,
        value: a.value ? this.expandWord(a.value, ctx, false, false).join('') : '',
        array: a.array ? this.words(a.array, ctx) : undefined,
      }))
    } catch (e) {
      if (e instanceof ExpandError) {
        ctx.err.w(`-bash: ${e.message}\n`)
        return 1
      }
      throw e
    }
    const applyAssign = (a: (typeof assigns)[number]) => {
      if (a.array) {
        this.arrays.set(a.name, a.append ? [...(this.arrays.get(a.name) ?? []), ...a.array] : a.array)
        delete this.sh.env[a.name]
      } else if (a.index !== undefined) {
        const arr = this.arrays.get(a.name) ?? (this.sh.env[a.name] !== undefined ? [this.sh.env[a.name]] : [])
        arr[this.arith(a.index, ctx)] = a.value
        this.arrays.set(a.name, arr)
      } else this.setVar(a.name, a.append ? (this.getVar(a.name) ?? '') + a.value : a.value)
    }

    if (!argv.length) {
      assigns.forEach(applyAssign)
      const st = this.substStatus ?? 0
      return this.withRedirs(node.redirs, ctx, () => st)
    }
    return this.withRedirs(node.redirs, ctx, (c) => {
      // VAR=x cmd：只对这一条命令生效
      const saved = assigns.map((a) => [a.name, this.sh.env[a.name]] as const)
      for (const a of assigns) this.sh.env[a.name] = a.value
      try {
        return this.dispatch(argv, c)
      } finally {
        for (const [k, v] of saved) {
          if (v === undefined) delete this.sh.env[k]
          else this.sh.env[k] = v
        }
      }
    })
  }

  /** 按名字执行：函数 → 内置命令 → 脚本路径 → 外部命令 */
  dispatch(argv: string[], ctx: Ctx, skipFunctions = false): number {
    let [name, ...args] = argv
    let sudo = false
    if (name === 'sudo') {
      while (args[0]?.startsWith('-')) args = args.slice(args[0] === '-u' ? 2 : 1)
      if (!args.length) {
        ctx.err.w('usage: sudo command\n')
        return 1
      }
      ;[name, ...args] = args
      sudo = true
    }
    if (name === 'll') {
      name = 'ls'
      args = ['-l', ...args]
    } else if (name === 'la') {
      name = 'ls'
      args = ['-A', ...args]
    }
    const res = this.result
    res.commands.push([name, ...args])
    if (sudo) res.sudo.push(name)

    if (!skipFunctions && this.functions.has(name)) return this.callFunction(name, args, ctx)
    const b = BUILTINS[name]
    if (b) {
      const was = this.sh.sudo
      this.sh.sudo = sudo || was
      try {
        return b(this, args, ctx, name)
      } finally {
        this.sh.sudo = was
      }
    }
    if (name.includes('/')) return this.runScriptFile(name, args, ctx, { needExec: true, sudo })
    if (name === 'bash' || name === 'sh') {
      if (args[0] === '-c') return this.runSource(args[1] ?? '', ctx, { name: args[2] ?? name, args: args.slice(3), script: true })
      const file = args.find((a) => !a.startsWith('-'))
      if (file) return this.runScriptFile(file, args.slice(args.indexOf(file) + 1), ctx, { needExec: false, sudo })
      ctx.err.w(HINT('练习环境不支持进入交互式子 shell；可以用 bash 脚本.sh 运行脚本，或 bash -c "命令"'))
      return 0
    }
    return this.external(name, args, ctx, sudo)
  }

  private external(name: string, args: string[], ctx: Ctx, sudo: boolean): number {
    const sh = this.sh
    const res = this.result
    const def = commands[name]
    if (!def) {
      let msg = `${name}: command not found\n`
      if (/^(fi|done|then|do|esac|elif|else)$/.test(name)) msg += HINT(`${CMD(name)} 是语法关键字，要和 if / for / while / case 配对使用`)
      else {
        const guess = closest(name, [...Object.keys(commands), ...Object.keys(BUILTINS)])
        if (guess) msg += HINT(`你是不是想输入 ${CMD(guess)} ?`)
      }
      ctx.err.w(msg)
      return 127
    }
    let errBuf = ''
    // 标准输入按需读取：只有命令真正读 stdin 时才消费（否则 while read 循环里的 echo 会把剩余输入吃光）
    let stdinCache: string | null | undefined
    const io: IO = {
      get stdin() {
        if (stdinCache === undefined) stdinCache = ctx.inp.rest()
        return stdinCache
      },
      tty: ctx.out.tty,
      out: (s) => ctx.out.w(s),
      err: (s) => {
        errBuf += s
        ctx.err.w(s)
      },
    }
    let code: number
    try {
      sh.sudo = sudo
      // 只有 --help 一个参数时显示帮助；echo 会原样输出 --help
      let status: number | 'help'
      if (args.length === 1 && args[0] === '--help' && def.name !== 'echo') status = 'help'
      else {
        try {
          status = def.run(sh, args, io)
        } catch (e) {
          if (!(e instanceof HelpRequested)) throw e
          status = 'help'
        }
      }
      if (status === 'help') {
        commandHelp(def, io)
        // 查帮助不算「执行了这个命令」
        res.commands[res.commands.length - 1] = ['man', name]
        if (sudo) res.sudo.pop()
        code = 0
      } else code = status
    } catch (e) {
      if (e instanceof LimitError || e instanceof ExitSig) throw e
      if (e instanceof FsError) {
        io.err(`${name}: ${e.message}\n`)
        code = 1
      } else {
        console.error(e)
        io.err(`${name}: 内部错误：${(e as Error).message}\n`)
        code = 1
      }
    } finally {
      sh.sudo = false
    }
    if (code !== 0 && !sudo && /Permission denied|Operation not permitted/.test(errBuf)) ctx.err.w(HINT(`权限不足：需要管理员权限时，在命令前加 ${CMD('sudo')}`))
    return code
  }

  callFunction(name: string, args: string[], ctx: Ctx): number {
    const body = this.functions.get(name)!
    if (this.funcDepth > 100) throw new LimitError('函数递归层数过深')
    const frame: Frame = { args, name: this.frame.name, locals: new Map() }
    this.frames.push(frame)
    this.funcDepth++
    try {
      return this.exec(body, ctx)
    } catch (e) {
      if (e instanceof ReturnSig) return e.code
      throw e
    } finally {
      this.funcDepth--
      this.frames.pop()
      for (const [k, v] of frame.locals!) {
        if (v === undefined) delete this.sh.env[k]
        else this.sh.env[k] = v
      }
    }
  }

  canExec(n: FSNode): boolean {
    if (this.sh.sudo) return !!(n.mode & 0o111)
    return n.owner === USER ? !!(n.mode & 0o100) : !!(n.mode & 0o001)
  }

  runScriptFile(path: string, args: string[], ctx: Ctx, opts: { needExec: boolean; sudo?: boolean; source?: boolean }): number {
    const sh = this.sh
    const n = sh.get(path)
    const who = opts.needExec ? '-bash' : 'bash'
    if (!n) {
      ctx.err.w(`${who}: ${path}: No such file or directory\n`)
      return 127
    }
    if (n.type === 'dir') {
      ctx.err.w(`${who}: ${path}: Is a directory\n`)
      return 126
    }
    const was = sh.sudo
    sh.sudo = !!opts.sudo || was
    try {
      if (opts.needExec && !this.canExec(n)) {
        ctx.err.w(`-bash: ${path}: Permission denied\n`)
        ctx.err.w(HINT(`脚本没有执行权限：先 ${CMD('chmod +x ' + path)} ，或者用 ${CMD('bash ' + path)} 运行`))
        return 126
      }
      let content: string
      try {
        content = sh.readFile(path)
      } catch (e) {
        ctx.err.w(`${who}: ${path}: ${(e as Error).message}\n`)
        return 126
      }
      if (/^(\x7fELF|ELF|MZ)/.test(content)) {
        ctx.err.w(HINT(`${path} 是二进制程序，练习环境无法运行它（可以用 file / strings 分析它）`))
        return 0
      }
      if (opts.source) return this.runSource(content, ctx, { name: path, source: true, args: args.length ? args : undefined })
      return this.subshell(() => this.runSource(content, ctx, { name: path, args, script: true }))
    } finally {
      sh.sudo = was
    }
  }

  /* ---------------- test / [ / [[ ---------------- */

  private fileTest(op: string, f: string): boolean {
    const n = this.sh.get(f)
    switch (op) {
      case '-e':
      case '-a':
        return !!n
      case '-f':
        return n?.type === 'file'
      case '-d':
        return n?.type === 'dir'
      case '-s':
        return !!n && n.type === 'file' && sizeOf(n) > 0
      case '-r':
        return !!n && this.sh.canRead(n)
      case '-w':
        return !!n && this.sh.canWrite(n)
      case '-x':
        return !!n && this.canExec(n)
      case '-u':
        return !!n && !!(n.mode & 0o4000)
      case '-g':
        return !!n && !!(n.mode & 0o2000)
      case '-k':
        return !!n && !!(n.mode & 0o1000)
      case '-O':
        return !!n && n.owner === USER
      case '-L':
      case '-h':
      case '-b':
      case '-c':
      case '-p':
      case '-S':
        return false
    }
    return false
  }

  /** test 表达式求值：返回 0 真 / 1 假 / 2 错误 */
  evalTest(args: string[], ctx: Ctx, cmd: string): number {
    const UNARY = new Set(['-e', '-a', '-f', '-d', '-s', '-r', '-w', '-x', '-u', '-g', '-k', '-O', '-L', '-h', '-b', '-c', '-p', '-S', '-z', '-n'])
    const BINARY = new Set(['=', '==', '!=', '<', '>', '-eq', '-ne', '-lt', '-le', '-gt', '-ge', '-nt', '-ot'])
    let i = 0
    class TErr extends Error {}
    const int = (s: string) => {
      if (!/^\s*-?\d+\s*$/.test(s)) throw new TErr(`${s}: integer expression expected`)
      return parseInt(s, 10)
    }
    const binary = (a: string, op: string, b: string): boolean => {
      switch (op) {
        case '=':
        case '==':
          return a === b
        case '!=':
          return a !== b
        case '<':
          return a < b
        case '>':
          return a > b
        case '-eq':
          return int(a) === int(b)
        case '-ne':
          return int(a) !== int(b)
        case '-lt':
          return int(a) < int(b)
        case '-le':
          return int(a) <= int(b)
        case '-gt':
          return int(a) > int(b)
        case '-ge':
          return int(a) >= int(b)
        case '-nt':
        case '-ot': {
          const na = this.sh.get(a)
          const nb = this.sh.get(b)
          if (!na || !nb) return op === '-nt' ? !!na : !!nb
          return op === '-nt' ? na.mtime > nb.mtime : na.mtime < nb.mtime
        }
      }
      return false
    }
    const primary = (): boolean => {
      const a = args[i]
      if (a === undefined) throw new TErr('argument expected')
      if (a === '(' ) {
        i++
        const v = or()
        if (args[i] !== ')') throw new TErr("`)' expected")
        i++
        return v
      }
      if (i + 2 < args.length + 0 && BINARY.has(args[i + 1]) && i + 2 <= args.length - 1) {
        const r = binary(a, args[i + 1], args[i + 2])
        i += 3
        return r
      }
      if (UNARY.has(a) && i + 1 < args.length) {
        const v = args[i + 1]
        i += 2
        if (a === '-z') return v === ''
        if (a === '-n') return v !== ''
        return this.fileTest(a, v)
      }
      i++
      return a !== ''
    }
    const not = (): boolean => {
      if (args[i] === '!' && i + 1 < args.length) {
        i++
        return !not()
      }
      return primary()
    }
    const and = (): boolean => {
      let v = not()
      while (args[i] === '-a') {
        i++
        const r = not()
        v = v && r
      }
      return v
    }
    const or = (): boolean => {
      let v = and()
      while (args[i] === '-o') {
        i++
        const r = and()
        v = v || r
      }
      return v
    }
    try {
      if (!args.length) return 1
      const v = or()
      if (i < args.length) throw new TErr(`${args[i]}: unexpected operator`)
      return v ? 0 : 1
    } catch (e) {
      if (e instanceof TErr) {
        ctx.err.w(`-bash: ${cmd}: ${e.message}\n`)
        return 2
      }
      throw e
    }
  }

  /** [[ ... ]]：不分词、不展开通配符；== / != 右边是模式，=~ 是正则 */
  evalDbracket(words: Word[], ctx: Ctx): number {
    const toks = words.map((w) => ({ w, op: !w.quoted ? w.raw : null }))
    let i = 0
    const val = (k: number) => this.expandWord(toks[k].w, ctx, false, false).join(' ')
    const UNARY = new Set(['-e', '-a', '-f', '-d', '-s', '-r', '-w', '-x', '-u', '-g', '-k', '-O', '-L', '-h', '-z', '-n'])
    class DErr extends Error {}
    const primary = (): boolean => {
      const t = toks[i]
      if (!t) throw new DErr('unexpected end of [[ expression')
      if (t.op === '(') {
        i++
        const v = or()
        if (toks[i]?.op !== ')') throw new DErr("`)' expected")
        i++
        return v
      }
      const nop = toks[i + 1]?.op
      if (nop && ['==', '=', '!=', '=~', '<', '>', '-eq', '-ne', '-lt', '-le', '-gt', '-ge', '-nt', '-ot'].includes(nop) && toks[i + 2]) {
        const a = val(i)
        const rt = toks[i + 2]
        i += 3
        if (nop === '==' || nop === '=' || nop === '!=') {
          const ok = new RegExp('^(?:' + this.patternSource(rt.w, ctx) + ')$').test(a)
          return nop === '!=' ? !ok : ok
        }
        const b = this.expandWord(rt.w, ctx, false, false).join(' ')
        if (nop === '=~') {
          let re: RegExp
          try {
            re = new RegExp(b)
          } catch {
            throw new DErr(`invalid regular expression: ${b}`)
          }
          const m = re.exec(a)
          this.arrays.set('BASH_REMATCH', m ? [...m].map((x) => x ?? '') : [])
          return !!m
        }
        if (nop === '<') return a < b
        if (nop === '>') return a > b
        const r = this.evalTest([a, nop, b], ctx, '[[')
        if (r === 2) throw new DErr('integer expression expected')
        return r === 0
      }
      if (t.op && UNARY.has(t.op) && toks[i + 1]) {
        const v = val(i + 1)
        i += 2
        if (t.op === '-z') return v === ''
        if (t.op === '-n') return v !== ''
        return this.fileTest(t.op, v)
      }
      const v = val(i)
      i++
      return v !== ''
    }
    const not = (): boolean => {
      if (toks[i]?.op === '!') {
        i++
        return !not()
      }
      return primary()
    }
    const and = (): boolean => {
      let v = not()
      while (toks[i]?.op === '&&') {
        i++
        const r = not()
        v = v && r
      }
      return v
    }
    const or = (): boolean => {
      let v = and()
      while (toks[i]?.op === '||') {
        i++
        const r = and()
        v = v || r
      }
      return v
    }
    try {
      const v = or()
      if (i < toks.length) throw new DErr(`syntax error in conditional expression: unexpected token \`${toks[i].w.raw}'`)
      return v ? 0 : 1
    } catch (e) {
      if (e instanceof DErr) {
        ctx.err.w(`-bash: ${e.message}\n`)
        return 2
      }
      throw e
    }
  }

  /* ---------------- 辅助：给内置命令用 ---------------- */
  signal(kind: 'break' | 'continue', n: number): never {
    throw kind === 'break' ? new BreakSig(n) : new ContinueSig(n)
  }
  ret(code: number): never {
    throw new ReturnSig(code)
  }
  exit(code: number): never {
    throw new ExitSig(code)
  }
}

/* ============================== 花括号展开 ============================== */

/** 在字符串里找第一个合法的 {a,b} / {1..5} 组：返回位置与展开项 */
function findBrace(v: string): { start: number; end: number; items: string[] } | null {
  for (let i = 0; i < v.length; i++) {
    if (v[i] !== '{' || (i > 0 && v[i - 1] === '$')) continue
    let depth = 0
    const commas: number[] = []
    let j = i
    for (; j < v.length; j++) {
      if (v[j] === '{') depth++
      else if (v[j] === '}') {
        depth--
        if (depth === 0) break
      } else if (v[j] === ',' && depth === 1) commas.push(j)
    }
    if (j >= v.length) return null
    const inner = v.slice(i + 1, j)
    if (commas.length) {
      const items: string[] = []
      let last = i + 1
      for (const c of commas) {
        items.push(v.slice(last, c))
        last = c + 1
      }
      items.push(v.slice(last, j))
      return { start: i, end: j + 1, items }
    }
    const seq = /^(-?\d+|[A-Za-z])\.\.(-?\d+|[A-Za-z])(?:\.\.(-?\d+))?$/.exec(inner)
    if (seq) {
      const [, a, b, stepS] = seq
      const step = Math.abs(Number(stepS ?? 1)) || 1
      const items: string[] = []
      if (/\d/.test(a) && /\d/.test(b)) {
        const x = Number(a)
        const y = Number(b)
        const width = /^-?0\d/.test(a) || /^-?0\d/.test(b) ? Math.max(a.length, b.length) : 0
        for (let k = x; x <= y ? k <= y : k >= y; k += x <= y ? step : -step) {
          items.push(width ? String(Math.abs(k)).padStart(width - (k < 0 ? 1 : 0), '0').replace(/^/, k < 0 ? '-' : '') : String(k))
          if (items.length > 10000) break
        }
      } else if (!/\d/.test(a) && !/\d/.test(b)) {
        const x = a.charCodeAt(0)
        const y = b.charCodeAt(0)
        for (let k = x; x <= y ? k <= y : k >= y; k += x <= y ? step : -step) items.push(String.fromCharCode(k))
      } else continue
      return { start: i, end: j + 1, items }
    }
  }
  return null
}

/** bash 花括号展开：mkdir -p app/{src,test}、cp a.conf{,.bak}、{1..10}、{01..12}、{a..e} */
export function braceExpand(w: Word, depth = 0): Word[] {
  if (depth > 20) return [w]
  for (let pi = 0; pi < w.parts.length; pi++) {
    const p = w.parts[pi]
    if (p.t !== 'lit' || p.q) continue
    const m = findBrace(p.v)
    if (!m) continue
    const res: Word[] = []
    for (const item of m.items) {
      const np: WordPart = { t: 'lit', q: false, v: p.v.slice(0, m.start) + item + p.v.slice(m.end) }
      res.push(...braceExpand({ ...w, parts: [...w.parts.slice(0, pi), np, ...w.parts.slice(pi + 1)] }, depth + 1))
      if (res.length > 10000) break
    }
    return res
  }
  return [w]
}

/* ============================== printf ============================== */

function unescape(s: string): string {
  return s.replace(/\\(0[0-7]{0,3}|x[0-9a-fA-F]{1,2}|.)/g, (_m, c: string) => {
    if (c[0] === '0') return String.fromCharCode(parseInt(c || '0', 8))
    if (c[0] === 'x') return String.fromCharCode(parseInt(c.slice(1), 16))
    return ({ n: '\n', t: '\t', r: '\r', '\\': '\\', a: '\x07', b: '\b', e: '\x1b', f: '\f', v: '\v', '"': '"' } as Record<string, string>)[c] ?? '\\' + c
  })
}

export function formatPrintf(format: string, args: string[], err: (s: string) => void): string {
  const fmt = unescape(format)
  let out = ''
  let ai = 0
  const conv = /%([-+ 0#]*)(\d+|\*)?(?:\.(\d+|\*))?([sdiouxXfeEgGcb%])/g
  const hasConv = /%[-+ 0#]*(\d+|\*)?(\.(\d+|\*))?[sdiouxXfeEgGcb]/.test(fmt)
  do {
    out += fmt.replace(conv, (_m, flags: string, w: string | undefined, prec: string | undefined, c: string) => {
      if (c === '%') return '%'
      if (w === '*') w = args[ai++] ?? '0'
      if (prec === '*') prec = args[ai++] ?? '0'
      const a = args[ai++]
      let s: string
      const num = (x: string | undefined) => {
        if (x === undefined || x === '') return 0
        if (/^'./.test(x) || /^"./.test(x)) return x.charCodeAt(1)
        const v = Number(x)
        if (Number.isNaN(v)) {
          err(`printf: ${x}: invalid number\n`)
          return 0
        }
        return v
      }
      switch (c) {
        case 'd':
        case 'i':
          s = String(Math.trunc(num(a)))
          if (flags.includes('+') && !s.startsWith('-')) s = '+' + s
          break
        case 'u':
          s = String(Math.abs(Math.trunc(num(a))))
          break
        case 'o':
          s = Math.trunc(num(a)).toString(8)
          break
        case 'x':
          s = Math.trunc(num(a)).toString(16)
          break
        case 'X':
          s = Math.trunc(num(a)).toString(16).toUpperCase()
          break
        case 'f':
          s = num(a).toFixed(prec !== undefined ? Number(prec) : 6)
          break
        case 'e':
        case 'E':
          s = num(a).toExponential(prec !== undefined ? Number(prec) : 6)
          if (c === 'E') s = s.toUpperCase()
          break
        case 'g':
        case 'G':
          s = String(+num(a).toPrecision(prec !== undefined ? Number(prec) || 1 : 6))
          break
        case 'c':
          s = (a ?? '').charAt(0)
          break
        case 'b':
          s = unescape(a ?? '')
          break
        default:
          s = a ?? ''
          if (prec !== undefined) s = s.slice(0, Number(prec))
      }
      const width = w ? Number(w) : 0
      if (s.length < width) s = flags.includes('-') ? s.padEnd(width) : s.padStart(width, flags.includes('0') && c !== 's' ? '0' : ' ')
      return s
    })
  } while (hasConv && ai < args.length)
  return out
}

/* ============================== 内置命令 ============================== */

const exitStatus = (it: Interp) => Number(it.sh.env['?'] ?? 0)

const BUILTINS: Record<string, Builtin> = {
  ':': () => 0,
  true: () => 0,
  false: () => 1,
  exit: (it, args, ctx) => {
    const code = args[0] !== undefined ? Number(args[0]) & 255 : exitStatus(it)
    if (it.scriptDepth > 0 || it.subshellDepth > 0 || it.funcDepth > 0) return it.exit(code)
    ctx.out.w(`\x1b[38;2;148;163;184mlogout —— 开个玩笑，这里退不出去 😄 继续练习吧\x1b[0m\n`)
    return 0
  },
  break: (it, args, ctx, name) => {
    if (!it.loopDepth) {
      ctx.err.w(`-bash: ${name}: only meaningful in a \`for', \`while', or \`until' loop\n`)
      return 0
    }
    return it.signal(name as 'break' | 'continue', Math.max(1, Number(args[0] ?? 1) || 1))
  },
  continue: (it, args, ctx, name) => BUILTINS.break(it, args, ctx, name),
  return: (it, args, ctx) => {
    if (!it.funcDepth && !it.sourceDepth) {
      ctx.err.w("-bash: return: can only `return' from a function or sourced script\n")
      return 1
    }
    return it.ret(args[0] !== undefined ? Number(args[0]) & 255 : exitStatus(it))
  },
  read: (it, args, ctx) => {
    let raw = false
    let arrName: string | null = null
    const names: string[] = []
    for (let i = 0; i < args.length; i++) {
      const a = args[i]
      if (a === '-r') raw = true
      else if (a === '-p' || a === '-t' || a === '-n' || a === '-d' || a === '-u') i++
      else if (a === '-a') arrName = args[++i]
      else if (a === '-s' || a === '-e') continue
      else names.push(a)
    }
    if (ctx.inp.buf === null) {
      ctx.err.w(HINT(`练习环境中 read 不能等待键盘输入，请用管道或重定向提供输入，例如 ${CMD('echo hello | { read x; echo $x; }')}`))
      return 1
    }
    let line = ctx.inp.readLine()
    if (line === null) {
      for (const n of names.length ? names : ['REPLY']) it.setVar(n, '')
      return 1
    }
    if (!raw) line = line.replace(/\\(.)/g, '$1')
    if (arrName) {
      it.arrays.set(arrName, line.trim().split(/[ \t]+/).filter(Boolean))
      return 0
    }
    const vars = names.length ? names : ['REPLY']
    if (!names.length) {
      it.setVar('REPLY', line)
      return 0
    }
    let rest = line.replace(/^[ \t]+/, '')
    vars.forEach((n, k) => {
      if (k === vars.length - 1) it.setVar(n, rest.replace(/[ \t]+$/, ''))
      else {
        const m = /^(\S*)[ \t]*/.exec(rest)!
        it.setVar(n, m[1])
        rest = rest.slice(m[0].length)
      }
    })
    return 0
  },
  shift: (it, args, ctx) => {
    const n = args[0] !== undefined ? Number(args[0]) : 1
    if (n > it.frame.args.length) {
      ctx.err.w('-bash: shift: shift count out of range\n')
      return 1
    }
    it.frame.args = it.frame.args.slice(n)
    return 0
  },
  set: (it, args, ctx) => {
    const i = args.indexOf('--')
    if (i >= 0) {
      it.frame.args = args.slice(i + 1)
      return 0
    }
    if (!args.length) {
      ctx.out.w(Object.entries(it.sh.env).filter(([k]) => k !== '?').sort().map(([k, v]) => `${k}=${v}`).join('\n') + '\n')
      return 0
    }
    if (args.every((a) => /^[-+][euxvo]+$/.test(a) || a === 'pipefail' || a === 'errexit' || a === 'nounset')) return 0
    it.frame.args = args
    return 0
  },
  unset: (it, args) => {
    const fn = args.includes('-f')
    for (const a of args.filter((x) => !x.startsWith('-'))) {
      if (fn) it.functions.delete(a)
      else {
        it.unsetVar(a)
        if (!args.includes('-v')) it.functions.delete(a)
      }
    }
    return 0
  },
  local: (it, args, ctx) => {
    const f = it.frame
    if (!it.funcDepth || !f.locals) {
      ctx.err.w('-bash: local: can only be used in a function\n')
      return 1
    }
    for (const a of args.filter((x) => !x.startsWith('-'))) {
      const m = /^([A-Za-z_]\w*)(?:=(.*))?$/s.exec(a)
      if (!m) continue
      if (!f.locals.has(m[1])) f.locals.set(m[1], it.sh.env[m[1]])
      it.sh.env[m[1]] = m[2] ?? ''
    }
    return 0
  },
  declare: (it, args) => {
    const isArr = args.includes('-a')
    for (const a of args.filter((x) => !x.startsWith('-'))) {
      const m = /^([A-Za-z_]\w*)(?:=(.*))?$/s.exec(a)
      if (!m) continue
      if (isArr && !it.arrays.has(m[1])) it.arrays.set(m[1], [])
      else if (m[2] !== undefined) it.setVar(m[1], m[2])
      else if (it.getVar(m[1]) === undefined) it.setVar(m[1], '')
    }
    return 0
  },
  export: (it, args, ctx) => {
    for (const a of args.filter((x) => x !== '-n')) {
      const m = /^([A-Za-z_]\w*)(?:=(.*))?$/s.exec(a)
      if (!m) {
        ctx.err.w(`-bash: export: \`${a}': not a valid identifier\n`)
        return 1
      }
      if (m[2] !== undefined) it.setVar(m[1], m[2])
      else if (it.getVar(m[1]) === undefined) it.setVar(m[1], '')
    }
    if (!args.length) ctx.out.w(Object.entries(it.sh.env).filter(([k]) => k !== '?').map(([k, v]) => `declare -x ${k}="${v}"`).join('\n') + '\n')
    return 0
  },
  let: (it, args, ctx) => {
    let v = 0
    try {
      for (const a of args) v = evalArith(a, { get: (n) => it.getVar(n) ?? '', set: (n, x) => it.setVar(n, x) })
    } catch (e) {
      if (e instanceof ArithError) {
        ctx.err.w(`-bash: let: ${e.message}\n`)
        return 1
      }
      throw e
    }
    return v !== 0 ? 0 : 1
  },
  eval: (it, args, ctx) => it.runSource(args.join(' '), ctx),
  source: (it, args, ctx, name) => {
    if (!args.length) {
      ctx.err.w(`-bash: ${name}: filename argument required\n`)
      return 2
    }
    return it.runScriptFile(args[0], args.slice(1), ctx, { needExec: false, source: true })
  },
  '.': (it, args, ctx) => BUILTINS.source(it, args, ctx, '.'),
  test: (it, args, ctx) => it.evalTest(args, ctx, 'test'),
  '[': (it, args, ctx) => {
    if (args[args.length - 1] !== ']') {
      ctx.err.w("-bash: [: missing `]'\n")
      ctx.err.w(HINT(`${CMD('[')} 后面和 ${CMD(']')} 前面都要有空格，例如 ${CMD('[ -f file ]')}`))
      return 2
    }
    return it.evalTest(args.slice(0, -1), ctx, '[')
  },
  printf: (it, args, ctx) => {
    let target: string | null = null
    if (args[0] === '-v') {
      target = args[1]
      args = args.slice(2)
    }
    if (!args.length) {
      ctx.err.w('printf: usage: printf [-v var] format [arguments]\n')
      return 2
    }
    let bad = false
    const s = formatPrintf(args[0], args.slice(1), (m) => {
      bad = true
      ctx.err.w(m)
    })
    if (target) it.setVar(target, s)
    else ctx.out.w(s)
    return bad ? 1 : 0
  },
  type: (it, args, ctx) => {
    let code = 0
    for (const a of args.filter((x) => !x.startsWith('-'))) {
      if (it.functions.has(a)) ctx.out.w(`${a} is a function\n`)
      else if (BUILTINS[a]) ctx.out.w(`${a} is a shell builtin\n`)
      else if (['if', 'then', 'else', 'elif', 'fi', 'for', 'while', 'until', 'do', 'done', 'case', 'esac', 'in', 'function'].includes(a)) ctx.out.w(`${a} is a shell keyword\n`)
      else if (commands[a]) ctx.out.w(`${a} is /usr/bin/${a}\n`)
      else {
        ctx.err.w(`-bash: type: ${a}: not found\n`)
        code = 1
      }
    }
    return code
  },
  command: (it, args, ctx) => {
    if (args[0] === '-v' || args[0] === '-V') {
      let code = 0
      for (const a of args.slice(1)) {
        if (BUILTINS[a] || it.functions.has(a)) ctx.out.w(a + '\n')
        else if (commands[a]) ctx.out.w(`/usr/bin/${a}\n`)
        else code = 1
      }
      return code
    }
    if (!args.length) return 0
    it.result.commands.pop()
    return it.dispatch(args, ctx, true)
  },
  trap: () => 0,
  wait: () => 0,
  umask: (_it, args, ctx) => {
    if (!args.length) ctx.out.w('0002\n')
    return 0
  },
  shopt: () => 0,
  ulimit: (_it, _a, ctx) => {
    ctx.out.w('unlimited\n')
    return 0
  },
  getopts: () => 1,
  alias: (_it, args, ctx) => {
    if (!args.length) ctx.out.w("alias ll='ls -l'\nalias la='ls -A'\n")
    return 0
  },
}
export const builtinNames = Object.keys(BUILTINS)
