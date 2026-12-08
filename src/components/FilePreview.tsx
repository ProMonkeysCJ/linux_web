import { AnimatePresence, motion } from 'motion/react'
import { useSession } from '../store/session'
import { getNode, modeString, prettyPath, sizeOf } from '../engine/fs'
import { human } from '../engine/commands/util'
import { FileIcon, Close } from './icons'

const MAX_LINES = 400

export default function FilePreview() {
  const viewed = useSession((s) => s.viewed)
  const root = useSession((s) => s.root)
  const node = viewed ? getNode(root, viewed) : null
  const file = node && node.type === 'file' ? node : null

  return (
    <AnimatePresence>
      {file && viewed && (
        <motion.div
          key="preview"
          initial={{ y: '100%', opacity: 0.6 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: '100%', opacity: 0 }}
          transition={{ type: 'spring', stiffness: 380, damping: 38 }}
          className="absolute inset-x-2 bottom-2 z-20 flex max-h-[46%] flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0b0e14]/95 shadow-[0_-20px_60px_-20px_rgba(0,0,0,0.8)] backdrop-blur-xl"
        >
          <div className="flex shrink-0 items-center gap-2 border-b border-white/[0.06] px-3.5 py-2.5">
            <FileIcon name={file.name} exec={(file.mode & 0o111) !== 0} className="h-4 w-4" />
            <span className="truncate font-mono text-[12.5px] text-slate-200">{prettyPath(viewed)}</span>
            <span className="ml-auto shrink-0 font-mono text-[10.5px] text-slate-500">
              {modeString(file)} · {human(sizeOf(file))}B
            </span>
            <button onClick={() => useSession.getState().view(null)} className="ml-1 rounded-md p-1 text-slate-500 transition-colors hover:bg-white/5 hover:text-slate-200">
              <Close className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="scroll-thin min-h-0 overflow-auto py-2 font-mono text-[12px] leading-[1.6]">
            {file.content === '' ? (
              <div className="px-4 py-3 text-slate-500">（空文件）</div>
            ) : (
              <Lines content={file.content} />
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

function Lines({ content }: { content: string }) {
  const all = content.replace(/\n$/, '').split('\n')
  const lines = all.slice(0, MAX_LINES)
  return (
    <table className="w-full border-collapse">
      <tbody>
        {lines.map((l, i) => (
          <tr key={i} className="hover:bg-white/[0.025]">
            <td className="w-10 select-none pr-3 text-right align-top text-slate-600 tabular-nums">{i + 1}</td>
            <td className="whitespace-pre pr-4 text-slate-300">{tint(l)}</td>
          </tr>
        ))}
        {all.length > MAX_LINES && (
          <tr>
            <td />
            <td className="py-1 text-slate-500">…… 还有 {all.length - MAX_LINES} 行（可以试试 tail / less）</td>
          </tr>
        )}
      </tbody>
    </table>
  )
}

/** 简单着色：日志级别 / 注释 / 标题 */
function tint(l: string) {
  if (/\bERROR\b/.test(l)) return <span className="text-rose-300">{l}</span>
  if (/\bWARN\b/.test(l)) return <span className="text-amber-200">{l}</span>
  if (/^\s*#/.test(l)) return <span className="text-slate-500">{l}</span>
  return l || ' '
}
