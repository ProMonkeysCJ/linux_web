import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { challenges, tracksOf } from '../challenges/data'
import type { Track } from '../challenges/types'

export const DAILY_COUNT = 5
/** 间隔重复：第 n 个「盒子」对应多少天后复习 */
const INTERVALS = [1, 2, 4, 7, 15, 30]

export type Grade = 'perfect' | 'hinted' | 'revealed'

export interface Rec {
  box: number
  due: string
  passes: number
  fails: number
  last: string
  best: Grade
}

export function today(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
export function addDays(date: string, n: number): string {
  const d = new Date(date + 'T00:00:00')
  d.setDate(d.getDate() + n)
  return today(d)
}

interface ProgressState {
  records: Record<string, Rec>
  /** 日期 → 当天完成的题目 id */
  days: Record<string, string[]>
  daily: { date: string; ids: string[]; key?: string }
  /** 用户画像：选择的行业路线 */
  profile: { tracks: Track[]; onboarded: boolean }
  setTracks: (t: Track[]) => void
  ensureDaily: () => void
  grade: (id: string, g: Grade) => void
  resetAll: () => void
}

/**
 * 生成今天的题单：
 *  1. 先放到期需要复习的题（最多 2 道）
 *  2. 选了专业路线（安全 / 运维）：3 道专业题 + 2 道通用题；只选通用：5 道通用题
 *  3. 新题按难度从低到高；都做过了就挑熟练度最低的
 */
function pickDaily(records: Record<string, Rec>, date: string, tracks: Track[]): string[] {
  const special = tracks.filter((t) => t !== 'general')
  const inPool = (c: (typeof challenges)[number], t: Track) => tracksOf(c).includes(t)
  const selected = challenges.filter((c) => tracksOf(c).some((t) => t === 'general' || special.includes(t)))
  const ids: string[] = []
  const add = (id: string) => {
    if (ids.length < DAILY_COUNT && !ids.includes(id)) ids.push(id)
  }
  // 1. 到期复习
  selected
    .filter((c) => records[c.id] && records[c.id].due <= date)
    .sort((a, b) => records[a.id].due.localeCompare(records[b.id].due) || records[a.id].box - records[b.id].box)
    .slice(0, 2)
    .forEach((c) => add(c.id))
  // 2. 新题配额
  const quotaSpecial = special.length ? 3 : 0
  const byLevel = (list: typeof challenges) => [...list].sort((a, b) => a.level - b.level || challenges.indexOf(a) - challenges.indexOf(b))
  const freshSpecial = special.map((t) => byLevel(challenges.filter((c) => inPool(c, t) && !records[c.id])))
  // 通用题：基础题和 Vim / 终端技巧交替出现，避免一直是同一类
  const freshGeneralAll = challenges.filter((c) => inPool(c, 'general') && !records[c.id])
  const basics = freshGeneralAll.filter((c) => c.topic !== 'Vim 编辑器' && c.topic !== '终端技巧')
  const extras = byLevel(freshGeneralAll.filter((c) => c.topic === 'Vim 编辑器' || c.topic === '终端技巧'))
  const freshGeneral: typeof challenges = []
  for (let i = 0; basics.length || extras.length; i++) {
    const src = i % 3 === 2 ? extras : basics
    const c = src.shift() ?? (src === basics ? extras.shift() : basics.shift())
    if (c) freshGeneral.push(c)
  }
  let k = 0
  const target = ids.length + quotaSpecial
  while (ids.length < Math.min(DAILY_COUNT, target) && freshSpecial.some((l) => l.length)) {
    const l = freshSpecial[k++ % freshSpecial.length]
    const c = l.shift()
    if (c) add(c.id)
  }
  for (const c of freshGeneral) add(c.id)
  for (const l of freshSpecial) for (const c of l) add(c.id)
  // 3. 都做过了：从熟练度最低的里面挑
  if (ids.length < DAILY_COUNT) {
    selected
      .filter((c) => !ids.includes(c.id))
      .sort((a, b) => (records[a.id]?.box ?? 0) - (records[b.id]?.box ?? 0) || hash(a.id + date) - hash(b.id + date))
      .forEach((c) => add(c.id))
  }
  return ids
}

function hash(s: string) {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return h
}

export const useProgress = create<ProgressState>()(
  persist(
    (set, get) => ({
      records: {},
      days: {},
      daily: { date: '', ids: [] },
      profile: { tracks: ['general'], onboarded: false },
      setTracks(tracks) {
        const t: Track[] = tracks.length ? tracks : ['general']
        const { daily, days } = get()
        const done = days[daily.date] ?? []
        // 今天已经完成的题保留，其余按新路线重新出
        set({ profile: { tracks: t, onboarded: true }, daily: { ...daily, key: '' } })
        if (daily.date === today() && done.length) {
          const keep = daily.ids.filter((id) => done.includes(id))
          const fresh = pickDaily(get().records, today(), t).filter((id) => !keep.includes(id))
          set({ daily: { date: today(), ids: [...keep, ...fresh].slice(0, Math.max(DAILY_COUNT, keep.length)), key: t.join(',') } })
        } else get().ensureDaily()
      },
      ensureDaily() {
        const d = today()
        const { daily, records, profile } = get()
        const key = profile.tracks.join(',')
        if (daily.date === d && daily.key === key && daily.ids.every((id) => challenges.some((c) => c.id === id))) return
        set({ daily: { date: d, ids: pickDaily(records, d, profile.tracks), key } })
      },
      grade(id, g) {
        const d = today()
        const { records, days } = get()
        const old = records[id]
        let box = old?.box ?? 0
        if (g === 'perfect') box = Math.min(box + 1, INTERVALS.length - 1)
        else if (g === 'hinted') box = Math.max(0, Math.min(box, 1))
        else box = 0
        const rank = { perfect: 2, hinted: 1, revealed: 0 }
        const rec: Rec = {
          box,
          due: addDays(d, g === 'perfect' ? INTERVALS[box] : 1),
          passes: (old?.passes ?? 0) + (g === 'revealed' ? 0 : 1),
          fails: (old?.fails ?? 0) + (g === 'revealed' ? 1 : 0),
          last: d,
          best: old && rank[old.best] > rank[g] ? old.best : g,
        }
        const doneToday = days[d] ?? []
        set({
          records: { ...records, [id]: rec },
          days: doneToday.includes(id) ? days : { ...days, [d]: [...doneToday, id] },
        })
      },
      resetAll() {
        set({ records: {}, days: {}, daily: { date: '', ids: [] } })
      },
    }),
    {
      name: 'shell-dojo-progress',
      version: 2,
      // v1 → v2：新增 profile；老用户视为已完成引导、路线为通用
      migrate: (old: unknown, version) => {
        const o = (old ?? {}) as Partial<ProgressState>
        if (version < 2) return { ...o, profile: { tracks: ['general'], onboarded: false } } as ProgressState
        return o as ProgressState
      },
    },
  ),
)

/** 连续打卡天数：当天完成了当日全部题目才算打卡（今天还没完成不打断连胜） */
export function computeStreak(days: Record<string, string[]>, daily: { date: string; ids: string[] }): number {
  const d = today()
  const isDone = (date: string) => {
    const done = days[date] ?? []
    if (date === daily.date) return daily.ids.every((id) => done.includes(id))
    return done.length >= Math.min(DAILY_COUNT, 3)
  }
  let streak = 0
  let cur = isDone(d) ? d : addDays(d, -1)
  while (isDone(cur)) {
    streak++
    cur = addDays(cur, -1)
  }
  return streak
}

export function mastery(rec: Rec | undefined): 0 | 1 | 2 | 3 {
  if (!rec) return 0
  if (rec.box >= 3) return 3
  if (rec.box >= 1) return 2
  return 1
}
