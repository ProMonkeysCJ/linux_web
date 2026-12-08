/**
 * 做错时的具体反馈（通用，不需要为每道题手写）：
 *
 * 1. 在「影子环境」里把参考答案跑一遍，得到正确的最终状态（文件、权限、进程、服务、目录、输出）。
 * 2. 学员每执行一条命令后，把当前状态和正确状态对比，找出差异。
 * 3. 只描述差在哪（缺文件、第几行多了什么、少了什么权限、删错了文件……），不直接泄露答案。
 */
import type { Challenge } from './types'
import { CheckCtx } from './types'
import { shellFor, answerLines } from './session'
import type { RunResult, Shell, SysState } from '../engine/shell'
import { walk, prettyPath, sizeOf, type DirNode } from '../engine/fs'
import { levenshtein } from '../lib/text'
import { human } from '../engine/commands/util'

export type FeedbackKind =
  | 'missing' | 'content' | 'mode' | 'delete' | 'protect' | 'typo'
  | 'proc' | 'proc-wrong' | 'service' | 'cwd' | 'output' | 'method'

export interface FeedbackItem {
  kind: FeedbackKind
  text: string
  /** 涉及的路径（绝对路径） */
  path?: string
}

interface Snap {
  type: 'file' | 'dir'
  content: string
  mode: number
  size: number
}
type Snapshot = Map<string, Snap>

export interface Expected {
  /** 题目最开始的状态（多步关卡的第 0 步之前） */
  origin: Snapshot
  /** 当前步骤开始前的状态 */
  initial: Snapshot
  final: Snapshot
  initialCwd: string
  finalCwd: string
  initialSys: SysState
  finalSys: SysState
  /** 参考答案最后一条命令的标准输出 */
  stdout: string
  /** 参考答案改动过的路径 */
  targets: string[]
}

/* ---------------- 快照 ---------------- */

export function snapshot(root: DirNode): Snapshot {
  const m: Snapshot = new Map()
  walk(root, '/', (n, abs) => {
    m.set(abs, { type: n.type, content: n.type === 'file' ? n.content : '', mode: n.mode & 0o7777, size: sizeOf(n) })
  })
  return m
}
const same = (a?: Snap, b?: Snap) => !!a && !!b && a.type === b.type && a.content === b.content && a.mode === b.mode && a.size === b.size
const cloneSys = (s: SysState): SysState => JSON.parse(JSON.stringify(s))

/* ---------------- 计算正确的最终状态 ---------------- */

/** Vim 引擎（按需加载的模块，主包里不直接引用） */
export type VimModule = typeof import('../engine/vim')

function replay(ch: Challenge, lines: string[], vim?: VimModule): { sh: Shell; last: RunResult; all: string[][]; vimLog: string[] } | null {
  const sh = shellFor(ch)
  if (ch.history) sh.history = [...ch.history]
  const all: string[][] = []
  const vimLog: string[] = []
  let last: RunResult | null = null
  lines.forEach((l, k) => {
    last = sh.run(l)
    all.push(...last.commands)
    if (ch.answerVia && k === lines.length - 1) last.via = ch.answerVia
    if (ch.vimKeys && last.special === 'vim' && last.vim && vim) {
      const ed = new vim.VimSession({ ...last.vim, rows: 24, cols: 80, onSave: (p, c) => { sh.writeFile(p, c); return null } })
      ed.feed(vim.parseKeys(ch.vimKeys))
      vimLog.push(...ed.log)
    }
  })
  return last ? { sh, last, all, vimLog } : null
}

/**
 * 计算正确状态。step 为多步关卡的步骤序号（从 0 开始）。
 * Vim 题需要传入已加载的 Vim 模块；参考答案无法自动通过判题时返回 null（不做自动诊断）。
 */
export function computeExpected(ch: Challenge, step?: number, vim?: VimModule): Expected | null {
  if (ch.vimKeys && !vim) return null
  try {
    let before: { sh: Shell } | null
    let after: { sh: Shell; last: RunResult; all: string[][]; vimLog: string[] } | null
    if (ch.steps?.length && step !== undefined) {
      const lines = (k: number) => ch.steps!.slice(0, k).flatMap((s) => s.hints[2].split('\n').map((x) => x.trim()).filter((x) => x && !x.startsWith('#')))
      before = step === 0 ? { sh: shellFor(ch) } : replay(ch, lines(step))
      after = replay(ch, lines(step + 1))
      if (!before || !after || !ch.steps[step].check(new CheckCtx(after.sh, after.last, after.all))) return null
    } else {
      before = { sh: shellFor(ch) }
      after = replay(ch, answerLines(ch), vim)
      if (!after || !ch.check(new CheckCtx(after.sh, after.last, after.all, after.vimLog))) return null
    }
    const initial = snapshot(before.sh.root)
    const final = snapshot(after.sh.root)
    const origin = step ? snapshot(shellFor(ch).root) : initial
    const targets: string[] = []
    for (const p of new Set([...initial.keys(), ...final.keys()])) {
      const a = initial.get(p)
      const b = final.get(p)
      if (a?.type === 'dir' && b?.type === 'dir' && a.mode === b.mode) continue
      if (!same(a, b)) targets.push(p)
    }
    return {
      origin, initial, final, targets,
      initialCwd: before.sh.cwd, finalCwd: after.sh.cwd,
      initialSys: cloneSys(before.sh.sys), finalSys: cloneSys(after.sh.sys),
      stdout: after.last.stdout,
    }
  } catch (e) {
    console.warn('计算参考状态失败', ch.id, e)
    return null
  }
}

