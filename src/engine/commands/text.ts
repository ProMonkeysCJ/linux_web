import type { CommandDef, Shell, IO } from '../shell'
import { sortedChildren, FSNode } from '../fs'
import { getopts, splitLines, joinLines, C, breToJs } from './util'

const q = (s: string) => `'${s}'`

/** 读取若干文件（或 stdin），对每个来源回调 */
function sources(sh: Shell, cmd: string, files: string[], io: IO, fn: (content: string, label: string | null) => void): number {
  let code = 0
  if (!files.length || (files.length === 1 && files[0] === '-')) {
    fn(io.stdin ?? '', null)
    return 0
  }
  for (const f of files) {
    if (f === '-') {
      fn(io.stdin ?? '', '-')
      continue
    }
    try {
      const content = sh.readFile(f)
      sh.viewed = sh.abs(f)
      fn(content, f)
    } catch (e) {
      io.err(`${cmd}: ${f}: ${(e as Error).message}\n`)
      code = 1
    }
  }
  return code
}

const cat: CommandDef = {
  name: 'cat',
  summary: '查看文件内容（也可以把多个文件拼接起来，concatenate）',
  usage: 'cat [选项] 文件...\n  -n  显示行号\n  cat a b > c   把 a 和 b 合并写入 c',
  run(sh, args, io) {
    const p = getopts('cat', args, { flags: 'nbAE', long: { number: 'n' } }, io)
    if (!p) return 1
    let all = ''
    const code = sources(sh, 'cat', p.rest, io, (c) => (all += c))
    if (p.o.n) {
      const lines = splitLines(all)
      all = joinLines(lines.map((l, i) => `${String(i + 1).padStart(6)}\t${l}`))
    }
    io.out(all)
    return code
  },
}

const less: CommandDef = {
  name: 'less',
  summary: '分页查看文件（练习环境里直接显示全部内容，右侧也会打开预览）',
  usage: 'less 文件\n  真实环境中：空格翻页、/关键字 搜索、q 退出',
  run(sh, args, io) {
    if (!args.length) {
      io.err('Missing filename ("less --help" for help)\n')
      return 1
    }
    return cat.run(sh, args.filter((a) => !a.startsWith('-')), io)
  },
}

const echo: CommandDef = {
  name: 'echo',
  summary: '输出一行文字。配合 > 写入文件，>> 追加到文件末尾',
  usage: 'echo [选项] 文字...\n  -n  末尾不换行\n  -e  解析 \\n \\t 等转义\n  echo hi > a.txt    覆盖写入\n  echo hi >> a.txt   追加写入',
  run(_sh, args, io) {
    let n = false
    let e = false
    let i = 0
    for (; i < args.length; i++) {
      if (/^-[neE]+$/.test(args[i])) {
        if (args[i].includes('n')) n = true
        if (args[i].includes('e')) e = true
      } else break
    }
    let s = args.slice(i).join(' ')
    if (e) s = s.replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\\\/g, '\\')
    io.out(s + (n ? '' : '\n'))
    return 0
  },
}

function headTail(which: 'head' | 'tail'): CommandDef {
  return {
    name: which,
    summary: which === 'head' ? '查看文件开头几行（默认 10 行）' : '查看文件末尾几行（默认 10 行），看日志最常用',
    usage:
      which === 'head'
        ? 'head [选项] 文件...\n  -n 5  只看前 5 行（也可以写成 -5）'
        : 'tail [选项] 文件...\n  -n 5  只看最后 5 行（也可以写成 -5）\n  -n +3 从第 3 行开始显示到末尾\n  -f    持续跟踪新内容（练习环境不支持）',
    run(sh, args, io) {
      const p = getopts(which, args, { flags: 'fqv', values: 'n', numeric: 'n', long: { lines: 'n', follow: 'f' } }, io)
      if (!p) return 1
      const raw = String(p.o.n ?? '10')
      const fromStart = which === 'tail' && raw.startsWith('+')
      const n = Math.abs(parseInt(raw, 10))
      if (Number.isNaN(n)) {
        io.err(`${which}: invalid number of lines: ${q(raw)}\n`)
        return 1
      }
      const multi = p.rest.length > 1
      let first = true
      const code = sources(sh, which, p.rest, io, (c, label) => {
        if (multi) {
          io.out(`${first ? '' : '\n'}==> ${label} <==\n`)
          first = false
        }
        const lines = splitLines(c)
        const pick = which === 'head' ? lines.slice(0, n) : fromStart ? lines.slice(Math.max(0, n - 1)) : n === 0 ? [] : lines.slice(-n)
        io.out(joinLines(pick))
      })
      if (p.o.f) io.err(`${C.muted}（提示：练习环境不支持 -f 持续跟踪，按 Ctrl+C 即可退出真实环境中的 tail -f）${C.reset}\n`)
      return code
    },
  }
}

