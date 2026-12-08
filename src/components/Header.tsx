import { motion } from 'motion/react'
import { useSession, Mode } from '../store/session'
import { useProgress, computeStreak } from '../store/progress'
import { Logo, Flame } from './icons'
import { TRACKS } from '../challenges/types'
import { bus } from '../lib/bus'

const TABS: { key: Mode; label: string }[] = [
  { key: 'daily', label: '今日练习' },
  { key: 'library', label: '题库' },
  { key: 'free', label: '自由练习' },
]

export default function Header() {
  const mode = useSession((s) => s.mode)
  const daily = useProgress((s) => s.daily)
  const days = useProgress((s) => s.days)
  const done = (days[daily.date] ?? []).filter((id) => daily.ids.includes(id)).length
  const total = daily.ids.length || 5
  const streak = computeStreak(days, daily)

  return (
    <header className="relative z-10 flex h-16 shrink-0 items-center gap-6 px-5">
      <div className="flex items-center gap-2.5">
        <Logo className="h-8 w-8 drop-shadow-[0_0_12px_rgba(34,211,238,0.35)]" />
        <div className="leading-tight">
          <div className="text-[15px] font-bold tracking-tight text-slate-100">
            Shell<span className="text-gradient">Dojo</span>
          </div>
          <div className="text-[10.5px] tracking-[0.18em] text-slate-500">LINUX 每日一练</div>
        </div>
      </div>

      <nav className="absolute left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-2xl border border-white/[0.07] bg-white/[0.03] p-1 backdrop-blur">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => useSession.getState().setMode(t.key)}
            className={`relative rounded-xl px-4 py-1.5 text-[13px] font-medium transition-colors duration-200 ${mode === t.key ? 'text-white' : 'text-slate-400 hover:text-slate-200'}`}
          >
            {mode === t.key && (
              <motion.span
                layoutId="tab-pill"
                className="absolute inset-0 rounded-xl border border-white/10 bg-gradient-to-b from-white/[0.12] to-white/[0.04] shadow-[0_4px_20px_-6px_rgba(103,232,249,0.35)]"
                transition={{ type: 'spring', stiffness: 480, damping: 36 }}
              />
            )}
            <span className="relative">{t.label}</span>
          </button>
        ))}
      </nav>

      <div className="ml-auto flex items-center gap-3">
        <TrackChip />
        <div className="flex items-center gap-1.5 rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-1.5" title="连续打卡天数（完成当日全部题目）">
          <Flame className={`h-4 w-4 ${streak ? '' : 'opacity-40 grayscale'}`} />
          <motion.span key={streak} initial={{ y: -6, opacity: 0 }} animate={{ y: 0, opacity: 1 }} className="text-[13px] font-semibold tabular-nums text-slate-100">
            {streak}
          </motion.span>
          <span className="text-[11px] text-slate-500">天</span>
        </div>
        <Ring value={done} total={total} />
      </div>
    </header>
  )
}

function Ring({ value, total }: { value: number; total: number }) {
  const r = 15
  const c = 2 * Math.PI * r
  const pct = total ? value / total : 0
  return (
    <div className="flex items-center gap-2 rounded-xl border border-white/[0.07] bg-white/[0.03] py-1 pl-1.5 pr-3" title="今日进度">
      <svg viewBox="0 0 40 40" className="h-8 w-8 -rotate-90">
        <defs>
          <linearGradient id="ring" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#22d3ee" />
            <stop offset="1" stopColor="#a78bfa" />
          </linearGradient>
        </defs>
        <circle cx="20" cy="20" r={r} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="3.5" />
        <motion.circle
          cx="20"
          cy="20"
          r={r}
          fill="none"
          stroke="url(#ring)"
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeDasharray={c}
          initial={false}
          animate={{ strokeDashoffset: c * (1 - pct) }}
          transition={{ type: 'spring', stiffness: 120, damping: 20 }}
        />
      </svg>
      <div className="leading-tight">
        <div className="text-[13px] font-semibold tabular-nums text-slate-100">
          {value}
          <span className="text-slate-500">/{total}</span>
        </div>
        <div className="text-[10px] text-slate-500">今日</div>
      </div>
    </div>
  )
}

function TrackChip() {
  const tracks = useProgress((s) => s.profile.tracks)
  const special = TRACKS.filter((t) => t.key !== 'general' && tracks.includes(t.key))
  const shown = special.length ? special : TRACKS.filter((t) => t.key === 'general')
  return (
    <button
      onClick={() => bus.emit('open-tracks')}
      title="切换练习方向"
      className="press flex items-center gap-1.5 rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-1.5 text-[12.5px] text-slate-300 hover:border-white/15 hover:text-white"
    >
      <span className="flex -space-x-0.5">{shown.map((t) => <span key={t.key}>{t.icon}</span>)}</span>
      <span className="hidden sm:inline">{special.length ? special.map((t) => t.name).join(' + ') : '通用入门'}</span>
      <svg viewBox="0 0 16 16" className="h-3 w-3 text-slate-500"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>
  )
}

