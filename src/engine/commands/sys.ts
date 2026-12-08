import type { CommandDef, Shell, SysState } from '../shell'
import { USER, HOST, getNode, diskUsage, walk } from '../fs'
import { getopts, C, human, fullDate } from './util'

const GiB = 1024 ** 3
/** 模拟磁盘：50G，系统本身占 18G */
export const DISK_TOTAL = 50 * GiB
export const DISK_BASE = 18 * GiB

type Proc = SysState['procs'][number]
const procName = (p: Proc) => p.cmd.split(' ')[0].split('/').pop()!.replace(/:$/, '')

function permDenied(sh: Shell, p: Proc) {
  return !sh.sudo && p.user !== USER
}

/* ================= ps ================= */
const ps: CommandDef = {
  name: 'ps',
  summary: '查看进程（process status）',
  usage: 'ps [选项]\n  ps aux     查看所有进程（BSD 风格，最常用）\n  ps -ef     查看所有进程（标准风格，带父进程 PPID）\n  ps aux | grep nginx   找某个进程',
  run(sh, args, io) {
    const flags = args.join(' ')
    const all = /\b(a|aux|ax|-e|-ef|-A|-aux)\b/.test(flags) || args.some((a) => /^-?[a-z]*[ae][a-z]*$/i.test(a) && /[aeA]/.test(a))
    const procs = all ? sh.sys.procs : sh.sys.procs.filter((p) => p.user === USER)
    let out = ''
    if (/(^|\s)-?[a-z]*u/.test(flags) && !/-e/.test(flags)) {
      out += 'USER         PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND\n'
      for (const p of procs) {
        const vsz = Math.round(10000 + p.mem * 80000)
        out += `${p.user.padEnd(10)} ${String(p.pid).padStart(5)} ${p.cpu.toFixed(1).padStart(4)} ${p.mem.toFixed(1).padStart(4)} ${String(vsz).padStart(6)} ${String(Math.round(vsz / 3)).padStart(5)} ${p.user === USER && procName(p) === 'bash' ? 'pts/0   ' : '?       '} ${p.cpu > 50 ? 'R' : 'S'}s   ${p.start.padEnd(5)}   ${(p.cpu > 50 ? '52:13' : '0:01').padStart(5)} ${p.cmd}\n`
      }
    } else if (/-e|-A/.test(flags) || /f/.test(flags)) {
      out += 'UID          PID    PPID  C STIME TTY          TIME CMD\n'
      for (const p of procs) out += `${p.user.padEnd(8)} ${String(p.pid).padStart(7)} ${String(p.pid === 1 ? 0 : 1).padStart(7)} ${String(Math.round(p.cpu)).padStart(2)} ${p.start.padEnd(5)} ?        00:00:0${p.cpu > 50 ? '9' : '1'} ${p.cmd}\n`
    } else {
      out += '    PID TTY          TIME CMD\n'
      const mine = sh.sys.procs.filter((p) => p.user === USER)
      for (const p of mine) out += `${String(p.pid).padStart(7)} pts/0    00:00:00 ${procName(p)}\n`
      out += `${String(99999).padStart(7)} pts/0    00:00:00 ps\n`
    }
    io.out(out)
    return 0
  },
}

