/**
 * 按键规范化：把 xterm onData 的原始数据切分成按键标记，
 * 普通字符保持原样，特殊键用 <Esc> <CR> <BS> <Up> <C-r> 这样的名字。
 */

const CSI_MAP: Record<string, string> = {
  '\x1b[A': '<Up>', '\x1b[B': '<Down>', '\x1b[C': '<Right>', '\x1b[D': '<Left>',
  '\x1bOA': '<Up>', '\x1bOB': '<Down>', '\x1bOC': '<Right>', '\x1bOD': '<Left>',
  '\x1b[H': '<Home>', '\x1b[F': '<End>', '\x1bOH': '<Home>', '\x1bOF': '<End>',
  '\x1b[1~': '<Home>', '\x1b[4~': '<End>', '\x1b[7~': '<Home>', '\x1b[8~': '<End>',
  '\x1b[3~': '<Del>', '\x1b[5~': '<PageUp>', '\x1b[6~': '<PageDown>', '\x1b[2~': '<Insert>',
}

const CTRL_NAMES: Record<number, string> = {
  0x01: '<C-a>', 0x02: '<C-b>', 0x03: '<C-c>', 0x04: '<C-d>', 0x05: '<C-e>', 0x06: '<C-f>', 0x07: '<C-g>',
  0x08: '<BS>', 0x09: '<Tab>', 0x0a: '<CR>', 0x0b: '<C-k>', 0x0c: '<C-l>', 0x0d: '<CR>', 0x0e: '<C-n>',
  0x0f: '<C-o>', 0x10: '<C-p>', 0x11: '<C-q>', 0x12: '<C-r>', 0x13: '<C-s>', 0x14: '<C-t>', 0x15: '<C-u>',
  0x16: '<C-v>', 0x17: '<C-w>', 0x18: '<C-x>', 0x19: '<C-y>', 0x1a: '<C-z>', 0x7f: '<BS>',
}

/** 把一段原始输入切成按键 */
export function tokenize(data: string): string[] {
  const keys: string[] = []
  let i = 0
  while (i < data.length) {
    const ch = data[i]
    if (ch === '\x1b') {
      const rest = data.slice(i)
      // 只有能匹配完整的 CSI / SS3 序列才当作功能键，否则就是单独的 Esc
      const m = /^\x1b(\[[0-9;]*[A-Za-z~]|O[A-DHFP-S])/.exec(rest)
      if (m) {
        keys.push(CSI_MAP[m[0]] ?? '<Ignore>')
        i += m[0].length
        continue
      }
      keys.push('<Esc>')
      i++
      continue
    }
    const code = ch.charCodeAt(0)
    if (ch === '\r' && data[i + 1] === '\n') {
      keys.push('<CR>')
      i += 2
      continue
    }
    if (code < 0x20 || code === 0x7f) {
      keys.push(CTRL_NAMES[code] ?? '<Ignore>')
      i++
      continue
    }
    const cp = data.codePointAt(i)!
    const s = String.fromCodePoint(cp)
    keys.push(s)
    i += s.length
  }
  return keys
}

const NOTATION: Record<string, string> = {
  esc: '\x1b', cr: '\r', enter: '\r', return: '\r', bs: '\x7f', backspace: '\x7f', tab: '\t',
  up: '\x1b[A', down: '\x1b[B', right: '\x1b[C', left: '\x1b[D', home: '\x1b[H', end: '\x1b[F',
  del: '\x1b[3~', delete: '\x1b[3~', lt: '<', space: ' ', pageup: '\x1b[5~', pagedown: '\x1b[6~',
}

/**
 * 测试辅助：把 vim 按键记法转成实际输入。
 * 例：parseKeys('/debug<CR>cwtrue<Esc>:wq<CR>')
 */
export function parseKeys(notation: string): string {
  return notation.replace(/<([A-Za-z0-9-]+)>/g, (whole, name: string) => {
    const lower = name.toLowerCase()
    if (NOTATION[lower] !== undefined) return NOTATION[lower]
    const m = /^c-(.)$/i.exec(name)
    if (m) {
      const c = m[1].toLowerCase()
      if (c === '[') return '\x1b'
      if (c >= 'a' && c <= 'z') return String.fromCharCode(c.charCodeAt(0) - 96)
    }
    return whole
  })
}

/** 状态栏 showcmd 显示用 */
export function showKey(k: string): string {
  if (k.length === 1) return k
  const m = /^<C-(.)>$/.exec(k)
  if (m) return '^' + m[1].toUpperCase()
  return k
}
