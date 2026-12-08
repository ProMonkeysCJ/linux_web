import { create } from 'zustand'
import type { DirNode } from '../engine/fs'
import { diffTrees, HOME } from '../engine/fs'
import type { RunResult, Shell } from '../engine/shell'
import { challengeMap, challenges } from '../challenges/data'
import type { Challenge } from '../challenges/types'
import { CheckCtx } from '../challenges/types'
import { variantFor } from '../challenges/variants'
import { shellFor } from '../challenges/session'
import { useProgress, type Grade } from './progress'
import { computeExpected, diagnose, snapshot, type Expected, type FeedbackItem, type VimModule } from '../challenges/feedback'

export type Mode = 'daily' | 'library' | 'free'

interface Flash {
  created: ReadonlySet<string>
  modified: ReadonlySet<string>
  tick: number
}

interface StepChange {
  from: number
  to: number
  command: string
  at: number
}

interface SessionState {
  mode: Mode
  challengeId: string | null
  challenge: Challenge | null
  librarySequence: string[]
  completedSteps: number
  stepHistory: StepChange[]
  grade: Grade
  /** 题库页（library 模式下没选题时显示） */
  browsing: boolean
  root: DirNode
  cwd: string
  flash: Flash
  solved: boolean
  hintLevel: number
  revealed: boolean
  viewed: string | null
  /** 每次切题/重置 +1，终端据此清屏 */
  epoch: number
  /** 成功次数，用于触发庆祝动画 */
  wins: number
  /** 题目涉及的系统目录（右侧树自动展开这些路径） */
  focus: string[]
  /** 正在 Vim 中编辑（右侧显示键位速查） */
  vim: { mode: string; pending: string; path: string } | null
  /** 做错时的具体反馈；full = 用户主动点了「检查」 */
  feedback: { items: FeedbackItem[]; full: boolean; tick: number } | null

  setMode: (m: Mode) => void
  start: (id: string | null, mode?: Mode, librarySequence?: string[]) => void
  run: (line: string, via?: RunResult['via']) => RunResult
  setVim: (v: SessionState['vim']) => void
  /** Vim 产生事件（保存/退出等）后调用：同步文件树并判题 */
  vimEvents: (events: string[]) => void
  next: () => void
  reset: () => void
  hint: () => void
  reveal: () => void
  view: (abs: string | null) => void
  browse: () => void
  /** 完整检查：列出还差哪些地方 */
  check: () => FeedbackItem[] | null
}

let shell: Shell = shellFor(null)
let allCommands: string[][] = []
let vimLog: string[] = []
let lastResult: RunResult | null = null
const EMPTY: Flash = { created: new Set(), modified: new Set(), tick: 0 }

/* ---------- 做错时的反馈：参考状态按「题目 + 步骤」缓存 ---------- */
let expectedCache = new Map<number, Expected | null>()
let vimMod: VimModule | undefined
let vimLoading: Promise<void> | null = null
function getExpected(ch: Challenge, step: number | undefined): Expected | null {
  if (ch.vimKeys && !vimMod) {
    vimLoading ??= import('../engine/vim').then((m) => {
      vimMod = m
    })
    return null
  }
  const key = step ?? -1
  if (!expectedCache.has(key)) expectedCache.set(key, computeExpected(ch, step, vimMod))
  return expectedCache.get(key) ?? null
}
/** 两棵树之间改动过的路径 */
function changedPaths(prev: DirNode, next: DirNode): Set<string> {
  const a = snapshot(prev)
  const b = snapshot(next)
  const out = new Set<string>()
  for (const p of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(p)
    const y = b.get(p)
    if (!x || !y || x.type !== y.type || x.content !== y.content || x.mode !== y.mode || x.size !== y.size) out.add(p)
  }
  return out
}
const sysSig = (sh: Shell) => JSON.stringify([sh.sys.procs.map((p) => p.pid), sh.sys.services.map((x) => [x.name, x.active, x.enabled])])

/** 自动反馈：只报告这条命令改动过的对象（只是 ls / cat 探索时不打扰） */
function autoFeedback(s: SessionState, r: RunResult | null, prevRoot: DirNode, prevSys: string): SessionState['feedback'] | undefined {
  const ch = s.challenge
  if (!ch || s.solved) return null
  const exp = getExpected(ch, ch.steps?.length ? s.completedSteps : undefined)
  if (!exp) return undefined
  const rootChanged = prevRoot !== shell.root
  const sysChanged = sysSig(shell) !== prevSys
  const items = diagnose(ch, exp, shell, { changed: rootChanged ? changedPaths(prevRoot, shell.root) : new Set(), sysChanged, last: r ?? undefined })
  if (items.length) return { items, full: false, tick: (s.feedback?.tick ?? 0) + 1 }
  // 这次改动了东西但没发现问题：清掉旧提示；什么都没改（如 cat 查看）：保留旧提示
  return rootChanged || sysChanged ? null : undefined
}