/* ================= top（快照） ================= */
const top: CommandDef = {
  name: 'top',
  summary: '实时查看系统负载与最占资源的进程（练习环境显示一次快照）',
  usage: 'top\n  真实环境：按 P 按 CPU 排序，M 按内存排序，k 杀进程，q 退出',
  run(sh, _a, io) {
    const procs = [...sh.sys.procs].sort((a, b) => b.cpu - a.cpu)
    const load = (procs.reduce((s, p) => s + p.cpu, 0) / 100).toFixed(2)
    let out = `top - ${fullDate(Date.now()).slice(11, 19)} up 12 days,  3:04,  1 user,  load average: ${load}, ${load}, ${(+load * 0.8).toFixed(2)}\n`
    out += `Tasks: ${procs.length} total,   ${procs.filter((p) => p.cpu > 50).length} running\n`
    out += `%Cpu(s): ${Math.min(99.9, procs.reduce((s, p) => s + p.cpu, 0) / 4).toFixed(1)} us,  1.2 sy,  0.0 ni, ${Math.max(0, 100 - procs.reduce((s, p) => s + p.cpu, 0) / 4).toFixed(1)} id\n`
    out += `MiB Mem :   7953.4 total,   ${(7953 - procs.reduce((s, p) => s + p.mem, 0) * 79.5).toFixed(1)} free\n\n`
    out += `${C.bold}    PID USER      %CPU  %MEM COMMAND${C.reset}\n`
    for (const p of procs.slice(0, 15)) out += `${String(p.pid).padStart(7)} ${p.user.padEnd(8)} ${p.cpu.toFixed(1).padStart(5)} ${p.mem.toFixed(1).padStart(5)} ${procName(p)}\n`
    out += `\n${C.muted}（练习环境显示的是一次快照；真实 top 会持续刷新，按 q 退出）${C.reset}\n`
    io.out(out)
    return 0
  },
}

/* ================= kill / pkill / killall ================= */
function terminate(sh: Shell, p: Proc) {
  sh.sys.procs = sh.sys.procs.filter((x) => x !== p)
  if (p.service) {
    const svc = sh.sys.services.find((s) => s.name === p.service)
    if (svc && !sh.sys.procs.some((x) => x.service === p.service)) svc.active = false
  }
}

const kill: CommandDef = {
  name: 'kill',
  summary: '给进程发送信号（默认 15 = 请求结束；-9 = 强制杀死）',
  usage: 'kill [-信号] PID...\n  kill 1234       请求进程退出（SIGTERM）\n  kill -9 1234    强制杀死（SIGKILL），进程无法拒绝\n  kill -l         列出信号',
  run(sh, args, io) {
    if (args[0] === '-l') {
      io.out(' 1) SIGHUP\t 2) SIGINT\t 3) SIGQUIT\t 9) SIGKILL\t15) SIGTERM\t18) SIGCONT\t19) SIGSTOP\n')
      return 0
    }
    const pids = args.filter((a) => !a.startsWith('-') && a !== 'KILL' && a !== 'TERM')
    if (args[0] === '-s') pids.shift()
    if (!pids.length) {
      io.err('kill: usage: kill [-s sigspec | -n signum | -sigspec] pid | jobspec ... or kill -l [sigspec]\n')
      return 2
    }
    let code = 0
    for (const s of pids) {
      const pid = Number(s)
      const p = sh.sys.procs.find((x) => x.pid === pid)
      if (!Number.isInteger(pid)) {
        io.err(`-bash: kill: ${s}: arguments must be process or job IDs\n`)
        code = 1
      } else if (!p) {
        io.err(`-bash: kill: (${s}) - No such process\n`)
        code = 1
      } else if (permDenied(sh, p)) {
        io.err(`-bash: kill: (${s}) - Operation not permitted\n`)
        code = 1
      } else if (p.pid === 1) {
        io.err(`-bash: kill: (1) - Operation not permitted\n`)
        code = 1
      } else terminate(sh, p)
    }
    return code
  },
}

function killByName(name: 'pkill' | 'killall'): CommandDef {
  return {
    name,
    summary: name === 'pkill' ? '按名字匹配杀进程（部分匹配）' : '按进程名杀掉所有同名进程',
    usage: `${name} [-9] 进程名\n  ${name === 'pkill' ? 'pkill -f 关键字   按完整命令行匹配' : 'killall nginx'}`,
    run(sh, args, io) {
      const full = args.includes('-f')
      const pat = args.filter((a) => !a.startsWith('-')).pop()
      if (!pat) {
        io.err(`${name}: no process name specified\n`)
        return 2
      }
      const hits = sh.sys.procs.filter((p) => (full ? p.cmd.includes(pat) : name === 'pkill' ? procName(p).includes(pat) : procName(p) === pat))
      if (!hits.length) {
        if (name === 'killall') io.err(`${pat}: no process found\n`)
        return 1
      }
      let code = 0
      for (const p of hits) {
        if (permDenied(sh, p)) {
          io.err(`${name}: killing pid ${p.pid} failed: Operation not permitted\n`)
          code = 1
        } else terminate(sh, p)
      }
      return code
    },
  }
}

