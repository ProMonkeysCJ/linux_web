import { expect, it } from 'vitest'
import { VimSession, parseKeys } from './index'

function open(text: string) {
  const s = new VimSession({ path: '/notes', content: text, rows: 20, cols: 80, onSave: () => null })
  return { s, type: (keys: string) => s.feed(parseKeys(keys)) }
}

it('录制特殊键与插入，按计数回放，@@ 和撤销', () => {
  const { s, type } = open('a\nb\nc\nd\ne\n')
  type('qa')
  expect(s.render()).toContain('recording @a')
  type('Aq<Esc>jq')
  expect(s.content).toBe('aq\nb\nc\nd\ne\n')
  type('2@a')
  expect(s.content).toBe('aq\nbq\ncq\nd\ne\n')
  type('u')
  expect(s.content).toBe('aq\nb\nc\nd\ne\n')
  type('<C-r>@@')
  expect(s.content).toBe('aq\nbq\ncq\ndq\ne\n')
  expect(s.log).toContain('macro:record:a')
  expect(s.log).toContain('macro:play:a')
})

it('宏只录制用户输入，可嵌套、追加和覆盖', () => {
  const { s, type } = open('start\n')
  type('qaA1<Esc>qqb@aA2<Esc>q@b')
  expect(s.content).toBe('start11212\n')
  type('qAA3<Esc>q@a')
  expect(s.content).toBe('start11212313\n')
  type('qaA4<Esc>q@a')
  expect(s.content).toBe('start1121231344\n')
})

it('自递归、互递归、极大次数均可中止并恢复编辑', () => {
  const { s, type } = open('abc\n')
  type('qa@aqqb@aq@b')
  expect(s.render()).toContain('递归调用')
  type('qa@bq@a')
  expect(s.render()).toContain('递归调用')
  type('qclhq999999999@c')
  expect(s.render()).toContain('超过 5000 次按键')
  type('AX<Esc>')
  expect(s.content).toBe('abcX\n')
})

it('命名寄存器保留独立内容，大写追加，未命名寄存器复用', () => {
  const { s, type } = open('one\ntwo\nthree\nfour\n')
  type('"ayyj"Ayyj"bdd')
  type('"ap')
  expect(s.content).toBe('one\ntwo\nfour\none\ntwo\n')
  type('"bp')
  expect(s.content).toBe('one\ntwo\nfour\none\nthree\ntwo\n')
  expect(s.log).toContain('register:write:a')
  expect(s.log).toContain('register:read:b')
})

it('重复宏到末行后停止，不会反复编辑最后一行', () => {
  const { s, type } = open('one\ntwo\nthree\n')
  type('qaA.<Esc>jq99@a')
  expect(s.content).toBe('one.\ntwo.\nthree.\n')
})

it('可视复制与替换保留源寄存器，支持黑洞寄存器和插入模式读寄存器', () => {
  const { s, type } = open('abc XYZ\n')
  type('vl"aywvl"ap')
  expect(s.content).toBe('abc abZ\n')
  type('0"_xA<C-r>a<Esc>')
  expect(s.content).toBe('bc abZab\n')
})

it('被复制的命令可作为宏，命名粘贴可用点号重复', () => {
  const { s, type } = open('x\nabcde\n')
  type('v"ayj0@a')
  expect(s.content).toBe('x\nbcde\n')
  type('"ap.')
  expect(s.content).toBe('x\nbxxcde\n')
})

it('行标记、精确标记以及到标记的操作符或 Ex 范围', () => {
  const { s, type } = open('first\n  marked\nnext\nlast\n')
  type('j4lmaG\'a')
  expect(s.cursor).toEqual({ r: 1, c: 2 })
  type('G`a')
  expect(s.cursor).toEqual({ r: 1, c: 4 })
  type('Gd\'a')
  expect(s.content).toBe('first\n')
  type('u:\'a,$s/a/A/g<CR>')
  expect(s.content).toBe('first\n  mArked\nnext\nlAst\n')
  expect(s.log).toContain('mark:set:a')
  expect(s.log).toContain('mark:jump:a')
})

it('插入、删除行后标记随行移动，删除标记行后撤销恢复', () => {
  const { s, type } = open('first\nsecond\nthird\n')
  type('jmaOnew<Esc>gg\'a')
  expect(s.cursor.r).toBe(2)
  type('ggdd\'a')
  expect(s.cursor.r).toBe(1)
  type('dd\'a')
  expect(s.render()).toContain('E20: Mark not set')
  type('u\'a')
  expect(s.cursor.r).toBe(1)
})

it('Esc 取消寄存器、宏和标记的未完成输入', () => {
  const { s, type } = open('first\nsecond\n')
  type('"a<Esc>q<Esc>m<Esc>\'<Esc>j')
  expect(s.cursor).toEqual({ r: 1, c: 0 })
  expect(s.pendingKeys).toBe('')
})
