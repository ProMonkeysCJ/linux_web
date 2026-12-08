import { useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { SysState } from '../engine/shell'
import { getShell, useSession } from '../store/session'
import './SystemPanel.css'

type Proc = SysState['procs'][number]

function changeSummary(before: Proc[], after: Proc[]) {
  const added = after.filter((p) => !before.some((prev) => prev.pid === p.pid))
  const removed = before.filter((p) => !after.some((next) => next.pid === p.pid))
  const portsBefore = new Set(before.flatMap((p) => p.ports))
  const portsAfter = new Set(after.flatMap((p) => p.ports))
  const opened = [...portsAfter].filter((port) => !portsBefore.has(port))
  const closed = [...portsBefore].filter((port) => !portsAfter.has(port))
  return [
    removed.length && `PID ${removed.map((p) => p.pid).join('、')} 已退出`,
    added.length && `PID ${added.map((p) => p.pid).join('、')} 已启动`,
    closed.length && `端口 ${closed.join('、')} 已释放`,
    opened.length && `开始监听 ${opened.join('、')}`,
  ].filter(Boolean).join(' · ')
}

export default function SystemPanel() {
  // systemctl start 会在原数组追加进程，保留浅快照以捕获这类变化。
  const procs = useSession(useShallow(() => [...getShell().sys.procs]))
  const [last, setLast] = useState({ procs, summary: '' })
  if (last.procs !== procs) setLast({ procs, summary: changeSummary(last.procs, procs) })
  const sorted = useMemo(() => [...procs].sort((a, b) => b.cpu - a.cpu || a.pid - b.pid), [procs])
  const listeners = useMemo(() => procs.flatMap((p) => p.ports.map((port) => ({ port, p }))).sort((a, b) => a.port - b.port || a.p.pid - b.p.pid), [procs])

  return (
    <div className="system-panel">
      <div className="system-scroll scroll-thin">
        <section aria-label="运行进程">
          <h3>运行进程 <span>{procs.length}</span></h3>
          <table className="process-table">
            <thead><tr><th scope="col">PID</th><th scope="col">命令 / 用户</th><th scope="col" aria-sort="descending">CPU ↓</th><th scope="col">内存</th></tr></thead>
            <tbody>
              {sorted.map((p) => (
                <tr key={p.pid}>
                  <td>{p.pid}</td>
                  <td title={p.cmd}><span className="process-command">{p.cmd}</span><small>{p.user}</small></td>
                  <td><span className={p.cpu >= 80 ? 'cpu-hot' : ''}>{p.cpu.toFixed(1)}%</span></td>
                  <td>{p.mem.toFixed(1)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!procs.length && <p className="system-empty">暂无运行进程</p>}
        </section>
        <section aria-label="监听端口">
          <h3>监听端口 <span>{listeners.length}</span></h3>
          <ul className="listener-list">
            {listeners.map(({ port, p }) => (
              <li key={`${p.pid}-${port}`}>
                <span className="listener-port"><i aria-hidden="true" />{port}</span>
                <span className="listener-name" title={p.cmd}>{p.service ?? p.cmd}</span>
                <span className="listener-pid">PID {p.pid}</span>
              </li>
            ))}
          </ul>
          {!listeners.length && <p className="system-empty">当前没有进程监听端口</p>}
        </section>
      </div>
      <div className="system-changes" role="status" aria-live="polite">{last.summary}</div>
    </div>
  )
}
