import { fileSpec } from '../engine/fs'
import { accessLog, authLog } from './fixtures'
import type { Challenge, ProcSpec } from './types'

import { renameText, renameHome, sampleName, type Generator } from './variants-text'
import { defenseVariants } from './variants-defense'
import { scenarioVariant } from './scenarios'
import { generalVariants } from './variants-general'
import { editorVariants } from './variants-editor'
import { opsVariants } from './variants-ops'
import { scriptVariants } from './scripts'

function inspectDirectory(ch: Challenge, attempt: number): Challenge {
  const name = sampleName(attempt)
  if (ch.id === 'pwd-where') {
    const cwd = 'work/' + name
    return {
      ...ch, cwd, home: { ...ch.home, work: { [name]: {} } },
      task: '接手同事留下的终端后，用命令显示当前所在目录的完整路径。',
      explain: '提示符可能把家目录缩写成 ~，pwd 会显示当前目录的绝对路径。',
      check: c => c.ran('pwd') && c.cwdIs(cwd),
    }
  }
  return {
    ...ch, home: { [name]: {}, [name + '.md']: '交接说明\n', archive: {} },
    check: c => (c.ran('ls') || c.ran('tree')) && c.printed(name),
  }
}

function countUsers(ch: Challenge, attempt: number): Challenge {
  const file = sampleName(attempt) + '.txt'
  const updated = renameHome(ch, 'users.txt', file)
  const count = 18 + attempt % 37
  const users = Array.from({ length: count }, (_, i) => 'staff' + (attempt * 100 + i))
  return {
    ...updated, home: { ...updated.home, [file]: users.join('\n') + '\n' },
    check: c => {
      const [total, source, ...rest] = (c.read('count.txt') ?? '').trim().split(/\s+/)
      return total === String(count) && (!source || source.endsWith(file)) && rest.length === 0
    },
  }
}

function navigation(ch: Challenge, attempt: number): Challenge {
  const project = sampleName(attempt)
  const updated = renameHome(ch, 'projects', project)
  if (ch.id === 'cd-into') return { ...updated, check: c => c.cwdIs(project) }
  const subdir = project + '/my-app'
  if (ch.id === 'cd-up') return { ...updated, cwd: subdir + '/src', check: c => c.cwdIs(subdir) }
  return { ...updated, check: c => c.cwdIs(subdir + '/src') && c.ran('cd') }
}

function directory(ch: Challenge, attempt: number): Challenge {
  const name = sampleName(attempt)
  const nested = ch.id === 'mkdir-p'
  const path = nested ? name + '/exports/csv' : name
  return { ...renameText(ch, nested ? 'website/assets/images' : 'test', path), check: c => c.isDir(path) }
}

function fileAction(ch: Challenge, attempt: number): Challenge {
  const name = sampleName(attempt)
  if (ch.id === 'chmod-x') {
    const file = name + '.sh'
    return { ...renameHome(ch, 'deploy.sh', file), check: c => (c.mode(file) & 0o100) !== 0 }
  }
  if (ch.id === 'cp-backup') {
    const file = name + '.yaml'
    const updated = renameHome(ch, 'config.yaml', file)
    return { ...updated, check: c => c.read(file) === ch.home['config.yaml'] && c.read(file + '.bak') === c.read(file) }
  }
  const file = name + '.txt'
  const dest = name + '-reviewed.txt'
  const updated = renameText(renameHome(ch, 'draft.txt', file), 'final.txt', dest)
  return { ...updated, check: c => !c.exists(file) && c.read(dest) === ch.home['draft.txt'] }
}

function appLogs(ch: Challenge, attempt: number): Challenge {
  const file = sampleName(attempt) + '.log'
  const updated = renameHome(ch, 'app.log', file)
  const count = 4 + attempt % 11
  const lines = Array.from({ length: count }, (_, i) => [
    `09:${String(i).padStart(2, '0')}:00 INFO user staff${attempt + i} logged in`,
    `09:${String(i).padStart(2, '0')}:15 ${i % 2 ? 'WARN slow query' : 'ERROR request timed out'} request=${attempt * 100 + i}`,
  ]).flat()
  const home = { ...updated.home, [file]: lines.join('\n') + '\n' }
  if (ch.id === 'tail-log') {
    const length = 2 + attempt % 5
    return {
      ...renameText(renameText(updated, '最后 5 行', `最后 ${length} 行`), 'tail -n 5 ', `tail -n ${length} `), home,
      check: c => c.last.stdout.trimEnd() === lines.slice(-length).join('\n'),
    }
  }
  if (ch.id === 'grep-count') return { ...updated, home, check: c => c.read('logins.txt')?.trim() === String(count) }
  const errors = lines.filter(line => line.includes('ERROR')).join('\n')
  return { ...updated, home, check: c => c.read('errors.txt')?.trimEnd() === errors }
}

