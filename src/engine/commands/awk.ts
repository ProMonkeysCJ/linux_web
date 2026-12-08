import type { CommandDef, IO, Shell } from '../shell'
import { breToJs } from './util'

/**
 * 迷你 awk 解释器：覆盖日常 99% 的用法
 *  - 模式：BEGIN / END / 正则 /re/ / 表达式（$3 > 100、$1 == "root"、NR > 1 && $2 ~ /x/）
 *  - 语句：print、printf、if/else、for (k in arr)、for(;;)、while、next、{ } 块
 *  - 表达式：字段 $N / $NF、变量、关联数组、算术、比较、拼接、~ !~、&& || !、++ -- += 等、三元
 *  - 内置：NR NF FS OFS FILENAME；length substr index split tolower toupper sprintf int gsub sub
 */

type Val = string | number
type Tok = { t: 'num' | 'str' | 'name' | 'regex' | 'op' | 'nl' | 'eof' | 'func'; v: string }

class AwkError extends Error {}

function lex(src: string): Tok[] {
  const toks: Tok[] = []
  let i = 0
  const prevIsOperand = () => {
    const p = toks[toks.length - 1]
    return !!p && (p.t === 'num' || p.t === 'str' || p.t === 'name' || p.t === 'func' || (p.t === 'op' && (p.v === ')' || p.v === ']' || p.v === '$' || p.v === '++' || p.v === '--')))
  }
  while (i < src.length) {
    const c = src[i]
    if (c === ' ' || c === '\t' || c === '\r') {
      i++
      continue
    }
    if (c === '\\' && src[i + 1] === '\n') {
      i += 2
      continue
    }
    if (c === '\n' || c === ';') {
      toks.push({ t: 'nl', v: c })
      i++
      continue
    }
    if (c === '#') {
      while (i < src.length && src[i] !== '\n') i++
      continue
    }
    if (/[0-9.]/.test(c) && /[0-9]/.test(src[i + 1] ?? c)) {
      const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i))!
      toks.push({ t: 'num', v: m[0] })
      i += m[0].length
      continue
    }
    if (/[0-9]/.test(c)) {
      toks.push({ t: 'num', v: c })
      i++
      continue
    }
    if (c === '"') {
      let s = ''
      i++
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '\\') {
          const n = src[i + 1]
          s += n === 'n' ? '\n' : n === 't' ? '\t' : n === '"' ? '"' : n === '\\' ? '\\' : n === '/' ? '/' : '\\' + n
          i += 2
        } else s += src[i++]
      }
      if (i >= src.length) throw new AwkError('runaway string constant')
      i++
      toks.push({ t: 'str', v: s })
      continue
    }
    if (c === '/' && !prevIsOperand()) {
      let s = ''
      i++
      while (i < src.length && src[i] !== '/') {
        if (src[i] === '\\' && src[i + 1] === '/') {
          s += '/'
          i += 2
        } else s += src[i++]
      }
      if (i >= src.length) throw new AwkError('unterminated regexp')
      i++
      toks.push({ t: 'regex', v: s })
      continue
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!
      i += m[0].length
      toks.push({ t: src[i] === '(' && BUILTINS.has(m[0]) ? 'func' : 'name', v: m[0] })
      continue
    }
    const three = src.slice(i, i + 3)
    const two = src.slice(i, i + 2)
    if (['**='].includes(three)) {
      toks.push({ t: 'op', v: three })
      i += 3
      continue
    }
    if (['&&', '||', '==', '!=', '<=', '>=', '++', '--', '+=', '-=', '*=', '/=', '%=', '!~', '**', '>>'].includes(two)) {
      toks.push({ t: 'op', v: two })
      i += 2
      continue
    }
    if ('{}()[];,$+-*/%<>=!~?:^|'.includes(c)) {
      toks.push({ t: 'op', v: c })
      i++
      continue
    }
    throw new AwkError(`syntax error at source line 1: unexpected character '${c}'`)
  }
  toks.push({ t: 'eof', v: '' })
  return toks
}

const BUILTINS = new Set(['length', 'substr', 'index', 'split', 'tolower', 'toupper', 'sprintf', 'int', 'gsub', 'sub', 'match', 'printf_', 'sqrt', 'rand'])

