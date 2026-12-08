import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useCallback } from 'react'
import { currentChallenge, useSession } from '../store/session'
import { FSNode, DirNode, HOME, USER, getNode, modeString, sizeOf, sortedChildren, prettyPath, splitPath } from '../engine/fs'
import { FolderIcon, FileIcon, Chevron, Pin, Eye, Lock } from './icons'
import { human } from '../engine/commands/util'
import { bus } from '../lib/bus'
import FilePreview from './FilePreview'
import VimCheatsheet from './VimCheatsheet'
import SystemPanel from './SystemPanel'

/**
 * 高性能动画文件树
 * ───────────────
 * - 行高固定，每行用 transform: translateY(序号 × 行高) 绝对定位；
 *   位置变化由 CSS transition 完成（GPU 合成），全程不读取 DOM 布局。
 * - DOM 顺序按节点 id 稳定排序，React 永远不移动已有节点 → 过渡不会被打断。
 * - 新节点：CSS 入场动画（批量出现时错峰级联）；删除节点：保留「残影」播放退场动画。
 * - 「你在这里」是一个独立的指示条，在行之间平滑滑动。
 * - 只渲染可视区域内的行（虚拟滚动），上千个文件依旧丝滑。
 */

interface Row {
  id: string
  node: FSNode
  abs: string
  depth: number
  open: boolean
  guides: boolean[]
  last: boolean
  isRoot?: boolean
}

const ROW_H = 30
const BIG_DIR = 40
const OVERSCAN = 12
const EXIT_MS = 220
const SYSTEM_COMMANDS = new Set(['ps', 'top', 'kill', 'pkill', 'killall', 'ss', 'netstat', 'lsof', 'systemctl'])

function flatten(base: DirNode, baseAbs: string, overrides: Map<string, boolean>, showHidden: boolean, cwd: string, focus: string[]): Row[] {
  const related = (p: string) => focus.some((f) => f === p || f.startsWith(p + '/') || p.startsWith(f + '/'))
  const rows: Row[] = [{ id: base.id, node: base, abs: baseAbs, depth: -1, open: true, guides: [], last: true, isRoot: true }]
  const rec = (dir: DirNode, abs: string, depth: number, guides: boolean[]) => {
    let kids = sortedChildren(dir)
    if (!showHidden) kids = kids.filter((k) => !k.name.startsWith('.') || cwd === joinPath(abs, k.name) || cwd.startsWith(joinPath(abs, k.name) + '/'))
    kids.sort((a, b) => (a.type === b.type ? 0 : a.type === 'dir' ? -1 : 1))
    kids.forEach((k, i) => {
      const kAbs = joinPath(abs, k.name)
      const last = i === kids.length - 1
      const onCwdPath = cwd === kAbs || cwd.startsWith(kAbs + '/')
      const inHome = kAbs === HOME || kAbs.startsWith(HOME + '/') || HOME.startsWith(kAbs + '/')
      // 有关注路径时：只自动展开相关目录和家目录，其余系统目录折叠，避免树太长
      const small = k.type === 'dir' && Object.keys(k.children).length <= BIG_DIR
      const auto = focus.length ? onCwdPath || related(kAbs) || (inHome && small) : onCwdPath || small
      const open = k.type === 'dir' && (overrides.get(k.id) ?? auto)
      rows.push({ id: k.id, node: k, abs: kAbs, depth, open, guides, last })
      if (k.type === 'dir' && open) rec(k, kAbs, depth + 1, [...guides, !last])
    })
  }
  rec(base, baseAbs, 0, [])
  return rows
}
const joinPath = (a: string, b: string) => (a === '/' ? '/' + b : a + '/' + b)

interface Ghost {
  row: Row
  index: number
  until: number
}

