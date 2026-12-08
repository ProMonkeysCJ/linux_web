/**
 * bash 语法解析：词法 → 语法树。
 *
 * 支持：引号与转义、变量 / ${...} 参数展开、$(...) 与 `...` 命令替换、$((...)) 算术、通配符、
 * 管道、&& || ; &、重定向（> >> < 2> 2>&1 &> << <<< ）、here-doc、
 * if / for / for ((;;)) / while / until / case / { } / ( ) / 函数定义 / (( )) / [[ ]]、数组赋值。
 *
 * 词（Word）保留「片段」结构，变量等在执行时才展开（循环里每一轮的值不同）。
 * 输入不完整（缺 done、引号没闭合、行尾是 | 等）时抛 IncompleteError，终端据此显示「> 」继续输入。
 */

/* ============================== 类型 ============================== */

export type WordPart =
  | { t: 'lit'; v: string; q: boolean }
  | { t: 'tilde' }
  | { t: 'var'; name: string; index?: string; op?: string; arg?: string; len?: boolean; q: boolean }
  | { t: 'cmd'; src: string; q: boolean }
  | { t: 'arith'; src: string; q: boolean }

export interface Word {
  parts: WordPart[]
  raw: string
  /** 是否含有任何引号（用于识别关键字、here-doc 定界符） */
  quoted: boolean
}

export interface Redir {
  fd: number
  op: '>' | '>>' | '<' | '>&' | '<&' | '&>' | '&>>' | '<<' | '<<<' | '>|'
  target?: Word
  heredoc?: { body: string; expand: boolean }
}

export interface Assign {
  name: string
  index?: string
  value: Word | null
  array?: Word[]
  append: boolean
}

export type Node =
  | { k: 'simple'; assigns: Assign[]; words: Word[]; redirs: Redir[]; line: number }
  | { k: 'pipeline'; cmds: Node[]; bang: boolean }
  | { k: 'andor'; first: Node; rest: { op: '&&' | '||'; node: Node }[] }
  | { k: 'list'; items: Node[] }
  | { k: 'for'; name: string; words: Word[] | null; body: Node; redirs: Redir[] }
  | { k: 'cfor'; init: string; cond: string; step: string; body: Node; redirs: Redir[] }
  | { k: 'while'; until: boolean; cond: Node; body: Node; redirs: Redir[] }
  | { k: 'if'; branches: { cond: Node; body: Node }[]; else?: Node; redirs: Redir[] }
  | { k: 'case'; word: Word; items: { patterns: Word[]; body: Node }[]; redirs: Redir[] }
  | { k: 'group'; body: Node; subshell: boolean; redirs: Redir[] }
  | { k: 'func'; name: string; body: Node }
  | { k: 'arith'; src: string; redirs: Redir[] }
  | { k: 'dbracket'; words: Word[]; redirs: Redir[] }

export class ParseError extends Error {}
/** 输入还没写完（终端应显示续行提示符） */
export class IncompleteError extends ParseError {}

/* ============================== 词法 ============================== */

type Tok =
  | { t: 'word'; w: Word; line: number }
  | { t: 'op'; v: string; fd?: number; heredoc?: { delim: string; expand: boolean; strip: boolean; body?: string }; line: number }
  | { t: 'arith'; src: string; line: number }
  | { t: 'dbracket'; words: Word[]; line: number }
  | { t: 'eof'; line: number }

const META = ' \t\n|&;()<>'
const RESERVED_BEFORE_CMD = new Set(['then', 'do', 'else', 'elif', 'if', 'while', 'until', '{', '!', 'for', 'time'])