/* ---------------- AST ---------------- */
type Expr =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'regex'; v: string }
  | { k: 'field'; e: Expr }
  | { k: 'var'; name: string }
  | { k: 'idx'; name: string; e: Expr }
  | { k: 'bin'; op: string; a: Expr; b: Expr }
  | { k: 'un'; op: string; e: Expr }
  | { k: 'assign'; op: string; target: Expr; e: Expr }
  | { k: 'incdec'; op: string; prefix: boolean; target: Expr }
  | { k: 'call'; name: string; args: Expr[] }
  | { k: 'cond'; c: Expr; a: Expr; b: Expr }
  | { k: 'in'; key: Expr; arr: string }
  | { k: 'group'; e: Expr }

type Stmt =
  | { k: 'print'; args: Expr[]; redirect?: { op: string; e: Expr } }
  | { k: 'printf'; args: Expr[] }
  | { k: 'expr'; e: Expr }
  | { k: 'if'; c: Expr; a: Stmt; b?: Stmt }
  | { k: 'forin'; v: string; arr: string; body: Stmt }
  | { k: 'for'; init?: Stmt; c?: Expr; step?: Stmt; body: Stmt }
  | { k: 'while'; c: Expr; body: Stmt }
  | { k: 'block'; body: Stmt[] }
  | { k: 'next' }
  | { k: 'exit' }
  | { k: 'delete'; name: string; e?: Expr }

interface Rule {
  pattern: 'BEGIN' | 'END' | Expr | null
  range?: Expr
  action: Stmt[] | null
}

class Parser {
  p = 0
  constructor(private toks: Tok[]) {}
  peek(o = 0) {
    return this.toks[this.p + o]
  }
  next() {
    return this.toks[this.p++]
  }
  is(v: string) {
    const t = this.peek()
    return t.t === 'op' && t.v === v
  }
  eat(v: string) {
    if (!this.is(v)) throw new AwkError(`syntax error near '${this.peek().v || 'end of program'}' (expected '${v}')`)
    this.p++
  }
  skipNl() {
    while (this.peek().t === 'nl') this.p++
  }
  program(): Rule[] {
    const rules: Rule[] = []
    this.skipNl()
    while (this.peek().t !== 'eof') {
      let pattern: Rule['pattern'] = null
      let range: Expr | undefined
      const t = this.peek()
      if (t.t === 'name' && (t.v === 'BEGIN' || t.v === 'END')) {
        this.p++
        pattern = t.v
      } else if (!this.is('{')) {
        pattern = this.expr()
        if (this.is(',')) {
          this.p++
          range = this.expr()
        }
      }
      let action: Stmt[] | null = null
      if (this.is('{')) action = this.block()
      rules.push({ pattern, range, action })
      this.skipNl()
    }
    return rules
  }
  block(): Stmt[] {
    this.eat('{')
    const body: Stmt[] = []
    this.skipNl()
    while (!this.is('}')) {
      if (this.peek().t === 'eof') throw new AwkError("syntax error: missing '}'")
      body.push(this.stmt())
      this.skipNl()
    }
    this.eat('}')
    return body
  }
  simpleOrBlock(): Stmt {
    this.skipNl()
    if (this.is('{')) return { k: 'block', body: this.block() }
    const s = this.stmt()
    return s
  }
  stmt(): Stmt {
    const t = this.peek()
    if (t.t === 'op' && t.v === '{') return { k: 'block', body: this.block() }
    if (t.t === 'name') {
      switch (t.v) {
        case 'print': {
          this.p++
          const args: Expr[] = []
          if (!this.endOfSimple() && !this.is('>')) {
            args.push(this.expr(true))
            while (this.is(',')) {
              this.p++
              args.push(this.expr(true))
            }
          }
          let redirect
          if (this.is('>') || this.is('>>')) {
            const op = this.next().v
            redirect = { op, e: this.primary() }
          }
          return { k: 'print', args, redirect }
        }
        case 'printf': {
          this.p++
          const paren = this.is('(')
          if (paren) this.p++
          const args = [this.expr(true)]
          while (this.is(',')) {
            this.p++
            args.push(this.expr(true))
          }
          if (paren) this.eat(')')
          return { k: 'printf', args }
        }
        case 'if': {
          this.p++
          this.eat('(')
          const c = this.expr()
          this.eat(')')
          const a = this.simpleOrBlock()
          // else 可能在换行/分号之后
          const save = this.p
          this.skipNl()
          if (this.peek().t === 'name' && this.peek().v === 'else') {
            this.p++
            return { k: 'if', c, a, b: this.simpleOrBlock() }
          }
          this.p = save
          return { k: 'if', c, a }
        }
        case 'for': {
          this.p++
          this.eat('(')
          if (this.peek().t === 'name' && this.peek(1).t === 'name' && this.peek(1).v === 'in') {
            const v = this.next().v
            this.p++
            const arr = this.next().v
            this.eat(')')
            return { k: 'forin', v, arr, body: this.simpleOrBlock() }
          }
          const init = this.is(';') || this.peek().t === 'nl' ? undefined : { k: 'expr' as const, e: this.expr() }
          this.next()
          const c = this.peek().t === 'nl' ? undefined : this.expr()
          this.next()
          const step = this.is(')') ? undefined : { k: 'expr' as const, e: this.expr() }
          this.eat(')')
          return { k: 'for', init, c, step, body: this.simpleOrBlock() }
        }
        case 'while': {
          this.p++
          this.eat('(')
          const c = this.expr()
          this.eat(')')
          return { k: 'while', c, body: this.simpleOrBlock() }
        }
        case 'next':
          this.p++
          return { k: 'next' }
        case 'exit':
          this.p++
          return { k: 'exit' }
        case 'delete': {
          this.p++
          const name = this.next().v
          if (this.is('[')) {
            this.p++
            const e = this.expr()
            this.eat(']')
            return { k: 'delete', name, e }
          }
          return { k: 'delete', name }
        }
      }
    }
    return { k: 'expr', e: this.expr() }
  }
  endOfSimple() {
    const t = this.peek()
    return t.t === 'nl' || t.t === 'eof' || (t.t === 'op' && t.v === '}')
  }