export const getShell = () => shell
export const currentChallenge = () => useSession.getState().challenge

function begin(ch: Challenge | null, mode: Mode, epoch: number) {
  shell = shellFor(ch)
  allCommands = []
  vimLog = []
  lastResult = null
  expectedCache = new Map()
  return {
    mode, challenge: ch, challengeId: ch?.id ?? null, completedSteps: 0, stepHistory: [],
    grade: 'perfect' as Grade, browsing: false, root: shell.root, cwd: shell.cwd,
    flash: EMPTY, solved: false, hintLevel: 0, revealed: false, viewed: null, vim: null, feedback: null,
    focus: ch?.extra ? Object.keys(ch.extra) : ch?.cwd?.startsWith('/') ? [ch.cwd] : [],
    epoch: epoch + 1,
  }
}

function judge(s: SessionState, r: RunResult, command: string): Partial<SessionState> {
  const ch = s.challenge
  if (!ch || s.solved) return {}
  const ctx = new CheckCtx(shell, r, allCommands, vimLog)
  const patch: Partial<SessionState> = {}
  try {
    if (ch.steps?.length) {
      const pending = ch.steps.findIndex((step) => !step.check(ctx))
      const completedSteps = pending < 0 ? ch.steps.length : pending
      if (completedSteps !== s.completedSteps) {
        patch.completedSteps = completedSteps
        patch.hintLevel = 0
        patch.revealed = false
        patch.stepHistory = [...s.stepHistory, { from: s.completedSteps, to: completedSteps, command, at: Date.now() }]
      }
      if (pending >= 0) return patch
    }
    if (!ch.check(ctx)) return patch
  } catch (e) {
    console.error(e)
    return {}
  }
  useProgress.getState().grade(ch.id, s.grade)
  return { ...patch, solved: true, wins: s.wins + 1 }
}

function nextLibraryId(s: SessionState) {
  const index = s.challengeId ? s.librarySequence.indexOf(s.challengeId) : -1
  return index >= 0 ? s.librarySequence[index + 1] : undefined
}

export function nextLabel(s: SessionState) {
  return s.mode === 'library' && !nextLibraryId(s) ? '返回题库' : '下一题'
}

function firstUnsolvedDaily(): string | null {
  const p = useProgress.getState()
  p.ensureDaily()
  const { daily, days } = useProgress.getState()
  const done = days[daily.date] ?? []
  return daily.ids.find((id) => !done.includes(id)) ?? null
}

