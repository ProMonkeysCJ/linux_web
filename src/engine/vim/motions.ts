/** 纯函数：在行数组上计算各种移动目标与文本对象 */

export interface Pos {
  r: number
  c: number
}

/** 字符类别：0 空白，1 单词字符，2 标点。big=true 时（W/B/E）只分空白与非空白 */
export function cls(ch: string | undefined, big = false): number {
  if (ch === undefined || ch === ' ' || ch === '\t') return 0
  if (big) return 1
  if (/[A-Za-z0-9_]/.test(ch) || ch.charCodeAt(0) > 0x7f) return 1
  return 2
}

export function firstNonBlank(line: string): number {
  const m = /\S/.exec(line)
  return m ? m.index : Math.max(0, line.length - 1)
}

/** w / W：下一个单词开头。到达文件末尾时返回最后一行的行尾（c = 行长度） */
export function wordFwd(L: string[], r: number, c: number, big: boolean): Pos {
  let line = L[r]
  if (c < line.length) {
    const k = cls(line[c], big)
    if (k !== 0) while (c < line.length && cls(line[c], big) === k) c++
  }
  for (;;) {
    line = L[r]
    while (c < line.length && cls(line[c], big) === 0) c++
    if (c < line.length) return { r, c }
    if (r >= L.length - 1) return { r, c: line.length }
    r++
    c = 0
    if (L[r].length === 0) return { r, c: 0 }
  }
}

/** e / E：当前或下一个单词的结尾 */
export function wordEnd(L: string[], r: number, c: number, big: boolean): Pos {
  // 先前进一格
  const step = (): boolean => {
    if (c + 1 < L[r].length) {
      c++
      return true
    }
    if (r < L.length - 1) {
      r++
      c = 0
      return true
    }
    return false
  }
  if (!step()) return { r, c }
  // 跳过空白（包括空行）
  while (L[r].length === 0 || cls(L[r][c], big) === 0) {
    if (!step()) return { r, c }
  }
  const k = cls(L[r][c], big)
  while (c + 1 < L[r].length && cls(L[r][c + 1], big) === k) c++
  return { r, c }
}

/** b / B：上一个单词开头 */
export function wordBack(L: string[], r: number, c: number, big: boolean): Pos {
  const back = (): boolean => {
    if (c > 0) {
      c--
      return true
    }
    if (r > 0) {
      r--
      c = Math.max(0, L[r].length - 1)
      return true
    }
    return false
  }
  if (!back()) return { r, c }
  while (L[r].length > 0 && cls(L[r][c], big) === 0) {
    if (c === 0) {
      if (!back()) return { r, c }
      if (L[r].length === 0) return { r, c: 0 }
      continue
    }
    c--
  }
  if (L[r].length === 0) return { r, c: 0 }
  const k = cls(L[r][c], big)
  while (c > 0 && cls(L[r][c - 1], big) === k) c--
  return { r, c }
}

/** } ：下一个空行 */
export function paraFwd(L: string[], r: number): Pos {
  let i = r
  while (i < L.length - 1 && L[i].trim() === '') i++
  while (i < L.length - 1 && L[i].trim() !== '') i++
  if (i === L.length - 1 && L[i].trim() !== '') return { r: i, c: Math.max(0, L[i].length - 1) }
  return { r: i, c: 0 }
}
/** { ：上一个空行 */
export function paraBack(L: string[], r: number): Pos {
  let i = r
  while (i > 0 && L[i].trim() === '') i--
  while (i > 0 && L[i].trim() !== '') i--
  return { r: i, c: 0 }
}

const PAIRS: Record<string, [string, string, 1 | -1]> = {
  '(': ['(', ')', 1], ')': ['(', ')', -1], '[': ['[', ']', 1], ']': ['[', ']', -1], '{': ['{', '}', 1], '}': ['{', '}', -1],
}

/** % ：从光标处（或其后第一个括号）跳到匹配的括号 */
export function matchPair(L: string[], r: number, c: number): Pos | null {
  const line = L[r]
  let i = c
  while (i < line.length && !PAIRS[line[i]]) i++
  if (i >= line.length) return null
  const [open, close, dir] = PAIRS[line[i]]
  let depth = 0
  let rr = r
  let cc = i
  for (;;) {
    const ch = L[rr][cc]
    if (ch === open) depth += dir
    else if (ch === close) depth -= dir
    if (depth === 0) return { r: rr, c: cc }
    // 移动
    if (dir === 1) {
      cc++
      while (rr < L.length && cc >= L[rr].length) {
        rr++
        cc = 0
        if (rr >= L.length) return null
        if (L[rr].length) break
      }
    } else {
      cc--
      while (cc < 0) {
        rr--
        if (rr < 0) return null
        cc = L[rr].length - 1
      }
    }
  }
}

