/**
 * bash 算术求值：$(( ))、(( ))、let、for ((;;))
 * 支持 + - * / % **、比较、&& || !、位运算、三元、赋值（= += -= *= /= %=）、++ --、括号
 */
export class ArithError extends Error {}

type Tok = { t: 'num'; v: number } | { t: 'id'; v: string } | { t: 'op'; v: string }

const OPS = ['**=', '<<=', '>>=', '&&', '||', '==', '!=', '<=', '>=', '<<', '>>', '**', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=']

function lex(src: string): Tok[] {
  const toks: Tok[] = []
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (/\s/.test(c)) {
      i++
      continue
    }
    const num = /^(0[xX][0-9a-fA-F]+|\d+#[0-9a-zA-Z]+|\d+)/.exec(src.slice(i))
    if (num) {
      const s = num[0]
      let v: number
      if (/^0[xX]/.test(s)) v = parseInt(s, 16)
      else if (s.includes('#')) {
        const [b, d] = s.split('#')
        v = parseInt(d, Number(b))
      } else if (s.length > 1 && s.startsWith('0')) v = parseInt(s, 8)
      else v = parseInt(s, 10)
      toks.push({ t: 'num', v })
      i += s.length
      continue
    }
    const id = /^\$?[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))
    if (id) {
      toks.push({ t: 'id', v: id[0].replace(/^\$/, '') })
      i += id[0].length
      continue
    }
    const op = OPS.find((o) => src.startsWith(o, i)) ?? ('+-*/%<>=!~&|^?:(),'.includes(c) ? c : null)
    if (!op) throw new ArithError(`syntax error: invalid arithmetic operator (error token is "${src.slice(i)}")`)
    toks.push({ t: 'op', v: op })
    i += op.length
  }
  return toks
}

export interface ArithEnv {
  get(name: string): string
  set(name: string, v: string): void
}

const BIN: Record<string, [number, (a: number, b: number) => number]> = {
  '||': [1, (a, b) => (a || b ? 1 : 0)],
  '&&': [2, (a, b) => (a && b ? 1 : 0)],
  '|': [3, (a, b) => a | b],
  '^': [4, (a, b) => a ^ b],
  '&': [5, (a, b) => a & b],
  '==': [6, (a, b) => (a === b ? 1 : 0)],
  '!=': [6, (a, b) => (a !== b ? 1 : 0)],
  '<': [7, (a, b) => (a < b ? 1 : 0)],
  '>': [7, (a, b) => (a > b ? 1 : 0)],
  '<=': [7, (a, b) => (a <= b ? 1 : 0)],
  '>=': [7, (a, b) => (a >= b ? 1 : 0)],
  '<<': [8, (a, b) => a << b],
  '>>': [8, (a, b) => a >> b],
  '+': [9, (a, b) => a + b],
  '-': [9, (a, b) => a - b],
  '*': [10, (a, b) => a * b],
  '/': [10, (a, b) => {
    if (b === 0) throw new ArithError('division by 0 (error token is "0")')
    return Math.trunc(a / b)
  }],
  '%': [10, (a, b) => {
    if (b === 0) throw new ArithError('division by 0 (error token is "0")')
    return a % b
  }],
}

export function evalArith(src: string, env: ArithEnv): number {
  const toks = lex(src)
  if (!toks.length) return 0
  let p = 0
  const peek = () => toks[p]
  const isOp = (v: string) => toks[p]?.t === 'op' && (toks[p] as { v: string }).v === v
  const varNum = (name: string, depth = 0): number => {
    const raw = env.get(name).trim()
    if (raw === '') return 0
    if (/^-?\d+$/.test(raw)) return parseInt(raw, 10)
    if (depth < 5 && /^[A-Za-z_]\w*$/.test(raw)) return varNum(raw, depth + 1)
    try {
      return evalArith(raw, env)
    } catch {
      throw new ArithError(`${raw}: syntax error in expression`)
    }
  }

  const assignExpr = (): number => {
    const t = peek()
    const nx = toks[p + 1]
    if (t?.t === 'id' && nx?.t === 'op' && ['=', '+=', '-=', '*=', '/=', '%=', '**=', '<<=', '>>=', '&=', '|=', '^='].includes(nx.v)) {
      p += 2
      const rhs = assignExpr()
      let v = rhs
      if (nx.v !== '=') {
        const cur = varNum(t.v)
        const op = nx.v.slice(0, -1)
        v = op === '**' ? cur ** rhs : BIN[op][1](cur, rhs)
      }
      env.set(t.v, String(v))
      return v
    }
    return ternary()
  }
  const ternary = (): number => {
    const c = binary(1)
    if (isOp('?')) {
      p++
      const a = assignExpr()
      if (!isOp(':')) throw new ArithError("syntax error: `:' expected for conditional expression")
      p++
      const b = assignExpr()
      return c ? a : b
    }
    return c
  }
  const binary = (minPrec: number): number => {
    let left = unary()
    for (;;) {
      const t = peek()
      if (t?.t !== 'op' || !BIN[t.v] || BIN[t.v][0] < minPrec) break
      const [prec, fn] = BIN[t.v]
      p++
      // && || 短路
      if (t.v === '&&' && !left) {
        binary(prec + 1)
        left = 0
        continue
      }
      if (t.v === '||' && left) {
        binary(prec + 1)
        left = 1
        continue
      }
      left = fn(left, binary(prec + 1))
    }
    return left
  }
  const unary = (): number => {
    const t = peek()
    if (t?.t === 'op') {
      if (t.v === '!') {
        p++
        return unary() ? 0 : 1
      }
      if (t.v === '~') {
        p++
        return ~unary()
      }
      if (t.v === '-') {
        p++
        return -unary()
      }
      if (t.v === '+') {
        p++
        return unary()
      }
      if (t.v === '++' || t.v === '--') {
        p++
        const id = peek()
        if (id?.t !== 'id') throw new ArithError('syntax error: operand expected')
        p++
        const v = varNum(id.v) + (t.v === '++' ? 1 : -1)
        env.set(id.v, String(v))
        return v
      }
    }
    return power()
  }
  const power = (): number => {
    const base = postfix()
    if (isOp('**')) {
      p++
      return base ** unary()
    }
    return base
  }
  const postfix = (): number => {
    const t = peek()
    if (t?.t === 'id' && toks[p + 1]?.t === 'op' && ['++', '--'].includes((toks[p + 1] as { v: string }).v)) {
      const op = (toks[p + 1] as { v: string }).v
      p += 2
      const old = varNum(t.v)
      env.set(t.v, String(old + (op === '++' ? 1 : -1)))
      return old
    }
    return primary()
  }
  const primary = (): number => {
    const t = toks[p++]
    if (!t) throw new ArithError('syntax error: operand expected (error token is "")')
    if (t.t === 'num') return t.v
    if (t.t === 'id') return varNum(t.v)
    if (t.v === '(') {
      const v = assignExpr()
      while (isOp(',')) {
        p++
        assignExpr()
      }
      if (!isOp(')')) throw new ArithError("syntax error: missing `)'")
      p++
      return v
    }
    throw new ArithError(`syntax error: operand expected (error token is "${t.v}")`)
  }

  let v = assignExpr()
  while (isOp(',')) {
    p++
    v = assignExpr()
  }
  if (p < toks.length) throw new ArithError(`syntax error in expression (error token is "${toks.slice(p).map((t) => String(t.v)).join(' ')}")`)
  return v
}
