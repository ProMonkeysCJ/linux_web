import { useMemo, useState } from 'react'
import { challenges, tracksOf } from '../challenges/data'
import { TOPICS, TRACKS, type Track } from '../challenges/types'
import { useProgress, mastery, today, addDays, computeStreak } from '../store/progress'
import { useSession } from '../store/session'
import { Check } from './icons'
import { bus } from '../lib/bus'

const MASTERY = [
  { label: '未开始', cls: 'text-slate-500 border-white/[0.06] bg-white/[0.02]' },
  { label: '学习中', cls: 'text-amber-200 border-amber-400/20 bg-amber-400/[0.07]' },
  { label: '熟悉', cls: 'text-sky-200 border-sky-400/20 bg-sky-400/[0.07]' },
  { label: '已掌握', cls: 'text-emerald-200 border-emerald-400/25 bg-emerald-400/[0.08]' },
]
const TOPIC_ICON: Record<string, string> = {
  基础导航: '🧭', 文件操作: '📁', 查看内容: '👀', 搜索过滤: '🔍', 权限管理: '🔐', 'Vim 编辑器': '📝', 终端技巧: '⌨️', 'Shell 脚本': '📜',
  日志分析: '🧾', 入侵排查: '🕵️', 安全加固: '🛡️', 进程网络: '🔌', 磁盘存储: '💾', 服务运维: '⚙️',
}
type Filter = 'mine' | Track | 'all' | 'scenarios'