const wc: CommandDef = {
  name: 'wc',
  summary: '统计行数、单词数、字节数（word count）',
  usage: 'wc [选项] 文件...\n  -l  只统计行数（最常用）\n  -w  只统计单词数\n  -c  只统计字节数',
  run(sh, args, io) {
    const p = getopts('wc', args, { flags: 'lwcm', long: { lines: 'l', words: 'w', bytes: 'c', chars: 'm' } }, io)
    if (!p) return 1
    const sel = ['l', 'w', 'm', 'c'].filter((k) => p.o[k])
    const keys = sel.length ? sel : ['l', 'w', 'c']
    const rows: { v: number[]; label: string | null }[] = []
    const code = sources(sh, 'wc', p.rest, io, (c, label) => {
      const vals: Record<string, number> = {
        l: (c.match(/\n/g) ?? []).length,
        w: c.split(/\s+/).filter(Boolean).length,
        c: new TextEncoder().encode(c).length,
        m: [...c].length,
      }
      rows.push({ v: keys.map((k) => vals[k]), label })
    })
    if (rows.length > 1) rows.push({ v: keys.map((_, i) => rows.reduce((s, r) => s + r.v[i], 0)), label: 'total' })
    const width = keys.length === 1 && rows.length === 1 ? 1 : Math.max(...rows.flatMap((r) => r.v.map((x) => String(x).length)), p.rest.length ? 1 : 7)
    io.out(rows.map((r) => r.v.map((x) => String(x).padStart(width)).join(' ') + (r.label ? ' ' + r.label : '')).join('\n') + (rows.length ? '\n' : ''))
    return code
  },
}

const grep: CommandDef = {
  name: 'grep',
  summary: '在文本中搜索匹配的行（排查日志的神器）',
  usage:
    'grep [选项] 关键字 [文件...]\n  -i  忽略大小写\n  -n  显示行号\n  -v  反向：显示「不匹配」的行\n  -c  只输出匹配的行数\n  -l  只输出包含匹配的文件名\n  -r  递归搜索目录\n  -w  整词匹配\n  -E  扩展正则（可以用 a|b）\n  -o  只输出匹配的部分',
  run(sh, args, io) {
    const p = getopts('grep', args, { flags: 'invclrRwEFoHhLq', values: 'e', long: { 'ignore-case': 'i', 'line-number': 'n', 'invert-match': 'v', count: 'c', recursive: 'r' } }, io)
    if (!p) return 2
    const { o } = p
    let pattern: string
    let files: string[]
    if (typeof o.e === 'string') {
      pattern = o.e
      files = p.rest
    } else {
      if (!p.rest.length) {
        io.err("Usage: grep [OPTION]... PATTERNS [FILE]...\nTry 'grep --help' for more information.\n")
        return 2
      }
      ;[pattern, ...files] = p.rest
    }
    let src = o.F ? pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : breToJs(pattern, !!o.E)
    if (o.w) src = `\\b(?:${src})\\b`
    let re: RegExp
    try {
      re = new RegExp(src, o.i ? 'gi' : 'g')
    } catch {
      re = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), o.i ? 'gi' : 'g')
    }
    const rec = o.r || o.R
    // 展开目录
    const targets: string[] = []
    let code = 0
    const implicit = rec && !files.length
    if (implicit) files = ['.']
    for (const f of files) {
      const n = sh.get(f)
      if (n && n.type === 'dir') {
        if (!rec) {
          io.err(`grep: ${f}: Is a directory\n`)
          continue
        }
        const walk = (node: FSNode, label: string) => {
          if (node.type === 'file') targets.push(label)
          else for (const c of sortedChildren(node)) walk(c, label === '' ? c.name : label.endsWith('/') ? label + c.name : `${label}/${c.name}`)
        }
        // 不写路径的 grep -r：输出不带 ./ 前缀
        walk(n, implicit ? '' : f)
      } else targets.push(f)
    }
    const showName = !o.h && (o.H || targets.length > 1 || rec)
    let matchedAny = false
    let out = ''
    const color = (s: string) => (io.tty ? C.fname + s + C.reset + C.cyan + ':' + C.reset : s + ':')
    const handle = (content: string, label: string | null) => {
      const lines = splitLines(content)
      let count = 0
      lines.forEach((line, idx) => {
        re.lastIndex = 0
        const hit = re.test(line)
        if (hit === !o.v) {
          count++
          matchedAny = true
          if (o.c || o.l || o.L || o.q) return
          const prefix = (showName && label ? color(label) : '') + (o.n ? (io.tty ? C.lineno + (idx + 1) + C.reset + C.cyan + ':' + C.reset : idx + 1 + ':') : '')
          if (o.o && !o.v) {
            re.lastIndex = 0
            for (const m of line.matchAll(re)) if (m[0]) out += prefix + (io.tty ? C.match + m[0] + C.reset : m[0]) + '\n'
          } else {
            re.lastIndex = 0
            const body = io.tty && !o.v ? line.replace(re, (m) => (m ? C.match + m + C.reset : m)) : line
            out += prefix + body + '\n'
          }
        }
      })
      if (o.c) out += (showName && label ? color(label) : '') + count + '\n'
      if (o.l && count) out += (label ?? '(standard input)') + '\n'
      if (o.L && !count) out += (label ?? '(standard input)') + '\n'
    }
    if (!targets.length && !files.length) handle(io.stdin ?? '', null)
    for (const t of targets) {
      try {
        handle(sh.readFile(t), t)
      } catch (e) {
        io.err(`grep: ${t}: ${(e as Error).message}\n`)
        code = 2
      }
    }
    if (!o.q) io.out(out)
    return code === 2 && !matchedAny ? 2 : matchedAny ? 0 : 1
  },
}