/* ================= ss / netstat / lsof ================= */
interface Sock {
  proto: 'tcp' | 'udp'
  addr: string
  port: number
  p: Proc
}
function sockets(sh: Shell): Sock[] {
  const out: Sock[] = []
  for (const p of sh.sys.procs)
    for (const port of p.ports) {
      const udp = port === 53 || port === 123 || port === 514
      out.push({ proto: udp ? 'udp' : 'tcp', addr: port === 3306 || port === 6379 || port === 5432 ? '127.0.0.1' : '0.0.0.0', port, p })
    }
  return out.sort((a, b) => a.port - b.port)
}

const ss: CommandDef = {
  name: 'ss',
  summary: '查看网络连接与监听端口（netstat 的现代替代）',
  usage: 'ss [选项]\n  ss -tlnp    查看 TCP 监听端口及对应进程（最常用）\n  ss -ulnp    UDP 监听\n  ss -tunlp   TCP + UDP\n  -t TCP · -u UDP · -l 只看监听 · -n 数字显示端口 · -p 显示进程',
  run(sh, args, io) {
    const f = args.filter((a) => a.startsWith('-')).join('')
    const tcp = f.includes('t') || (!f.includes('u'))
    const udp = f.includes('u')
    const showP = f.includes('p')
    const socks = sockets(sh).filter((s) => (s.proto === 'tcp' ? tcp : udp))
    let out = `${'Netid'.padEnd(6)}${'State'.padEnd(8)}Recv-Q Send-Q ${'Local Address:Port'.padStart(22)}  ${'Peer Address:Port'.padEnd(18)}${showP ? 'Process' : ''}\n`
    for (const s of socks) {
      const local = `${s.addr}:${s.port}`
      const showProc = showP && (sh.sudo || s.p.user === USER)
      out += `${s.proto.padEnd(6)}${(s.proto === 'tcp' ? 'LISTEN' : 'UNCONN').padEnd(8)}0      ${s.proto === 'tcp' ? '128' : '0  '}    ${local.padStart(22)}  ${'0.0.0.0:*'.padEnd(18)}${showProc ? `users:(("${procName(s.p)}",pid=${s.p.pid},fd=3))` : ''}\n`
    }
    if (showP && !sh.sudo && socks.some((s) => s.p.user !== USER))
      out += `${C.muted}（提示：其他用户的进程信息需要 sudo 才能看到，试试 sudo ss -tlnp）${C.reset}\n`
    io.out(out)
    return 0
  },
}

const netstat: CommandDef = {
  name: 'netstat',
  summary: '查看网络连接与监听端口（老牌工具，新系统推荐 ss）',
  usage: 'netstat -tlnp    查看 TCP 监听端口及进程',
  run(sh, args, io) {
    const f = args.join('')
    const showP = f.includes('p')
    let out = 'Active Internet connections (only servers)\nProto Recv-Q Send-Q Local Address           Foreign Address         State       PID/Program name\n'
    for (const s of sockets(sh).filter((x) => (f.includes('u') && !f.includes('t') ? x.proto === 'udp' : f.includes('u') || x.proto === 'tcp'))) {
      const showProc = showP && (sh.sudo || s.p.user === USER)
      out += `${s.proto.padEnd(6)}${'0'.padStart(6)} ${'0'.padStart(6)} ${(s.addr + ':' + s.port).padEnd(24)}${'0.0.0.0:*'.padEnd(24)}${(s.proto === 'tcp' ? 'LISTEN' : '').padEnd(12)}${showProc ? `${s.p.pid}/${procName(s.p)}` : '-'}\n`
    }
    io.out(out)
    return 0
  },
}