export default function Library() {
  const records = useProgress((s) => s.records)
  const myTracks = useProgress((s) => s.profile.tracks)
  const [filter, setFilter] = useState<Filter>('mine')
  const visible = useMemo(() => {
    if (filter === 'scenarios') return challenges.filter((c) => c.steps?.length)
    const want: Track[] = filter === 'mine' ? myTracks : filter === 'all' ? ['general', 'security', 'ops'] : [filter]
    return challenges.filter((c) => tracksOf(c).some((t) => want.includes(t)))
  }, [filter, myTracks])
  const days = useProgress((s) => s.days)
  const daily = useProgress((s) => s.daily)
  const t = today()
  const mastered = visible.filter((c) => mastery(records[c.id]) === 3).length
  const started = visible.filter((c) => records[c.id]).length
  const due = visible.filter((c) => records[c.id] && records[c.id].due <= t).length
  const totalDone = Object.values(days).reduce((s, d) => s + d.length, 0)

  return (
    <div className="scroll-thin relative z-10 h-full overflow-y-auto px-5 pb-10">
      <div className="mx-auto max-w-6xl">
        {/* 概览 */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_auto]">
          <div className="panel grid grid-cols-2 gap-px overflow-hidden bg-white/[0.04] sm:grid-cols-4">
            <Stat label="已掌握" value={mastered} total={visible.length} accent="from-emerald-300 to-cyan-300" />
            <Stat label="已练习" value={started} total={visible.length} accent="from-cyan-300 to-sky-300" />
            <Stat label="待复习" value={due} accent="from-violet-300 to-fuchsia-300" />
            <Stat label="连续打卡" value={computeStreak(days, daily)} unit="天" accent="from-amber-300 to-orange-300" />
          </div>
          <div className="panel p-4">
            <div className="mb-2 flex items-center justify-between text-[11px] text-slate-500">
              <span>近 15 周练习</span>
              <span className="tabular-nums">累计 {totalDone} 题</span>
            </div>
            <Heatmap days={days} />
          </div>
        </div>

        {/* 路线筛选 */}
        <div className="mt-6 flex flex-wrap items-center gap-1.5">
          {(
            [
              ['mine', '我的方向'],
              ...TRACKS.map((x) => [x.key, `${x.icon} ${x.name}`]),
              ['all', '全部'],
              ['scenarios', '多步关卡'],
            ] as [Filter, string][]
          ).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setFilter(k)}
              className={`press rounded-xl border px-3 py-1.5 text-[12.5px] ${
                filter === k ? 'border-cyan-400/30 bg-cyan-400/10 text-cyan-100' : 'border-white/[0.06] bg-white/[0.02] text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
          <span className="ml-2 text-[11.5px] text-slate-500">{visible.length} 道题</span>
          <button onClick={() => bus.emit('open-tracks')} className="ml-auto text-[11.5px] text-slate-500 underline decoration-dotted underline-offset-4 hover:text-slate-300">
            修改我的方向
          </button>
        </div>

        {TOPICS.filter((tp) => visible.some((c) => c.topic === tp)).map((topic, ti) => {
          const list = visible.filter((c) => c.topic === topic)
          const m = list.filter((c) => mastery(records[c.id]) === 3).length
          return (
            <section key={topic} className="mt-8">
              <div className="mb-3 flex items-center gap-3">
                <span className="text-lg">{TOPIC_ICON[topic]}</span>
                <h2 className="text-[15px] font-semibold text-slate-100">{topic}</h2>
                <div className="h-1 w-24 overflow-hidden rounded-full bg-white/[0.06]">
                  <div
                    className="h-full origin-left rounded-full bg-gradient-to-r from-emerald-400 to-cyan-400 transition-transform duration-700 ease-out"
                    style={{ transform: `scaleX(${m / list.length})` }}
                  />
                </div>
                <span className="text-[11px] tabular-nums text-slate-500">
                  {m}/{list.length}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {list.map((c, i) => {
                  const rec = records[c.id]
                  const ms = mastery(rec)
                  const isDue = rec && rec.due <= t
                  return (
                    <button
                      key={c.id}
                      style={{ animationDelay: `${Math.min(30 * i + ti * 40, 400)}ms` }}
                      onClick={() => useSession.getState().start(c.id, 'library', list.map(item => item.id))}
                      className="lib-card press panel group overflow-hidden p-4 text-left"
                    >
                      <div className="pointer-events-none absolute -right-10 -top-10 h-24 w-24 rounded-full bg-cyan-400/0 blur-2xl transition-colors duration-500 group-hover:bg-cyan-400/15" />
                      <div className="flex items-center gap-2">
                        <span className="inline-flex gap-[2px]">
                          {[1, 2, 3].map((k) => (
                            <span key={k} className={`h-1.5 w-1.5 rounded-full ${k <= c.level ? 'bg-amber-300' : 'bg-white/15'}`} />
                          ))}
                        </span>
                        <span className={`ml-auto rounded-full border px-2 py-[1px] text-[10.5px] ${isDue ? 'border-violet-400/25 bg-violet-400/10 text-violet-200' : MASTERY[ms].cls}`}>
                          {isDue ? '待复习' : MASTERY[ms].label}
                        </span>
                        {ms === 3 && <Check className="h-3.5 w-3.5 text-emerald-300" />}
                      </div>
                      <div className="mt-2.5 text-[14.5px] font-semibold text-slate-100">{c.title}</div>
                      <div className="mt-2 flex flex-wrap items-center gap-1">
                        {c.steps && <span className="mr-1 text-[11px] text-cyan-300">{c.steps.length} 步</span>}
                        {c.commands.map((cmd) => (
                          <span key={cmd} className="rounded-md bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10.5px] text-slate-400 group-hover:text-cyan-200/80">
                            {cmd}
                          </span>
                        ))}
                      </div>
                    </button>
                  )
                })}
              </div>
            </section>
          )
        })}

        <div className="mt-10 text-center text-[11px] text-slate-600">
          进度保存在本地浏览器 ·{' '}
          <button
            className="underline decoration-dotted underline-offset-4 hover:text-slate-400"
            onClick={() => {
              if (confirm('确定要清空所有练习记录吗？此操作不可恢复。')) {
                useProgress.getState().resetAll()
                useProgress.getState().ensureDaily()
              }
            }}
          >
            清空记录
          </button>
        </div>
      </div>
    </div>
  )
}

function Stat({ label, value, total, unit, accent }: { label: string; value: number; total?: number; unit?: string; accent: string }) {
  return (
    <div className="flex flex-col justify-center bg-ink-900/70 px-6 py-4">
      <div className="text-[11.5px] tracking-wide text-slate-500">{label}</div>
      <div className="mt-1 flex items-baseline gap-1">
        <span className={`bg-gradient-to-r ${accent} bg-clip-text text-[34px] font-bold tabular-nums tracking-tight text-transparent`}>{value}</span>
        {total !== undefined && <span className="text-[13px] text-slate-500">/ {total}</span>}
        {unit && <span className="text-[12px] text-slate-500">{unit}</span>}
      </div>
    </div>
  )
}

function Heatmap({ days }: { days: Record<string, string[]> }) {
  const weeks = 15
  const cells = useMemo(() => {
    const t = today()
    const dow = new Date().getDay()
    const start = addDays(t, -(weeks * 7 - 1) + (6 - dow))
    return Array.from({ length: weeks * 7 }, (_, i) => {
      const d = addDays(start, i)
      return { d, n: days[d]?.length ?? 0, future: d > t }
    })
  }, [days])
  const lvl = (n: number) => (n === 0 ? 'bg-white/[0.05]' : n < 2 ? 'bg-cyan-400/30' : n < 4 ? 'bg-cyan-400/55' : n < 6 ? 'bg-cyan-300/80' : 'bg-gradient-to-br from-cyan-300 to-violet-300')
  return (
    <div className="grid grid-flow-col grid-rows-7 gap-[3px]">
      {cells.map((c) => (
        <span key={c.d} title={`${c.d}：${c.n} 题`} className={`h-[10px] w-[10px] rounded-[3px] ${c.future ? 'opacity-0' : lvl(c.n)}`} />
      ))}
    </div>
  )
}