export const useSession = create<SessionState>()((set, get) => ({
  mode: 'daily',
  librarySequence: [],
  challengeId: null,
  challenge: null,
  completedSteps: 0,
  stepHistory: [],
  grade: 'perfect',
  browsing: false,
  root: shell.root,
  cwd: shell.cwd,
  flash: EMPTY,
  solved: false,
  hintLevel: 0,
  revealed: false,
  viewed: null,
  epoch: 0,
  wins: 0,
  vim: null,
  focus: [],
  feedback: null,

  setMode(m) {
    if (m === get().mode && !(m === 'library' && !get().browsing)) return
    if (m === 'daily') get().start(firstUnsolvedDaily(), 'daily')
    else if (m === 'free') get().start(null, 'free')
    else set({ mode: 'library', browsing: true })
  },

  start(id, mode = get().mode, librarySequence) {
    const ch = id ? challengeMap[id] ?? null : null
    const record = ch ? useProgress.getState().records[ch.id] : null
    const attempt = record ? record.passes + record.fails : 0
    const sequence = mode === 'library' && ch
      ? librarySequence ?? challenges.filter(item => item.topic === ch.topic).map(item => item.id)
      : []
    set({ ...begin(ch ? variantFor(ch, attempt) : null, mode, get().epoch), librarySequence: sequence })
  },

  setVim(v) {
    const cur = get().vim
    if (cur === v || (cur && v && cur.mode === v.mode && cur.pending === v.pending && cur.path === v.path)) return
    set({ vim: v })
  },

  vimEvents(events) {
    if (!events.length) return
    vimLog.push(...events)
    const prevRoot = get().root
    const prevSys = sysSig(shell)
    const patch: Partial<SessionState> = {}
    if (shell.root !== prevRoot) {
      const d = diffTrees(prevRoot, shell.root)
      patch.root = shell.root
      patch.flash = { created: d.created, modified: d.modified, tick: get().flash.tick + 1 }
    }
    const saved = events.find((e) => e.startsWith('save:'))
    if (saved) patch.viewed = saved.slice(5)
    const s = get()
    if (lastResult) {
      const ex = events.find(e => e.startsWith('ex:'))
      const path = saved?.slice(5) ?? lastResult.vim?.path ?? ''
      const editor = `vim ${path}`.trim()
      Object.assign(patch, judge(s, lastResult, ex ? `${editor} → :${ex.slice(3)}` : editor))
    }
    if (!patch.solved) {
      const fb = autoFeedback({ ...s, ...patch } as SessionState, null, prevRoot, prevSys)
      if (fb !== undefined) patch.feedback = fb
    } else patch.feedback = null
    set(patch)
  },

  run(line, via) {
    const prevRoot = shell.root
    const prevSys = sysSig(shell)
    const r = shell.run(line)
    if (via && !r.via) r.via = via
    lastResult = r
    if (r.special === 'next') {
      if (get().solved) {
        const epoch = get().epoch
        queueMicrotask(() => {
          if (get().epoch === epoch) get().next()
        })
      }
      else if (get().challengeId) r.output = '\x1b[38;2;148;163;184m（先完成这道题，再输入 next 进入下一题）\x1b[0m\n'
      else r.output = '\x1b[38;2;148;163;184m（自由练习模式没有下一题，切换到「今日练习」开始做题吧）\x1b[0m\n'
      return r
    }
    if (r.special === 'check') {
      r.output = formatCheck(get())
      return r
    }
    allCommands.push(...r.commands)
    const changed = prevRoot !== shell.root
    const d = changed ? diffTrees(prevRoot, shell.root) : null
    const s = get()
    const patch: Partial<SessionState> = { cwd: shell.cwd }
    if (changed) {
      patch.root = shell.root
      patch.flash = { created: d!.created, modified: d!.modified, tick: s.flash.tick + 1 }
    }
    if (r.viewed) patch.viewed = r.viewed
    // 判题
    if (r.commands.length) Object.assign(patch, judge(s, r, line.trim()))
    // 没做对：对比参考状态给出具体反馈
    if (patch.solved) patch.feedback = null
    else if (r.commands.length) {
      const fb = autoFeedback({ ...s, ...patch } as SessionState, r, prevRoot, prevSys)
      if (fb !== undefined) patch.feedback = fb
    }
    set(patch)
    return r
  },

  check() {
    const s = get()
    const ch = s.challenge
    if (!ch || s.solved) return null
    const exp = getExpected(ch, ch.steps?.length ? s.completedSteps : undefined)
    if (!exp) return null
    const items = diagnose(ch, exp, shell, { last: lastResult ?? undefined })
    set({ feedback: { items, full: true, tick: (s.feedback?.tick ?? 0) + 1 } })
    return items
  },

  next() {
    const s = get()
    if (!s.solved || s.browsing) return
    if (s.mode === 'daily') get().start(firstUnsolvedDaily(), 'daily')
    else if (s.mode === 'library') {
      const id = nextLibraryId(s)
      if (id) get().start(id, 'library', s.librarySequence)
      else get().browse()
    }
  },

  reset() {
    const s = get()
    set(begin(s.challenge, s.mode, s.epoch))
  },
  hint() {
    set((s) => ({ hintLevel: Math.min(2, s.hintLevel + 1), grade: s.grade === 'perfect' ? 'hinted' : s.grade }))
  },
  reveal() {
    set({ revealed: true, hintLevel: 3, grade: 'revealed' })
  },
  view(abs) {
    set({ viewed: abs })
  },
  browse() {
    set({ mode: 'library', browsing: true })
  },
}))

/** 终端里输入 check 时的输出 */
function formatCheck(s: SessionState): string {
  const dim = (t: string) => `\x1b[38;2;148;163;184m${t}\x1b[0m`
  if (!s.challenge) return dim('（自由练习模式没有题目可检查）') + '\n'
  if (s.solved) return `\x1b[38;2;52;211;153m✔ 这道题已经完成了\x1b[0m ${dim('输入 next 进入下一题')}\n`
  const items = useSession.getState().check()
  if (items === null) return dim('（这道题暂时无法自动诊断，可以点「提示」看看思路）') + '\n'
  if (!items.length) return dim('还没有检测到具体的问题：按题目要求执行命令试试') + '\n'
  const head = `\x1b[1;38;2;251;191;36m还差 ${items.length} 处：\x1b[0m\n`
  return head + items.map((i) => `  \x1b[38;2;251;191;36m•\x1b[0m ${i.text}`).join('\n') + '\n'
}

export const HOME_PATH = HOME

// 仅开发模式：暴露给自动化测试 / 性能压测
if (typeof window !== 'undefined' && (import.meta.env.DEV || new URLSearchParams(location.search).has('debug'))) {
  ;(window as unknown as Record<string, unknown>).__dojo = { useSession, getShell, useProgress }
}