const lsof: CommandDef = {
  name: 'lsof',
  summary: '列出打开的文件 / 端口被谁占用',
  usage: 'lsof -i :端口    查看端口被哪个进程占用\n  lsof -i          所有网络连接',
  run(sh, args, io) {
    const i = args.indexOf('-i')
    if (i < 0) {
      io.err(`${C.muted}（练习环境只支持 lsof -i [:端口]）${C.reset}\n`)
      return 1
    }
    const spec = args[i + 1]
    const port = spec?.startsWith(':') ? Number(spec.slice(1)) : null
    const socks = sockets(sh).filter((s) => port === null || s.port === port).filter((s) => sh.sudo || s.p.user === USER)
    if (!socks.length) {
      if (!sh.sudo && sockets(sh).some((s) => port === null || s.port === port)) io.err(`${C.muted}（没有结果？其他用户的进程需要 sudo lsof 才能看到）${C.reset}\n`)
      return 1
    }
    let out = 'COMMAND     PID USER   FD   TYPE DEVICE SIZE/OFF NODE NAME\n'
    for (const s of socks) out += `${procName(s.p).padEnd(9)} ${String(s.p.pid).padStart(5)} ${s.p.user.padEnd(6)} 3u  IPv4  ${String(20000 + s.p.pid).padStart(6)}      0t0  ${s.proto.toUpperCase()} *:${s.port} (LISTEN)\n`
    io.out(out)
    return 0
  },
}

/* ================= systemctl / journalctl ================= */
const stash = new WeakMap<SysState, Map<string, Proc[]>>()

const systemctl: CommandDef = {
  name: 'systemctl',
  summary: '管理系统服务（启动、停止、重启、开机自启、查看状态）',
  usage:
    'systemctl 动作 服务名\n  status nginx     查看状态\n  start / stop / restart nginx\n  enable / disable nginx   开机自启 / 取消\n  is-active nginx\n  list-units --type=service   列出服务\n  修改服务状态需要 sudo',
  run(sh, args, io) {
    const rest = args.filter((a) => !a.startsWith('-'))
    const action = rest[0]
    const name = rest[1]?.replace(/\.service$/, '')
    const findSvc = () => sh.sys.services.find((s) => s.name === name)
    if (!action) {
      io.err('用法：systemctl status|start|stop|restart|enable|disable 服务名\n')
      return 1
    }
    if (action === 'list-units' || action === 'list-unit-files') {
      let out = '  UNIT                      LOAD   ACTIVE   SUB     DESCRIPTION\n'
      for (const s of sh.sys.services)
        out += `${s.active ? ' ' : `${C.match}●${C.reset}`} ${(s.name + '.service').padEnd(25)} loaded ${(s.active ? 'active' : 'inactive').padEnd(8)} ${(s.active ? 'running' : 'dead').padEnd(7)} ${s.description}\n`
      io.out(out + `\n${sh.sys.services.length} loaded units listed.\n`)
      return 0
    }
    if (action === 'daemon-reload') return 0
    if (!name) {
      io.err(`Too few arguments.\n`)
      return 1
    }
    const svc = findSvc()
    if (!svc) {
      io.err(`Unit ${name}.service could not be found.\n`)
      return action === 'status' ? 4 : 5
    }
    const needRoot = ['start', 'stop', 'restart', 'reload', 'enable', 'disable', 'mask'].includes(action)
    if (needRoot && !sh.sudo) {
      io.err(`Failed to ${action} ${name}.service: Interactive authentication required.\nSee system logs and 'systemctl status ${name}.service' for details.\n`)
      return 1
    }
    const procs = () => sh.sys.procs.filter((p) => p.service === name)
    const st = stash.get(sh.sys) ?? new Map<string, Proc[]>()
    stash.set(sh.sys, st)
    const stop = () => {
      const ps = procs()
      if (ps.length) st.set(name, ps)
      sh.sys.procs = sh.sys.procs.filter((p) => p.service !== name)
      svc.active = false
    }
    const start = () => {
      if (!procs().length) {
        const prev = st.get(name)
        const base = prev ?? [{ pid: 0, user: 'root', cmd: `/usr/sbin/${name}`, cpu: 0.1, mem: 0.5, ports: [], service: name, start: '' }]
        let pid = Math.max(...sh.sys.procs.map((p) => p.pid), 2000) + 1
        for (const p of base) sh.sys.procs.push({ ...p, pid: pid++, start: new Date().toTimeString().slice(0, 5), cpu: Math.min(p.cpu, 1) })
      }
      svc.active = true
    }
    switch (action) {
      case 'status': {
        const ps = procs()
        const dot = svc.active ? `${C.green}●${C.reset}` : `${C.dim}○${C.reset}`
        let out = `${dot} ${name}.service - ${svc.description}\n`
        out += `     Loaded: loaded (/lib/systemd/system/${name}.service; ${svc.enabled ? 'enabled' : 'disabled'}; vendor preset: enabled)\n`
        out += `     Active: ${svc.active ? `${C.green}${C.bold}active (running)${C.reset}` : `inactive (dead)`} since ${fullDate(Date.now() - 7200_000)}; ${svc.active ? '2h ago' : '5min ago'}\n`
        if (ps.length) {
          out += `   Main PID: ${ps[0].pid} (${procName(ps[0])})\n      Tasks: ${ps.length}\n     CGroup: /system.slice/${name}.service\n`
          for (const p of ps) out += `             └─${p.pid} ${p.cmd}\n`
        }
        const log = getNode(sh.root, `/var/log/${name}.log`)
        if (log && log.type === 'file') {
          const lines = log.content.trim().split('\n').slice(-3)
          out += '\n' + lines.map((l) => `${C.muted}${l}${C.reset}`).join('\n') + '\n'
        }
        io.out(out)
        return svc.active ? 0 : 3
      }
      case 'start':
        start()
        return 0
      case 'stop':
        stop()
        return 0
      case 'restart':
      case 'reload':
        stop()
        start()
        return 0
      case 'enable':
        svc.enabled = true
        io.out(`Created symlink /etc/systemd/system/multi-user.target.wants/${name}.service → /lib/systemd/system/${name}.service.\n`)
        return 0
      case 'disable':
        svc.enabled = false
        io.out(`Removed /etc/systemd/system/multi-user.target.wants/${name}.service.\n`)
        return 0
      case 'is-active':
        io.out((svc.active ? 'active' : 'inactive') + '\n')
        return svc.active ? 0 : 3
      case 'is-enabled':
        io.out((svc.enabled ? 'enabled' : 'disabled') + '\n')
        return svc.enabled ? 0 : 1
    }
    io.err(`Unknown command verb ${action}.\n`)
    return 1
  },
}

