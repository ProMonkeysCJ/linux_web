import { describe, it, expect } from 'vitest'
import { VimSession, parseKeys } from '../engine/vim'
import { vimChallenges } from './vim'
import { shellFor, answerLines } from './session'
import { CheckCtx } from './types'
import type { RunResult } from '../engine/shell'

function vim(content: string | null, keys = '', path = '/home/user/a.txt') {
  const saved: { path: string; content: string }[] = []
  const s = new VimSession({
    path,
    content,
    rows: 24,
    cols: 80,
    onSave: (p, c) => {
      saved.push({ path: p, content: c })
      return null
    },
  })
  if (keys) s.feed(parseKeys(keys))
  return { s, saved }
}
const after = (content: string, keys: string) => vim(content, keys).s.content

describe('VimSession 基础', () => {
  it('打开文件显示信息，:q 退出', () => {
    const { s } = vim('a\nb\n')
    expect(s.render()).toContain('"/home/user/a.txt" 2L, 4B')
    s.feed(parseKeys(':q<CR>'))
    expect(s.done).toBe(true)
    expect(s.log).toContain('quit')
    expect(s.log).toContain('open:/home/user/a.txt')
  })
  it('有修改时 :q 报 E37，:q! 强制退出', () => {
    const { s } = vim('a\n', 'x:q<CR>')
    expect(s.done).toBe(false)
    expect(s.render()).toContain('E37: No write since last change (add ! to override)')
    s.feed(parseKeys(':q!<CR>'))
    expect(s.done).toBe(true)
    expect(s.log).toContain('quit!')
  })
  it('插入模式与 :wq', () => {
    const { s, saved } = vim(null, 'ihello vim<Esc>:wq<CR>', '/home/user/new.txt')
    expect(saved[0]).toEqual({ path: '/home/user/new.txt', content: 'hello vim\n' })
    expect(s.done).toBe(true)
    expect(s.log).toEqual(expect.arrayContaining(['insert', 'ex:wq', 'save:/home/user/new.txt', 'quit']))
  })
  it('render 显示 -- INSERT -- 与光标形状', () => {
    const { s } = vim('abc\n', 'i')
    const out = s.render()
    expect(out).toContain('-- INSERT --')
    expect(out).toContain('\x1b[6 q')
    s.feed('\x1b')
    expect(s.render()).toContain('\x1b[2 q')
  })
  it('无文件名 :w 报 E32', () => {
    const { s } = vim(null, 'ix<Esc>:w<CR>', '')
    expect(s.render()).toContain('E32: No file name')
  })
  it('未知命令报 E492', () => {
    const { s } = vim('a\n', ':foo<CR>')
    expect(s.render()).toContain('E492: Not an editor command: foo')
  })
  it('a A I o O', () => {
    expect(after('abc\n', 'aX<Esc>')).toBe('aXbc\n')
    expect(after('abc\n', 'AX<Esc>')).toBe('abcX\n')
    expect(after('  abc\n', 'IX<Esc>')).toBe('  Xabc\n')
    expect(after('a\nb\n', 'onew<Esc>')).toBe('a\nnew\nb\n')
    expect(after('a\nb\n', 'Onew<Esc>')).toBe('new\na\nb\n')
  })
  it('插入模式退格、回车、Ctrl+W', () => {
    expect(after('abc\n', 'A<BS><BS>Z<Esc>')).toBe('aZ\n')
    expect(after('abcd\n', 'lli<CR><Esc>')).toBe('ab\ncd\n')
    expect(after('ab\ncd\n', 'ji<BS><Esc>')).toBe('abcd\n')
    expect(after('foo bar\n', 'A<C-w>baz<Esc>')).toBe('foo baz\n')
  })
})