export default function FileTree() {
  const root = useSession((s) => s.root)
  const cwd = useSession((s) => s.cwd)
  const flash = useSession((s) => s.flash)
  const viewed = useSession((s) => s.viewed)
  const epoch = useSession((s) => s.epoch)
  const focus = useSession((s) => s.focus)
  const [selection, setSelection] = useState<{ epoch: number; system: boolean } | null>(null)
  const system = selection?.epoch === epoch ? selection.system : currentChallenge()?.commands.some((cmd) => SYSTEM_COMMANDS.has(cmd)) ?? false
  const [showHidden, setShowHidden] = useState(false)
  const [detail, setDetail] = useState(false)
  const [rootMode, setRootMode] = useState<'auto' | 'root' | 'home'>('auto')
  const [overrides, setOverrides] = useState<Map<string, boolean>>(() => new Map())

  useEffect(() => {
    setOverrides(new Map())
    setRootMode('auto')
  }, [epoch])

  const inHome = cwd === HOME || cwd.startsWith(HOME + '/')
  const showRoot = rootMode === 'root' || (rootMode === 'auto' && (!inHome || focus.length > 0))
  const baseAbs = showRoot ? '/' : HOME
  const base = (getNode(root, baseAbs) as DirNode | null) ?? root

  const rows = useMemo(() => flatten(base, baseAbs, overrides, showHidden, cwd, focus), [base, baseAbs, overrides, showHidden, cwd, focus])

  /* ---------- 入场 / 退场追踪 ---------- */
  const prevRef = useRef<{ rows: Row[]; ids: Map<string, number>; epoch: number; base: string }>({ rows: [], ids: new Map(), epoch: -1, base: '' })
  const ghostsRef = useRef<Map<string, Ghost>>(new Map())
  const [, force] = useState(0)

  const { indexOf, entering } = useMemo(() => {
    const prev = prevRef.current
    const indexOf = new Map<string, number>()
    rows.forEach((r, i) => indexOf.set(r.id, i))
    // 切题 / 切换根目录时整体重新入场
    const fresh = prev.epoch !== epoch || prev.base !== baseAbs
    const entering = new Map<string, number>()
    let order = 0
    for (const r of rows) if (fresh || !prev.ids.has(r.id)) entering.set(r.id, order++)
    // 退场残影
    if (!fresh) {
      const now = performance.now()
      prev.rows.forEach((r, i) => {
        if (!indexOf.has(r.id) && !ghostsRef.current.has(r.id)) ghostsRef.current.set(r.id, { row: r, index: i, until: now + EXIT_MS })
      })
      for (const id of ghostsRef.current.keys()) if (indexOf.has(id)) ghostsRef.current.delete(id)
    } else ghostsRef.current.clear()
    return { indexOf, entering }
  }, [rows, epoch, baseAbs])

  useLayoutEffect(() => {
    prevRef.current = { rows, ids: indexOf, epoch, base: baseAbs }
  }, [rows, indexOf, epoch, baseAbs])

  // 清理到期的残影
  useEffect(() => {
    if (!ghostsRef.current.size) return
    const t = setTimeout(() => {
      const now = performance.now()
      for (const [id, g] of ghostsRef.current) if (g.until <= now) ghostsRef.current.delete(id)
      force((x) => x + 1)
    }, EXIT_MS + 20)
    return () => clearTimeout(t)
  })

  /* ---------- 虚拟滚动窗口 ---------- */
  const scrollRef = useRef<HTMLDivElement>(null)
  const [win, setWin] = useState({ top: 0, height: 800 })
  useEffect(() => {
    const el = scrollRef.current!
    let raf = 0
    const update = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => setWin((w) => (w.top === el.scrollTop && w.height === el.clientHeight ? w : { top: el.scrollTop, height: el.clientHeight })))
    }
    update()
    el.addEventListener('scroll', update, { passive: true })
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => {
      cancelAnimationFrame(raf)
      el.removeEventListener('scroll', update)
      ro.disconnect()
    }
  }, [])
  const first = Math.max(0, Math.floor(win.top / ROW_H) - OVERSCAN)
  const lastIdx = Math.min(rows.length, Math.ceil((win.top + win.height) / ROW_H) + OVERSCAN)

  // DOM 顺序按 id 稳定，避免 React 移动节点
  const visible = useMemo(() => {
    const list = rows.slice(first, lastIdx)
    return list.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  }, [rows, first, lastIdx])

  /* ---------- 新建/切换目录时滚动到可见 ---------- */
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const targetId = flash.created.size ? [...flash.created][0] : null
    const idx = targetId ? indexOf.get(targetId) ?? -1 : rows.findIndex((r) => r.abs === cwd)
    if (idx < 0) return
    const raf = requestAnimationFrame(() => {
      const top = idx * ROW_H
      if (top < el.scrollTop + ROW_H || top > el.scrollTop + el.clientHeight - ROW_H * 3) el.scrollTo({ top: Math.max(0, top - el.clientHeight / 3), behavior: 'smooth' })
    })
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flash.tick, cwd])

  const toggle = useCallback((id: string, open: boolean) => {
    setOverrides((m) => new Map(m).set(id, !open))
  }, [])

  const stats = useMemo(() => {
    let d = 0
    let f = 0
    for (const r of rows) if (!r.isRoot) r.node.type === 'dir' ? d++ : f++
    return { d, f }
  }, [rows])

  const cwdIdx = rows.findIndex((r) => r.abs === cwd)
  const ghosts = [...ghostsRef.current.values()].filter((g) => g.index >= first - 2 && g.index <= lastIdx + 2)

  return (
    <div className="panel flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-4 pb-2 pt-3">
        <div className="inspector-tabs" role="group" aria-label="模拟主机视图">
          <button type="button" aria-pressed={!system} onClick={() => setSelection({ epoch, system: false })}>文件系统</button>
          <button type="button" aria-pressed={system} onClick={() => setSelection({ epoch, system: true })}>进程与端口</button>
        </div>
        {!system && <div className="flex items-center gap-1">
          <Toggle on={showHidden} onClick={() => setShowHidden((v) => !v)} label="隐藏文件" />
          <Toggle on={detail} onClick={() => setDetail((v) => !v)} label="详细" />
          <Toggle on={showRoot} onClick={() => setRootMode(showRoot ? 'home' : 'root')} label="/" mono />
        </div>}
      </div>

      {system && <SystemPanel key={epoch} />}
      <div className={system ? 'hidden' : 'flex min-h-0 flex-1 flex-col'}>
        <Breadcrumb cwd={cwd} />

        {/* 树 */}
        <div ref={scrollRef} className="scroll-thin relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-2 pb-3">
          <div className="tree-canvas relative" style={{ height: rows.length * ROW_H }}>
            {/* 当前目录指示条：在行之间平滑滑动 */}
            {cwdIdx >= 0 && (
              <div className="cwd-indicator pointer-events-none absolute inset-x-1 top-0" style={{ height: ROW_H, transform: `translate3d(0, ${cwdIdx * ROW_H}px, 0)` }}>
                <div className="absolute inset-0 rounded-lg bg-violet-400/[0.09]" />
                <div className="absolute inset-y-1 left-0 w-[2px] rounded-full bg-gradient-to-b from-violet-300 to-cyan-300" />
                <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1 rounded-full border border-violet-400/30 bg-[#151225] px-2 py-[1px] text-[10.5px] font-medium text-violet-200">
                  <Pin className="h-3 w-3" />
                  你在这里
                </div>
              </div>
            )}

            {visible.map((r) => {
              const i = indexOf.get(r.id)!
              const kind = flash.created.has(r.id) ? 'new' : flash.modified.has(r.id) ? 'mod' : null
              const enterOrder = entering.get(r.id)
              return (
                <TreeRow
                  key={r.id}
                  row={r}
                  index={i}
                  enterDelay={enterOrder === undefined ? -1 : Math.min(enterOrder * 14, 280)}
                  isCwd={i === cwdIdx}
                  detail={detail}
                  viewed={viewed === r.abs}
                  flashKind={kind}
                  tick={kind ? flash.tick : 0}
                  onToggle={toggle}
                />
              )
            })}

            {ghosts.map((g) => (
              <div key={'ghost-' + g.row.id} className="row-exit pointer-events-none absolute inset-x-0 top-0" style={{ height: ROW_H, transform: `translate3d(0, ${g.index * ROW_H}px, 0)` }}>
                <RowBody row={g.row} isCwd={false} detail={detail} viewed={false} flashKind={null} tick={0} />
              </div>
            ))}
          </div>
        </div>

        {/* 底部图例 */}
        <div className="flex shrink-0 items-center justify-between border-t border-white/[0.05] px-4 py-2 text-[11px] text-slate-500">
          <span className="tabular-nums">
            {stats.d} 个目录 · {stats.f} 个文件
          </span>
          <div className="flex items-center gap-3">
            <Legend color="bg-cyan-400" label="新增" />
            <Legend color="bg-amber-400" label="修改" />
            <Legend color="bg-violet-400" label="当前位置" />
          </div>
        </div>

        <FilePreview />
      </div>
      <VimCheatsheet />
    </div>
  )
}