/* ---------------- 差异描述 ---------------- */

const q = (s: string, max = 40) => `「${s.length > max ? s.slice(0, max) + '…' : s}」`
const disp = (abs: string) => prettyPath(abs)

/** 对比文本内容，描述差异但不泄露正确答案 */
export function describeText(user: string, exp: string, init?: string, output = false): string {
  const norm = (s: string) => s.replace(/\n+$/, '')
  const u = norm(user)
  const e = norm(exp)
  if (u === e) return user.length > exp.length ? '末尾多了空行' : '末尾少了换行'
  if (!e) return '还没有清空'
  if (!u) return '是空的'
  if (init !== undefined && user === init) return '还没有改动'
  const U = u.split('\n')
  const E = e.split('\n')
  // 用 > 把原内容覆盖掉了（应该用 >> 追加）
  const it = init !== undefined ? norm(init) : ''
  if (!output && it && e.startsWith(it) && e !== it && !u.startsWith(it) && e.endsWith(u)) return '原来的内容被覆盖了（追加要用 >>，> 会先清空文件再写入）'
  // 只要一个数字，却写入了多行（比如把 grep 匹配到的行写进去了）
  if (E.length === 1 && /^-?\d+$/.test(E[0].trim()) && U.length > 1) return `只需要一个数字，你写入了 ${U.length} 行内容（只要个数，比如 grep -c 或 | wc -l）`
  if (U.length > E.length && U.length % E.length === 0 && U.join('\n') === Array(U.length / E.length).fill(e).join('\n'))
    return `内容重复了 ${U.length / E.length} 遍（是不是执行了多次？${output ? '' : '覆盖写入用 >，>> 是追加'}）`
  if (U.length > E.length && U.slice(0, E.length).join('\n') === e) {
    const extra = U.slice(E.length)
    const dup = !output && extra.every((l) => E.includes(l))
    return dup ? `末尾多了 ${extra.length} 行重复内容（是不是执行了两次？覆盖写入用 >，>> 是追加）` : `末尾多了 ${extra.length} 行`
  }
  if (U.length > E.length && U.slice(-E.length).join('\n') === e)
    return `开头多了 ${U.length - E.length} 行${output ? '' : '（文件原来的内容被保留了，要覆盖时用 > 而不是 >>）'}`
  if (U.length === E.length && [...U].sort().join('\n') === [...E].sort().join('\n')) return '内容都对了，但顺序和要求不一样'
  if (U.length !== E.length) {
    const k = U.findIndex((l, i) => l.trim() !== (E[i] ?? '').trim())
    const extra = k >= 0 && k < E.length ? `；从第 ${k + 1} 行开始不一样` : ''
    return `有 ${U.length} 行，应该有 ${E.length} 行${extra}`
  }
  const k = U.findIndex((l, i) => l !== E[i])
  const ul = U[k]
  const el = E[k]
  const where = U.length > 1 ? `第 ${k + 1} 行` : ''
  if (ul.trim() === el.trim()) return `${where}多了空格`
  const ut = ul.trim()
  const et = el.trim()
  if (/^-?\d+(\.\d+)?%?$/.test(et)) {
    if (ut.startsWith(et) && ut !== et) return `${where}只需要数字，多了${q(ut.slice(et.length).trim())}`
    if (/^\d/.test(ut)) return `${where}数字不对（你写的是${q(ut, 20)}）`
    return `${where}应该是一个数字，你写的是${q(ut)}`
  }
  const ew = et.split(/\s+/)
  const uw = ut.split(/\s+/)
  if (uw.length > ew.length && ut.includes(et)) return `${where}多了内容 ${q(ut.replace(et, '').trim())}`
  if (uw.length < ew.length && et.includes(ut)) return `${where}内容不完整（你写的是${q(ut)}）`
  if (uw.length !== ew.length) return `${where}应该有 ${ew.length} 项（用空格分隔），你写了 ${uw.length} 项`
  return `${where || '内容'}不对：你写的是${q(ul)}`
}