describe('移动与操作符', () => {
  it('hjkl 与计数', () => {
    const { s } = vim('abc\ndef\nghi\n', '2jl')
    expect(s.cursor).toEqual({ r: 2, c: 1 })
    s.feed('k')
    expect(s.cursor).toEqual({ r: 1, c: 1 })
  })
  it('w b e 0 $ gg G', () => {
    const { s } = vim('foo bar.baz qux\nline2\n')
    s.feed('w')
    expect(s.cursor.c).toBe(4)
    s.feed('w')
    expect(s.cursor.c).toBe(7)
    s.feed('e')
    expect(s.cursor.c).toBe(10)
    s.feed('b')
    expect(s.cursor.c).toBe(8)
    s.feed('$')
    expect(s.cursor.c).toBe(14)
    s.feed('0')
    expect(s.cursor.c).toBe(0)
    s.feed('G')
    expect(s.cursor.r).toBe(1)
    s.feed('gg')
    expect(s.cursor.r).toBe(0)
    s.feed('2G')
    expect(s.cursor.r).toBe(1)
  })
  it('dd 3dd yy p P', () => {
    expect(after('1\n2\n3\n', 'dd')).toBe('2\n3\n')
    expect(after('1\n2\n3\n4\n', 'j2dd')).toBe('1\n4\n')
    expect(after('1\n2\n3\n4\n5\n', '3dd')).toBe('4\n5\n')
    expect(after('1\n2\n', 'yyp')).toBe('1\n1\n2\n')
    expect(after('1\n2\n', 'jyyP')).toBe('1\n2\n2\n')
    expect(after('1\n2\n', 'ddp')).toBe('2\n1\n')
    expect(after('a\n', 'yy3p')).toBe('a\na\na\na\n')
  })
  it('dw cw de d$ D C d0', () => {
    expect(after('foo bar baz\n', 'dw')).toBe('bar baz\n')
    expect(after('foo bar baz\n', '2dw')).toBe('baz\n')
    expect(after('foo bar\n', 'cwqux<Esc>')).toBe('qux bar\n')
    expect(after('foo bar\n', 'de')).toBe(' bar\n')
    expect(after('foo bar\n', 'wd$')).toBe('foo \n')
    expect(after('foo bar\n', 'wD')).toBe('foo \n')
    expect(after('foo bar\n', 'wCx<Esc>')).toBe('foo x\n')
    expect(after('foo bar\n', 'wd0')).toBe('bar\n')
    expect(after('foo\nbar\n', 'wdw')).toBe('foo\n\n') // w 跳到下一行 → dw 删除 bar
  })
  it('dw 在行尾最后一个单词不跨行', () => {
    expect(after('foo bar\nnext\n', 'wdw')).toBe('foo \nnext\n')
  })
  it('dj dk dG dgg', () => {
    expect(after('1\n2\n3\n', 'dj')).toBe('3\n')
    expect(after('1\n2\n3\n', 'jdk')).toBe('3\n')
    expect(after('1\n2\n3\n', 'jdG')).toBe('1\n')
    expect(after('1\n2\n3\n', 'jdgg')).toBe('3\n')
  })
  it('x X r ~ J', () => {
    expect(after('abc\n', 'x')).toBe('bc\n')
    expect(after('abc\n', '2x')).toBe('c\n')
    expect(after('abc\n', '$X')).toBe('ac\n')
    expect(after('abc\n', 'rz')).toBe('zbc\n')
    expect(after('abc\n', '3rz')).toBe('zzz\n')
    expect(after('abc\n', '~~')).toBe('ABc\n')
    expect(after('foo\n   bar\n', 'J')).toBe('foo bar\n')
  })
  it('文本对象 iw aw i" a" i( ci{', () => {
    expect(after('foo bar baz\n', 'wdiw')).toBe('foo  baz\n')
    expect(after('foo bar baz\n', 'wdaw')).toBe('foo baz\n')
    expect(after('say "hello world" ok\n', 'fwci"hi<Esc>')).toBe('say "hi" ok\n')
    expect(after('say "hello" ok\n', 'da"')).toBe('say ok\n')
    expect(after('f(a, b)\n', 'fadi(')).toBe('f()\n')
    expect(after('f(a, b)\n', 'fada(')).toBe('f\n')
    expect(after('x { y }\n', 'fyci{z<Esc>')).toBe('x {z}\n')
    const { s } = vim('hello world\n', 'yiw$p')
    expect(s.content).toBe('hello worldhello\n')
  })
  it('f t ; , %', () => {
    const { s } = vim('a,b,c,d\n', 'f,')
    expect(s.cursor.c).toBe(1)
    s.feed(';')
    expect(s.cursor.c).toBe(3)
    s.feed(',')
    expect(s.cursor.c).toBe(1)
    expect(after('a,b,c\n', 'dt,')).toBe(',b,c\n')
    expect(after('a,b,c\n', 'df,')).toBe('b,c\n')
    const v = vim('if (a(b)) {\n}\n', 'f(%')
    expect(v.s.cursor.c).toBe(8)
    v.s.feed('$%')
    expect(v.s.cursor).toEqual({ r: 1, c: 0 })
  })
  it('>> << 缩进', () => {
    expect(after('a\nb\n', '>>')).toBe('    a\nb\n')
    expect(after('a\nb\n', '2>>')).toBe('    a\n    b\n')
    expect(after('    a\n', '<<')).toBe('a\n')
  })
  it('{ } 段落', () => {
    const { s } = vim('a\nb\n\nc\nd\n', '}')
    expect(s.cursor.r).toBe(2)
    s.feed('}')
    expect(s.cursor.r).toBe(4)
    s.feed('{')
    expect(s.cursor.r).toBe(2)
  })
})

