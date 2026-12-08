import type { CommandDef } from '../shell'
import { breToJs, splitLines } from './util'

/**
 * 迷你 sed：s d p q a i c y = 命令，地址 N / $ / /re/ / N,M / N,/re/ / addr!，选项 -n -i -E -r -e
 */

type Addr = { t: 'line'; n: number } | { t: 'last' } | { t: 're'; re: RegExp }
interface Cmd {
  a1?: Addr
  a2?: Addr
  neg: boolean
  op: string
  // s
  re?: RegExp
  rep?: string
  global?: boolean
  nth?: number
  print?: boolean
  text?: string
  from?: string
  to?: string
}

class SedError extends Error {}

function parseScript(script: string, ext: boolean): Cmd[] {
  const cmds: Cmd[] = []
  let i = 0
  const toRe = (src: string, flags = '') => {
    try {
      return new RegExp(breToJs(src, ext), flags)
    } catch {
      throw new SedError(`-e expression #1, char ${i}: invalid regular expression`)
    }
  }
  const readDelim = (d: string): string => {
    let s = ''
    while (i < script.length && script[i] !== d) {
      if (script[i] === '\\' && script[i + 1] === d) {
        s += d
        i += 2
      } else if (script[i] === '\\' && script[i + 1] === 'n') {
        s += '\n'
        i += 2
      } else s += script[i++]
    }
    if (script[i] !== d) throw new SedError(`-e expression #1, char ${i}: unterminated \`s' command`)
    i++
    return s
  }
  const readAddr = (): Addr | undefined => {
    const c = script[i]
    if (/\d/.test(c)) {
      const m = /^\d+/.exec(script.slice(i))!
      i += m[0].length
      return { t: 'line', n: parseInt(m[0], 10) }
    }
    if (c === '$') {
      i++
      return { t: 'last' }
    }
    if (c === '/' || c === '\\') {
      let d = '/'
      if (c === '\\') {
        d = script[i + 1]
        i++
      }
      i++
      const src = readDelim(d)
      let flags = ''
      if (script[i] === 'I') {
        flags = 'i'
        i++
      }
      return { t: 're', re: toRe(src, flags) }
    }
    return undefined
  }
  while (i < script.length) {
    while (i < script.length && /[\s;]/.test(script[i])) i++
    if (i >= script.length) break
    const cmd: Cmd = { neg: false, op: '' }
    cmd.a1 = readAddr()
    if (cmd.a1 && script[i] === ',') {
      i++
      cmd.a2 = readAddr()
      if (!cmd.a2) throw new SedError(`-e expression #1, char ${i}: unexpected \`,'`)
    }
    while (script[i] === ' ') i++
    if (script[i] === '!') {
      cmd.neg = true
      i++
    }
    while (script[i] === ' ') i++
    const op = script[i++]
    if (!op) throw new SedError(`-e expression #1, char ${i}: missing command`)
    cmd.op = op
    switch (op) {
      case 's': {
        const d = script[i++]
        const pat = readDelim(d)
        const rep = readDelim(d)
        let flags = ''
        while (i < script.length && /[gpiI0-9]/.test(script[i])) flags += script[i++]
        cmd.global = flags.includes('g')
        cmd.print = flags.includes('p')
        const nth = /\d+/.exec(flags)
        cmd.nth = nth ? parseInt(nth[0], 10) : 0
        cmd.re = toRe(pat, 'g' + (/[iI]/.test(flags) ? 'i' : ''))
        // sed 替换串 → JS：& → $&，\1 → $1，转义 $
        cmd.rep = rep.replace(/\$/g, '$$$$').replace(/\\(\d)/g, '$$$1').replace(/(^|[^\\])&/g, '$1$$&').replace(/\\&/g, '&')
        break
      }
      case 'y': {
        const d = script[i++]
        cmd.from = readDelim(d)
        cmd.to = readDelim(d)
        if ([...cmd.from].length !== [...cmd.to].length) throw new SedError("-e expression #1: strings for `y' command are different lengths")
        break
      }
      case 'a':
      case 'i':
      case 'c': {
        if (script[i] === '\\') i++
        while (script[i] === ' ') i++
        let t = ''
        while (i < script.length && script[i] !== '\n' && script[i] !== ';') t += script[i++]
        cmd.text = t.replace(/\\n/g, '\n')
        break
      }
      case 'd':
      case 'p':
      case 'q':
      case '=':
      case 'n':
        break
      default:
        throw new SedError(`-e expression #1, char ${i}: unknown command: \`${op}'`)
    }
    cmds.push(cmd)
  }
  return cmds
}

