/**
 * 迷你 bash 语法解析：引号、转义、变量、通配符、管道、重定向、&& || ;
 */

export interface Word {
  value: string
  /** 是否包含未加引号的通配符（需要展开） */
  glob: boolean
}

export type Redirect = { op: '>' | '>>' | '<' | '2>' | '2>>'; target: Word }

export interface SimpleCommand {
  words: Word[]
  redirects: Redirect[]
}
export interface Pipeline {
  commands: SimpleCommand[]
}
export interface ListItem {
  pipeline: Pipeline
  /** 与下一项的连接方式 */
  next: '&&' | '||' | ';' | null
}

export class ParseError extends Error {}

type Tok = { t: 'word'; w: Word } | { t: 'op'; v: string }

export function tokenize(line: string, env: Record<string, string>): Tok[] {
  const toks: Tok[] = []
  let i = 0
  const n = line.length

  const readVar = (): string => {
    // 已经越过 $
    if (line[i] === '{') {
      const end = line.indexOf('}', i)
      if (end < 0) throw new ParseError('bad substitution')
      const name = line.slice(i + 1, end)
      i = end + 1
      return env[name] ?? ''
    }
    if (line[i] === '?') {
      i++
      return env['?'] ?? '0'
    }
    const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(line.slice(i))
    if (!m) return '$'
    i += m[0].length
    return env[m[0]] ?? ''
  }

  while (i < n) {
    const c = line[i]
    if (c === ' ' || c === '\t') {
      i++
      continue
    }
    if (c === '#') break // 注释
    // 运算符
    const two = line.slice(i, i + 2)
    const three = line.slice(i, i + 3)
    if (three === '2>>') {
      toks.push({ t: 'op', v: '2>>' })
      i += 3
      continue
    }
    if (two === '&&' || two === '||' || two === '>>' || two === '2>') {
      toks.push({ t: 'op', v: two })
      i += 2
      continue
    }
    if (c === '|' || c === ';' || c === '>' || c === '<') {
      toks.push({ t: 'op', v: c })
      i++
      continue
    }
    if (c === '&') {
      // 后台运行：练习环境里当作普通 ;
      toks.push({ t: 'op', v: ';' })
      i++
      continue
    }
    // 单词
    let value = ''
    let glob = false
    let any = false
    while (i < n) {
      const ch = line[i]
      if (ch === ' ' || ch === '\t' || ch === '|' || ch === ';' || ch === '>' || ch === '<' || ch === '&') break
      any = true
      if (ch === '\\') {
        if (i + 1 < n) value += line[i + 1]
        i += 2
      } else if (ch === "'") {
        const end = line.indexOf("'", i + 1)
        if (end < 0) throw new ParseError('unexpected EOF while looking for matching `\'\'')
        value += line.slice(i + 1, end)
        i = end + 1
      } else if (ch === '"') {
        i++
        while (i < n && line[i] !== '"') {
          if (line[i] === '\\' && i + 1 < n && '"\\$`'.includes(line[i + 1])) {
            value += line[i + 1]
            i += 2
          } else if (line[i] === '$') {
            i++
            value += readVar()
          } else value += line[i++]
        }
        if (i >= n) throw new ParseError('unexpected EOF while looking for matching `"\'')
        i++
      } else if (ch === '$') {
        i++
        value += readVar()
      } else {
        if (ch === '*' || ch === '?' || ch === '[') glob = true
        // 只有单词开头的 ~ 才展开
        if (ch === '~' && value === '' && (line[i + 1] === undefined || line[i + 1] === '/' || ' \t'.includes(line[i + 1]))) {
          value += env.HOME ?? '~'
        } else value += ch
        i++
      }
    }
    if (any) toks.push({ t: 'word', w: { value, glob } })
  }
  return toks
}

export function parse(line: string, env: Record<string, string>): ListItem[] {
  const toks = tokenize(line, env)
  const items: ListItem[] = []
  let cmds: SimpleCommand[] = []
  let cur: SimpleCommand = { words: [], redirects: [] }
  let p = 0

  const endCommand = () => {
    if (cur.words.length === 0 && cur.redirects.length === 0) throw new ParseError(`syntax error near unexpected token \`${(toks[p] as { v: string })?.v ?? 'newline'}'`)
    cmds.push(cur)
    cur = { words: [], redirects: [] }
  }

  for (; p < toks.length; p++) {
    const tk = toks[p]
    if (tk.t === 'word') {
      cur.words.push(tk.w)
      continue
    }
    const v = tk.v
    if (v === '>' || v === '>>' || v === '<' || v === '2>' || v === '2>>') {
      const nx = toks[p + 1]
      if (!nx || nx.t !== 'word') throw new ParseError("syntax error near unexpected token `newline'")
      cur.redirects.push({ op: v, target: nx.w })
      p++
      continue
    }
    if (v === '|') {
      endCommand()
      continue
    }
    // && || ;
    if (v === ';' && cur.words.length === 0 && cmds.length === 0) continue
    endCommand()
    items.push({ pipeline: { commands: cmds }, next: v as '&&' | '||' | ';' })
    cmds = []
  }
  if (cur.words.length || cur.redirects.length) cmds.push(cur)
  else if (cmds.length) throw new ParseError("syntax error: unexpected end of file")
  if (cmds.length) items.push({ pipeline: { commands: cmds }, next: null })
  else if (items.length && items[items.length - 1].next !== ';') throw new ParseError("syntax error: unexpected end of file")
  return items
}

/** 通配符 → 正则 */
export function globToRegex(pat: string): RegExp {
  let re = '^'
  for (let i = 0; i < pat.length; i++) {
    const c = pat[i]
    if (c === '*') re += '[^/]*'
    else if (c === '?') re += '[^/]'
    else if (c === '[') {
      const end = pat.indexOf(']', i + 1)
      if (end < 0) re += '\\['
      else {
        let cls = pat.slice(i + 1, end)
        if (cls.startsWith('!')) cls = '^' + cls.slice(1)
        re += '[' + cls.replace(/\\/g, '\\\\') + ']'
        i = end
      }
    } else re += c.replace(/[.+^${}()|\\]/g, '\\$&')
  }
  return new RegExp(re + '$')
}