describe('撤销、重做、点重复', () => {
  it('u 与 Ctrl+R', () => {
    const { s } = vim('abc\n', 'xx')
    expect(s.content).toBe('c\n')
    s.feed('u')
    expect(s.content).toBe('bc\n')
    s.feed('u')
    expect(s.content).toBe('abc\n')
    s.feed('u')
    expect(s.render()).toContain('Already at oldest change')
    s.feed(parseKeys('<C-r>'))
    expect(s.content).toBe('bc\n')
  })
  it('一次插入会话是一个撤销单位', () => {
    expect(after('a\n', 'Ahello<CR>world<Esc>u')).toBe('a\n')
  })
  it('. 重复', () => {
    expect(after('1\n2\n3\n4\n', 'dd..')).toBe('4\n')
    expect(after('foo foo foo\n', 'cwbar<Esc>w.w.')).toBe('bar bar bar\n')
    expect(after('a\nb\n', 'A;<Esc>j.')).toBe('a;\nb;\n')
    expect(after('x\n', 'onew<Esc>.')).toBe('x\nnew\nnew\n')
  })
})

describe('搜索与替换', () => {
  it('/ n N 与 E486', () => {
    const { s } = vim('foo\nbar foo\nbaz foo\n', '/foo<CR>')
    expect(s.cursor).toEqual({ r: 1, c: 4 })
    s.feed('n')
    expect(s.cursor).toEqual({ r: 2, c: 4 })
    s.feed('N')
    expect(s.cursor).toEqual({ r: 1, c: 4 })
    s.feed(parseKeys('/nothing<CR>'))
    expect(s.render()).toContain('E486: Pattern not found: nothing')
    expect(s.log).toContain('search:foo')
  })
  it('搜索高亮', () => {
    const { s } = vim('foo bar\n', '/bar<CR>')
    expect(s.render()).toContain('\x1b[48;2;120;53;15m')
    s.feed(parseKeys(':noh<CR>'))
    expect(s.render()).not.toContain('\x1b[48;2;120;53;15m')
  })
  it('* 搜索光标下的单词', () => {
    const { s } = vim('foo bar\nfoobar\nfoo\n', '*')
    expect(s.cursor).toEqual({ r: 2, c: 0 })
  })
  it(':s 与 :%s', () => {
    expect(after('a a\na a\n', ':s/a/b/<CR>')).toBe('b a\na a\n')
    expect(after('a a\na a\n', ':s/a/b/g<CR>')).toBe('b b\na a\n')
    expect(after('http://x\nhttp://y\n', ':%s/http:/https:/g<CR>')).toBe('https://x\nhttps://y\n')
    expect(after('http://x\n', ':%s#http://#https://#g<CR>')).toBe('https://x\n')
    expect(after('Foo foo\n', ':%s/foo/bar/gi<CR>')).toBe('bar bar\n')
    expect(after('a1 b2\n', ':s/\\(\\a\\)\\(\\d\\)/\\2\\1/g<CR>')).toBe('1a 2b\n')
    expect(after('1\n2\n3\n4\n', ':2,3s/$/!/<CR>')).toBe('1\n2!\n3!\n4\n')
    const { s } = vim('x\n', ':%s/zz/y/g<CR>')
    expect(s.render()).toContain('E486: Pattern not found: zz')
  })
  it(':%s 可以撤销', () => {
    expect(after('a\na\n', ':%s/a/b/<CR>u')).toBe('a\na\n')
  })
})

