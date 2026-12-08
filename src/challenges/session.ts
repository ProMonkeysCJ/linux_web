import { buildMachine, resolvePath, HOME, USER } from '../engine/fs'
import { Shell, type SysState } from '../engine/shell'
import type { Challenge, SystemSpec } from './types'
import { freeHome, freeExtra, freeSystem } from './free'

const BASE_PROCS: NonNullable<SystemSpec['procs']> = [
  { pid: 1, user: 'root', cmd: '/sbin/init', cpu: 0, mem: 0.1 },
  { pid: 512, user: 'root', cmd: '/lib/systemd/systemd-journald', cpu: 0, mem: 0.3 },
  { pid: 640, user: 'root', cmd: '/usr/sbin/cron -f', cpu: 0, mem: 0.1, service: 'cron' },
  { pid: 812, user: 'root', cmd: '/usr/sbin/sshd -D', cpu: 0, mem: 0.2, ports: [22], service: 'ssh' },
  { pid: 3021, user: USER, cmd: '-bash', cpu: 0, mem: 0.1 },
]
const BASE_SERVICES: NonNullable<SystemSpec['services']> = [
  { name: 'ssh', active: true, enabled: true, description: 'OpenBSD Secure Shell server' },
  { name: 'cron', active: true, enabled: true, description: 'Regular background program processing daemon' },
]
const BASE_LOGINS: NonNullable<SystemSpec['logins']> = [
  { user: USER, from: '10.0.0.88', time: 'Fri Dec  4 09:12', tty: 'pts/0' },
  { user: USER, from: '10.0.0.88', time: 'Sat Dec  5 09:03', tty: 'pts/0' },
  { user: USER, from: '10.0.0.88', time: 'Sun Dec  6 09:01', tty: 'pts/0' },
]

export function buildSys(spec?: SystemSpec): SysState {
  const merge = <T extends { name?: string; pid?: number }>(base: T[] = [], extra: T[] = [], key: 'name' | 'pid') => {
    const m = new Map(base.map((x) => [x[key], x]))
    for (const e of extra) m.set(e[key], e)
    return [...m.values()]
  }
  const procs = merge(BASE_PROCS, spec?.procs, 'pid').map((p) => ({
    pid: p.pid, user: p.user, cmd: p.cmd, cpu: p.cpu ?? 0, mem: p.mem ?? 0.1, ports: p.ports ?? [], service: p.service,
    start: p.pid < 1000 ? 'Nov22' : '09:01',
  }))
  const services = merge(BASE_SERVICES, spec?.services, 'name').map((s) => ({ name: s.name, active: s.active, enabled: s.enabled, description: s.description ?? `${s.name} service` }))
  const logins = (spec?.logins ?? BASE_LOGINS).map((l) => ({ ...l, tty: l.tty ?? 'pts/0' }))
  return { procs: procs.sort((a, b) => a.pid - b.pid), services, logins, diskUsedPct: spec?.diskUsedPct }
}

export function shellFor(ch: Challenge | null): Shell {
  if (!ch) {
    const sh = new Shell(buildMachine(freeHome, freeExtra), HOME)
    sh.sys = buildSys(freeSystem)
    return sh
  }
  const root = buildMachine(ch.home, ch.extra)
  const sh = new Shell(root, ch.cwd ? resolvePath(HOME, ch.cwd) : HOME)
  sh.sys = buildSys(ch.system)
  return sh
}

/** 参考答案中可执行的命令行（忽略注释和中文说明） */
export function answerLines(ch: Challenge): string[] {
  return ch.answer
    .split('\n')
    .map((l) => l.replace(/\s+（.*）$/, '').trim())
    .filter((l) => l && !l.startsWith('#'))
}