const sort: CommandDef = {
  name: 'sort',
  summary: '对文本行排序',
  usage: 'sort [选项] [文件]\n  -r  倒序\n  -n  按数字大小排序\n  -u  去重\n  -k n  按第 n 列排序\n  -t ,  指定列分隔符',
  run(sh, args, io) {
    const p = getopts('sort', args, { flags: 'rnufh', values: 'kto', long: { reverse: 'r', 'numeric-sort': 'n', unique: 'u' } }, io)
    if (!p) return 2
    let all = ''
    const code = sources(sh, 'sort', p.rest, io, (c) => (all += c.endsWith('\n') || !c ? c : c + '\n'))
    let lines = splitLines(all)
    const k = p.o.k ? parseInt(String(p.o.k), 10) : 0
    const sep = typeof p.o.t === 'string' ? p.o.t : null
    const key = (l: string) => {
      if (!k) return l
      const parts = sep ? l.split(sep) : l.trim().split(/\s+/)
      return parts.slice(k - 1).join(sep ?? ' ')
    }
    const humanNum = (s: string) => {
      const m = /^\s*([\d.]+)\s*([KMGTP]?)/i.exec(s)
      if (!m) return 0
      return parseFloat(m[1]) * 1024 ** ' KMGTP'.indexOf((m[2] || ' ').toUpperCase())
    }
    const cmp = (a: string, b: string) => {
      const ka = key(a)
      const kb = key(b)
      if (p.o.h) {
        const d = humanNum(ka) - humanNum(kb)
        if (d) return d
      }
      if (p.o.n) {
        const d = (parseFloat(ka) || 0) - (parseFloat(kb) || 0)
        if (d) return d
      }
      const fa = p.o.f ? ka.toLowerCase() : ka
      const fb = p.o.f ? kb.toLowerCase() : kb
      return fa.localeCompare(fb, 'en')
    }
    lines.sort(cmp)
    if (p.o.r) lines.reverse()
    if (p.o.u) lines = lines.filter((l, i) => i === 0 || cmp(l, lines[i - 1]) !== 0)
    const result = joinLines(lines)
    if (typeof p.o.o === 'string') sh.writeFile(p.o.o, result)
    else io.out(result)
    return code
  },
}