  /* ----- 表达式（优先级从低到高） ----- */
  expr(noGt = false): Expr {
    return this.ternary(noGt)
  }
  ternary(noGt: boolean): Expr {
    const c = this.assign(noGt)
    if (this.is('?')) {
      this.p++
      const a = this.ternary(noGt)
      this.eat(':')
      const b = this.ternary(noGt)
      return { k: 'cond', c, a, b }
    }
    return c
  }
  assign(noGt: boolean): Expr {
    const left = this.or(noGt)
    const t = this.peek()
    if (t.t === 'op' && ['=', '+=', '-=', '*=', '/=', '%=', '^=', '**='].includes(t.v) && (left.k === 'var' || left.k === 'idx' || left.k === 'field')) {
      this.p++
      return { k: 'assign', op: t.v, target: left, e: this.assign(noGt) }
    }
    return left
  }
  or(noGt: boolean): Expr {
    let a = this.and(noGt)
    while (this.is('||')) {
      this.p++
      this.skipNl()
      a = { k: 'bin', op: '||', a, b: this.and(noGt) }
    }
    return a
  }
  and(noGt: boolean): Expr {
    let a = this.inExpr(noGt)
    while (this.is('&&')) {
      this.p++
      this.skipNl()
      a = { k: 'bin', op: '&&', a, b: this.inExpr(noGt) }
    }
    return a
  }
  inExpr(noGt: boolean): Expr {
    let a = this.match(noGt)
    while (this.peek().t === 'name' && this.peek().v === 'in') {
      this.p++
      a = { k: 'in', key: a, arr: this.next().v }
    }
    return a
  }
  match(noGt: boolean): Expr {
    let a = this.compare(noGt)
    while (this.is('~') || this.is('!~')) {
      const op = this.next().v
      a = { k: 'bin', op, a, b: this.compare(noGt) }
    }
    return a
  }
  compare(noGt: boolean): Expr {
    const a = this.concat()
    const t = this.peek()
    if (t.t === 'op' && ['<', '<=', '==', '!=', '>=', ...(noGt ? [] : ['>'])].includes(t.v)) {
      this.p++
      return { k: 'bin', op: t.v, a, b: this.concat() }
    }
    return a
  }
  concat(): Expr {
    let a = this.additive()
    while (this.startsPrimary()) a = { k: 'bin', op: 'cat', a, b: this.additive() }
    return a
  }
  startsPrimary() {
    const t = this.peek()
    if (t.t === 'num' || t.t === 'str' || t.t === 'func') return true
    if (t.t === 'name') return !['in', 'else'].includes(t.v)
    if (t.t === 'op') return t.v === '$' || t.v === '(' || t.v === '!' || t.v === '++' || t.v === '--'
    return false
  }
  additive(): Expr {
    let a = this.mult()
    while (this.is('+') || this.is('-')) {
      const op = this.next().v
      a = { k: 'bin', op, a, b: this.mult() }
    }
    return a
  }
  mult(): Expr {
    let a = this.unary()
    while (this.is('*') || this.is('/') || this.is('%')) {
      const op = this.next().v
      a = { k: 'bin', op, a, b: this.unary() }
    }
    return a
  }
  unary(): Expr {
    if (this.is('!')) {
      this.p++
      return { k: 'un', op: '!', e: this.unary() }
    }
    if (this.is('-')) {
      this.p++
      return { k: 'un', op: '-', e: this.unary() }
    }
    if (this.is('+')) {
      this.p++
      return { k: 'un', op: '+', e: this.unary() }
    }
    return this.power()
  }
  power(): Expr {
    const a = this.postfix()
    if (this.is('^') || this.is('**')) {
      this.p++
      return { k: 'bin', op: '^', a, b: this.unary() }
    }
    return a
  }
  postfix(): Expr {
    if (this.is('++') || this.is('--')) {
      const op = this.next().v
      return { k: 'incdec', op, prefix: true, target: this.primary() }
    }
    const e = this.primary()
    if ((this.is('++') || this.is('--')) && (e.k === 'var' || e.k === 'idx' || e.k === 'field')) {
      const op = this.next().v
      return { k: 'incdec', op, prefix: false, target: e }
    }
    return e
  }
  primary(): Expr {
    const t = this.next()
    if (t.t === 'num') return { k: 'num', v: parseFloat(t.v) }
    if (t.t === 'str') return { k: 'str', v: t.v }
    if (t.t === 'regex') return { k: 'regex', v: t.v }
    if (t.t === 'op' && t.v === '$') return { k: 'field', e: this.primaryForField() }
    if (t.t === 'op' && t.v === '(') {
      const e = this.expr()
      this.eat(')')
      return { k: 'group', e }
    }
    if (t.t === 'func') {
      this.eat('(')
      const args: Expr[] = []
      if (!this.is(')')) {
        args.push(this.expr())
        while (this.is(',')) {
          this.p++
          args.push(this.expr())
        }
      }
      this.eat(')')
      return { k: 'call', name: t.v, args }
    }
    if (t.t === 'name') {
      if (t.v === 'length') return { k: 'call', name: 'length', args: [] }
      if (this.is('[')) {
        this.p++
        let e = this.expr()
        while (this.is(',')) {
          this.p++
          e = { k: 'bin', op: 'cat', a: { k: 'bin', op: 'cat', a: e, b: { k: 'str', v: '\x1c' } }, b: this.expr() }
        }
        this.eat(']')
        return { k: 'idx', name: t.v, e }
      }
      return { k: 'var', name: t.v }
    }
    throw new AwkError(`syntax error near '${t.v || 'end of program'}'`)
  }
  primaryForField(): Expr {
    if (this.is('(')) return this.primary()
    const t = this.peek()
    if (t.t === 'num') {
      this.p++
      return { k: 'num', v: parseFloat(t.v) }
    }
    if (t.t === 'name') {
      this.p++
      return { k: 'var', name: t.v }
    }
    if (this.is('$')) {
      this.p++
      return { k: 'field', e: this.primaryForField() }
    }
    throw new AwkError('syntax error after $')
  }
}

