import { aged, fileSpec, GB, MB, type TreeSpec } from '../engine/fs'
import { DISK_BASE, DISK_TOTAL } from '../engine/commands/sys'
import { tarArchive } from './fixtures'
import { renameText, sampleName, type Generator } from './variants-text'

export const opsVariants: Record<string, Generator> = {
  'ops-df': (ch, n) => {
    const pct = 88 + n % 10
    const size = DISK_TOTAL * pct / 100 - DISK_BASE
    return {
      ...ch, extra: { '/var/lib': { ['snapshot-' + n]: fileSpec('', { size }) } },
      check: c => c.read('usage.txt')?.trim() === pct + '%',
    }
  },
  'ops-du-top': (ch, n) => {
    const dir = '/var/' + sampleName(n)
    const extra: Record<string, TreeSpec> = { '/var/log': { 'app.log': fileSpec('', { size: 150 * MB }) } }
    extra[dir] = { 'snapshot.db': fileSpec('', { size: (5 + n % 8) * GB }) }
    return {
      ...ch, extra,
      check: c => c.read('biggest.txt')?.trim().split(/\s+/).at(-1)?.replace(/\/$/, '') === dir,
    }
  },
  'ops-find-big': (ch, n) => {
    const dir = '/var/lib/' + sampleName(n)
    const files = ['primary.db', 'snapshot.tar']
    const tree = { 'small.log': fileSpec('', { size: 1 * MB }), 'primary.db': fileSpec('', { size: 3 * GB }), 'snapshot.tar': fileSpec('', { size: 2 * GB }) }
    return {
      ...ch, extra: { [dir]: tree },
      check: c => c.lines('bigfiles.txt').sort().join('\n') === files.map(f => dir + '/' + f).sort().join('\n'),
    }
  },
  'ops-truncate-log': (ch, n) => {
    const dir = '/var/log/' + sampleName(n), path = dir + '/trace.log', size = 24 + n % 6
    const updated = renameText(renameText(ch, '/var/log/shop/debug.log', path), '26G', size + 'G')
    return {
      ...updated, extra: { [dir]: { 'trace.log': fileSpec('TRACE batch ' + n, { size: size * GB, owner: 'root' }) } },
      check: c => {
        const entry = c.node(path)
        return entry?.type === 'file' && entry.size === undefined && entry.content === ''
      },
    }
  },
  'ops-clean-old-gz': (ch, n) => {
    const days = 4 + n % 10, dir = '/var/log/' + sampleName(n)
    const keep = 'access.log.1.gz', old = 'access.log.' + (days + 3) + '.gz'
    return {
      ...renameText(renameText(ch, '7', String(days)), '/var/log/nginx', dir),
      extra: { [dir]: { 'access.log': 'INFO ok\n', [keep]: aged('recent', 1), [old]: aged('old', days + 3) } },
      check: c => c.read(dir + '/access.log') === 'INFO ok\n' && c.read(dir + '/' + keep) === 'recent' && !c.exists(dir + '/' + old),
    }
  },
  'ops-kill-runaway': (ch, n) => {
    const name = sampleName(n), pid = 6000 + n % 2000
    const updated = renameText(renameText(ch, 'etl', name), '5120', String(pid))
    const procs = ch.system!.procs!.map(p => p.pid === 5120 ? { ...p, pid, cmd: 'python3 ' + name + '.py' } : p)
    return {
      ...updated, home: { 'notes.txt': ch.home['notes.txt'], [name + '.py']: ch.home['etl.py'] }, system: { ...ch.system, procs },
      check: c => !c.procs.some(p => p.pid === pid) && procs.filter(p => p.pid !== pid).every(p => c.procs.some(other => other.pid === p.pid)),
    }
  },
  'ops-start-nginx': (ch, n) => {
    const name = sampleName(n) + '-web'
    const updated = renameText(ch, 'nginx', name)
    return {
      ...updated, system: { ...ch.system, services: ch.system!.services!.map(service => service.name === 'nginx' ? { ...service, name } : service) },
      explain: '用 systemctl status 查看状态和主进程 PID，启动服务后再检查是否显示 active (running)。',
      check: c => c.services.some(s => s.name === name && s.active),
    }
  },
  'ops-enable-redis': (ch, n) => {
    const name = sampleName(n) + '-cache'
    const updated = renameText(ch, 'redis', name)
    const procs = ch.system!.procs!.map(p => p.service === 'redis' ? { ...p, service: name, cmd: '/usr/bin/' + name } : p)
    const services = ch.system!.services!.map(s => s.name === 'redis' ? { ...s, name, description: 'Application cache' } : s)
    return { ...updated, system: { procs, services }, check: c => c.services.some(s => s.name === name && s.enabled) }
  },
  'ops-mysql-journal': (ch, n) => {
    const path = '/etc/mysql/conf.d/' + sampleName(n) + '.cnf'
    const log = `09:30 [INFO] Starting server\n09:30 [ERROR] unknown variable 'max_connection=500' in ${path}.\n09:30 [ERROR] Aborting\n`
    return { ...ch, extra: { '/var/log': { 'mysql.log': fileSpec(log, { owner: 'root' }) } }, check: c => c.read('bad_conf.txt')?.trim() === path }
  },
  'ops-change-port': (ch, n) => {
    const from = String(8200 + n % 300), to = String(9400 + n % 300)
    const updated = renameText(renameText(ch, '8080', from), '9090', to)
    const original = `listen=${from}\nhealth_check=http://127.0.0.1:${from}/health\nupstream=10.0.0.5:3306\nmetrics_port=1${from}\n`
    return { ...updated, home: { ...ch.home, app: { 'app.conf': original } }, check: c => c.read('app/app.conf') === original.replaceAll(from, to) }
  },
  'ops-backup-tar': (ch, n) => {
    const name = sampleName(n), path = 'backup/' + name + '.tar.gz'
    return {
      ...renameText(ch, 'site', name), home: { [name]: ch.home.site, backup: {} },
      check: c => {
        const content = c.read(path)
        return !!content?.startsWith('DOJOTAR1\n') && ['index.html', 'css/main.css', 'config.json'].every(f => content.includes('"' + name + '/' + f + '"'))
      },
    }
  },
  'ops-restore-tar': (ch, n) => {
    const name = sampleName(n), archive = name + '.tar.gz', file = name + '.yaml', content = 'build: ' + n + '\n'
    return {
      ...renameText(ch, 'conf-1205.tar.gz', archive),
      home: { restore: {}, backup: { [archive]: tarArchive([{ path: 'conf/' + file, content }, { path: 'conf/notes.txt', content: 'ok' }]) } },
      check: c => c.read('restore/conf/' + file) === content && c.read('restore/conf/notes.txt') === 'ok',
    }
  },
  'ops-log-error-rate': (ch, n) => {
    const levels = ['INFO', 'WARN', 'ERROR']
    const first = (n - 1) % 3
    const ranked = [...levels.slice(first), ...levels.slice(0, first)].map((level, i) => ({ level, count: 12 + n % 5 - 3 * i }))
    const rows: string[] = []
    for (let i = 0; i < ranked[0].count; i++) {
      for (const { level, count } of ranked) {
        if (i < count) rows.push(`2026-12-06 09:10:00 ${level} request=${n * 100 + rows.length}`)
      }
    }
    const log = rows.join('\n') + '\n'
    return {
      ...ch, home: { ...ch.home, 'shop.log': log },
      check: c => c.lines('levels.txt').map(l => l.replace(/\s+/g, ' ')).join('\n') === ranked.map(({ count, level }) => count + ' ' + level).join('\n'),
    }
  },
  'ops-old-files-move': (ch, n) => {
    const days = 15 + n % 20, old = sampleName(n) + '.csv', recent = 'latest-' + n + '.csv'
    return {
      ...renameText(ch, '30', String(days)), home: { reports: { archive: {}, [recent]: aged('keep', 1), [old]: aged('archive', days + 4), 'summary.txt': aged('notes', days + 2) } },
      check: c => c.read('reports/archive/' + old) === 'archive' && !c.exists('reports/' + old) && c.read('reports/' + recent) === 'keep' && c.read('reports/summary.txt') === 'notes',
    }
  },
}
