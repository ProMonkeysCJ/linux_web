import { aged, file, fileSpec } from '../engine/fs'
import { b64encode } from '../lib/hash'
import { checksums, etc, HOSTS_BASE, PASSWD_BASE, SSHD_CONFIG } from './fixtures'
import { renameText, sampleName, type Generator } from './variants-text'

const accountReview: Generator = (ch, n) => {
  const name = 'audit' + n
  const locked = ch.id === 'sec-lock-user'
  const passwd = name + ':x:' + (locked ? '1110:1110' : '0:0') + ':audit account:/srv/audit:/bin/false'
  const extra = { '/etc': etc({ passwd: [passwd], shadow: [name + ':sample-hash:20000:0:99999:7:::'] }) }
  const updated = renameText(ch, locked ? 'deploy' : 'sysadm', name)
  return { ...updated, extra, check: c => {
    if (ch.id === 'sec-uid0') return c.read('uid0.txt')?.trim() === name
    if (locked) return c.lines('/etc/passwd').includes(passwd) && c.lines('/etc/shadow').some(row => row.startsWith(name + ':!'))
    return c.lines('/etc/passwd').join('\n') === PASSWD_BASE.join('\n') && c.isFile('/etc/shadow') &&
      !c.lines('/etc/shadow').some(row => row.startsWith(name + ':'))
  } }
}

const policyFile: Generator = (ch, n) => {
  const name = '.retired-' + n
  const immutable = ch.id === 'sec-immutable'
  const path = '/etc/cron.d/' + name
  const normal = '# 部署基线：日常日志轮转\n'
  const extra = { '/etc/cron.d': {
    logrotate: normal, [name]: fileSpec('# incident evidence: retired job ' + n + '\n', { attrs: immutable ? 'i' : '', owner: 'root' }),
  } }
  const updated = renameText(ch, immutable ? '.sync' : '.sysupdate', name)
  return { ...updated, extra,
    task: immutable ? updated.task : '巡检发现 `/etc/cron.d` 多出一个已退役的隐藏任务文件。找出它并删除，保留正常的 `logrotate`。',
    hints: [updated.hints[0], immutable ? updated.hints[1] : '检查带点的文件名和文件中的交接注释。', updated.hints[2]],
    check: c => !c.exists(path) && c.read('/etc/cron.d/logrotate') === normal,
  }
}

const siteFiles: Generator = (ch, n) => {
  const search = ch.id === 'sec-webshell-grep'
  const dir = '/var/www/html'
  const a = 'upload-' + n + '.txt', b = 'fragment-' + n + '.txt'
  const marker = 'REVIEW_REQUIRED'
  const evidence = marker + ' batch=' + n + '\n'
  const extra = { [dir]: { uploads: { [a]: aged(evidence, 0.3) }, includes: { [b]: aged(evidence, 0.6) }, 'index.html': aged('published\n', 15) } }
  const expected = [dir + '/includes/' + b, dir + '/uploads/' + a]
  if (!search) return { ...ch, extra, check: c => c.lines('recent.txt').sort().join('\n') === expected.join('\n') }
  const answer = "grep -rl 'REVIEW_REQUIRED' /var/www/html > ~/webshells.txt"
  return { ...ch, extra, title: '核对网站待审文件',
    task: '静态扫描器给待复核的网站文件加了 `REVIEW_REQUIRED` 标记。递归找出包含它的文件，将完整路径保存到 `~/webshells.txt`。',
    hints: ['grep -r 可以递归查找。', '-l 让结果只包含文件名。', answer], answer,
    explain: '扫描标记用于缩小复核范围。保留路径和原始文件后，再对照发布清单判断是否需要处置。',
    check: c => c.lines('webshells.txt').sort().join('\n') === expected.join('\n') }
}