/** 从 i 开始（i 指向开括号之后）找到匹配的右括号，返回右括号下标；尊重引号与嵌套 */
function matchParen(s: string, i: number, open = '(', close = ')'): number {
  let depth = 1
  while (i < s.length) {
    const c = s[i]
    if (c === '\\') {
      i += 2
      continue
    }
    if (c === "'") {
      const e = s.indexOf("'", i + 1)
      if (e < 0) return -1
      i = e + 1
      continue
    }
    if (c === '"') {
      i = skipDouble(s, i + 1)
      if (i < 0) return -1
      continue
    }
    if (c === '`') {
      const e = s.indexOf('`', i + 1)
      if (e < 0) return -1
      i = e + 1
      continue
    }
    if (c === open) depth++
    else if (c === close) {
      depth--
      if (depth === 0) return i
    }
    i++
  }
  return -1
}
function skipDouble(s: string, i: number): number {
  while (i < s.length) {
    const c = s[i]
    if (c === '\\') {
      i += 2
      continue
    }
    if (c === '"') return i + 1
    if (c === '$' && s[i + 1] === '(') {
      const e = matchParen(s, i + 2)
      if (e < 0) return -1
      i = e + 1
      continue
    }
    if (c === '`') {
      const e = s.indexOf('`', i + 1)
      if (e < 0) return -1
      i = e + 1
      continue
    }
    i++
  }
  return -1
}

const SPECIAL_VARS = '?#@*$!0123456789-'

/**
 * 读取 $ 开头的展开（i 指向 $ 之后），返回片段与新位置；不是展开时返回 null
 */
function readDollar(s: string, i: number, q: boolean): { part: WordPart; end: number } | null {
  const c = s[i]
  if (c === '(' && s[i + 1] === '(') {
    // $(( ... ))
    const e = matchParen(s, i + 2)
    if (e < 0 || s[e + 1] !== ')') throw new IncompleteError('unexpected EOF while looking for matching `))\'')
    return { part: { t: 'arith', src: s.slice(i + 2, e), q }, end: e + 2 }
  }
  if (c === '(') {
    const e = matchParen(s, i + 1)
    if (e < 0) throw new IncompleteError("unexpected EOF while looking for matching `)'")
    return { part: { t: 'cmd', src: s.slice(i + 1, e), q }, end: e + 1 }
  }
  if (c === '{') {
    const e = matchParen(s, i + 1, '{', '}')
    if (e < 0) throw new IncompleteError("unexpected EOF while looking for matching `}'")
    return { part: parseBrace(s.slice(i + 1, e), q), end: e + 1 }
  }
  if (c !== undefined && SPECIAL_VARS.includes(c)) return { part: { t: 'var', name: c, q }, end: i + 1 }
  const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i))
  if (m) return { part: { t: 'var', name: m[0], q }, end: i + m[0].length }
  return null
}