describe('命令行与选项', () => {
  it(':数字 跳行、:$', () => {
    const { s } = vim('1\n2\n3\n4\n', ':3<CR>')
    expect(s.cursor.r).toBe(2)
    s.feed(parseKeys(':$<CR>'))
    expect(s.cursor.r).toBe(3)
    expect(s.log).toContain('ex:3')
  })
  it(':set nu 显示行号', () => {
    const { s } = vim('a\nb\n', ':set nu<CR>')
    expect(s.render()).toMatch(/ {2}1 /)
    s.feed(parseKeys(':set nonu<CR>'))
    expect(s.render()).not.toMatch(/ {2}1 a/)
  })
  it(':2,3d :x ZZ ZQ :e!', () => {
    expect(after('1\n2\n3\n4\n', ':2,3d<CR>')).toBe('1\n4\n')
    const a = vim('1\n', 'x:x<CR>')
    expect(a.saved.length).toBe(1)
    expect(a.s.done).toBe(true)
    const b = vim('1\n', ':x<CR>')
    expect(b.saved.length).toBe(0)
    expect(b.s.done).toBe(true)
    const c = vim('1\n', 'ddZZ')
    expect(c.saved[0].content).toBe('')
    const d = vim('1\n', 'ddZQ')
    expect(d.saved.length).toBe(0)
    expect(d.s.log).toContain('quit!')
    expect(after('abc\n', 'x:e!<CR>')).toBe('abc\n')
  })
  it(':w 写入消息', () => {
    const { s } = vim('abc\n', ':w<CR>')
    expect(s.render()).toContain('"/home/user/a.txt" 1L, 4B written')
  })
  it('命令行编辑：退格为空时退出、历史', () => {
    const { s } = vim('a\n', ':<BS>')
    expect(s.mode).toBe('normal')
    s.feed(parseKeys(':set nu<CR>:<Up>'))
    expect(s.render()).toContain(':set nu')
  })
})