const journalctl: CommandDef = {
  name: 'journalctl',
  summary: '查看 systemd 日志',
  usage: 'journalctl -u 服务名 [-n 行数]\n  journalctl -u nginx -n 20',
  run(sh, args, io) {
    const p = getopts('journalctl', args, { flags: 'fexr', values: 'unp', long: { unit: 'u', lines: 'n', follow: 'f', since: 'S' } }, io)
    if (!p) return 1
    const unit = typeof p.o.u === 'string' ? p.o.u.replace(/\.service$/, '') : null
    const n = typeof p.o.n === 'string' ? Number(p.o.n) : Infinity
    const files = unit ? [`/var/log/${unit}.log`] : ['/var/log/syslog']
    let lines: string[] = []
    for (const f of files) {
      const node = getNode(sh.root, f)
      if (node && node.type === 'file') lines.push(...node.content.trim().split('\n').filter(Boolean))
    }
    if (!lines.length) {
      io.out('-- No entries --\n')
      return 0
    }
    if (p.o.r) lines.reverse()
    lines = lines.slice(-n)
    io.out(lines.join('\n') + '\n')
    return 0
  },
}

/* ================= 登录记录 / 系统信息 ================= */
const last: CommandDef = {
  name: 'last',
  summary: '查看最近的登录记录（排查谁登录过这台机器）',
  usage: 'last [-n 条数] [用户]',
  run(sh, args, io) {
    const p = getopts('last', args, { flags: 'aiF', values: 'n', numeric: 'n' }, io)
    if (!p) return 1
    let rows = [...sh.sys.logins].reverse()
    if (p.rest[0]) rows = rows.filter((l) => l.user === p.rest[0])
    if (typeof p.o.n === 'string') rows = rows.slice(0, Number(p.o.n))
    let out = rows.map((l, i) => `${l.user.padEnd(8)} ${l.tty.padEnd(12)} ${l.from.padEnd(16)} ${l.time.padEnd(16)} ${i === 0 && l.user === USER ? '  still logged in' : '- ' + l.time.slice(-5) + '  (00:12)'}`).join('\n')
    out += `\n\nwtmp begins Mon Nov  2 08:00:01 2026\n`
    io.out(out)
    return 0
  },
}