const uniq: CommandDef = {
  name: 'uniq',
  summary: '去掉「相邻」的重复行，通常先 sort 再 uniq',
  usage: 'uniq [选项] [文件]\n  -c  在每行前显示出现次数\n  -d  只显示重复过的行\n  -u  只显示没有重复的行',
  run(sh, args, io) {
    const p = getopts('uniq', args, { flags: 'cdui', long: { count: 'c' } }, io)
    if (!p) return 1
    let all = ''
    const code = sources(sh, 'uniq', p.rest.slice(0, 1), io, (c) => (all += c))
    const groups: { line: string; n: number }[] = []
    for (const l of splitLines(all)) {
      const last = groups[groups.length - 1]
      if (last && (p.o.i ? last.line.toLowerCase() === l.toLowerCase() : last.line === l)) last.n++
      else groups.push({ line: l, n: 1 })
    }
    const out = groups
      .filter((g) => (p.o.d ? g.n > 1 : p.o.u ? g.n === 1 : true))
      .map((g) => (p.o.c ? `${String(g.n).padStart(7)} ${g.line}` : g.line))
    io.out(joinLines(out))
    return code
  },
}

const cut: CommandDef = {
  name: 'cut',
  summary: '按列截取文本',
  usage: 'cut -d 分隔符 -f 列号 [文件]\n  cut -d , -f 1,3 data.csv   取 CSV 的第 1、3 列\n  cut -c 1-5 file            取每行前 5 个字符',
  run(sh, args, io) {
    const p = getopts('cut', args, { values: 'dfc' }, io)
    if (!p) return 1
    const spec = String(p.o.f ?? p.o.c ?? '')
    if (!spec) {
      io.err("cut: you must specify a list of bytes, characters, or fields\nTry 'cut --help' for more information.\n")
      return 1
    }
    const ranges = spec.split(',').map((r) => {
      const [a, b] = r.split('-')
      return [a ? parseInt(a, 10) : 1, r.includes('-') ? (b ? parseInt(b, 10) : Infinity) : parseInt(a, 10)] as [number, number]
    })
    const inR = (i: number) => ranges.some(([a, b]) => i >= a && i <= b)
    const d = typeof p.o.d === 'string' ? p.o.d : '\t'
    let all = ''
    const code = sources(sh, 'cut', p.rest, io, (c) => (all += c))
    const out = splitLines(all).map((l) => {
      if (p.o.c) return [...l].filter((_, i) => inR(i + 1)).join('')
      if (!l.includes(d)) return l
      return l.split(d).filter((_, i) => inR(i + 1)).join(d)
    })
    io.out(joinLines(out))
    return code
  },
}

const tr: CommandDef = {
  name: 'tr',
  summary: '替换或删除字符（只从管道读取）',
  usage: "tr 字符集1 字符集2\n  echo hello | tr a-z A-Z   转大写\n  tr -d '0-9'               删除所有数字",
  run(_sh, args, io) {
    const del = args[0] === '-d'
    const squeeze = args[0] === '-s'
    const rest = del || squeeze ? args.slice(1) : args
    const expand = (s: string) => s.replace(/(.)-(.)/g, (_, a: string, b: string) => {
      let r = ''
      for (let c = a.charCodeAt(0); c <= b.charCodeAt(0); c++) r += String.fromCharCode(c)
      return r
    }).replace(/\\n/g, '\n')
    const input = io.stdin ?? ''
    if (!rest.length) {
      io.err("tr: missing operand\nTry 'tr --help' for more information.\n")
      return 1
    }
    const s1 = expand(rest[0])
    if (del) {
      io.out([...input].filter((c) => !s1.includes(c)).join(''))
      return 0
    }
    if (squeeze && rest.length === 1) {
      let prev = ''
      io.out([...input].filter((c) => {
        const keep = !(c === prev && s1.includes(c))
        prev = c
        return keep
      }).join(''))
      return 0
    }
    const s2 = expand(rest[1] ?? '')
    io.out([...input].map((c) => {
      const i = s1.indexOf(c)
      return i < 0 ? c : s2[Math.min(i, s2.length - 1)] ?? c
    }).join(''))
    return 0
  },
}

export const textCommands = [cat, less, { ...less, name: 'more' }, echo, headTail('head'), headTail('tail'), wc, grep, sort, uniq, cut, tr]
