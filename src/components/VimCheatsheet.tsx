import { memo } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useSession } from '../store/session'

type Row = [keys: string, desc: string]
const GROUPS: { title: string; modes: string[]; rows: Row[] }[] = [
  {
    title: '保存 / 退出',
    modes: ['normal', 'command'],
    rows: [[':w', '保存'], [':q', '退出'], [':wq  ZZ', '保存并退出'], [':q!  ZQ', '不保存，强制退出']],
  },
  {
    title: '进入插入模式',
    modes: ['normal'],
    rows: [['i  a', '光标前 / 后插入'], ['I  A', '行首 / 行尾插入'], ['o  O', '下方 / 上方新开一行'], ['cw  cc', '改单词 / 改整行']],
  },
  {
    title: '移动',
    modes: ['normal', 'visual', 'visual-line', 'visual-block'],
    rows: [['h j k l', '← ↓ ↑ →'], ['w  b  e', '下个词 / 上个词 / 词尾'], ['0  ^  $', '行首 / 首个字符 / 行尾'], ['gg  G  :n', '文件头 / 文件尾 / 第 n 行'], ['Ctrl+d / u', '下 / 上翻半页']],
  },
  {
    title: '编辑',
    modes: ['normal'],
    rows: [['x  r', '删一个字符 / 替换一个字符'], ['dd  3dd', '删除（剪切）行'], ['yy  p  P', '复制行 / 粘贴到下 / 上'], ['dw  d$', '删到词尾 / 行尾'], ['u  Ctrl+r', '撤销 / 重做'], ['.', '重复上次修改'], ['>>  <<', '缩进 / 反缩进']],
  },
  {
    title: '宏、标记与寄存器',
    modes: ['normal'],
    rows: [['qa … q', '录制按键到 a'], ['@a  @@', '回放 a / 上次宏'], ['ma', '标记当前位置'], ["'a  `a", '返回标记行 / 精确位置'], ['"ayy  "ap', '复制到 a / 从 a 粘贴']],
  },
  {
    title: '搜索替换',
    modes: ['normal', 'command', 'search'],
    rows: [['/词  ?词', '向下 / 向上搜索'], ['n  N', '下一个 / 上一个'], ['*', '搜索光标下的词'], [':%s/a/b/g', '全文替换 a 为 b'], [':set nu', '显示行号']],
  },
  {
    title: '插入模式',
    modes: ['insert', 'replace'],
    rows: [['Esc', '回到普通模式'], ['Ctrl+w', '删除前一个词'], ['Ctrl+u', '删除到行首'], ['方向键', '移动光标']],
  },
  {
    title: '可视模式',
    modes: ['visual', 'visual-line', 'visual-block'],
    rows: [['v  V  Ctrl+V', '按字符 / 行 / 矩形选区'], ['块选 I / A', '在选区左 / 右侧批量插入'], ['d  y  c', '删除 / 复制 / 修改选区'], ['>  <', '缩进选区'], ['Esc', '取消选择']],
  },
]

const MODE_STYLE: Record<string, { label: string; cls: string }> = {
  normal: { label: 'NORMAL', cls: 'from-sky-400 to-cyan-300' },
  insert: { label: 'INSERT', cls: 'from-emerald-400 to-lime-300' },
  replace: { label: 'REPLACE', cls: 'from-rose-400 to-orange-300' },
  visual: { label: 'VISUAL', cls: 'from-violet-400 to-fuchsia-300' },
  'visual-block': { label: 'V-BLOCK', cls: 'from-violet-400 to-fuchsia-300' },
  'visual-line': { label: 'V-LINE', cls: 'from-violet-400 to-fuchsia-300' },
  command: { label: 'COMMAND', cls: 'from-amber-400 to-yellow-200' },
  search: { label: 'SEARCH', cls: 'from-amber-400 to-yellow-200' },
}
const MODE_TIP: Record<string, string> = {
  normal: '普通模式：按键是命令，不会输入文字。按 i 开始输入，: 输入命令',
  insert: '插入模式：正常打字。按 Esc 回到普通模式',
  replace: '替换模式：输入会覆盖原有字符。Esc 返回',
  visual: '可视模式：移动光标扩大选区，然后 d / y / c',
  'visual-block': '块选择：移动光标选择多行的同一列。按 I 批量插入，Esc 应用到各行。',
  'visual-line': '行选择模式：j / k 选择多行，然后 d / y / >',
  command: '命令行：输入命令后回车执行，Esc 取消',
  search: '搜索：输入关键字后回车，n 跳到下一个',
}

/** 编辑 Vim 时覆盖在文件树上方的键位速查 */
export default function VimCheatsheet() {
  const vim = useSession((s) => s.vim)
  return (
    <AnimatePresence>
      {vim && (
        <motion.div
          key="vim-sheet"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 8, transition: { duration: 0.15 } }}
          transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
          className="absolute inset-0 z-30 flex flex-col overflow-hidden rounded-[18px] bg-[#0a0d13]"
        >
          <Sheet mode={vim.mode} pending={vim.pending} />
        </motion.div>
      )}
    </AnimatePresence>
  )
}

const Sheet = memo(function Sheet({ mode, pending }: { mode: string; pending: string }) {
  const ms = MODE_STYLE[mode] ?? MODE_STYLE.normal
  return (
    <>
      <div className="flex shrink-0 items-center gap-3 border-b border-white/[0.06] px-4 py-3">
        <span className="text-[13px] font-semibold text-slate-200">Vim 键位速查</span>
        <span className={`rounded-md bg-gradient-to-r px-2 py-0.5 font-mono text-[11px] font-bold tracking-wider text-[#05060a] transition-colors ${ms.cls}`}>{ms.label}</span>
        {pending && <span className="rounded-md border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 font-mono text-[11px] text-amber-200">{pending}</span>}
        <span className="ml-auto text-[11px] text-slate-500">编辑完 :wq 返回终端</span>
      </div>
      <div className="shrink-0 px-4 pt-3 text-[12px] leading-5 text-slate-400">{MODE_TIP[mode] ?? ''}</div>
      <div className="scroll-thin grid min-h-0 flex-1 grid-cols-1 content-start gap-3 overflow-y-auto p-4 xl:grid-cols-2">
        {GROUPS.map((g) => {
          const hot = g.modes.includes(mode)
          return (
            <div
              key={g.title}
              className={`rounded-xl border p-3 transition-[opacity,border-color,background-color] duration-300 ${
                hot ? 'border-cyan-400/20 bg-cyan-400/[0.04] opacity-100' : 'border-white/[0.05] bg-white/[0.015] opacity-45'
              }`}
            >
              <div className={`mb-2 text-[11px] font-semibold tracking-wide ${hot ? 'text-cyan-200' : 'text-slate-500'}`}>{g.title}</div>
              <div className="space-y-1">
                {g.rows.map(([k, d]) => (
                  <div key={k} className="flex items-baseline gap-2 text-[12px]">
                    <span className="w-[86px] shrink-0 font-mono text-amber-200/90">{k}</span>
                    <span className="text-slate-400">{d}</span>
                  </div>
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
})