const who: CommandDef = {
  name: 'who',
  summary: '查看当前登录的用户',
  usage: 'who',
  run(sh, _a, io) {
    const now = sh.sys.logins.filter((l, i, arr) => i === arr.length - 1 || l.tty.startsWith('pts') && l.user !== USER && i >= arr.length - 2)
    io.out(now.map((l) => `${l.user.padEnd(8)} ${l.tty.padEnd(12)} ${l.time} (${l.from})`).join('\n') + '\n')
    return 0
  },
}

const uptime: CommandDef = {
  name: 'uptime',
  summary: '系统运行时间与负载',
  usage: 'uptime',
  run(sh, _a, io) {
    const load = (sh.sys.procs.reduce((s, p) => s + p.cpu, 0) / 100).toFixed(2)
    io.out(` ${new Date().toTimeString().slice(0, 8)} up 12 days,  3:04,  1 user,  load average: ${load}, ${load}, ${(+load * 0.8).toFixed(2)}\n`)
    return 0
  },
}

const free: CommandDef = {
  name: 'free',
  summary: '查看内存使用情况',
  usage: 'free [-h]   -h 以 K/M/G 显示',
  run(sh, args, io) {
    const used = Math.round(sh.sys.procs.reduce((s, p) => s + p.mem, 0) * 80 + 600)
    const total = 7953
    const h = args.includes('-h')
    const f = (m: number) => (h ? (m >= 1024 ? (m / 1024).toFixed(1) + 'Gi' : m + 'Mi') : String(m * 1024))
    io.out(
      `               total        used        free      shared  buff/cache   available\nMem:    ${f(total).padStart(12)}${f(used).padStart(12)}${f(total - used - 1800).padStart(12)}${f(42).padStart(12)}${f(1800).padStart(12)}${f(total - used).padStart(12)}\nSwap:   ${f(2047).padStart(12)}${f(0).padStart(12)}${f(2047).padStart(12)}\n`,
    )
    return 0
  },
}

/* ================= df / du ================= */
export function diskUsed(sh: Shell): number {
  let files = 0
  walk(sh.root, '/', (n) => {
    if (n.type === 'file') files += n.size ?? n.content.length
  })
  return DISK_BASE + files
}

const df: CommandDef = {
  name: 'df',
  summary: '查看磁盘空间使用情况（disk free）',
  usage: 'df [-h]   -h 以 K/M/G 显示（推荐）',
  run(sh, args, io) {
    const h = args.some((a) => a.includes('h'))
    const used = diskUsed(sh)
    const pct = Math.round((used / DISK_TOTAL) * 100)
    const fmt = (b: number) => (h ? human(b) : String(Math.round(b / 1024)))
    const rows = [
      ['Filesystem', h ? 'Size' : '1K-blocks', 'Used', 'Avail', 'Use%', 'Mounted on'],
      ['tmpfs', fmt(795 * 1024 ** 2), fmt(1.2 * 1024 ** 2), fmt(794 * 1024 ** 2), '1%', '/run'],
      ['/dev/sda1', fmt(DISK_TOTAL), fmt(used), fmt(Math.max(0, DISK_TOTAL - used)), pct + '%', '/'],
      ['tmpfs', fmt(3.9 * 1024 ** 3), '0', fmt(3.9 * 1024 ** 3), '0%', '/dev/shm'],
    ]
    const paths = args.filter((a) => !a.startsWith('-'))
    if (paths.length) {
      const keep = new Set<number>([0])
      for (const p of paths) {
        const abs = sh.abs(p)
        keep.add(abs === '/run' || abs.startsWith('/run/') ? 1 : abs === '/dev/shm' || abs.startsWith('/dev/shm/') ? 3 : 2)
      }
      for (let i = rows.length - 1; i >= 0; i--) if (!keep.has(i)) rows.splice(i, 1)
    }
    const w = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)))
    io.out(
      rows
        .map((r) => {
          const line = r.map((c, i) => (i === 0 || i === 5 ? c.padEnd(w[i]) : c.padStart(w[i]))).join(' ')
          return r[0] === '/dev/sda1' && pct >= 90 && io.tty ? C.match + line + C.reset : line
        })
        .join('\n') + '\n',
    )
    return 0
  },
}

