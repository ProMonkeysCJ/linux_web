import { expect, it } from 'vitest'
import { parseKeys, VimSession } from './index'

function edit(content: string, keys: string) {
  const editor = new VimSession({ path: 'columns', content, rows: 20, cols: 80, onSave: () => null })
  editor.feed(parseKeys(keys))
  return editor
}

it('高亮矩形；反向选择只删除选定列，整块可撤销', () => {
  const editor = edit('abcd\n1234\nABCD\n', 'Gll<C-v>kkh')
  expect(editor.mode).toBe('visual-block')
  expect(editor.render()).toContain('-- VISUAL BLOCK --')
  editor.feed('d')
  expect(editor.content).toBe('ad\n14\nAD\n')
  editor.feed('u')
  expect(editor.content).toBe('abcd\n1234\nABCD\n')
})

it('复制和粘贴保留矩形的行列形状', () => {
  expect(edit('abcd\n1234\n', 'l<C-v>jly0P').content).toBe('bcabcd\n231234\n')
})

it('I 和 c 在退出插入模式后一次应用到选中行', () => {
  expect(edit('abc\ndef\nghi\n', 'l<C-v>jjI!<Esc>').content).toBe('a!bc\nd!ef\ng!hi\n')
  expect(edit('abc\ndef\nghi\n', 'l<C-v>jjlcX<Esc>').content).toBe('aX\ndX\ngX\n')
})

it('A 可对齐较短的中间行，$ 后在各自行尾追加', () => {
  expect(edit('abcd\nx\n1234\n', 'll<C-v>jjA!<Esc>').content).toBe('abc!d\nx  !\n123!4\n')
  expect(edit('abcd\nx\n1234\n', '<C-v>jj$A!<Esc>').content).toBe('abcd!\nx!\n1234!\n')
})

it('按显示列处理制表符和宽字符，并能在可视模式间切换', () => {
  expect(edit('abc\n\tZ\nxyz\n', 'l<C-v>jjd').content).toBe('ac\n       Z\nxz\n')
  expect(edit('中文a\n12345\n', '<C-v>jd').content).toBe('文a\n345\n')
  expect(edit('a\nb\n', 'V<C-v>v').mode).toBe('visual')
})

it('块选区内替换、缩进和粘贴仅影响对应列', () => {
  expect(edit('abc\ndef\n', 'l<C-v>jrX').content).toBe('aXc\ndXf\n')
  expect(edit('abc\ndef\n', 'l<C-v>j>').content).toBe('a    bc\nd    ef\n')
  expect(edit('abc\ndef\n', '<C-v>jyll<C-v>jp').content).toBe('aba\nded\n')
})