// Use documentation IP ranges. Generate the evidence and its expected result together.
function sshLog(ch: Challenge, attempt: number): Challenge {
  const host = 1 + (attempt * 37) % 253
  const frequent = '192.0.2.' + host
  const success = '203.0.113.' + host
  const office = '10.0.0.' + host
  const count = 8 + attempt % 17
  const log = authLog([
    { ip: office, user: 'user', ok: true, at: '01:20' },
    { ip: success, user: 'deploy', ok: false, at: '02:13', count: 3 },
    { ip: frequent, user: 'root', ok: false, at: '03:08', count },
    { ip: success, user: 'deploy', ok: true, at: '04:06' },
  ])
  const extra = { '/var/log': { ...ch.extra?.['/var/log'], 'auth.log': fileSpec(log, { mode: 0o640, owner: 'root' }) } }
  switch (ch.id) {
    case 'sec-ssh-top-ip':
      return { ...ch, extra, check: c => c.read('attacker.txt')?.trim() === frequent }
    case 'sec-ssh-breach':
      return { ...renameText(ch, '10.0.0.88', office), extra, check: c => c.read('breach.txt')?.trim() === success }
    default:
      return { ...ch, extra, check: c => c.read('fail_count.txt')?.trim() === String(count + 3) }
  }
}

function scanner(ch: Challenge, attempt: number): Challenge {
  const ip = '198.51.100.' + (1 + attempt % 250)
  const log = accessLog([
    ['10.0.0.21', '/products', 200, 6],
    ['10.0.0.35', '/old-logo.png', 404, 2],
    [ip, '/unused-{n}.html', 404, 4 + attempt % 9],
    ['10.0.0.21', '/cart', 200],
  ])
  return {
    ...ch, extra: { '/var/log/nginx': { 'access.log': fileSpec(log, { owner: 'root' }) } },
    check: c => c.read('scanner.txt')?.trim() === ip,
  }
}

function rootLogin(ch: Challenge, attempt: number): Challenge {
  const ip = '203.0.113.' + (1 + attempt % 250)
  const logins = ch.system!.logins!.map(entry => entry.user === 'root' ? { ...entry, from: ip } : entry)
  return { ...ch, system: { ...ch.system, logins }, check: c => c.read('root_ip.txt')?.trim() === ip }
}

function webProcesses(ch: Challenge, attempt: number): Challenge {
  const procs = ch.system!.procs!
  const pid = 5000 + attempt % 2000
  if (ch.id === 'ops-port-owner') {
    const port = 8400 + attempt % 1000
    const updated = procs.map(p => p.ports?.includes(8080) ? { ...p, pid, ports: [port] } : p)
    return {
      ...renameText(ch, '8080', String(port)), system: { ...ch.system, procs: updated },
      check: c => c.read('pid.txt')?.trim() === String(pid),
    }
  }
  if (ch.id === 'ops-top-mem') {
    const services = ['mysql', 'redis', 'nginx']
    const name = services[(attempt - 1) % services.length]
    const target = procs.find(p => p.service === name)!
    const updated = procs.map(p => p === target ? { ...p, pid, mem: 42 + attempt % 12 } : p)
    return { ...ch, system: { ...ch.system, procs: updated }, check: c => c.read('memhog.txt')?.trim() === String(pid) }
  }
  const count = 5 + attempt % 6
  const worker = (p: ProcSpec) => p.cmd === 'nginx: worker process'
  const template = procs.find(worker)!
  const workers = Array.from({ length: count }, (_, i) => ({ ...template, pid: pid + i }))
  return {
    ...ch, system: { ...ch.system, procs: [...procs.filter(p => !worker(p)), ...workers] },
    check: c => c.read('workers.txt')?.trim() === String(count),
  }
}

function cronTime(ch: Challenge, attempt: number): Challenge {
  const hour = (attempt * 5) % 24
  const minute = (15 + attempt * 7) % 60
  const hhmm = [hour, minute].map(v => String(v).padStart(2, '0')).join(':')
  const schedule = `${minute} ${hour} * * *`
  const content = `${schedule} /home/user/scripts/backup_db.sh\n*/10 * * * * /home/user/scripts/health.sh\n`
  return {
    ...renameText(renameText(ch, '30 2 * * *', schedule), '02:30', hhmm),
    extra: { '/var/spool/cron/crontabs': { user: fileSpec(content, { owner: 'user', mode: 0o600 }) } },
    check: c => c.read('backup_time.txt')?.trim() === hhmm,
  }
}

const generators: Partial<Record<string, Generator>> = {
  ...generalVariants, ...editorVariants, ...opsVariants, ...defenseVariants, ...scriptVariants,
  'pwd-where': inspectDirectory, 'ls-look': inspectDirectory, 'wc-l': countUsers,
  'cd-into': navigation, 'cd-deep': navigation, 'cd-up': navigation,
  'mkdir-basic': directory, 'mkdir-p': directory,
  'cp-backup': fileAction, 'mv-rename': fileAction, 'chmod-x': fileAction,
  'tail-log': appLogs, 'grep-count': appLogs, 'grep-error': appLogs,
  'sec-ssh-fail-count': sshLog, 'sec-ssh-top-ip': sshLog, 'sec-ssh-breach': sshLog,
  'sec-web-scanner': scanner, 'sec-last-root': rootLogin,
  'ops-port-owner': webProcesses, 'ops-top-mem': webProcesses, 'ops-count-workers': webProcesses,
  'ops-crontab-time': cronTime,
}

/** An attempt is the number of previously graded runs of this challenge. */
export function variantFor(ch: Challenge, attempt: number): Challenge {
  if (!Number.isSafeInteger(attempt) || attempt <= 0) return ch
  if (ch.steps?.length) return scenarioVariant(ch, attempt)
  return generators[ch.id]?.(ch, attempt) ?? ch
}
