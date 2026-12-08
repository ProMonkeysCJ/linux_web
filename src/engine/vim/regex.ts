/**
 * Vim 正则（默认 magic 模式）→ JS 正则。
 * 在 magic 模式下 ( ) | + ? { } 是普通字符，加反斜杠才有特殊含义；\< \> 是词边界。
 */
/** vim 特有的字符类 */
const VIM_CLASSES: Record<string, string> = {
  a: '[A-Za-z]', A: '[^A-Za-z]', l: '[a-z]', L: '[^a-z]', u: '[A-Z]', U: '[^A-Z]',
  x: '[0-9A-Fa-f]', X: '[^0-9A-Fa-f]', h: '[A-Za-z_]', H: '[^A-Za-z_]', o: '[0-7]', O: '[^0-7]',
}

export function vimToJs(pat: string): string {
  let out = ''
  for (let i = 0; i < pat.length; i++) {
    const c = pat[i]
    if (c === '\\' && i + 1 < pat.length) {
      const n = pat[i + 1]
      i++
      if ('()|+?{}'.includes(n)) out += n
      else if (n === '<' || n === '>') out += '\\b'
      else if (n === '=') out += '?'
      else if (VIM_CLASSES[n]) out += VIM_CLASSES[n]
      else out += '\\' + n
    } else if ('()|+?{}'.includes(c)) out += '\\' + c
    else if (c === '~') out += '~'
    else out += c
  }
  return out
}

/** 编译 vim 模式；非法时退化为字面匹配 */
export function compile(pat: string, flags = 'g'): RegExp {
  let ignore = false
  if (pat.includes('\\c')) {
    ignore = true
    pat = pat.replace(/\\c/g, '')
  }
  pat = pat.replace(/\\C/g, '')
  const f = flags + (ignore && !flags.includes('i') ? 'i' : '')
  try {
    return new RegExp(vimToJs(pat), f)
  } catch {
    return new RegExp(pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), f)
  }
}

/** vim 替换串 → JS 替换函数：& 和 \0 为整个匹配，\1..\9 为分组，\n 为换行，\& 为字面 & */
export function replacer(rep: string): (m: string, ...groups: unknown[]) => string {
  return (m: string, ...rest: unknown[]) => {
    const groups = rest.slice(0, -2) as (string | undefined)[]
    let out = ''
    for (let i = 0; i < rep.length; i++) {
      const c = rep[i]
      if (c === '\\' && i + 1 < rep.length) {
        const n = rep[++i]
        if (n >= '0' && n <= '9') out += n === '0' ? m : groups[Number(n) - 1] ?? ''
        else if (n === 'n' || n === 'r') out += '\n'
        else if (n === 't') out += '\t'
        else out += n
      } else if (c === '&') out += m
      else out += c
    }
    return out
  }
}
