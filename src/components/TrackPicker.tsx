import { useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useProgress } from '../store/progress'
import { useSession } from '../store/session'
import { TRACKS, type Track } from '../challenges/types'
import { challenges, tracksOf } from '../challenges/data'
import { Check, Arrow, Logo } from './icons'

const SAMPLES: Record<Track, string[]> = {
  general: ['ls -la', 'grep -r', 'find', 'vim', 'Ctrl+R'],
  security: ['grep Failed auth.log', "awk -F: '$3==0'", 'find -perm -4000', 'ss -tlnp', 'chattr'],
  ops: ['df -h', 'du -sh * | sort -h', 'systemctl', 'journalctl -u', 'tar -czf'],
}
const ACCENT: Record<Track, { ring: string; grad: string; glow: string; text: string; chip: string }> = {
  general: { ring: 'from-emerald-300 to-cyan-300', grad: 'linear-gradient(135deg,#6ee7b7,#67e8f9)', glow: 'rgba(52,211,153,0.35)', text: 'text-emerald-200', chip: 'border-emerald-400/20 bg-emerald-400/[0.06]' },
  security: { ring: 'from-rose-300 to-violet-300', grad: 'linear-gradient(135deg,#fda4af,#c4b5fd)', glow: 'rgba(244,114,182,0.35)', text: 'text-rose-200', chip: 'border-rose-400/20 bg-rose-400/[0.06]' },
  ops: { ring: 'from-amber-300 to-sky-300', grad: 'linear-gradient(135deg,#fcd34d,#7dd3fc)', glow: 'rgba(251,191,36,0.32)', text: 'text-amber-200', chip: 'border-amber-400/20 bg-amber-400/[0.06]' },
}

/** 行业路线选择：首次进入时弹出，之后可从顶栏重新打开 */
export default function TrackPicker({ open, onClose }: { open: boolean; onClose: () => void }) {
  const profile = useProgress((s) => s.profile)
  const [sel, setSel] = useState<Set<Track>>(() => new Set(profile.tracks.filter((t) => t !== 'general')))
  const generalOnly = sel.size === 0

  const toggle = (t: Track) => {
    if (t === 'general') return setSel(new Set())
    setSel((s) => {
      const n = new Set(s)
      if (n.has(t)) n.delete(t)
      else n.add(t)
      return n
    })
  }
  const confirm = () => {
    const tracks: Track[] = ['general', ...sel]
    const changed = tracks.join(',') !== profile.tracks.join(',') || !profile.onboarded
    useProgress.getState().setTracks(tracks)
    onClose()
    if (changed && useSession.getState().mode === 'daily') {
      const { daily, days } = useProgress.getState()
      const done = days[daily.date] ?? []
      useSession.getState().start(daily.ids.find((id) => !done.includes(id)) ?? null, 'daily')
    }
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="picker"
          className="scroll-thin fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-[#05060a]/88 p-4 md:items-center md:p-6"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.15 } }}
          transition={{ duration: 0.25 }}
        >
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
            className="w-full max-w-4xl py-6"
          >
            <div className="mb-8 text-center">
              <Logo className="mx-auto mb-4 h-12 w-12 drop-shadow-[0_0_18px_rgba(34,211,238,0.4)]" />
              <h1 className="text-[26px] font-bold tracking-tight text-slate-50">
                你主要做哪个方向？
              </h1>
              <p className="mt-2 text-[14px] text-slate-400">每天的练习会围绕你的方向出题，同时穿插通用基本功。可以多选，之后随时在右上角修改。</p>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {TRACKS.map((t, i) => {
                const active = t.key === 'general' ? generalOnly : sel.has(t.key)
                const count = challenges.filter((c) => tracksOf(c).includes(t.key)).length
                const a = ACCENT[t.key]
                return (
                  <motion.button
                    key={t.key}
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.08 + i * 0.06, duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
                    onClick={() => toggle(t.key)}
                    className={`press panel relative overflow-hidden p-5 text-left ${active ? 'grad-border border-transparent' : 'hover:border-white/15'}`}
                    style={active ? ({ boxShadow: `0 18px 50px -18px ${a.glow}`, '--grad': a.grad } as React.CSSProperties) : undefined}
                  >
                    {active && <span className="pointer-events-none absolute inset-0 rounded-[18px] opacity-[0.08]" style={{ background: a.grad }} />}
                    <div className="flex items-start justify-between">
                      <span className="text-[34px] leading-none">{t.icon}</span>
                      <span
                        className={`flex h-6 w-6 items-center justify-center rounded-full border transition-colors duration-200 ${
                          active ? `border-transparent bg-gradient-to-br ${a.ring} text-[#05060a]` : 'border-white/15 text-transparent'
                        }`}
                      >
                        <Check className="h-3.5 w-3.5" />
                      </span>
                    </div>
                    <div className={`mt-4 text-[17px] font-semibold ${active ? a.text : 'text-slate-100'}`}>{t.key === 'general' ? '先打基础' : t.name}</div>
                    <p className="mt-1.5 min-h-[40px] text-[12.5px] leading-5 text-slate-400">{t.desc}</p>
                    <div className="mt-3 flex flex-wrap gap-1">
                      {SAMPLES[t.key].map((s) => (
                        <span key={s} className={`rounded-md border px-1.5 py-0.5 font-mono text-[10.5px] text-slate-300 ${a.chip}`}>
                          {s}
                        </span>
                      ))}
                    </div>
                    <div className="mt-4 text-[11px] text-slate-500">{count} 道题{t.key === 'general' ? ' · 所有方向都会穿插' : ''}</div>
                  </motion.button>
                )
              })}
            </div>

            <div className="mt-8 flex items-center justify-center gap-3">
              {profile.onboarded && (
                <button onClick={onClose} className="press rounded-xl px-4 py-2 text-[13px] text-slate-400 hover:text-slate-200">
                  取消
                </button>
              )}
              <button
                onClick={confirm}
                className="press shimmer relative flex items-center gap-2 overflow-hidden rounded-xl bg-gradient-to-r from-cyan-400 to-violet-400 px-6 py-2.5 text-[14px] font-semibold text-[#05060a] shadow-[0_10px_34px_-10px_rgba(103,232,249,0.7)]"
              >
                {generalOnly ? '开始练基本功' : `开始：${[...sel].map((t) => TRACKS.find((x) => x.key === t)!.name).join(' + ')}`}
                <Arrow className="h-4 w-4" />
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