function runSed(cmds: Cmd[], input: string, quiet: boolean): string {
  const lines = splitLines(input)
  const out: string[] = []
  const inRange = new Map<Cmd, boolean>()
  const match = (a: Addr, ln: number, line: string) => (a.t === 'line' ? ln === a.n : a.t === 'last' ? ln === lines.length : a.re.test(line))
  for (let idx = 0; idx < lines.length; idx++) {
    let line = lines[idx]
    const ln = idx + 1
    let deleted = false
    let quit = false
    const before: string[] = []
    const after: string[] = []
    for (const c of cmds) {
      let sel: boolean
      if (!c.a1) sel = true
      else if (!c.a2) sel = match(c.a1, ln, line)
      else {
        let on = inRange.get(c) ?? false
        if (!on) {
          if (match(c.a1, ln, line)) {
            on = true
            sel = true
            // 第二个地址是行号且 <= 当前行：只选这一行
            if (c.a2.t === 'line' && c.a2.n <= ln) on = false
          } else sel = false
        } else {
          sel = true
          if (match(c.a2, ln, line) || (c.a2.t === 'line' && ln >= c.a2.n)) on = false
        }
        inRange.set(c, on)
      }
      if (c.neg) sel = !sel
      if (!sel) continue
      if (c.op === 's') {
        let n = 0
        let did = false
        c.re!.lastIndex = 0
        line = line.replace(c.re!, (...m) => {
          n++
          if (c.global ? (c.nth ? n >= c.nth : true) : n === (c.nth || 1)) {
            did = true
            const groups = m.slice(1, -2)
            return c.rep!.replace(/\$(\$|&|\d)/g, (_x, g: string) => (g === '$' ? '$' : g === '&' ? m[0] : groups[+g - 1] ?? ''))
          }
          return m[0]
        })
        if (did && c.print) out.push(line)
      } else if (c.op === 'd') {
        deleted = true
        break
      } else if (c.op === 'p') out.push(line)
      else if (c.op === 'q') {
        quit = true
        break
      } else if (c.op === '=') out.push(String(ln))
      else if (c.op === 'a') after.push(c.text!)
      else if (c.op === 'i') before.push(c.text!)
      else if (c.op === 'c') {
        before.push(c.text!)
        deleted = true
        break
      } else if (c.op === 'y') {
        const from = [...c.from!]
        const to = [...c.to!]
        line = [...line].map((ch) => {
          const k = from.indexOf(ch)
          return k < 0 ? ch : to[k]
        }).join('')
      }
    }
    out.push(...before)
    if (!deleted && !quiet) out.push(line)
    out.push(...after)
    if (quit) break
  }
  return out.length ? out.join('\n') + '\n' : ''
}

export const sed: CommandDef = {
  name: 'sed',
  summary: '流编辑器：批量查找替换、删除行、提取行',
  usage:
    "sed [选项] '脚本' [文件...]\n  sed 's/旧/新/' f      每行替换第一个\n  sed 's/旧/新/g' f     全部替换\n  sed -i 's/a/b/g' f    直接修改文件\n  sed -n '5,10p' f      只打印第 5~10 行\n  sed '/^#/d' f         删除注释行\n  sed '3d' f            删除第 3 行\n  -n 安静模式 · -E 扩展正则",
  run(sh, args, io) {
    let quiet = false
    let inplace = false
    let ext = false
    const scripts: string[] = []
    const files: string[] = []
    for (let i = 0; i < args.length; i++) {
      const a = args[i]
      if (a === '-e') scripts.push(args[++i] ?? '')
      else if (a === '--') files.push(...args.slice(i + 1))
      else if (/^-[nirE]+$/.test(a) || /^-i\S*$/.test(a)) {
        if (a.startsWith('-i')) inplace = true
        else {
          if (a.includes('n')) quiet = true
          if (a.includes('i')) inplace = true
          if (a.includes('E') || a.includes('r')) ext = true
        }
      } else if (a.startsWith('-') && a.length > 1) {
        io.err(`sed: invalid option -- '${a[1]}'\nUsage: sed [OPTION]... {script-only-if-no-other-script} [input-file]...\n`)
        return 1
      } else if (!scripts.length && !files.length) scripts.push(a)
      else files.push(a)
    }
    if (!scripts.length) {
      io.err('Usage: sed [OPTION]... {script-only-if-no-other-script} [input-file]...\n')
      return 1
    }
    let cmds: Cmd[]
    try {
      cmds = parseScript(scripts.join('\n'), ext)
    } catch (e) {
      io.err(`sed: ${(e as Error).message}\n`)
      return 1
    }
    if (inplace) {
      if (!files.length) {
        io.err('sed: no input files\n')
        return 1
      }
      let code = 0
      for (const f of files) {
        try {
          const res = runSed(cmds, sh.readFile(f), quiet)
          sh.writeFile(f, res)
        } catch (e) {
          io.err(`sed: couldn't edit ${f}: ${(e as Error).message}\n`)
          code = 4
        }
      }
      return code
    }
    let input = ''
    let code = 0
    if (!files.length) input = io.stdin ?? ''
    for (const f of files) {
      try {
        const c = sh.readFile(f)
        input += c.endsWith('\n') || !c ? c : c + '\n'
        sh.viewed = sh.abs(f)
      } catch (e) {
        io.err(`sed: can't read ${f}: ${(e as Error).message}\n`)
        code = 2
      }
    }
    io.out(runSed(cmds, input, quiet))
    return code
  },
}
