import { file, fileSpec, type TreeSpec } from '../engine/fs'
import { sha256 } from '../lib/hash'

/* ---------------- /etc ---------------- */
export const PASSWD_BASE = [
  'root:x:0:0:root:/root:/bin/bash',
  'daemon:x:1:1:daemon:/usr/sbin:/usr/sbin/nologin',
  'bin:x:2:2:bin:/bin:/usr/sbin/nologin',
  'sys:x:3:3:sys:/dev:/usr/sbin/nologin',
  'www-data:x:33:33:www-data:/var/www:/usr/sbin/nologin',
  'nobody:x:65534:65534:nobody:/nonexistent:/usr/sbin/nologin',
  'sshd:x:110:65534::/run/sshd:/usr/sbin/nologin',
  'mysql:x:111:117:MySQL Server,,,:/nonexistent:/bin/false',
  'user:x:1000:1000:user:/home/user:/bin/bash',
]
export const SHADOW_BASE = [
  'root:$6$Zr3k$9n1x...:19700:0:99999:7:::',
  'daemon:*:19700:0:99999:7:::',
  'bin:*:19700:0:99999:7:::',
  'sys:*:19700:0:99999:7:::',
  'www-data:*:19700:0:99999:7:::',
  'nobody:*:19700:0:99999:7:::',
  'sshd:*:19700:0:99999:7:::',
  'mysql:!:19700:0:99999:7:::',
  'user:$6$aB9c$Qe2...:19700:0:99999:7:::',
]
export const GROUP_BASE = ['root:x:0:', 'sudo:x:27:user', 'www-data:x:33:', 'user:x:1000:']

export const HOSTS_BASE = '127.0.0.1\tlocalhost\n127.0.1.1\tdojo\n\n# The following lines are desirable for IPv6 capable hosts\n::1     ip6-localhost ip6-loopback\n'

export const CRONTAB_SYS = `# /etc/crontab: system-wide crontab
SHELL=/bin/sh
PATH=/usr/local/sbin:/usr/local/bin:/sbin:/bin:/usr/sbin:/usr/bin

# m h dom mon dow user  command
17 *    * * *   root    cd / && run-parts --report /etc/cron.hourly
25 6    * * *   root    test -x /usr/sbin/anacron || run-parts --report /etc/cron.daily
`

export const SSHD_CONFIG = `# This is the sshd server system-wide configuration file.
Include /etc/ssh/sshd_config.d/*.conf

#Port 22
#ListenAddress 0.0.0.0

# Authentication:
#LoginGraceTime 2m
PermitRootLogin yes
#StrictModes yes
MaxAuthTries 6

PubkeyAuthentication yes
PasswordAuthentication yes
PermitEmptyPasswords no

X11Forwarding yes
PrintMotd no
UsePAM yes
`

export function etc(opts: { passwd?: string[]; shadow?: string[]; group?: string[]; hosts?: string; crontab?: string; extra?: TreeSpec } = {}): TreeSpec {
  return {
    passwd: [...PASSWD_BASE, ...(opts.passwd ?? [])].join('\n') + '\n',
    shadow: file([...SHADOW_BASE, ...(opts.shadow ?? [])].join('\n') + '\n', 0o640, 'root'),
    group: [...GROUP_BASE, ...(opts.group ?? [])].join('\n') + '\n',
    hosts: opts.hosts ?? HOSTS_BASE,
    crontab: opts.crontab ?? CRONTAB_SYS,
    'cron.d': { logrotate: '0 3 * * * root /usr/sbin/logrotate /etc/logrotate.conf\n' },
    ssh: { sshd_config: SSHD_CONFIG },
    ...(opts.extra ?? {}),
  }
}
export const ETC_BASE = etc()