/* ---------------- 执行 ---------------- */
class Next extends Error {}
class Exit extends Error {}

const looksNum = (s: string) => /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?\s*$/.test(s)
const toNum = (v: Val): number => (typeof v === 'number' ? v : parseFloat(v) || 0)
const toStr = (v: Val): string => (typeof v === 'number' ? (Number.isInteger(v) ? String(v) : String(+v.toPrecision(6))) : v)

function fmt(format: string, args: Val[]): string {
  let i = 0
  return format.replace(/%([-+ 0#]*)(\d+|\*)?(?:\.(\d+))?([sdifcxXoeEgG%])/g, (_m, flags: string, w: string, prec: string, conv: string) => {
    if (conv === '%') return '%'
    const v = args[i++] ?? ''
    let s: string
    switch (conv) {
      case 'd':
      case 'i':
        s = String(Math.trunc(toNum(v)))
        break
      case 'f':
        s = toNum(v).toFixed(prec ? +prec : 6)
        break
      case 'e':
      case 'E':
        s = toNum(v).toExponential(prec ? +prec : 6)
        break
      case 'g':
      case 'G':
        s = String(+toNum(v).toPrecision(prec ? +prec : 6))
        break
      case 'x':
        s = Math.trunc(toNum(v)).toString(16)
        break
      case 'X':
        s = Math.trunc(toNum(v)).toString(16).toUpperCase()
        break
      case 'o':
        s = Math.trunc(toNum(v)).toString(8)
        break
      case 'c':
        s = typeof v === 'number' ? String.fromCharCode(v) : toStr(v)[0] ?? ''
        break
      default:
        s = toStr(v)
        if (prec) s = s.slice(0, +prec)
    }
    const width = w ? +w : 0
    if (s.length < width) s = flags.includes('-') ? s.padEnd(width) : s.padStart(width, flags.includes('0') && conv !== 's' ? '0' : ' ')
    return s
  })
}

export function runAwk(program: string, inputs: { name: string; content: string }[], fs: string | null, assigns: [string, string][], io: IO, sh: Shell): number {
  const rules = new Parser(lex(program)).program()
  const vars: Record<string, Val> = { NR: 0, NF: 0, FNR: 0, FS: fs ?? ' ', OFS: ' ', ORS: '\n', FILENAME: '', SUBSEP: '\x1c', RS: '\n' }
  for (const [k, v] of assigns) vars[k] = v
  const arrays: Record<string, Map<string, Val>> = {}
  let fields: string[] = ['']
  const rangeActive = new Map<number, boolean>()
  let out = ''
  const files = new Map<string, string>()
  const reCache = new Map<string, RegExp>()
  const re = (src: string, flags = '') => {
    const key = flags + '/' + src
    let r = reCache.get(key)
    if (!r) {
      try {
        r = new RegExp(breToJs(src, true), flags)
      } catch {
        throw new AwkError(`invalid regular expression /${src}/`)
      }
      reCache.set(key, r)
    }
    return r
  }

  const splitRecord = (line: string) => {
    const FS = toStr(vars.FS)
    let parts: string[]
    if (FS === ' ') parts = line.trim() === '' ? [] : line.trim().split(/[ \t\n]+/)
    else if (FS.length === 1 && FS !== '\\') parts = line === '' ? [] : line.split(FS)
    else parts = line === '' ? [] : line.split(re(FS))
    fields = [line, ...parts]
    vars.NF = parts.length
  }
  const rebuild = () => {
    const nf = toNum(vars.NF)
    while (fields.length - 1 < nf) fields.push('')
    fields.length = nf + 1
    fields[0] = fields.slice(1).join(toStr(vars.OFS))
  }
  const fieldVal = (n: number): Val => {
    if (n < 0) throw new AwkError(`trying to access out of range field ${n}`)
    const s = fields[n] ?? ''
    return looksNum(s) && s !== '' ? (s as Val) : s
  }
  const arr = (name: string) => (arrays[name] ??= new Map())

  const truthy = (v: Val, e: Expr): boolean => {
    if (e.k === 'regex') return re(e.v).test(fields[0])
    if (typeof v === 'number') return v !== 0
    // 字段等「看起来像数字」的字符串按数字判断
    if ((e.k === 'field' || e.k === 'var' || e.k === 'idx') && looksNum(v)) return toNum(v) !== 0
    return v !== ''
  }

  const lvalueSet = (target: Expr, v: Val) => {
    if (target.k === 'var') vars[target.name] = v
    else if (target.k === 'idx') arr(target.name).set(toStr(evalE(target.e)), v)
    else if (target.k === 'field') {
      const n = Math.trunc(toNum(evalE(target.e)))
      if (n === 0) splitRecord(toStr(v))
      else {
        while (fields.length <= n) fields.push('')
        fields[n] = toStr(v)
        if (n > toNum(vars.NF)) vars.NF = n
        rebuild()
      }
    }
  }
  const lvalueGet = (target: Expr): Val => evalE(target)

  const cmpVals = (a: Val, b: Val, ea: Expr, eb: Expr): number => {
    const numLike = (v: Val, e: Expr) => typeof v === 'number' || ((e.k === 'field' || e.k === 'var' || e.k === 'idx') && looksNum(v))
    if (numLike(a, ea) && numLike(b, eb)) return toNum(a) - toNum(b)
    const sa = toStr(a)
    const sb = toStr(b)
    return sa < sb ? -1 : sa > sb ? 1 : 0
  }

  function evalE(e: Expr): Val {
    switch (e.k) {
      case 'num':
        return e.v
      case 'str':
        return e.v
      case 'regex':
        return re(e.v).test(fields[0]) ? 1 : 0
      case 'group':
        return evalE(e.e)
      case 'field':
        return fieldVal(Math.trunc(toNum(evalE(e.e))))
      case 'var':
        if (e.name === 'NF' || e.name === 'NR') return toNum(vars[e.name])
        return vars[e.name] ?? ''
      case 'idx':
        return arr(e.name).get(toStr(evalE(e.e))) ?? ''
      case 'in':
        return arr(e.arr).has(toStr(evalE(e.key))) ? 1 : 0
      case 'cond':
        return truthy(evalE(e.c), e.c) ? evalE(e.a) : evalE(e.b)
      case 'un': {
        const v = evalE(e.e)
        if (e.op === '!') return truthy(v, e.e) ? 0 : 1
        if (e.op === '-') return -toNum(v)
        return toNum(v)
      }
      case 'incdec': {
        const old = toNum(lvalueGet(e.target))
        const nv = e.op === '++' ? old + 1 : old - 1
        lvalueSet(e.target, nv)
        return e.prefix ? nv : old
      }
      case 'assign': {
        let v = evalE(e.e)
        if (e.op !== '=') {
          const cur = toNum(lvalueGet(e.target))
          const r = toNum(v)
          v = e.op === '+=' ? cur + r : e.op === '-=' ? cur - r : e.op === '*=' ? cur * r : e.op === '/=' ? cur / r : e.op === '%=' ? cur % r : cur ** r
        }
        lvalueSet(e.target, v)
        return v
      }
      case 'bin': {
        const { op } = e
        if (op === '&&') return truthy(evalE(e.a), e.a) && truthy(evalE(e.b), e.b) ? 1 : 0
        if (op === '||') return truthy(evalE(e.a), e.a) || truthy(evalE(e.b), e.b) ? 1 : 0
        if (op === '~' || op === '!~') {
          const s = toStr(evalE(e.a))
          const r = e.b.k === 'regex' ? re(e.b.v) : re(toStr(evalE(e.b)))
          return r.test(s) === (op === '~') ? 1 : 0
        }
        const a = evalE(e.a)
        const b = evalE(e.b)
        switch (op) {
          case 'cat':
            return toStr(a) + toStr(b)
          case '+':
            return toNum(a) + toNum(b)
          case '-':
            return toNum(a) - toNum(b)
          case '*':
            return toNum(a) * toNum(b)
          case '/':
            if (toNum(b) === 0) throw new AwkError('division by zero')
            return toNum(a) / toNum(b)
          case '%':
            return toNum(a) % toNum(b)
          case '^':
            return toNum(a) ** toNum(b)
          case '<':
            return cmpVals(a, b, e.a, e.b) < 0 ? 1 : 0
          case '<=':
            return cmpVals(a, b, e.a, e.b) <= 0 ? 1 : 0
          case '>':
            return cmpVals(a, b, e.a, e.b) > 0 ? 1 : 0
          case '>=':
            return cmpVals(a, b, e.a, e.b) >= 0 ? 1 : 0
          case '==':
            return cmpVals(a, b, e.a, e.b) === 0 ? 1 : 0
          case '!=':
            return cmpVals(a, b, e.a, e.b) !== 0 ? 1 : 0
        }
        throw new AwkError('bad operator ' + op)
      }
      case 'call': {
        const a = e.args
        switch (e.name) {
          case 'length':
            if (a[0] && a[0].k === 'var' && arrays[a[0].name]) return arrays[a[0].name].size
            return [...toStr(a.length ? evalE(a[0]) : fields[0])].length
          case 'substr': {
            const s = [...toStr(evalE(a[0]))]
            const start = Math.round(toNum(evalE(a[1])))
            const len = a[2] ? Math.round(toNum(evalE(a[2]))) : Infinity
            const from = Math.max(1, start)
            const to = Math.min(s.length + 1, start + len)
            return to > from ? s.slice(from - 1, to - 1).join('') : ''
          }
          case 'index':
            return toStr(evalE(a[0])).indexOf(toStr(evalE(a[1]))) + 1
          case 'tolower':
            return toStr(evalE(a[0])).toLowerCase()
          case 'toupper':
            return toStr(evalE(a[0])).toUpperCase()
          case 'int':
            return Math.trunc(toNum(evalE(a[0])))
          case 'sqrt':
            return Math.sqrt(toNum(evalE(a[0])))
          case 'rand':
            return Math.random()
          case 'sprintf':
            return fmt(toStr(evalE(a[0])), a.slice(1).map(evalE))
          case 'split': {
            const s = toStr(evalE(a[0]))
            const name = a[1].k === 'var' ? a[1].name : '_'
            const sep = a[2] ? (a[2].k === 'regex' ? re(a[2].v) : toStr(evalE(a[2]))) : toStr(vars.FS)
            const parts = sep === ' ' ? s.trim().split(/\s+/).filter(Boolean) : s.split(sep as string | RegExp)
            const m = new Map<string, Val>()
            parts.forEach((p, i) => m.set(String(i + 1), p))
            arrays[name] = m
            return parts.length
          }
          case 'sub':
          case 'gsub': {
            const r = a[0].k === 'regex' ? re(a[0].v, e.name === 'gsub' ? 'g' : '') : re(toStr(evalE(a[0])), e.name === 'gsub' ? 'g' : '')
            const rep = toStr(evalE(a[1])).replace(/\\&/g, '\u0000').replace(/&/g, '$&').replace(/\u0000/g, '&')
            const target = a[2] ?? { k: 'field', e: { k: 'num', v: 0 } }
            const before = toStr(evalE(target))
            let n = 0
            const after = before.replace(r, (...m) => {
              n++
              return rep.replace(/\$&/g, m[0])
            })
            if (n) lvalueSet(target, after)
            return n
          }
          case 'match': {
            const m = re(a[1].k === 'regex' ? a[1].v : toStr(evalE(a[1]))).exec(toStr(evalE(a[0])))
            vars.RSTART = m ? m.index + 1 : 0
            vars.RLENGTH = m ? m[0].length : -1
            return vars.RSTART
          }
        }
        throw new AwkError(`function ${e.name} never defined`)
      }
    }
  }

  const exec = (s: Stmt): void => {
    switch (s.k) {
      case 'print': {
        const line = (s.args.length ? s.args.map((a) => toStr(evalE(a))).join(toStr(vars.OFS)) : fields[0]) + toStr(vars.ORS)
        if (s.redirect) {
          const name = toStr(evalE(s.redirect.e))
          const prev = files.get(name)
          files.set(name, (prev ?? (s.redirect.op === '>>' ? sh.get(name)?.type === 'file' ? sh.readFile(name) : '' : '')) + line)
        } else out += line
        return
      }
      case 'printf':
        out += fmt(toStr(evalE(s.args[0])), s.args.slice(1).map(evalE))
        return
      case 'expr':
        evalE(s.e)
        return
      case 'if':
        if (truthy(evalE(s.c), s.c)) exec(s.a)
        else if (s.b) exec(s.b)
        return
      case 'block':
        s.body.forEach(exec)
        return
      case 'forin':
        for (const k of [...arr(s.arr).keys()]) {
          vars[s.v] = k
          exec(s.body)
        }
        return
      case 'for': {
        let guard = 0
        if (s.init) exec(s.init)
        while (!s.c || truthy(evalE(s.c), s.c)) {
          if (++guard > 100000) throw new AwkError('loop too long')
          exec(s.body)
          if (s.step) exec(s.step)
        }
        return
      }
      case 'while': {
        let guard = 0
        while (truthy(evalE(s.c), s.c)) {
          if (++guard > 100000) throw new AwkError('loop too long')
          exec(s.body)
        }
        return
      }
      case 'next':
        throw new Next()
      case 'exit':
        throw new Exit()
      case 'delete':
        if (s.e) arr(s.name).delete(toStr(evalE(s.e)))
        else arrays[s.name] = new Map()
        return
    }
  }

  const runAction = (r: Rule) => {
    if (r.action) r.action.forEach(exec)
    else out += fields[0] + toStr(vars.ORS)
  }

  let exited = false
  try {
    for (const r of rules) if (r.pattern === 'BEGIN') r.action?.forEach(exec)
    const main = rules.filter((r) => r.pattern !== 'BEGIN' && r.pattern !== 'END')
    if (main.length || rules.some((r) => r.pattern === 'END')) {
      outer: for (const inp of inputs) {
        vars.FILENAME = inp.name
        vars.FNR = 0
        const lines = inp.content.split('\n')
        if (lines[lines.length - 1] === '') lines.pop()
        for (const line of lines) {
          vars.NR = toNum(vars.NR) + 1
          vars.FNR = toNum(vars.FNR) + 1
          splitRecord(line)
          try {
            main.forEach((r, ri) => {
              if (r.pattern === null) return runAction(r)
              const pat = r.pattern as Expr
              if (r.range) {
                let on = rangeActive.get(ri) ?? false
                if (!on && truthy(evalE(pat), pat)) on = true
                if (on) {
                  runAction(r)
                  if (truthy(evalE(r.range), r.range)) on = false
                }
                rangeActive.set(ri, on)
                return
              }
              if (truthy(evalE(pat), pat)) runAction(r)
            })
          } catch (e) {
            if (e instanceof Next) continue
            if (e instanceof Exit) {
              exited = true
              break outer
            }
            throw e
          }
        }
      }
    }
    void exited
    for (const r of rules) if (r.pattern === 'END') r.action?.forEach(exec)
  } catch (e) {
    if (!(e instanceof Exit)) throw e
  }
  for (const [name, content] of files) sh.writeFile(name, content)
  io.out(out)
  return 0
}

export const awk: CommandDef = {
  name: 'awk',
  summary: '按列处理文本的小型编程语言（取列、过滤、统计都靠它）',
  usage:
    "awk [-F 分隔符] '模式 { 动作 }' [文件...]\n  awk '{print $1}' f            打印第 1 列\n  awk -F: '{print $1}' /etc/passwd   以 : 分隔\n  awk '$3 > 100' f              第 3 列大于 100 的行\n  awk '/ERROR/ {n++} END {print n}' f   统计\n  awk '{s[$1]++} END {for (k in s) print s[k], k}' f   分组计数\n  $0 整行 · $NF 最后一列 · NR 行号 · NF 列数",
  run(sh, args, io) {
    let fs: string | null = null
    const assigns: [string, string][] = []
    let i = 0
    let program: string | null = null
    for (; i < args.length; i++) {
      const a = args[i]
      if (a === '-F') fs = args[++i] ?? ' '
      else if (a.startsWith('-F')) fs = a.slice(2)
      else if (a === '-v') {
        const m = /^([A-Za-z_]\w*)=(.*)$/.exec(args[++i] ?? '')
        if (m) assigns.push([m[1], m[2]])
      } else if (a === '--') {
        i++
        break
      } else break
    }
    program = args[i++] ?? null
    if (program === null) {
      io.err("usage: awk [-F fs][-v var=value][prog | -f progfile][file ...]\n")
      return 2
    }
    if (fs === 't' || fs === '\\t') fs = '\t'
    const inputs: { name: string; content: string }[] = []
    const files = args.slice(i)
    let code = 0
    for (const f of files) {
      const m = /^([A-Za-z_]\w*)=(.*)$/.exec(f)
      if (m) {
        assigns.push([m[1], m[2]])
        continue
      }
      try {
        inputs.push({ name: f, content: f === '-' ? io.stdin ?? '' : sh.readFile(f) })
        if (f !== '-') sh.viewed = sh.abs(f)
      } catch (e) {
        io.err(`awk: can't open file ${f}: ${(e as Error).message}\n`)
        code = 2
      }
    }
    if (!files.filter((f) => !/^[A-Za-z_]\w*=/.test(f)).length) inputs.push({ name: '', content: io.stdin ?? '' })
    try {
      runAwk(program, inputs, fs, assigns, io, sh)
    } catch (e) {
      if (e instanceof AwkError) {
        io.err(`awk: ${e.message}\n awk: 源程序：${program.length > 60 ? program.slice(0, 60) + '…' : program}\n`)
        return 2
      }
      throw e
    }
    return code
  },
}
