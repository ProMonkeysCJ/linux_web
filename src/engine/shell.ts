import {
  DirNode, FSNode, FileNode, FsError, HOME, HOST, USER,
  getNode, lookup, putNode, removeNode, replaceNode, resolvePath, dirname, basename, mkFile, mkDir, prettyPath,
} from './fs'
import { parseScript, ParseError, isIncomplete } from './parser'
import { Interp, Reader, ExitSig, LimitError, MAX_LOOP, MAX_STEPS, type Ctx } from './interp'
import { commands } from './commands'
import { commandHelp, HelpRequested } from './commands/util'
import { stripAnsi } from '../lib/text'
export { stripAnsi }

export interface IO {
  stdin: string | null
  /** 输出是否直接到终端（决定是否带颜色） */
  tty: boolean
  out: (s: string) => void
  err: (s: string) => void
}

export interface CommandDef {
  name: string
  summary: string
  usage: string
  run: (sh: Shell, args: string[], io: IO) => number
}

export interface RunResult {
  output: string // 带 ANSI 的终端输出，\n 换行
  clear: boolean
  /** 本行执行过的命令名，用于判题 */
  commands: string[][]
  /** 本行写到终端的纯文本 stdout（判题用） */
  stdout: string
  exitCode: number
  /** 被 cat / less 查看过的文件（右侧预览用） */
  viewed: string | null
  special: 'next' | 'vim' | 'check' | null
  /** 以 sudo 执行过的命令名 */
  sudo: string[]
  /** 通过什么方式输入的（判题用）：Ctrl+R 搜索历史、!! 历史展开 */
  via?: 'ctrl-r' | 'history'
  /** special === 'vim' 时：要打开的文件（绝对路径）及其当前内容（新文件为 null） */
  vim?: { path: string; content: string | null }
}

/** 模拟的系统状态（进程 / 服务 / 登录记录），命令可以读写 */
export interface SysState {
  procs: { pid: number; user: string; cmd: string; cpu: number; mem: number; ports: number[]; service?: string; start: string }[]
  services: { name: string; active: boolean; enabled: boolean; description: string }[]
  logins: { user: string; from: string; time: string; tty: string }[]
  diskUsedPct?: number
}

export class Shell {
  root: DirNode
  cwd: string
  oldpwd: string
  env: Record<string, string>
  history: string[] = []
  viewed: string | null = null
  sys: SysState = { procs: [], services: [], logins: [] }
  /** 由命令设置：请求终端进入 vim */
  vimRequest: { path: string; content: string | null } | null = null
  private clearFlag = false
  /** 脚本解释器（变量、函数、数组等状态都在里面） */
  interp: Interp

  constructor(root: DirNode, cwd = HOME) {
    this.interp = new Interp(this)
    this.root = root
    this.cwd = cwd
    this.oldpwd = cwd
    this.env = { HOME, USER, HOSTNAME: HOST, PWD: cwd, SHELL: '/bin/bash', PATH: '/usr/local/bin:/usr/bin:/bin', '?': '0' }
  }