/** 找出包围光标的括号对（文本对象用） */
function enclosing(L: string[], r: number, c: number, open: string, close: string): [Pos, Pos] | null {
  // 向后找未匹配的 open
  let depth = 0
  let rr = r
  let cc = c
  let start: Pos | null = null
  if (L[r][c] === open) start = { r, c }
  else {
    if (L[r][c] === close) cc = c - 1
    for (;;) {
      while (cc < 0) {
        rr--
        if (rr < 0) return null
        cc = L[rr].length - 1
      }
      const ch = L[rr][cc]
      if (ch === close) depth++
      else if (ch === open) {
        if (depth === 0) {
          start = { r: rr, c: cc }
          break
        }
        depth--
      }
      cc--
    }
  }
  const end = matchPair(L, start.r, start.c)
  if (!end) return null
  return [start, end]
}

export interface TextObj {
  start: Pos
  /** 包含 */
  end: Pos
  /** 内部为空（如 ci" 作用于 ""） */
  empty?: boolean
  linewise?: boolean
}

const OBJ_ALIASES: Record<string, string> = { b: '(', ')': '(', B: '{', '}': '{', ']': '[', '>': '<' }

export function textObject(L: string[], r: number, c: number, inner: boolean, key: string): TextObj | null {
  const line = L[r]
  if (key === 'w' || key === 'W') {
    const big = key === 'W'
    if (!line.length) return { start: { r, c: 0 }, end: { r, c: 0 }, empty: true }
    const k = cls(line[c], big)
    let s = c
    let e = c
    while (s > 0 && cls(line[s - 1], big) === k) s--
    while (e + 1 < line.length && cls(line[e + 1], big) === k) e++
    if (!inner) {
      if (k !== 0) {
        let e2 = e
        while (e2 + 1 < line.length && cls(line[e2 + 1], big) === 0) e2++
        if (e2 > e) e = e2
        else while (s > 0 && cls(line[s - 1], big) === 0) s--
      } else {
        // 空白上的 aw：空白 + 后面的单词
        if (e + 1 < line.length) {
          const k2 = cls(line[e + 1], big)
          while (e + 1 < line.length && cls(line[e + 1], big) === k2) e++
        }
      }
    }
    return { start: { r, c: s }, end: { r, c: e } }
  }
  if (key === '"' || key === "'" || key === '`') {
    const qs: number[] = []
    for (let i = 0; i < line.length; i++) if (line[i] === key && line[i - 1] !== '\\') qs.push(i)
    let pair: [number, number] | null = null
    for (let i = 0; i + 1 < qs.length; i += 2) {
      if (c >= qs[i] && c <= qs[i + 1]) {
        pair = [qs[i], qs[i + 1]]
        break
      }
    }
    if (!pair) {
      // 光标在引号之前：取后面第一对
      for (let i = 0; i + 1 < qs.length; i += 2)
        if (qs[i] > c) {
          pair = [qs[i], qs[i + 1]]
          break
        }
    }
    if (!pair) return null
    const [a, b] = pair
    if (inner) {
      if (b === a + 1) return { start: { r, c: a + 1 }, end: { r, c: a }, empty: true }
      return { start: { r, c: a + 1 }, end: { r, c: b - 1 } }
    }
    let e = b
    while (e + 1 < line.length && (line[e + 1] === ' ' || line[e + 1] === '\t')) e++
    return { start: { r, c: a }, end: { r, c: e } }
  }
  const k = OBJ_ALIASES[key] ?? key
  const pairs: Record<string, string> = { '(': ')', '{': '}', '[': ']', '<': '>' }
  if (pairs[k]) {
    const enc = enclosing(L, r, c, k, pairs[k])
    if (!enc) return null
    const [s, e] = enc
    if (!inner) return { start: s, end: e }
    // 内部
    let is: Pos = { r: s.r, c: s.c + 1 }
    let ie: Pos = { r: e.r, c: e.c - 1 }
    if (is.c >= L[is.r].length && is.r < e.r) is = { r: is.r + 1, c: 0 }
    if (ie.c < 0 && ie.r > s.r) {
      // 结束括号在行首：内部到上一行末尾，按行处理
      const pr = ie.r - 1
      if (is.c === 0 && is.r <= pr) return { start: is, end: { r: pr, c: Math.max(0, L[pr].length - 1) }, linewise: true }
      ie = { r: pr, c: Math.max(0, L[pr].length - 1) }
    }
    if (is.r === ie.r && is.c > ie.c) return { start: is, end: { r: is.r, c: is.c - 1 }, empty: true }
    return { start: is, end: ie }
  }
  return null
}