const du: CommandDef = {
  name: 'du',
  summary: '查看文件/目录占用的磁盘空间（disk usage）',
  usage: 'du [选项] [路径...]\n  du -sh dir        目录总大小\n  du -sh *          当前目录下每一项的大小\n  du -h --max-depth=1 /var   一层子目录的大小\n  du -sh * | sort -h   按大小排序，找出大文件',
  run(sh, args, io) {
    let maxDepth = Infinity
    const rest: string[] = []
    let flags = ''
    for (const a of args) {
      const m = /^--max-depth=(\d+)$/.exec(a)
      if (m) maxDepth = Number(m[1])
      else if (a.startsWith('-') && a.length > 1) flags += a.slice(1)
      else rest.push(a)
    }
    const h = flags.includes('h')
    const s = flags.includes('s')
    const a = flags.includes('a')
    const c = flags.includes('c')
    if (s) maxDepth = 0
    const fmt = (b: number) => (h ? human(b) : String(Math.ceil(b / 1024)))
    let out = ''
    let total = 0
    let code = 0
    for (const t of rest.length ? rest : ['.']) {
      const n = sh.get(t)
      if (!n) {
        io.err(`du: cannot access '${t}': No such file or directory\n`)
        code = 1
        continue
      }
      if (!sh.canRead(n) && n.type === 'dir') {
        io.err(`du: cannot read directory '${t}': Permission denied\n`)
        code = 1
      }
      const rec = (node: typeof n, label: string, depth: number): number => {
        let size = diskUsage(node)
        if (node.type === 'dir') {
          size = 4096
          for (const ch of Object.values(node.children)) size += rec(ch, label.endsWith('/') ? label + ch.name : `${label}/${ch.name}`, depth + 1)
          if (depth <= maxDepth) out += `${fmt(size)}\t${label}\n`
        } else if ((a && depth <= maxDepth) || depth === 0) out += `${fmt(size)}\t${label}\n`
        return size
      }
      total += rec(n, t, 0)
    }
    if (c) out += `${fmt(total)}\ttotal\n`
    io.out(out)
    return code
  },
}

const ip: CommandDef = {
  name: 'ip',
  summary: '查看网络接口和 IP 地址',
  usage: 'ip a   查看所有网卡的 IP',
  run(_sh, args, io) {
    if (!args.length || !/^(a|addr|address|r|route)$/.test(args[0])) {
      io.err('Usage: ip [ OPTIONS ] OBJECT { COMMAND | help }\n       练习环境支持：ip a、ip route\n')
      return 1
    }
    if (args[0].startsWith('r')) {
      io.out('default via 10.0.0.1 dev eth0 proto dhcp\n10.0.0.0/24 dev eth0 proto kernel scope link src 10.0.0.12\n')
      return 0
    }
    io.out(
      `1: lo: <LOOPBACK,UP,LOWER_UP> mtu 65536 qdisc noqueue state UNKNOWN\n    inet ${C.cyan}127.0.0.1/8${C.reset} scope host lo\n2: eth0: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 qdisc fq_codel state UP\n    link/ether 52:54:00:12:34:56 brd ff:ff:ff:ff:ff:ff\n    inet ${C.cyan}10.0.0.12/24${C.reset} brd 10.0.0.255 scope global eth0\n`,
    )
    return 0
  },
}

const hostnameI: CommandDef = {
  name: 'hostname',
  summary: '显示主机名（-I 显示 IP）',
  usage: 'hostname [-I]',
  run(_sh, args, io) {
    io.out((args.includes('-I') ? '10.0.0.12 ' : HOST) + '\n')
    return 0
  },
}

export const sysCommands = [ps, top, kill, killByName('pkill'), killByName('killall'), ss, netstat, lsof, systemctl, journalctl, last, who, uptime, free, df, du, ip, hostnameI]