  /* ---------- 供命令使用的文件系统 API（统一抛 FsError） ---------- */
  abs(p: string) {
    return resolvePath(this.cwd, p)
  }
  get(p: string): FSNode | null {
    return getNode(this.root, this.abs(p))
  }
  stat(p: string): FSNode {
    return lookup(this.root, this.abs(p))
  }
  /** 当前命令是否以 sudo 执行 */
  sudo = false
  canRead(n: FSNode) {
    if (this.sudo) return true
    return n.owner === USER ? !!(n.mode & 0o400) : !!(n.mode & 0o004)
  }
  canWrite(n: FSNode) {
    if (this.sudo) return true
    return n.owner === USER ? !!(n.mode & 0o200) : !!(n.mode & 0o002)
  }
  private assertDirWritable(abs: string) {
    const parent = getNode(this.root, dirname(abs))
    if (!parent) throw new FsError('No such file or directory')
    if (parent.type !== 'dir') throw new FsError('Not a directory')
    if (!this.canWrite(parent)) throw new FsError('Permission denied')
  }
  readFile(p: string): string {
    const n = this.stat(p)
    if (n.type === 'dir') throw new FsError('Is a directory')
    if (!this.canRead(n)) throw new FsError('Permission denied')
    return n.content
  }
  writeFile(p: string, content: string, append = false) {
    const abs = this.abs(p)
    const existing = getNode(this.root, abs)
    if (existing) {
      if (existing.type === 'dir') throw new FsError('Is a directory')
      if (existing.attrs?.includes('i')) throw new FsError('Operation not permitted')
      if (!this.canWrite(existing)) throw new FsError('Permission denied')
      this.root = replaceNode(this.root, abs, (n) => {
        const f = n as FileNode
        const next: FileNode = { ...f, content: append ? f.content + content : content, mtime: Date.now() }
        if (!append || content) delete next.size
        if (append && !content) return f.size !== undefined ? f : next
        return next
      })
    } else {
      this.assertDirWritable(abs)
      this.root = putNode(this.root, dirname(abs), mkFile(basename(abs), content, 0o644, this.sudo ? 'root' : USER))
    }
  }
  mkdir(p: string) {
    const abs = this.abs(p)
    if (getNode(this.root, abs)) throw new FsError('File exists')
    this.assertDirWritable(abs)
    this.root = putNode(this.root, dirname(abs), mkDir(basename(abs), {}, 0o755, this.sudo ? 'root' : USER))
  }
  put(parentAbs: string, node: FSNode) {
    const parent = getNode(this.root, parentAbs)
    if (parent && !this.canWrite(parent)) throw new FsError('Permission denied')
    this.root = putNode(this.root, parentAbs, node)
  }
  remove(p: string) {
    const abs = this.abs(p)
    this.assertDirWritable(abs)
    const n = getNode(this.root, abs)
    if (n?.attrs?.includes('i')) throw new FsError('Operation not permitted')
    this.root = removeNode(this.root, abs)
  }
  /** 修改节点元数据/内容：只有所有者或 root 可以 */
  update(p: string, fn: (n: FSNode) => FSNode, opts: { meta?: boolean } = {}) {
    const abs = this.abs(p)
    const n = getNode(this.root, abs)
    if (n && !this.sudo) {
      if (opts.meta && n.owner !== USER) throw new FsError('Operation not permitted')
      if (!opts.meta && !this.canWrite(n)) throw new FsError('Permission denied')
    }
    this.root = replaceNode(this.root, abs, fn)
  }
  chdir(p: string) {
    const abs = this.abs(p)
    const n = lookup(this.root, abs)
    if (n.type !== 'dir') throw new FsError('Not a directory')
    this.oldpwd = this.cwd
    this.cwd = abs
    this.env.PWD = abs
    this.env.OLDPWD = this.oldpwd
  }
  /** 显示给用户的路径：参数原样，或相对 cwd */
  display(p: string) {
    return p
  }
  requestClear() {
    this.clearFlag = true
  }

  private execute(def: CommandDef, args: string[], io: IO): number | 'help' {
    // Commands with custom parsers can also expose their manual. Echo treats
    // its arguments as text, including a literal --help.
    if (!(args.length === 1 && args[0] === '--help' && def.name !== 'echo')) {
      try {
        return def.run(this, args, io)
      } catch (e) {
        if (!(e instanceof HelpRequested)) throw e
      }
    }
    commandHelp(def, io)
    return 'help'
  }

  /** 供 xargs / find -exec 调用其他命令 */
  invoke(argv: string[], io: IO): number {
    let [name, ...args] = argv
    const wasSudo = this.sudo
    if (name === 'sudo') {
      ;[name, ...args] = args
      this.sudo = true
    }
    const def = commands[name]
    if (!def) {
      io.err(`${name}: command not found\n`)
      return 127
    }
    try {
      const result = this.execute(def, args, io)
      return result === 'help' ? 0 : result
    } catch (e) {
      io.err(`${name}: ${(e as Error).message}\n`)
      return 1
    } finally {
      this.sudo = wasSudo
    }
  }

  /** bash 历史展开：!! 上一条、!$ 上一条的最后一个参数、!n 第 n 条、!-n 倒数第 n 条、!abc 最近以 abc 开头的 */
  private expandHistory(line: string): { line: string; expanded: boolean; error?: string } {
    if (!line.includes('!')) return { line, expanded: false }
    const hist = this.history
    let expanded = false
    let error: string | undefined
    let inSingle = false
    let out = ''
    for (let i = 0; i < line.length; i++) {
      const c = line[i]
      if (c === "'") inSingle = !inSingle
      if (c !== '!' || inSingle || i + 1 >= line.length || ' \t=('.includes(line[i + 1])) {
        out += c
        continue
      }
      const rest = line.slice(i + 1)
      let m: RegExpExecArray | null
      let rep: string | undefined
      let len = 0
      if (rest.startsWith('!')) {
        rep = hist[hist.length - 1]
        len = 1
      } else if (rest.startsWith('$')) {
        const lastLine = hist[hist.length - 1]
        rep = lastLine?.trim().split(/\s+/).pop()
        len = 1
      } else if ((m = /^-?\d+/.exec(rest))) {
        const n = parseInt(m[0], 10)
        rep = n < 0 ? hist[hist.length + n] : hist[n - 1]
        len = m[0].length
      } else if ((m = /^[A-Za-z_][\w.-]*/.exec(rest))) {
        const pre = m[0]
        rep = [...hist].reverse().find((h) => h.startsWith(pre))
        len = pre.length
      } else {
        out += c
        continue
      }
      if (rep === undefined) {
        error = `-bash: !${rest.slice(0, len)}: event not found`
        break
      }
      out += rep
      expanded = true
      i += len
    }
    return { line: out, expanded, error }
  }