/* ---------------- 行 ---------------- */

interface RowProps {
  row: Row
  index: number
  enterDelay: number
  isCwd: boolean
  detail: boolean
  viewed: boolean
  flashKind: 'new' | 'mod' | null
  tick: number
  onToggle: (id: string, open: boolean) => void
}

const TreeRow = memo(
  function TreeRow({ row, index, enterDelay, isCwd, detail, viewed, flashKind, tick, onToggle }: RowProps) {
    const isDir = row.node.type === 'dir'
    // 入场动画只在首次挂载时生效：记住挂载时的 delay
    const delayRef = useRef(enterDelay)
    return (
      <div
        className={`tree-row absolute inset-x-0 top-0 ${delayRef.current >= 0 ? 'row-enter' : ''}`}
        style={{
          height: ROW_H,
          transform: `translate3d(0, ${index * ROW_H}px, 0)`,
          animationDelay: delayRef.current > 0 ? `${delayRef.current}ms` : undefined,
        }}
        onClick={() => (row.isRoot ? undefined : isDir ? onToggle(row.node.id, row.open) : useSession.getState().view(row.abs))}
      >
        <RowBody row={row} isCwd={isCwd} detail={detail} viewed={viewed} flashKind={flashKind} tick={tick} />
      </div>
    )
  },
  (a, b) =>
    a.row.node === b.row.node &&
    a.row.open === b.row.open &&
    a.row.depth === b.row.depth &&
    a.row.last === b.row.last &&
    a.row.abs === b.row.abs &&
    a.row.guides.join() === b.row.guides.join() &&
    a.index === b.index &&
    a.isCwd === b.isCwd &&
    a.detail === b.detail &&
    a.viewed === b.viewed &&
    a.flashKind === b.flashKind &&
    a.tick === b.tick,
)