/** 解析 ${...} 内部 */
function parseBrace(inner: string, q: boolean): WordPart {
  if (inner.startsWith('#') && inner.length > 1 && /^#([A-Za-z_]\w*|[@*#?0-9])(\[[^\]]*\])?$/.test(inner)) {
    const m = /^#([A-Za-z_]\w*|[@*#?0-9])(?:\[([^\]]*)\])?$/.exec(inner)!
    return { t: 'var', name: m[1], index: m[2], len: true, q }
  }
  const m = /^([A-Za-z_]\w*|[@*#?$!0-9]+)(?:\[([^\]]*)\])?/.exec(inner)
  if (!m) throw new ParseError(`\${${inner}}: bad substitution`)
  const rest = inner.slice(m[0].length)
  if (!rest) return { t: 'var', name: m[1], index: m[2], q }
  const op = /^(:-|:=|:\+|:\?|-|=|\+|\?|##|#|%%|%|\/\/|\/#|\/%|\/|\^\^|\^|,,|,|:)/.exec(rest)
  if (!op) throw new ParseError(`\${${inner}}: bad substitution`)
  return { t: 'var', name: m[1], index: m[2], op: op[0], arg: rest.slice(op[0].length), q }
}

/** 把一段文本按「单词」规则切成片段（用于 ${x:-默认值} 的参数、here-doc 正文等） */
export function lexWordString(s: string, heredoc = false): Word {
  const parts: WordPart[] = []
  let i = 0
  let lit = ''
  const flush = (q: boolean) => {
    if (lit) parts.push({ t: 'lit', v: lit, q })
    lit = ''
  }
  if (!heredoc && s[0] === '~' && (s.length === 1 || s[1] === '/' || s[1] === ':')) {
    parts.push({ t: 'tilde' })
    i = 1
  }
  while (i < s.length) {
    const c = s[i]
    if (c === '\\' && i + 1 < s.length && (!heredoc || '$`\\'.includes(s[i + 1]))) {
      lit += s[i + 1]
      i += 2
      continue
    }
    if (c === '$') {
      const r = readDollar(s, i + 1, heredoc)
      if (r) {
        flush(heredoc)
        parts.push(r.part)
        i = r.end
        continue
      }
    }
    if (c === '`') {
      const e = s.indexOf('`', i + 1)
      if (e >= 0) {
        flush(heredoc)
        parts.push({ t: 'cmd', src: s.slice(i + 1, e), q: heredoc })
        i = e + 1
        continue
      }
    }
    if (!heredoc && c === "'") {
      const e = s.indexOf("'", i + 1)
      if (e >= 0) {
        flush(false)
        parts.push({ t: 'lit', v: s.slice(i + 1, e), q: true })
        i = e + 1
        continue
      }
    }
    if (!heredoc && c === '"') {
      const e = skipDouble(s, i + 1)
      if (e >= 0) {
        flush(false)
        parts.push(...lexDouble(s.slice(i + 1, e - 1)))
        i = e
        continue
      }
    }
    lit += c
    i++
  }
  flush(heredoc)
  return { parts, raw: s, quoted: heredoc }
}

/** 双引号内部 → 片段（全部 q: true） */
function lexDouble(s: string): WordPart[] {
  const parts: WordPart[] = []
  let lit = ''
  let i = 0
  const flush = () => {
    if (lit) parts.push({ t: 'lit', v: lit, q: true })
    lit = ''
  }
  while (i < s.length) {
    const c = s[i]
    if (c === '\\' && i + 1 < s.length && '$`"\\\n'.includes(s[i + 1])) {
      if (s[i + 1] !== '\n') lit += s[i + 1]
      i += 2
      continue
    }
    if (c === '$') {
      const r = readDollar(s, i + 1, true)
      if (r) {
        flush()
        parts.push(r.part)
        i = r.end
        continue
      }
    }
    if (c === '`') {
      const e = s.indexOf('`', i + 1)
      if (e < 0) throw new IncompleteError('unexpected EOF while looking for matching ``\'')
      flush()
      parts.push({ t: 'cmd', src: s.slice(i + 1, e), q: true })
      i = e + 1
      continue
    }
    lit += c
    i++
  }
  flush()
  if (!parts.length) parts.push({ t: 'lit', v: '', q: true })
  return parts
}

export function tokenize(src: string): Tok[] {
  const toks: Tok[] = []
  let i = 0
  let line = 1
  const n = src.length
  const pendingHeredocs: Extract<Tok, { t: 'op' }>[] = []

  const atCommandStart = () => {
    const p = toks[toks.length - 1]
    if (!p) return true
    if (p.t === 'op') return [';', '\n', '&&', '||', '|', '(', '&', ';;'].includes(p.v)
    if (p.t === 'word') return !p.w.quoted && RESERVED_BEFORE_CMD.has(p.w.raw)
    return false
  }

  const readWord = (plainOps = false): Word => {
    const parts: WordPart[] = []
    let lit = ''
    const start = i
    let quoted = false
    const flush = () => {
      if (lit) parts.push({ t: 'lit', v: lit, q: false })
      lit = ''
    }
    while (i < n) {
      const c = src[i]
      if (plainOps ? c === ' ' || c === '\t' || c === '\n' : META.includes(c)) break
      if (c === '\\') {
        if (src[i + 1] === '\n') {
          i += 2
          line++
          continue
        }
        if (i + 1 >= n) throw new IncompleteError('unexpected EOF after \\')
        flush()
        parts.push({ t: 'lit', v: src[i + 1], q: true })
        quoted = true
        i += 2
        continue
      }
      if (c === "'") {
        const e = src.indexOf("'", i + 1)
        if (e < 0) throw new IncompleteError("unexpected EOF while looking for matching `''")
        flush()
        parts.push({ t: 'lit', v: src.slice(i + 1, e), q: true })
        line += (src.slice(i, e).match(/\n/g) ?? []).length
        quoted = true
        i = e + 1
        continue
      }
      if (c === '"') {
        const e = skipDouble(src, i + 1)
        if (e < 0) throw new IncompleteError('unexpected EOF while looking for matching `"\'')
        flush()
        parts.push(...lexDouble(src.slice(i + 1, e - 1)))
        line += (src.slice(i, e).match(/\n/g) ?? []).length
        quoted = true
        i = e
        continue
      }
      if (c === '$') {
        const r = readDollar(src, i + 1, false)
        if (r) {
          flush()
          parts.push(r.part)
          line += (src.slice(i, r.end).match(/\n/g) ?? []).length
          i = r.end
          continue
        }
      }
      if (c === '`') {
        const e = src.indexOf('`', i + 1)
        if (e < 0) throw new IncompleteError('unexpected EOF while looking for matching ``\'')
        flush()
        parts.push({ t: 'cmd', src: src.slice(i + 1, e), q: false })
        i = e + 1
        continue
      }
      if (c === '~' && i === start && (i + 1 >= n || '/ \t\n;|&)'.includes(src[i + 1]))) {
        flush()
        parts.push({ t: 'tilde' })
        i++
        continue
      }
      lit += c
      i++
    }
    flush()
    return { parts, raw: src.slice(start, i), quoted }
  }

  const readHeredocBodies = () => {
    for (const h of pendingHeredocs) {
      const info = h.heredoc!
      const lines: string[] = []
      for (;;) {
        if (i >= n) throw new IncompleteError(`here-document delimited by end-of-file (wanted \`${info.delim}')`)
        let e = src.indexOf('\n', i)
        if (e < 0) e = n
        let l = src.slice(i, e)
        i = e + 1
        line++
        if (info.strip) l = l.replace(/^\t+/, '')
        if (l === info.delim) break
        lines.push(l)
      }
      info.body = lines.length ? lines.join('\n') + '\n' : ''
    }
    pendingHeredocs.length = 0
  }

  while (i < n) {
    const c = src[i]
    if (c === ' ' || c === '\t') {
      i++
      continue
    }
    if (c === '\\' && src[i + 1] === '\n') {
      i += 2
      line++
      continue
    }
    if (c === '#' && (i === 0 || ' \t\n;|&('.includes(src[i - 1]))) {
      while (i < n && src[i] !== '\n') i++
      continue
    }
    if (c === '\n') {
      toks.push({ t: 'op', v: '\n', line })
      i++
      line++
      if (pendingHeredocs.length) readHeredocBodies()
      continue
    }
    // (( 算术命令 ))
    if (c === '(' && src[i + 1] === '(' && atCommandStart()) {
      const e = matchParen(src, i + 2)
      if (e < 0) throw new IncompleteError("unexpected EOF while looking for matching `))'")
      if (src[e + 1] === ')') {
        toks.push({ t: 'arith', src: src.slice(i + 2, e), line })
        i = e + 2
        continue
      }
    }
    // [[ 条件测试 ]]
    if (c === '[' && src[i + 1] === '[' && (i + 2 >= n || ' \t'.includes(src[i + 2])) && atCommandStart()) {
      let j = i + 2
      const words: Word[] = []
      for (;;) {
        while (j < n && (src[j] === ' ' || src[j] === '\t')) j++
        if (j >= n) throw new IncompleteError("unexpected EOF while looking for `]]'")
        if (src[j] === ']' && src[j + 1] === ']' && (j + 2 >= n || META.includes(src[j + 2]))) {
          j += 2
          break
        }
        i = j
        words.push(readWord(true))
        j = i
      }
      i = j
      toks.push({ t: 'dbracket', words, line })
      continue
    }
    // 重定向（可带 fd 前缀，如 2>）
    const fdm = /^(\d)(?=[<>])/.exec(src.slice(i, i + 2))
    const k = fdm ? i + 1 : i
    const ops3 = src.slice(k, k + 3)
    const ops2 = src.slice(k, k + 2)
    let op: string | null = null
    if (['<<<', '&>>', '<<-'].includes(ops3)) op = ops3
    else if (['>>', '<<', '>&', '<&', '&>', '>|', '&&', '||', ';;'].includes(ops2)) op = ops2
    else if ('|&;()<>'.includes(src[k])) op = src[k]
    if (op && fdm && !'<>'.includes(op[0])) op = null
    if (op) {
      const fd = fdm ? Number(fdm[1]) : undefined
      i = k + op.length
      if (op === '<<' || op === '<<-') {
        while (src[i] === ' ' || src[i] === '\t') i++
        const dw = readWord()
        if (!dw.raw) throw new ParseError("syntax error near unexpected token `newline'")
        const delim = dw.parts.map((p) => (p.t === 'lit' ? p.v : '')).join('')
        const tok = { t: 'op' as const, v: '<<', fd, heredoc: { delim, expand: !dw.quoted, strip: op === '<<-' }, line }
        toks.push(tok)
        pendingHeredocs.push(tok)
        continue
      }
      toks.push({ t: 'op', v: op, fd, line })
      continue
    }
    toks.push({ t: 'word', w: readWord(), line })
  }
  if (pendingHeredocs.length) readHeredocBodies()
  toks.push({ t: 'eof', line })
  return toks
}

/* ============================== 语法 ============================== */

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

class Parser {
  p = 0
  constructor(private toks: Tok[]) {}

  peek(o = 0): Tok {
    return this.toks[Math.min(this.p + o, this.toks.length - 1)]
  }
  next(): Tok {
    return this.toks[this.p++] ?? this.toks[this.toks.length - 1]
  }
  isOp(v: string, o = 0) {
    const t = this.peek(o)
    return t.t === 'op' && t.v === v
  }
  /** 当前 token 是否为未加引号的关键字 */
  isKw(v: string, o = 0) {
    const t = this.peek(o)
    return t.t === 'word' && !t.w.quoted && t.w.raw === v
  }
  kwAny(set: string[]) {
    const t = this.peek()
    return t.t === 'word' && !t.w.quoted && set.includes(t.w.raw)
  }
  fail(): never {
    const t = this.peek()
    if (t.t === 'eof') throw new IncompleteError('syntax error: unexpected end of file')
    const v = t.t === 'op' ? (t.v === '\n' ? 'newline' : t.v) : t.t === 'word' ? t.w.raw : t.t === 'arith' ? '((' : '[['
    throw new ParseError(`syntax error near unexpected token \`${v}'`)
  }
  expectKw(v: string) {
    if (!this.isKw(v)) this.fail()
    this.p++
  }
  skipNl() {
    while (this.isOp('\n')) this.p++
  }
  skipSep() {
    while (this.isOp('\n') || this.isOp(';')) this.p++
  }

  program(): Node {
    const items: Node[] = []
    this.skipSep()
    while (this.peek().t !== 'eof') {
      items.push(this.andOr())
      const t = this.peek()
      if (t.t === 'op' && (t.v === ';' || t.v === '\n' || t.v === '&')) {
        this.p++
        this.skipSep()
        continue
      }
      if (t.t !== 'eof') this.fail()
    }
    return { k: 'list', items }
  }

  /** 复合命令内部的语句列表，直到遇到 terminators 中的关键字（或右括号） */
  compoundList(terminators: string[], closeOp?: string): Node {
    const items: Node[] = []
    this.skipSep()
    for (;;) {
      const t = this.peek()
      if (t.t === 'eof') throw new IncompleteError('syntax error: unexpected end of file')
      if (this.kwAny(terminators) || (closeOp && this.isOp(closeOp))) break
      items.push(this.andOr())
      const s = this.peek()
      if (s.t === 'op' && (s.v === ';' || s.v === '\n' || s.v === '&')) {
        this.p++
        this.skipSep()
        continue
      }
      if (this.kwAny(terminators) || (closeOp && this.isOp(closeOp))) break
      if (s.t === 'eof') throw new IncompleteError('syntax error: unexpected end of file')
      this.fail()
    }
    if (!items.length) this.fail()
    return { k: 'list', items }
  }

  andOr(): Node {
    const first = this.pipeline()
    const rest: { op: '&&' | '||'; node: Node }[] = []
    while (this.isOp('&&') || this.isOp('||')) {
      const op = (this.next() as { v: '&&' | '||' }).v
      this.skipNl()
      if (this.peek().t === 'eof') throw new IncompleteError('syntax error: unexpected end of file')
      rest.push({ op, node: this.pipeline() })
    }
    return rest.length ? { k: 'andor', first, rest } : first
  }

  pipeline(): Node {
    let bang = false
    if (this.isKw('!')) {
      this.p++
      bang = true
    }
    const cmds = [this.command()]
    while (this.isOp('|')) {
      this.p++
      this.skipNl()
      if (this.peek().t === 'eof') throw new IncompleteError('syntax error: unexpected end of file')
      cmds.push(this.command())
    }
    return cmds.length === 1 && !bang ? cmds[0] : { k: 'pipeline', cmds, bang }
  }

  redirs(): Redir[] {
    const out: Redir[] = []
    for (;;) {
      const r = this.redir()
      if (!r) break
      out.push(r)
    }
    return out
  }

  redir(): Redir | null {
    const t = this.peek()
    if (t.t !== 'op' || !['>', '>>', '<', '>&', '<&', '&>', '&>>', '<<', '<<<', '>|'].includes(t.v)) return null
    this.p++
    if (t.v === '<<') return { fd: t.fd ?? 0, op: '<<', heredoc: { body: t.heredoc!.body ?? '', expand: t.heredoc!.expand } }
    const tw = this.peek()
    if (tw.t !== 'word') {
      if (tw.t === 'eof') throw new ParseError("syntax error near unexpected token `newline'")
      this.fail()
    }
    this.p++
    const op = t.v as Redir['op']
    const defFd = op === '<' || op === '<&' || op === '<<<' ? 0 : 1
    return { fd: t.fd ?? defFd, op, target: tw.w }
  }

  command(): Node {
    const t = this.peek()
    if (t.t === 'arith') {
      this.p++
      return { k: 'arith', src: t.src, redirs: this.redirs() }
    }
    if (t.t === 'dbracket') {
      this.p++
      return { k: 'dbracket', words: t.words, redirs: this.redirs() }
    }
    if (t.t === 'op' && t.v === '(') {
      this.p++
      const body = this.compoundList([], ')')
      if (!this.isOp(')')) this.fail()
      this.p++
      return { k: 'group', body, subshell: true, redirs: this.redirs() }
    }
    if (t.t === 'word' && !t.w.quoted) {
      switch (t.w.raw) {
        case '{': {
          this.p++
          const body = this.compoundList(['}'])
          this.expectKw('}')
          return { k: 'group', body, subshell: false, redirs: this.redirs() }
        }
        case 'if':
          return this.ifCmd()
        case 'for':
          return this.forCmd()
        case 'while':
        case 'until': {
          this.p++
          const cond = this.compoundList(['do'])
          this.expectKw('do')
          const body = this.compoundList(['done'])
          this.expectKw('done')
          return { k: 'while', until: t.w.raw === 'until', cond, body, redirs: this.redirs() }
        }
        case 'case':
          return this.caseCmd()
        case 'function': {
          this.p++
          const nt = this.next()
          if (nt.t !== 'word') this.fail()
          if (this.isOp('(') && this.isOp(')', 1)) this.p += 2
          this.skipNl()
          return { k: 'func', name: nt.w.raw, body: this.command() }
        }
        case 'then': case 'do': case 'done': case 'fi': case 'else': case 'elif': case 'esac': case '}': case 'in':
          this.fail()
      }
      // 函数定义：name() { ... }
      if (NAME_RE.test(t.w.raw) && this.isOp('(', 1) && this.isOp(')', 2)) {
        this.p += 3
        this.skipNl()
        if (this.peek().t === 'eof') throw new IncompleteError('syntax error: unexpected end of file')
        return { k: 'func', name: t.w.raw, body: this.command() }
      }
    }
    return this.simple()
  }

  simple(): Node {
    const assigns: Assign[] = []
    const words: Word[] = []
    const redirs: Redir[] = []
    const line = this.peek().line
    for (;;) {
      const r = this.redir()
      if (r) {
        redirs.push(r)
        continue
      }
      const t = this.peek()
      if (t.t !== 'word') break
      // 赋值：只在命令名之前
      if (!words.length) {
        const m = /^([A-Za-z_][A-Za-z0-9_]*)(\[[^\]]*\])?(\+?)=/.exec(t.w.raw)
        if (m && !(t.w.parts[0]?.t === 'lit' && t.w.parts[0].q)) {
          this.p++
          const name = m[1]
          const index = m[2]?.slice(1, -1)
          const append = m[3] === '+'
          const valueRaw = t.w.raw.slice(m[0].length)
          // 数组赋值 name=( a b c )
          if (valueRaw === '' && this.isOp('(')) {
            this.p++
            const arr: Word[] = []
            for (;;) {
              this.skipNl()
              const a = this.peek()
              if (a.t === 'op' && a.v === ')') {
                this.p++
                break
              }
              if (a.t === 'eof') throw new IncompleteError("unexpected EOF while looking for matching `)'")
              if (a.t !== 'word') this.fail()
              arr.push(a.w)
              this.p++
            }
            assigns.push({ name, index, value: null, array: arr, append })
          } else assigns.push({ name, index, value: lexWordString(valueRaw), append })
          continue
        }
      }
      words.push(t.w)
      this.p++
    }
    if (!assigns.length && !words.length && !redirs.length) this.fail()
    return { k: 'simple', assigns, words, redirs, line }
  }

  ifCmd(): Node {
    this.expectKw('if')
    const branches: { cond: Node; body: Node }[] = []
    let elseBody: Node | undefined
    const cond = this.compoundList(['then'])
    this.expectKw('then')
    branches.push({ cond, body: this.compoundList(['elif', 'else', 'fi']) })
    for (;;) {
      if (this.isKw('elif')) {
        this.p++
        const c = this.compoundList(['then'])
        this.expectKw('then')
        branches.push({ cond: c, body: this.compoundList(['elif', 'else', 'fi']) })
        continue
      }
      if (this.isKw('else')) {
        this.p++
        elseBody = this.compoundList(['fi'])
      }
      break
    }
    this.expectKw('fi')
    return { k: 'if', branches, else: elseBody, redirs: this.redirs() }
  }

  forCmd(): Node {
    this.expectKw('for')
    const t = this.peek()
    if (t.t === 'arith') {
      this.p++
      const [init = '', cond = '', step = ''] = t.src.split(';')
      this.skipSep()
      const body = this.doGroup()
      return { k: 'cfor', init, cond, step, body, redirs: this.redirs() }
    }
    const nt = this.next()
    if (nt.t !== 'word' || !NAME_RE.test(nt.w.raw)) {
      if (nt.t === 'eof') throw new IncompleteError('syntax error: unexpected end of file')
      this.p--
      this.fail()
    }
    this.skipNl()
    let words: Word[] | null = null
    if (this.isKw('in')) {
      this.p++
      words = []
      while (this.peek().t === 'word') words.push((this.next() as { w: Word }).w)
    }
    const s = this.peek()
    if (s.t === 'op' && (s.v === ';' || s.v === '\n')) this.p++
    else if (s.t === 'eof') throw new IncompleteError('syntax error: unexpected end of file')
    this.skipSep()
    const body = this.doGroup()
    return { k: 'for', name: nt.w.raw, words, body, redirs: this.redirs() }
  }

  doGroup(): Node {
    if (this.peek().t === 'eof') throw new IncompleteError('syntax error: unexpected end of file')
    if (this.isKw('{')) {
      this.p++
      const b = this.compoundList(['}'])
      this.expectKw('}')
      return b
    }
    this.expectKw('do')
    const body = this.compoundList(['done'])
    this.expectKw('done')
    return body
  }

  caseCmd(): Node {
    this.expectKw('case')
    const wt = this.next()
    if (wt.t !== 'word') {
      if (wt.t === 'eof') throw new IncompleteError('syntax error: unexpected end of file')
      this.p--
      this.fail()
    }
    this.skipNl()
    this.expectKw('in')
    this.skipSep()
    const items: { patterns: Word[]; body: Node }[] = []
    for (;;) {
      this.skipSep()
      if (this.isKw('esac')) {
        this.p++
        break
      }
      if (this.peek().t === 'eof') throw new IncompleteError('syntax error: unexpected end of file')
      if (this.isOp('(')) this.p++
      const patterns: Word[] = []
      for (;;) {
        const pt = this.next()
        if (pt.t !== 'word') {
          if (pt.t === 'eof') throw new IncompleteError('syntax error: unexpected end of file')
          this.p--
          this.fail()
        }
        patterns.push(pt.w)
        if (this.isOp('|')) {
          this.p++
          continue
        }
        break
      }
      if (!this.isOp(')')) this.fail()
      this.p++
      this.skipSep()
      let body: Node = { k: 'list', items: [] }
      if (!this.isOp(';;') && !this.isKw('esac')) body = this.compoundList(['esac'], ';;')
      if (this.isOp(';;')) this.p++
      items.push({ patterns, body })
    }
    return { k: 'case', word: wt.w, items, redirs: this.redirs() }
  }
}

export function parseScript(src: string): Node {
  return new Parser(tokenize(src)).program()
}

/** 输入是否还没写完（需要续行） */
export function isIncomplete(src: string): boolean {
  try {
    parseScript(src)
    return false
  } catch (e) {
    return e instanceof IncompleteError
  }
}

/* ============================== 通配符 ============================== */

/** 通配符 → 正则 */
export function globToRegex(pat: string, anchored = true): RegExp {
  return new RegExp((anchored ? '^' : '') + globSource(pat) + (anchored ? '$' : ''))
}
/** anyChar=true：* 和 ? 也能匹配 /（用于 case、[[ == ]]、${x#pattern} 等字符串匹配） */
export function globSource(pat: string, anyChar = false): string {
  const star = anyChar ? '[\\s\\S]*' : '[^/]*'
  const one = anyChar ? '[\\s\\S]' : '[^/]'
  let re = ''
  for (let i = 0; i < pat.length; i++) {
    const c = pat[i]
    if (c === '\\' && i + 1 < pat.length) {
      re += pat[++i].replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
    } else if (c === '*') re += star
    else if (c === '?') re += one
    else if (c === '[') {
      const end = pat.indexOf(']', i + 2)
      if (end < 0) re += '\\['
      else {
        let cls = pat.slice(i + 1, end)
        if (cls.startsWith('!')) cls = '^' + cls.slice(1)
        re += '[' + cls.replace(/\\/g, '\\\\') + ']'
        i = end
      }
    } else re += c.replace(/[.+^${}()|\\/]/g, '\\$&')
  }
  return re
}