export const defenseVariants: Record<string, Generator> = {
  'sec-uid0': accountReview, 'sec-lock-user': accountReview, 'sec-del-backdoor-user': accountReview,
  'sec-cron-backdoor': policyFile, 'sec-immutable': policyFile,
  'sec-recent-files': siteFiles, 'sec-webshell-grep': siteFiles,
  'sec-kill-miner': (ch, n) => {
    const pid = 8050 + n % 900
    const updated = renameText(ch, '6631', String(pid))
    const procs = ch.system!.procs!.map(p => p.pid === 6631 ? { ...p, pid } : p)
    return { ...updated, system: { ...ch.system, procs }, check: c => !c.procs.some(p => p.pid === pid) && c.procs.some(p => p.pid === 1022) }
  },
  'sec-backdoor-port': (ch, n) => {
    const port = 8350 + n % 300, pid = 4800 + n % 500
    const binary = sampleName(n), path = '/opt/retired/' + binary
    const answer = 'sudo ss -tlnp\nsudo kill ' + pid + '\nsudo rm ' + path
    return { ...ch, title: '清理异常监听端口 ' + port,
      task: '退役组件仍在监听 `' + port + '`。查明所属 PID 和程序路径，停止它并删除残留文件，保留 SSH。',
      extra: { '/opt/retired': { [binary]: file('retired inventory item\n', 0o755, 'root') } },
      system: { procs: [{ pid, cmd: path, user: 'root', ports: [port] }] },
      hints: ['查看 TCP 监听和所属 PID。', '先停止对应 PID，再删除进程命令中显示的文件。', answer.split('\n').join(' && ')], answer,
      explain: '端口释放反映当前运行状态；检查磁盘上的残留文件则是另一个处置步骤。',
      check: c => !c.procs.some(p => p.ports.includes(port)) && !c.exists(path) && c.procs.some(p => p.ports.includes(22)) }
  },
  'sec-hosts-hijack': (ch, n) => {
    const domain = sampleName(n) + '.example'
    const normal = HOSTS_BASE + '192.0.2.2 archive.example\n'
    return { ...renameText(ch, 'pay.example.com', domain), extra: { '/etc': etc({ hosts: normal + '203.0.113.7 ' + domain + '\n' }) },
      check: c => c.read('/etc/hosts') === normal }
  },
  'sec-integrity': (ch, n) => {
    const name = sampleName(n)
    const files = { [name]: 'approved build ' + n, report: 'release report', viewer: 'release viewer' }
    return { ...ch, extra: { '/opt/bin': { ...files, [name]: 'unexpected build', SHA256SUMS: checksums(files) } },
      check: c => c.read('tampered.txt')?.trim().replace(/^(\.\/|\/opt\/bin\/)/, '') === name }
  },
  'sec-ssh-key-perm': (ch, n) => {
    const name = 'id_' + sampleName(n), key = 'training key ' + n
    return { ...renameText(ch, 'id_ed25519', name), home: { '.ssh': { [name]: file(key, 0o644), [name + '.pub']: 'training public key' } },
      check: c => c.read('.ssh/' + name) === key && c.mode('.ssh/' + name) === 0o600 && c.mode('.ssh') === 0o700 }
  },
  'sec-sshd-root': (ch, n) => {
    const config = SSHD_CONFIG.replace('#Port 22', 'Port ' + (2200 + n % 500))
    return { ...ch, extra: { '/etc/ssh': { sshd_config: config } },
      task: ch.task + ' 保留当前端口和其他配置。',
      check: c => c.read('/etc/ssh/sshd_config') === config.replace('PermitRootLogin yes', 'PermitRootLogin no')
        && c.everRan('systemctl', args => ['restart', 'reload'].includes(args[0]) && ['ssh', 'ssh.service'].includes(args[1]))
        && c.services.some(s => s.name === 'ssh' && s.active) }
  },
  'sec-web-sqli': (ch, n) => {
    const matches = Array.from({ length: 2 + n % 4 }, (_, i) => 'request=' + (n * 10 + i) + ' detection="UNION SELECT" decision=blocked')
    const log = ['request=0 detection=none decision=allow', ...matches].join('\n') + '\n'
    return { ...ch, task: '网关将检测标签写入 `/var/log/nginx/access.log`。筛选带有 `union select` 标签的记录，忽略大小写并按原序保存到 `~/sqli.txt`。',
      extra: { '/var/log/nginx': { 'access.log': log } }, check: c => c.read('sqli.txt')?.trimEnd() === matches.join('\n') }
  },
  'sec-decode-payload': (ch, n) => {
    const ip = '192.0.2.' + (1 + n % 250)
    const answer = "base64 -d notice.b64 | cut -d= -f2 > ~/c2.txt"
    return { ...ch, title: '解码告警附件中的地址', task: '将告警附件 `notice.b64` 从 base64 解码，提取其中登记的 IP 地址并写入 `~/c2.txt`。',
      home: { 'notice.b64': b64encode('reported_ip=' + ip + '\n') + '\n' }, extra: {},
      hints: ['base64 -d 可读取文件。', '记录是键值对，用 cut 取等号右侧。', answer], answer, commands: ['base64', 'cut'],
      explain: '告警系统可用 base64 携带文本附件。解码后按字段提取地址，可以和其他事件记录交叉核对。',
      check: c => c.read('c2.txt')?.trim() === ip }
  },
  'sec-suid-hunt': (ch, n) => {
    const name = sampleName(n)
    const expected = ['/opt/tools/' + name, '/usr/bin/passwd']
    return { ...ch, extra: { '/opt/tools': { [name]: file('inventory fixture', 0o4755, 'root') }, '/usr/bin': { passwd: file('inventory fixture', 0o4755, 'root'), list: file('inventory fixture', 0o755, 'root') } },
      task: '完成权限审计。找出模拟主机中带 SUID 位的普通文件，将完整路径保存到 `~/suid.txt`，过滤错误信息。',
      explain: '将扫描结果和批准的软件清单比对，检查新增项目的来源和所有者。', check: c => c.lines('suid.txt').sort().join('\n') === expected.join('\n') }
  },
}