  prompt(): string {
    return `\x1b[1;38;2;52;211;153m${USER}@${HOST}\x1b[0m\x1b[38;2;100;116;139m:\x1b[0m\x1b[1;38;2;96;165;250m${prettyPath(this.cwd)}\x1b[0m\x1b[38;2;148;163;184m$\x1b[0m `
  }

  /** 输入是否还没写完（for 没有 done、引号没闭合、行尾是 | 等），终端据此显示「> 」继续输入 */
  needsMore(text: string): boolean {
    return isIncomplete(text)
  }

  /* ---------- 执行一整段输入（可以是多行） ---------- */
  run(line: string): RunResult {
    const result: RunResult = { output: '', clear: false, commands: [], stdout: '', exitCode: 0, viewed: null, special: null, sudo: [] }
    this.clearFlag = false
    this.viewed = null
    this.vimRequest = null
    let text = line.replace(/\s+$/, '').replace(/^\s+/, '')
    if (!text) return result
    const hx = this.expandHistory(text)
    if (hx.error) {
      result.output = `\x1b[38;2;248;113;113m${hx.error}\x1b[0m\n`
      result.exitCode = 1
      return result
    }
    if (hx.expanded) {
      text = hx.line
      result.output += text + '\n' // bash 会先回显展开后的命令
      result.via = 'history'
    }
    this.history.push(flattenForHistory(text))

    if (text === 'next' || text === 'n') {
      result.special = 'next'
      return result
    }
    if (text === 'check') {
      result.special = 'check'
      return result
    }

    let ast
    try {
      ast = parseScript(text)
    } catch (e) {
      if (e instanceof ParseError) {
        result.output += `\x1b[31m-bash: ${e.message}\x1b[0m\n`
        result.exitCode = 2
        this.env['?'] = '2'
        return result
      }
      throw e
    }

    // 输出过多时截断，避免一个死循环 echo 把终端刷爆
    const LIMIT = 400_000
    let truncated = false
    const write = (s: string) => {
      if (truncated) return
      if (result.output.length + s.length > LIMIT) {
        truncated = true
        return
      }
      result.output += s
    }
    const ctx: Ctx = {
      out: { w: (s) => { write(s); if (!truncated) result.stdout += stripAnsi(s) }, tty: true },
      err: { w: (s) => write(colorErr(s)), tty: true },
      inp: new Reader(null),
    }
    const it = this.interp
    it.result = result
    it.steps = 0
    let status = 0
    try {
      status = it.exec(ast, ctx)
    } catch (e) {
      if (e instanceof ExitSig) status = e.code
      else if (e instanceof LimitError) {
        status = 130
        write(`\x1b[38;2;251;191;36m-bash: ⚠ 已自动中止：${e.message}（练习环境上限：单个循环 ${MAX_LOOP} 次、单次执行 ${MAX_STEPS} 步）\x1b[0m\n`)
        write(`\x1b[38;2;148;163;184m  ↳ 是不是写成了死循环？检查 while 的条件会不会变成假，或者循环里有没有 break\x1b[0m\n`)
      } else throw e
    }
    if (truncated) result.output += `\x1b[38;2;251;191;36m……输出太多，已截断（只显示前 ${LIMIT / 1000}K 字符）\x1b[0m\n`
    this.env['?'] = String(status)
    result.exitCode = status
    result.clear = this.clearFlag
    result.viewed = this.viewed
    if (this.vimRequest) {
      result.special = 'vim'
      result.vim = this.vimRequest
    }
    return result
  }
}

/** 多行输入存进历史时压成一行（和 bash 一样），方便 ↑ 调出来再执行 */
export function flattenForHistory(text: string): string {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean)
  if (lines.length <= 1) return lines[0] ?? ''
  let out = lines[0]
  for (let i = 1; i < lines.length; i++) {
    const prev = out.trimEnd()
    const glue = /(\bdo|\bthen|\belse|\{|\||&&|\|\||\bin|;)$/.test(prev) ? ' ' : '; '
    out = prev.replace(/;$/, ';') + glue + lines[i]
  }
  return out
}

function colorErr(s: string) {
  return s
    .split('\n')
    .map((l) => (l && !l.includes('\x1b') ? `\x1b[38;2;248;113;113m${l}\x1b[0m` : l))
    .join('\n')
}