/** 对比权限，描述缺了 / 多了哪些位 */
export function describeMode(user: number, exp: number): string {
  const WHO: [string, number, string][] = [['所有者', 6, 'u'], ['所属组', 3, 'g'], ['其他人', 0, 'o']]
  const BITS: [string, number, string][] = [['读', 4, 'r'], ['写', 2, 'w'], ['执行', 1, 'x']]
  const missing: string[] = []
  const extra: string[] = []
  for (const [wn, shift, wc] of WHO)
    for (const [bn, bit, bc] of BITS) {
      const u = (user >> shift) & bit
      const e = (exp >> shift) & bit
      if (e && !u) missing.push(`${wn}的${bn}权限（${wc}+${bc}）`)
      if (u && !e) extra.push(`${wn}的${bn}权限（${wc}-${bc}）`)
    }
  if ((exp & 0o4000) && !(user & 0o4000)) missing.push('SUID 位')
  if ((user & 0o4000) && !(exp & 0o4000)) extra.push('SUID 位（u-s）')
  const parts: string[] = []
  if (missing.length) parts.push('还缺少' + missing.join('、'))
  if (extra.length) parts.push('多出了' + extra.join('、'))
  return parts.join('；') || '权限不对'
}

const procLabel = (p: SysState['procs'][number]) => `PID ${p.pid}（${p.cmd.length > 28 ? p.cmd.slice(0, 28) + '…' : p.cmd}）`

export interface DiagnoseOpts {
  /** 只报告这次命令改动过的对象（自动提示用）；不传则报告全部（check 用） */
  changed?: Set<string>
  sysChanged?: boolean
  last?: RunResult
}

