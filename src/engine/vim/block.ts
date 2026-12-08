import { charWidth } from '../../lib/text'

export function cellWidth(ch: string, col: number) {
  return ch === '\t' ? 8 - col % 8 : charWidth(ch)
}

export function displayColumn(line: string, index = line.length) {
  let col = 0
  let offset = 0
  for (const ch of line) {
    if (offset >= index) break
    col += cellWidth(ch, col)
    offset += ch.length
  }
  return col
}

/** Split at a screen column. Only a tab bisected by the edge needs expansion. */
export function splitColumn(line: string, target: number, pad = false) {
  let col = 0
  let index = 0
  for (const ch of line) {
    if (col === target) break
    const next = col + cellWidth(ch, col)
    if (next > target) {
      if (ch === '\t') return {
        left: line.slice(0, index) + ' '.repeat(target - col),
        right: ' '.repeat(next - target) + line.slice(index + 1),
      }
      break
    }
    index += ch.length
    col = next
  }
  const padding = pad && index === line.length ? ' '.repeat(Math.max(0, target - col)) : ''
  return { left: line.slice(0, index) + padding, right: line.slice(index) }
}

export function blockSlice(line: string, start: number, end: number) {
  const left = splitColumn(line, start).left
  const right = splitColumn(line, end).right
  let middle = ''
  let col = 0
  for (const ch of line) {
    const next = col + cellWidth(ch, col)
    if (col >= end) break
    if (next > start) {
      if (ch === '\t') middle += ' '.repeat(Math.min(next, end) - Math.max(col, start))
      else if (next <= end) middle += ch
    }
    col = next
  }
  return { left, middle, right }
}