/* ---------------- /var/log ---------------- */
const pad = (n: number) => String(n).padStart(2, '0')
/** 生成 auth.log：若干次失败登录 + 若干正常登录 */
export function authLog(events: { ip: string; user: string; ok: boolean; count?: number; at: string }[]): string {
  const lines: string[] = []
  let pid = 2210
  for (const e of events) {
    const n = e.count ?? 1
    const [hh, mm] = e.at.split(':').map(Number)
    for (let k = 0; k < n; k++) {
      const s = (k * 7) % 60
      const m = mm + Math.floor((k * 7) / 60)
      const t = `Dec  6 ${pad(hh + Math.floor(m / 60))}:${pad(m % 60)}:${pad(s)}`
      pid++
      lines.push(
        e.ok
          ? `${t} dojo sshd[${pid}]: Accepted password for ${e.user} from ${e.ip} port ${40000 + k} ssh2`
          : `${t} dojo sshd[${pid}]: Failed password for ${e.user === 'root' || e.user === 'user' ? '' : 'invalid user '}${e.user} from ${e.ip} port ${40000 + k} ssh2`,
      )
    }
  }
  return lines.join('\n') + '\n'
}

export const AUTH_LOG_BASIC = authLog([
  { ip: '10.0.0.88', user: 'user', ok: true, at: '09:01' },
  { ip: '45.155.205.33', user: 'admin', ok: false, count: 6, at: '02:10' },
  { ip: '103.145.13.9', user: 'root', ok: false, count: 14, at: '03:00' },
  { ip: '61.177.172.60', user: 'oracle', ok: false, count: 3, at: '04:20' },
])

export const SYSLOG_BASE = `Dec  6 09:00:01 dojo systemd[1]: Started Daily apt download activities.
Dec  6 09:00:03 dojo CRON[1201]: (root) CMD (cd / && run-parts --report /etc/cron.hourly)
Dec  6 09:01:12 dojo systemd[1]: Started Session 42 of user user.
`
export const VARLOG_BASE: TreeSpec = {
  'auth.log': fileSpec(AUTH_LOG_BASIC, { mode: 0o640, owner: 'root' }),
  syslog: fileSpec(SYSLOG_BASE, { mode: 0o640, owner: 'root' }),
}

/* ---------------- nginx 访问日志 ---------------- */
export function accessLog(rows: [ip: string, path: string, status: number, n?: number][]): string {
  const out: string[] = []
  let sec = 0
  for (const [ip, path, status, n = 1] of rows)
    for (let k = 0; k < n; k++) {
      sec += 3
      const t = `06/Dec/2026:${pad(10 + Math.floor(sec / 3600))}:${pad(Math.floor(sec / 60) % 60)}:${pad(sec % 60)} +0800`
      const p = path.includes('{n}') ? path.replace('{n}', String(k)) : path
      out.push(`${ip} - - [${t}] "GET ${p} HTTP/1.1" ${status} ${status === 200 ? 5120 + k : 162} "-" "${ip.startsWith('45.') ? 'sqlmap/1.7' : 'Mozilla/5.0'}"`)
    }
  return out.join('\n') + '\n'
}

/* ---------------- 校验和 ---------------- */
export function checksums(files: Record<string, string>): string {
  return Object.entries(files)
    .map(([name, content]) => `${sha256(content)}  ${name}`)
    .join('\n') + '\n'
}

/* ---------------- tar 归档（与 tar 命令格式一致） ---------------- */
export function tarArchive(entries: { path: string; content?: string }[]): string {
  const list: { path: string; type: 'dir' | 'file'; content?: string; mode: number }[] = []
  const dirs = new Set<string>()
  for (const e of entries) {
    const parts = e.path.split('/')
    for (let i = 1; i < parts.length; i++) {
      const d = parts.slice(0, i).join('/')
      if (!dirs.has(d)) {
        dirs.add(d)
        list.push({ path: d, type: 'dir', mode: 0o755 })
      }
    }
    list.push({ path: e.path, type: 'file', content: e.content ?? '', mode: 0o644 })
  }
  return 'DOJOTAR1\n' + JSON.stringify(list)
}