/** 对比当前状态和正确状态，返回差异列表 */
export function diagnose(ch: Challenge, exp: Expected, sh: Shell, opts: DiagnoseOpts = {}): FeedbackItem[] {
  const full = !opts.changed
  const relevant = (p: string) => full || opts.changed!.has(p)
  const user = snapshot(sh.root)
  const items: FeedbackItem[] = []

  // 1. 题目要求改动的文件
  for (const p of exp.targets) {
    const e = exp.final.get(p)
    const i = exp.initial.get(p)
    const u = user.get(p)
    if (e && !u) {
      if (i) {
        if (relevant(p)) items.push({ kind: 'protect', path: p, text: `${disp(p)} 被删掉了，但它应该保留（只需要修改）` })
      } else {
        // 是不是名字打错了：这次新建了一个名字很像的文件
        const typo = [...user.keys()].find((k) => !exp.initial.has(k) && !exp.final.has(k) && k.slice(0, k.lastIndexOf('/')) === p.slice(0, p.lastIndexOf('/')) && levenshtein(k.slice(k.lastIndexOf('/') + 1), p.slice(p.lastIndexOf('/') + 1)) <= 2)
        if (typo && relevant(typo)) items.push({ kind: 'typo', path: typo, text: `你创建的是 ${disp(typo)}，题目要求的名字是 ${disp(p)}` })
        else if (full) items.push({ kind: 'missing', path: p, text: e.type === 'dir' ? `还没有创建目录 ${disp(p)}` : `还没有生成 ${disp(p)}` })
      }
      continue
    }
    if (!e && u) {
      // 不说出具体文件名：「找出要删的文件」往往就是题目本身
      if (full) items.push({ kind: 'delete', path: p, text: '' })
      continue
    }
    if (!e || !u || !relevant(p)) continue
    if (e.type !== u.type) {
      items.push({ kind: 'content', path: p, text: `${disp(p)} 应该是${e.type === 'dir' ? '目录' : '文件'}，现在是${u.type === 'dir' ? '目录' : '文件'}` })
      continue
    }
    if (e.type === 'file' && (u.content !== e.content || u.size !== e.size)) {
      const text = e.content === '' && u.size > 0 && u.content !== '' ? `还没有清空（现在大小 ${human(u.size)}B）` : describeText(u.content, e.content, i?.content)
      items.push({ kind: 'content', path: p, text: `${disp(p)} ${text}` })
    }
    if (u.mode !== e.mode) items.push({ kind: 'mode', path: p, text: `${disp(p)} 的权限${describeMode(u.mode, e.mode)}` })
  }

  // 2. 不该动的文件被删除 / 修改了（只看题目一开始就有、参考答案从头到尾都没动过的文件）
  for (const [p, i] of exp.origin) {
    if (exp.targets.includes(p) || !relevant(p) || !same(i, exp.final.get(p))) continue
    const u = user.get(p)
    if (!u) {
      // 父目录整个被删时只报父目录
      const parent = p.slice(0, p.lastIndexOf('/')) || '/'
      if (!user.has(parent) && exp.origin.has(parent) && !exp.targets.includes(parent) && parent !== p) continue
      items.push({ kind: 'protect', path: p, text: `你删掉了 ${disp(p)}，它应该保留` })
    } else if (i.type === 'file' && (u.content !== i.content || u.size !== i.size)) items.push({ kind: 'protect', path: p, text: `你改动了 ${disp(p)}，这道题不需要改它` })
    else if (u.mode !== i.mode) items.push({ kind: 'protect', path: p, text: `你修改了 ${disp(p)} 的权限，这道题不需要改它` })
  }

  // 3. 进程与服务
  if (full || opts.sysChanged) {
    const has = (s: SysState, pid: number) => s.procs.some((x) => x.pid === pid)
    for (const p of exp.initialSys.procs) {
      const shouldStop = !has(exp.finalSys, p.pid)
      const running = has(sh.sys, p.pid)
      if (shouldStop && running && full) items.push({ kind: 'proc', text: '' })
      if (!shouldStop && !running) items.push({ kind: 'proc-wrong', text: `你结束了进程 ${procLabel(p)}，它不应该被结束` })
    }
    for (const s of exp.finalSys.services) {
      const u = sh.sys.services.find((x) => x.name === s.name)
      if (!u) continue
      const init = exp.initialSys.services.find((x) => x.name === s.name)
      if (u.active !== s.active && (full || init?.active === s.active || init?.active !== u.active))
        items.push({ kind: 'service', text: `服务 ${s.name} 应该${s.active ? '处于运行状态' : '被停止'}，现在${u.active ? '正在运行' : '是停止的'}` })
      if (u.enabled !== s.enabled && (full || init?.enabled !== u.enabled))
        items.push({ kind: 'service', text: `服务 ${s.name} 的开机自启应该是${s.enabled ? '开启' : '关闭'}，现在是${u.enabled ? '开启' : '关闭'}` })
    }
  }

  // 4. 当前目录
  if (full && exp.finalCwd !== exp.initialCwd && sh.cwd !== exp.finalCwd) items.push({ kind: 'cwd', text: `你现在在 ${disp(sh.cwd)}，还没到达题目要求的目录` })

  // 5. 状态都对，就比较输出 / 方法
  if (!items.length) {
    const last = opts.last
    const keyUsed = !!last && last.commands.some((c) => ch.commands.some((k) => k === c[0]))
    const stdoutCheck = exp.stdout.trim() && last && (full || keyUsed) && last.stdout.trim() && last.stdout.trim() !== exp.stdout.trim()
    if (stdoutCheck) items.push({ kind: 'output', text: `输出和要求不一致：${describeText(last!.stdout, exp.stdout, undefined, true)}` })
    else if (full && exp.targets.length && !items.length) items.push({ kind: 'method', text: `结果看起来对了，但这道题考的是 ${ch.commands.join(' / ')} 的用法，试试用它来完成` })
  }
  const paths = (k: FeedbackKind) => items.filter((x) => x.kind === k).map((x) => x.path!)
  const missing = paths('missing')
  const deletes = paths('delete')
  const topDeletes = deletes.filter((p) => !deletes.some((o) => o !== p && p.startsWith(o + '/')))
  const result = items.filter((x) => {
    if (x.kind === 'missing') return !missing.some((o) => o !== x.path && o.startsWith(x.path + '/'))
    return x.kind !== 'delete' && x.kind !== 'proc'
  })
  // 需要删除的文件按目录汇总，只给位置和数量
  const byDir = new Map<string, string[]>()
  for (const p of topDeletes) {
    const dir = p.slice(0, p.lastIndexOf('/')) || '/'
    byDir.set(dir, [...(byDir.get(dir) ?? []), p])
  }
  for (const [dir, ps] of byDir) {
    const hidden = ps.some((p) => p.slice(p.lastIndexOf('/') + 1).startsWith('.'))
    result.push({ kind: 'delete', path: dir, text: `${disp(dir)}${dir === '/' ? '' : '/'} 下还有 ${ps.length} 个需要删除的${ps.some((p) => exp.initial.get(p)?.type === 'dir') ? '文件或目录' : '文件'}${hidden ? '（注意隐藏文件）' : ''}` })
  }
  const procs = items.filter((x) => x.kind === 'proc').length
  if (procs) result.push({ kind: 'proc', text: `还有 ${procs} 个应该结束的进程仍在运行` })
  return result.slice(0, 6)
}