function RowBody({ row, isCwd, detail, viewed, flashKind, tick }: { row: Row; isCwd: boolean; detail: boolean; viewed: boolean; flashKind: 'new' | 'mod' | null; tick: number }) {
  const { node, depth, open, guides, last } = row
  const isDir = node.type === 'dir'
  const exec = !isDir && (node.mode & 0o111) !== 0
  const hidden = node.name.startsWith('.')
  const locked = node.owner !== USER && !(node.mode & 0o004)

  if (row.isRoot) {
    return (
      <div className="relative mx-1 flex h-full items-center gap-2 px-2">
        <FolderIcon open className="relative h-[18px] w-[18px]" />
        <span className="relative font-mono text-[13px] font-semibold text-slate-200">{row.abs === '/' ? '/' : '~'}</span>
        <span className="relative font-mono text-[11px] text-slate-600">{row.abs === '/' ? '根目录' : row.abs}</span>
      </div>
    )
  }

  return (
    <div
      className={`group relative mx-1 flex h-full cursor-pointer select-none items-center gap-1.5 rounded-lg pr-2 transition-colors duration-150 ${
        viewed && !isCwd ? 'bg-fuchsia-400/[0.06]' : 'hover:bg-white/[0.035]'
      }`}
      style={{ paddingLeft: 10 + depth * 18 }}
    >
      {/* 连接线 */}
      {guides.map((g, i) => (g ? <span key={i} className="absolute top-0 bottom-0 w-px bg-white/[0.06]" style={{ left: 18 + i * 18 }} /> : null))}
      <span className="absolute w-px bg-white/[0.06]" style={{ left: 18 + depth * 18, top: 0, bottom: last ? '50%' : 0 }} />
      <span className="absolute h-px w-[7px] bg-white/[0.06]" style={{ left: 18 + depth * 18, top: '50%' }} />

      {/* 高亮闪光层 */}
      {flashKind && (
        <span
          key={tick}
          className={`flash-layer pointer-events-none absolute inset-0 rounded-lg ${
            flashKind === 'new'
              ? 'bg-cyan-400/[0.13] shadow-[0_0_0_1px_rgba(34,211,238,0.45),0_0_24px_-4px_rgba(34,211,238,0.6)]'
              : 'bg-amber-400/[0.12] shadow-[0_0_0_1px_rgba(251,191,36,0.4),0_0_22px_-6px_rgba(251,191,36,0.6)]'
          }`}
        />
      )}

      <span className="relative ml-[9px] flex h-4 w-4 shrink-0 items-center justify-center text-slate-500">
        {isDir && <Chevron className={`h-3 w-3 transition-transform duration-200 ease-out ${open ? 'rotate-90' : ''}`} />}
      </span>
      <span className="relative shrink-0">
        {isDir ? <FolderIcon open={open} className="h-[18px] w-[18px]" /> : <FileIcon name={node.name} exec={exec} className="h-[18px] w-[18px]" />}
      </span>
      <span className={`relative truncate font-mono text-[13px] ${isDir ? 'font-medium text-sky-200' : exec ? 'text-emerald-300' : 'text-slate-300'} ${hidden ? 'opacity-55' : ''}`}>
        {node.name}
        {isDir && <span className="text-slate-600">/</span>}
      </span>

      {viewed && <Eye className="relative h-3.5 w-3.5 shrink-0 text-fuchsia-300/80" />}
      {locked && (
        <span title="只有 root 能读（需要 sudo）" className="relative shrink-0 text-slate-500">
          <Lock className="h-3 w-3" />
        </span>
      )}
      {node.mode & 0o4000 ? <span title="SUID：运行时拥有文件所有者的权限" className="relative shrink-0 rounded bg-rose-500/20 px-1 font-mono text-[9.5px] font-bold text-rose-200">SUID</span> : null}
      {node.attrs?.includes('i') ? <span title="chattr +i：不可修改" className="relative shrink-0 rounded bg-amber-500/15 px-1 font-mono text-[9.5px] font-bold text-amber-200">+i</span> : null}

      {flashKind && (
        <span
          key={'b' + tick}
          className={`badge-fade relative shrink-0 rounded-md px-1.5 py-[1px] text-[9.5px] font-bold tracking-wider ${
            flashKind === 'new' ? 'bg-cyan-400/15 text-cyan-200' : 'bg-amber-400/15 text-amber-200'
          }`}
        >
          {flashKind === 'new' ? 'NEW' : '已修改'}
        </span>
      )}

      <span className={`ml-auto flex shrink-0 items-center gap-2 pl-2 ${isCwd ? 'pr-[84px]' : ''}`}>
        {detail && (
          <span className="font-mono text-[10.5px] tabular-nums text-slate-500">
            <span className={exec || isDir ? 'text-slate-400' : ''}>{modeString(node)}</span>
            <span className="ml-2 inline-block w-10 text-right">{isDir ? '-' : human(sizeOf(node))}</span>
          </span>
        )}
        {!detail && !isDir && <span className="font-mono text-[10.5px] text-slate-600 opacity-0 transition-opacity group-hover:opacity-100">{human(sizeOf(node))}</span>}
      </span>
    </div>
  )
}