describe('可视模式', () => {
  it('V 选多行删除、缩进', () => {
    expect(after('1\n2\n3\n4\n', 'Vjd')).toBe('3\n4\n')
    expect(after('a\nb\nc\n', 'Vj>')).toBe('    a\n    b\nc\n')
    expect(after('a\nb\n', 'Vjy')).toBe('a\nb\n')
  })
  it('v 字符选择 d y c ~', () => {
    expect(after('hello world\n', 'vlld')).toBe('lo world\n')
    expect(after('hello world\n', 'wvecthere<Esc>')).toBe('hello there\n')
    expect(after('hello\n', 'v$~')).toBe('HELLO\n')
    expect(after('ab\n', 'vyP')).toBe('aab\n')
    expect(after('one two\n', 'wviwd')).toBe('one \n')
  })
  it("可视模式 : 自动带 '<,'>", () => {
    const { s } = vim('a\nb\nc\n', 'Vj:')
    expect(s.render()).toContain(":'<,'>")
    s.feed(parseKeys('s/$/;/<CR>'))
    expect(s.content).toBe('a;\nb;\nc\n')
  })
  it('render 包含选区背景', () => {
    const { s } = vim('abc\n', 'vl')
    expect(s.render()).toContain('\x1b[48;2;30;58;95m')
    expect(s.render()).toContain('-- VISUAL --')
  })
})

describe('中文与显示', () => {
  it('中文宽字符光标列', () => {
    const { s } = vim('中文abc\n', 'l')
    // 光标在「文」上：显示列 = 3
    expect(s.render()).toMatch(/\x1b\[1;3H\x1b\[2 q/)
    s.feed('l')
    expect(s.render()).toMatch(/\x1b\[1;5H/)
  })
  it('~ 填充空行，长文件滚动', () => {
    const { s } = vim('a\n')
    expect(s.render()).toContain('~')
    const long = Array.from({ length: 100 }, (_, i) => `line ${i + 1}`).join('\n') + '\n'
    const v = vim(long, 'G')
    const out = v.s.render()
    expect(out).toContain('line 100')
    expect(out).toContain('Bot')
  })
  it('Esc 与方向键区分', () => {
    const { s } = vim('ab\ncd\n')
    s.feed('\x1b[B')
    expect(s.cursor.r).toBe(1)
    s.feed('i')
    s.feed('\x1b')
    expect(s.mode).toBe('normal')
  })
  it('render 性能', () => {
    const long = Array.from({ length: 5000 }, (_, i) => `line ${i + 1} ${'x'.repeat(i % 120)}`).join('\n') + '\n'
    const { s } = vim(long, '/line 4000<CR>')
    const t0 = performance.now()
    for (let i = 0; i < 50; i++) s.render()
    expect((performance.now() - t0) / 50).toBeLessThan(5)
  })
})

/* ---------------- 每道 vim 题：参考答案能通过，什么都不做不会通过 ---------------- */
function runChallenge(ch: (typeof vimChallenges)[number], keys: string | null) {
  const sh = shellFor(ch)
  const all: string[][] = []
  const vimLog: string[] = []
  let last: RunResult | null = null
  for (const line of answerLines(ch)) {
    const r = sh.run(line)
    last = r
    all.push(...r.commands)
    if (r.special === 'vim' && r.vim) {
      const s = new VimSession({
        path: r.vim.path,
        content: r.vim.content,
        rows: 24,
        cols: 80,
        onSave: (p, c) => {
          sh.writeFile(p, c)
          return null
        },
      })
      if (keys !== null) s.feed(parseKeys(keys))
      vimLog.push(...s.log)
    }
  }
  return ch.check(new CheckCtx(sh, last!, all, vimLog))
}

describe('vim 题目', () => {
  it('至少 12 道', () => {
    expect(vimChallenges.length).toBeGreaterThanOrEqual(12)
    expect(new Set(vimChallenges.map((c) => c.id)).size).toBe(vimChallenges.length)
  })
  for (const ch of vimChallenges) {
    it(ch.id, () => {
      expect(ch.vimKeys, 'vimKeys').toBeTruthy()
      expect(ch.topic).toBe('Vim 编辑器')
      expect(runChallenge(ch, ch.vimKeys!), `keys: ${ch.vimKeys}`).toBe(true)
      expect(runChallenge(ch, ''), 'open only').toBe(false)
      expect(runChallenge(ch, ':q!<CR>'), 'open then :q!').toBe(ch.id === 'vim-force-quit')
    })
  }
})
