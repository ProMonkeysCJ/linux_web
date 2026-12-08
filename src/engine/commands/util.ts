import type { FSNode } from '../fs'
import type { CommandDef, IO } from '../shell'
import { strWidth } from '../../lib/text'

export interface OptSpec {
  /** 无参数的单字母开关，如 'laRh' */
  flags?: string
  /** 需要参数的单字母选项，如 'n' */
  values?: string
  /** 长选项 → 单字母 映射，如 { all: 'a' } */
  long?: Record<string, string>
  /** 是否支持 head -5 这种数字简写，映射到哪个选项 */
  numeric?: string
}

/** Parsed before command-specific operand checks or filesystem changes. */
export class HelpRequested extends Error {}

export function commandHelp(def: CommandDef, io: IO) {
  const [syntax, ...details] = def.usage.split('\n')
  const cyan = io.tty ? C.bold + C.cyan : ''
  const amber = io.tty ? C.amber : ''
  const reset = io.tty ? C.reset : ''
  io.out(`\n  ${cyan}${def.name}${reset} — ${def.summary}\n\n  ${amber}用法${reset}  ${syntax}\n`)
  for (const detail of details) io.out('  ' + detail + '\n')
  io.out('\n')
}

export interface Parsed {
  o: Record<string, string | true>
  rest: string[]
}

export function getopts(cmd: string, args: string[], spec: OptSpec, io: IO): Parsed | null {
  const o: Record<string, string | true> = {}
  const rest: string[] = []
  const flags = spec.flags ?? ''
  const values = spec.values ?? ''
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--') {
      rest.push(...args.slice(i + 1))
      break
    }
    if (a.startsWith('--') && a.length > 2) {
      const [name, val] = a.slice(2).split('=', 2)
      if (a === '--help') throw new HelpRequested()
      const short = spec.long?.[name]
      if (!short) {
        io.err(`${cmd}: unrecognized option '${a}'\nTry '${cmd} --help' for more information.\n`)
        return null
      }
      if (values.includes(short)) {
        const v = val ?? args[++i]
        if (v === undefined) {
          io.err(`${cmd}: option '--${name}' requires an argument\n`)
          return null
        }
        o[short] = v
      } else o[short] = true
      continue
    }
    if (a.startsWith('-') && a.length > 1) {
      if (spec.numeric && /^-\d+$/.test(a)) {
        o[spec.numeric] = a.slice(1)
        continue
      }
      for (let j = 1; j < a.length; j++) {
        const ch = a[j]
        if (values.includes(ch)) {
          const v = a.slice(j + 1) || args[++i]
          if (v === undefined) {
            io.err(`${cmd}: option requires an argument -- '${ch}'\nTry '${cmd} --help' for more information.\n`)
            return null
          }
          o[ch] = v
          break
        } else if (flags.includes(ch)) o[ch] = true
        else {
          io.err(`${cmd}: invalid option -- '${ch}'\nTry '${cmd} --help' for more information.\n`)
          return null
        }
      }
      continue
    }
    rest.push(a)
  }
  return { o, rest }
}

/* ---------- 颜色 ---------- */
const rgb = (r: number, g: number, b: number) => `\x1b[38;2;${r};${g};${b}m`
export const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: rgb(100, 116, 139),
  dir: '\x1b[1m' + rgb(96, 165, 250),
  exe: '\x1b[1m' + rgb(52, 211, 153),
  match: '\x1b[1m' + rgb(248, 113, 113),
  cyan: rgb(34, 211, 238),
  violet: rgb(167, 139, 250),
  amber: rgb(251, 191, 36),
  green: rgb(52, 211, 153),
  muted: rgb(148, 163, 184),
  fname: rgb(192, 132, 252),
  lineno: rgb(52, 211, 153),
}

export function colorName(n: FSNode, label: string, tty: boolean) {
  if (!tty) return label
  if (n.type === 'dir') return (n.mode & 0o1000 && n.mode & 0o002 ? '\x1b[30;42m' : C.dir) + label + C.reset
  if (n.mode & 0o4000) return '\x1b[37;41m' + label + C.reset // SUID：红底白字，和真实 ls 一致
  if (n.mode & 0o2000) return '\x1b[30;43m' + label + C.reset
  if (n.mode & 0o111) return C.exe + label + C.reset
  return label
}

/** 像 ls 那样按列排版 */
export function columns(items: { plain: string; colored: string }[], width: number): string {
  if (!items.length) return ''
  const gap = 2
  const widths = items.map((i) => strWidth(i.plain))
  for (let cols = Math.min(items.length, Math.floor(width / 3)); cols >= 1; cols--) {
    const rows = Math.ceil(items.length / cols)
    const colW: number[] = []
    for (let c = 0; c < cols; c++) {
      let w = 0
      for (let r = 0; r < rows; r++) {
        const idx = c * rows + r
        if (idx < items.length) w = Math.max(w, widths[idx])
      }
      colW.push(w)
    }
    const total = colW.reduce((a, b) => a + b, 0) + gap * (cols - 1)
    if (total <= width || cols === 1) {
      let s = ''
      for (let r = 0; r < rows; r++) {
        const parts: string[] = []
        for (let c = 0; c < cols; c++) {
          const idx = c * rows + r
          if (idx >= items.length) continue
          const isLastInRow = c === cols - 1 || (c + 1) * rows + r >= items.length
          parts.push(items[idx].colored + (isLastInRow ? '' : ' '.repeat(colW[c] - widths[idx] + gap)))
        }
        s += parts.join('') + '\n'
      }
      return s
    }
  }
  return items.map((i) => i.colored).join('\n') + '\n'
}

export function splitLines(s: string): string[] {
  if (s === '') return []
  const lines = s.split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  return lines
}

export function joinLines(lines: string[]): string {
  return lines.length ? lines.join('\n') + '\n' : ''
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const p2 = (n: number) => String(n).padStart(2, '0')

export function lsDate(t: number) {
  const d = new Date(t)
  return `${MONTHS[d.getMonth()]} ${String(d.getDate()).padStart(2, ' ')} ${p2(d.getHours())}:${p2(d.getMinutes())}`
}
export function fullDate(t: number) {
  const d = new Date(t)
  return `${DAYS[d.getDay()]} ${MONTHS[d.getMonth()]} ${String(d.getDate()).padStart(2, ' ')} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())} CST ${d.getFullYear()}`
}

export function human(n: number) {
  if (n < 1024) return String(n)
  const units = ['K', 'M', 'G']
  let v = n
  let u = -1
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024
    u++
  }
  return (v < 10 ? v.toFixed(1) : Math.round(v).toString()) + units[u]
}

/** 把 grep 的基本正则（BRE）转换成 JS 正则 */
export function breToJs(p: string, extended: boolean): string {
  if (extended) return p
  let out = ''
  for (let i = 0; i < p.length; i++) {
    const c = p[i]
    if (c === '\\' && i + 1 < p.length) {
      const n = p[i + 1]
      if ('|+?(){}'.includes(n)) out += n
      else out += c + n
      i++
    } else if ('|+?(){}'.includes(c)) out += '\\' + c
    else out += c
  }
  return out
}