/* ---------------- 其他子组件 ---------------- */

function Toggle({ on, onClick, label, mono }: { on: boolean; onClick: () => void; label: string; mono?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={`relative rounded-lg border px-2 py-1 text-[11px] transition-colors duration-200 ${mono ? 'font-mono' : ''} ${
        on ? 'border-cyan-400/25 bg-cyan-400/10 text-cyan-200' : 'border-transparent text-slate-500 hover:text-slate-300'
      }`}
    >
      {label}
    </button>
  )
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={`h-1.5 w-1.5 rounded-full ${color}`} />
      {label}
    </span>
  )
}

function Breadcrumb({ cwd }: { cwd: string }) {
  const segs = useMemo(() => {
    const pretty = prettyPath(cwd)
    const out: { label: string; abs: string }[] = []
    if (pretty.startsWith('~')) {
      out.push({ label: '~', abs: HOME })
      let acc = HOME
      for (const s of splitPath(pretty.slice(1))) {
        acc += '/' + s
        out.push({ label: s, abs: acc })
      }
    } else {
      out.push({ label: '/', abs: '/' })
      let acc = ''
      for (const s of splitPath(cwd)) {
        acc += '/' + s
        out.push({ label: s, abs: acc })
      }
    }
    return out
  }, [cwd])
  return (
    <div className="scroll-thin mx-3 mb-2 flex shrink-0 items-center gap-0.5 overflow-x-auto rounded-xl border border-white/[0.05] bg-black/20 px-2 py-1.5 font-mono text-[12px]">
      <Pin className="mr-1 h-3.5 w-3.5 shrink-0 text-violet-400" />
      {segs.map((s, i) => (
        <span key={s.abs} className="crumb-in flex shrink-0 items-center">
          {i > 0 && s.label !== '/' && segs[i - 1].label !== '/' && <span className="px-0.5 text-slate-600">/</span>}
          <button
            title={`插入命令：cd ${s.abs === HOME ? '~' : prettyPath(s.abs)}`}
            onClick={() => bus.emit('type', `cd ${s.abs === HOME ? '~' : prettyPath(s.abs)}`)}
            className={`rounded-md px-1.5 py-0.5 transition-colors duration-300 ${
              i === segs.length - 1 ? 'bg-violet-400/15 text-violet-200' : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
            }`}
          >
            {s.label}
          </button>
        </span>
      ))}
      <span className="ml-auto shrink-0 pl-3 text-[10.5px] text-slate-600">{cwd}</span>
    </div>
  )
}
