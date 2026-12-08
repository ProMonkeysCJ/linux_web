import type { Challenge } from './types'
import type { Generator } from './variants-text'
import { file, fileSpec } from '../engine/fs'
import { DISK_BASE, DISK_TOTAL } from '../engine/commands/sys'

/**
 * Shell 脚本题：变量、命令替换、花括号展开、for / while / if、运行与编写脚本。
 * 每道题都是「构造函数(n)」：n = 0 是原题，n ≥ 1 是复习时的变式（换文件名、数据、分支）。
 */

const pick = <T,>(arr: T[], n: number) => arr[n % arr.length]
const G: Challenge['tracks'] = ['general']
const S: Challenge['tracks'] = ['security']
const O: Challenge['tracks'] = ['ops']
const TOPIC = 'Shell 脚本' as const
const usedTest = (c: Parameters<Challenge['check']>[0]) => c.everRan('[') || c.everRan('test') || c.everRan('[[')

type Builder = (n: number) => Challenge

/* =========================== 通用 =========================== */

const scriptVar: Builder = (n) => {
  const svc = pick(['nginx', 'order-api', 'auth-svc', 'billing', 'gateway', 'search'], n)
  return {
    id: 'script-var',
    title: '变量：一处定义，多处使用',
    topic: TOPIC,
    level: 1,
    tracks: G,
    task: `定义变量 \`svc\`，值为 \`${svc}\`；然后用这个变量输出一行 \`restarting ${svc}\`（要用 \`$svc\`，不要直接写死）。`,
    home: { 'notes.txt': '脚本练习\n' },
    check: (c) => c.sh.env.svc === svc && c.printed(`restarting ${svc}`) && c.last.commands.length > 0,
    hints: ['变量赋值的等号两边 **不能有空格**：name=value', '用 $变量名 或 "${变量名}" 取值；可以用 ; 把两条命令写在一行', `svc=${svc}; echo "restarting $svc"`],
    answer: `svc=${svc}; echo "restarting $svc"`,
    explain: '`name=value` 等号两边不能有空格（`name = value` 会被当成运行 name 命令）。取值写成 `"$name"` 并加上双引号，能防止值里的空格把参数拆开。`${name}` 的写法在后面紧跟字母时必须用，比如 `"${svc}_backup"`。',
    commands: ['变量', 'echo'],
  }
}

const scriptSubst: Builder = (n) => {
  const count = 3 + (n % 4)
  const logs: Record<string, string> = {}
  for (let i = 1; i <= count; i++) logs[`app-${n}-${i}.log`] = `INFO line ${i}\n`
  return {
    id: 'script-subst',
    title: '命令替换：把结果存进变量',
    topic: TOPIC,
    level: 1,
    tracks: G,
    task: '用 **命令替换** 统计 `logs/` 目录下 `.log` 文件的个数，存到变量 `n` 里，然后输出 `共有 N 个日志`（N 是实际数量）。',
    home: { logs: { ...logs, 'readme.txt': '说明\n' } },
    check: (c) => (c.sh.env.n ?? '').trim() === String(count) && c.printed(`共有 ${count} 个日志`),
    hints: ['$(命令) 会被替换成命令的输出', 'ls logs/*.log | wc -l 可以数出个数', 'n=$(ls logs/*.log | wc -l); echo "共有 $n 个日志"'],
    answer: 'n=$(ls logs/*.log | wc -l); echo "共有 $n 个日志"',
    explain: '`$(命令)` 是命令替换：先执行里面的命令，再用它的输出替换掉自己。老写法是反引号 `` `命令` ``，但 `$()` 可以嵌套、更易读。常见用法：`today=$(date +%F)`、`count=$(grep -c ERROR app.log)`。',
    commands: ['$( )', 'wc'],
  }
}

const scriptBrace: Builder = (n) => {
  const proj = pick(['shop', 'crm', 'blog', 'wiki', 'pay', 'cms'], n) + (n ? '-' + n : '')
  const conf = pick(['app.conf', 'nginx.conf', 'redis.conf', 'my.cnf'], n)
  return {
    id: 'script-brace',
    title: '花括号展开：一条命令建好骨架',
    topic: TOPIC,
    level: 1,
    tracks: G,
    task: `用 **一条命令** 创建 \`${proj}/src\`、\`${proj}/test\`、\`${proj}/docs\` 三个目录；再用 **一条命令** 把 \`${conf}\` 备份成 \`${conf}.bak\`（试试花括号的写法）。`,
    home: { [conf]: 'key = value\n' },
    check: (c) => ['src', 'test', 'docs'].every((d) => c.isDir(`${proj}/${d}`)) && c.read(`${conf}.bak`) === 'key = value\n',
    hints: ['花括号 {a,b,c} 会展开成多个词：mkdir -p x/{a,b} 等于 mkdir -p x/a x/b', `cp 文件{,.bak} 会展开成 cp 文件 文件.bak`, `mkdir -p ${proj}/{src,test,docs}  然后  cp ${conf}{,.bak}`],
    answer: `mkdir -p ${proj}/{src,test,docs}\ncp ${conf}{,.bak}`,
    explain: '花括号展开发生在其他所有展开之前，纯粹是文本生成：`{a,b}` 列表、`{1..10}` 数字序列、`{01..12}` 补零、`{a..z}` 字母。`cp file{,.bak}` 是改配置前备份的经典写法。注意引号里的花括号不会展开。',
    commands: ['{ }', 'mkdir', 'cp'],
  }
}

const scriptForBackup: Builder = (n) => {
  const names = pick([['nginx', 'php-fpm', 'redis'], ['app', 'db', 'cache', 'mq'], ['web', 'api'], ['site-a', 'site-b', 'site-c']], n)
  const conf: Record<string, string> = {}
  for (const nm of names) conf[`${nm}.conf`] = `# ${nm} config v${n}\nlisten ${8000 + nm.length}\n`
  return {
    id: 'script-for-backup',
    title: 'for 循环：批量备份配置',
    topic: TOPIC,
    level: 2,
    tracks: G,
    task: `\`conf/\` 下有 ${names.length} 个 \`.conf\` 配置文件。用 **for 循环** 给每个文件在原地备份一份 \`.bak\`（如 \`${names[0]}.conf.bak\`）。`,
    home: { conf: { ...conf, 'README': '不要改这个文件\n' } },
    check: (c) => names.every((nm) => c.read(`conf/${nm}.conf.bak`) === conf[`${nm}.conf`]) && !c.exists('conf/README.bak') && c.everRan('cp'),
    hints: ['for f in conf/*.conf; do ...; done 会依次处理每个文件', '循环体里用 "$f" 引用当前文件名，备份文件名就是 "$f.bak"', 'for f in conf/*.conf; do cp "$f" "$f.bak"; done'],
    answer: 'for f in conf/*.conf; do cp "$f" "$f.bak"; done',
    explain: '`for 变量 in 列表; do 命令; done` 是最常用的循环。列表可以是通配符（`*.conf`）、命令替换（`$(cat list.txt)`）或花括号（`{1..5}`）。变量引用加双引号（`"$f"`），文件名里有空格也不会出错。',
    commands: ['for', 'cp'],
  }
}

const scriptForSeq: Builder = (n) => {
  const count = 4 + (n % 5)
  const prefix = pick(['web', 'db', 'cache', 'node', 'k8s-node'], n)
  const expected = Array.from({ length: count }, (_, i) => `${prefix}${String(i + 1).padStart(2, '0')}`)
  return {
    id: 'script-for-seq',
    title: '循环生成主机清单',
    topic: TOPIC,
    level: 1,
    tracks: G,
    task: `用循环生成 \`hosts.txt\`：每行一个主机名，从 \`${expected[0]}\` 到 \`${expected[count - 1]}\`，共 ${count} 行（数字两位，不足补 0）。`,
    home: { 'notes.txt': '主机规划\n' },
    check: (c) => (c.read('hosts.txt') ?? '').trim() === expected.join('\n'),
    hints: [`{01..${String(count).padStart(2, '0')}} 会展开成补零的序列；seq -w 也可以补零`, '把整个循环的输出重定向到文件：for ...; do echo ...; done > hosts.txt', `for i in {01..${String(count).padStart(2, '0')}}; do echo "${prefix}$i"; done > hosts.txt`],
    answer: `for i in {01..${String(count).padStart(2, '0')}}; do echo "${prefix}$i"; done > hosts.txt`,
    explain: '重定向可以加在整个循环后面（`done > file`），比在循环里每次 `>>` 更高效，也不会因为忘了先清空文件而重复追加。补零的序列：`{01..12}`、`seq -w 1 12`、`printf "%02d" $i`。',
    commands: ['for', 'seq', '>'],
  }
}

const scriptIf: Builder = (n) => {
  const conf = pick(['app.conf', 'config.yaml', '.env', 'settings.ini'], n)
  const exists = n % 2 === 0
  const expected = exists ? 'OK' : 'MISSING'
  return {
    id: 'script-if',
    title: 'if 判断：配置文件在不在？',
    topic: TOPIC,
    level: 2,
    tracks: G,
    task: `部署前检查：用 **if** 判断当前目录下的 \`${conf}\` 是否存在，存在就输出 \`OK\`，不存在就输出 \`MISSING\`。`,
    home: exists ? { [conf]: 'port=8080\n', 'deploy.sh': '#!/bin/bash\n' } : { 'deploy.sh': '#!/bin/bash\n', [conf + '.example']: 'port=8080\n' },
    check: (c) => usedTest(c) && c.last.stdout.trim() === expected,
    hints: ['[ -f 文件 ] 判断文件是否存在；注意方括号两边都要有空格', 'if 条件; then 命令; else 命令; fi', `if [ -f ${conf} ]; then echo OK; else echo MISSING; fi`],
    answer: `if [ -f ${conf} ]; then echo OK; else echo MISSING; fi`,
    explain: 'if 后面跟的其实是一条 **命令**，退出码为 0 就算真。`[ ]` 就是 `test` 命令，所以 `[` 后面、`]` 前面必须有空格。常用判断：`-f` 文件、`-d` 目录、`-z` 字符串为空、`-eq`/`-gt` 比较数字。也可以直接用命令做条件：`if grep -q ERROR app.log; then ...`。',
    commands: ['if', '['],
  }
}

const scriptWhileRead: Builder = (n) => {
  const hosts = pick([['web01', 'web02', 'db01'], ['10.0.0.11', '10.0.0.12', '10.0.0.13', '10.0.0.20'], ['api-a', 'api-b'], ['cache01', 'cache02', 'mq01']], n)
  return {
    id: 'script-while-read',
    title: 'while read：逐行处理文件',
    topic: TOPIC,
    level: 2,
    tracks: G,
    task: `\`servers.txt\` 里每行一台服务器。用 **while read** 逐行读取，对每台输出一行 \`checking <主机名>\`。`,
    home: { 'servers.txt': hosts.join('\n') + '\n' },
    check: (c) => c.last.stdout.trim() === hosts.map((h) => `checking ${h}`).join('\n'),
    hints: ['while read -r 变量; do ...; done < 文件 会一行一行地读', '输入重定向 < 写在 done 后面', 'while read -r h; do echo "checking $h"; done < servers.txt'],
    answer: 'while read -r h; do echo "checking $h"; done < servers.txt',
    explain: '`while read -r line; do ...; done < file` 是逐行处理文件的标准写法（`-r` 防止反斜杠被吃掉）。注意：写成 `cat file | while read ...` 时，循环在子 shell 里运行，**循环里改的变量在循环外看不到**，这是 bash 新手最常踩的坑。',
    commands: ['while', 'read'],
  }
}

const scriptRun: Builder = (n) => {
  const ver = `v1.${n}.${(n * 7) % 10}`
  return {
    id: 'script-run',
    title: '运行部署脚本',
    topic: TOPIC,
    level: 1,
    tracks: G,
    task: `同事写好了部署脚本 \`deploy.sh\`，运行它完成 \`${ver}\` 的部署（脚本会生成 \`deploy.log\`）。先直接用 \`./deploy.sh\` 试试。`,
    home: { 'deploy.sh': file(`#!/bin/bash\n# 部署 ${ver}\nVERSION=${ver}\necho "deploying $VERSION ..."\necho "$(date +%F) deploy $VERSION done" > deploy.log\necho "done"\n`, 0o644) },
    check: (c) => (c.read('deploy.log') ?? '').includes(`deploy ${ver} done`),
    hints: ['Permission denied 说明脚本没有执行权限', 'chmod +x 加上执行权限后再 ./deploy.sh；或者直接 bash deploy.sh', 'chmod +x deploy.sh && ./deploy.sh'],
    answer: 'chmod +x deploy.sh && ./deploy.sh',
    explain: '运行脚本的三种方式：`./deploy.sh`（需要执行权限，按第一行 `#!/bin/bash` 选择解释器）、`bash deploy.sh`（不需要执行权限）、`source deploy.sh`（在 **当前** shell 里执行，脚本里设置的变量会留下来）。`./` 不能省，因为当前目录默认不在 PATH 里。',
    commands: ['./', 'chmod'],
  }
}

const scriptArgs: Builder = (n) => {
  const who = pick(['Linux', 'Dojo', 'World', 'SRE', 'Admin'], n)
  return {
    id: 'script-args',
    title: '写一个带参数的脚本',
    topic: TOPIC,
    level: 3,
    tracks: G,
    task: `写一个脚本 \`greet.sh\`：运行 \`bash greet.sh 名字\` 时输出 \`Hello, 名字!\`。写好后用参数 \`${who}\` 运行它（应输出 \`Hello, ${who}!\`）。可以用 vim 写，也可以用 echo / cat 重定向生成。`,
    home: { 'notes.txt': '脚本练习\n' },
    check: (c) => /\$\{?1\}?/.test(c.read('greet.sh') ?? '') && c.last.stdout.includes(`Hello, ${who}!`) && (c.ran('bash', (a) => a.includes('greet.sh')) || c.ran('./greet.sh') || c.ran('sh', (a) => a.includes('greet.sh'))),
    hints: ['脚本里用 $1 取第一个参数，$2 第二个，$# 是参数个数', "用单引号写入，$1 才不会被提前展开：echo 'echo \"Hello, $1!\"' > greet.sh", `echo 'echo "Hello, $1!"' > greet.sh  然后  bash greet.sh ${who}`],
    answer: `echo 'echo "Hello, $1!"' > greet.sh\nbash greet.sh ${who}`,
    explain: '位置参数：`$1` `$2` … 是传给脚本的参数，`$#` 是个数，`"$@"` 是全部参数（每个参数保持独立），`$0` 是脚本名。写脚本时用单引号（或 `cat > f <<\'EOF\'`）可以避免 `$1` 在写入时就被当前 shell 展开成空。',
    commands: ['$1', 'bash'],
  }
}

/* =========================== 安全 =========================== */

const ipSet = (n: number) =>
  pick([['45.155.205.33', '103.145.13.9', '61.177.172.60'], ['185.220.101.4', '45.83.64.12'], ['193.32.162.70', '89.248.165.2', '5.188.10.176', '141.98.11.9']], n)

const accessFor = (n: number, ips: string[]) => {
  const lines: string[] = []
  const counts: Record<string, number> = {}
  ips.forEach((ip, k) => {
    counts[ip] = 2 + ((n * 3 + k * 5) % 7)
    for (let i = 0; i < counts[ip]; i++) lines.push(`${ip} - - [08/Dec/2026:03:${String(10 + i).padStart(2, '0')}:0${k} +0800] "GET /wp-login.php HTTP/1.1" 404 162`)
  })
  for (let i = 0; i < 6; i++) lines.push(`10.0.0.${20 + i} - - [08/Dec/2026:09:0${i}:00 +0800] "GET / HTTP/1.1" 200 5120`)
  // 打散顺序
  lines.sort((a, b) => (a.length * 31 + a.charCodeAt(12)) % 17 - (b.length * 31 + b.charCodeAt(12)) % 17)
  return { log: lines.join('\n') + '\n', counts }
}

const secCountIps: Builder = (n) => {
  const ips = ipSet(n)
  const { log, counts } = accessFor(n, ips)
  return {
    id: 'sec-script-count-ips',
    title: '批量统计可疑 IP 的访问次数',
    topic: TOPIC,
    level: 2,
    tracks: S,
    task: '情报给了一份可疑 IP 清单 `bad_ips.txt`。写个循环，统计每个 IP 在 `access.log` 中出现的次数，结果保存到 `hits.txt`，每行格式 `IP 次数`，顺序和清单一致。',
    home: { 'bad_ips.txt': ips.join('\n') + '\n', 'access.log': log },
    check: (c) => c.lines('hits.txt').join('\n') === ips.map((ip) => `${ip} ${counts[ip]}`).join('\n'),
    hints: ['while read -r ip; do ...; done < bad_ips.txt 逐个处理 IP', '次数可以用命令替换拿到：$(grep -c "^$ip " access.log)', 'while read -r ip; do echo "$ip $(grep -c "^$ip " access.log)"; done < bad_ips.txt > hits.txt'],
    answer: 'while read -r ip; do echo "$ip $(grep -c "^$ip " access.log)"; done < bad_ips.txt > hits.txt',
    explain: '「读清单 → 对每一项执行命令 → 汇总」是安全排查里最常用的脚本模式。`grep -c "^$ip "` 用 `^` 锚定行首、末尾加空格，避免 `10.0.0.1` 误匹配 `10.0.0.12`。IP 里的 `.` 在正则里表示任意字符，严格起见可以用 `grep -cF`。',
    commands: ['while', 'grep', '$( )'],
  }
}

const secBlock: Builder = (n) => {
  const ips = ipSet(n + 1)
  return {
    id: 'sec-script-block',
    title: '批量生成封禁规则',
    topic: TOPIC,
    level: 2,
    tracks: S,
    task: '要封禁 `bad_ips.txt` 里的所有 IP。用循环生成一个规则脚本 `block.sh`，每个 IP 一行：`iptables -A INPUT -s <IP> -j DROP`（先生成、人工审核，再执行）。',
    home: { 'bad_ips.txt': ips.join('\n') + '\n' },
    check: (c) => c.lines('block.sh').join('\n') === ips.map((ip) => `iptables -A INPUT -s ${ip} -j DROP`).join('\n'),
    hints: ['for ip in $(cat bad_ips.txt); do ...; done', '循环里 echo 规则文本，整个循环的输出重定向到 block.sh', 'for ip in $(cat bad_ips.txt); do echo "iptables -A INPUT -s $ip -j DROP"; done > block.sh'],
    answer: 'for ip in $(cat bad_ips.txt); do echo "iptables -A INPUT -s $ip -j DROP"; done > block.sh',
    explain: '「先生成命令、审核后再执行」是批量操作生产环境的好习惯：直接在循环里执行 iptables，一旦清单有错（比如混进了自己的办公 IP）就会把自己锁在外面。确认无误后再 `sudo bash block.sh`。',
    commands: ['for', 'echo', '>'],
  }
}

const secWorldWritable: Builder = (n) => {
  const site = pick(['www', 'html', 'portal', 'shop'], n)
  const bad = pick([['upload.php', 'config.php'], ['index.php', 'lib/db.php', 'cache/x.php'], ['admin.php']], n)
  const tree: Record<string, unknown> = {}
  const put = (p: string, mode: number) => {
    const segs = p.split('/')
    let cur = tree
    for (const s of segs.slice(0, -1)) cur = (cur[s] ??= {}) as Record<string, unknown>
    cur[segs[segs.length - 1]] = file('<?php ?>\n', mode)
  }
  for (const b of bad) put(b, 0o666)
  put('about.php', 0o644)
  put('static/app.js', 0o644)
  return {
    id: 'sec-script-world-writable',
    title: '修复所有人可写的网站文件',
    topic: TOPIC,
    level: 3,
    tracks: S,
    task: `网站目录 \`${site}/\` 里有文件被设成了 **所有人可写**（\`666\`），攻击者可以借此篡改网页。找出这些文件，**去掉其他人的写权限**（其余权限保持不变）。`,
    home: { [site]: tree as never },
    check: (c) => bad.every((b) => (c.mode(`${site}/${b}`) & 0o777) === 0o664) && (c.mode(`${site}/about.php`) & 0o777) === 0o644,
    hints: ['find -perm -002 找出「其他人可写」的文件', '用循环或 find -exec 对每个文件执行 chmod o-w', `for f in $(find ${site} -type f -perm -002); do chmod o-w "$f"; done`],
    answer: `for f in $(find ${site} -type f -perm -002); do chmod o-w "$f"; done`,
    explain: '`-perm -002` 表示「至少包含其他人写权限」。`chmod o-w` 只去掉其他人的写权限，不影响别的位（不要图省事统一 `chmod 644`，可能破坏可执行脚本或目录权限）。等价的一行写法：`find site -type f -perm -002 -exec chmod o-w {} \\;`。',
    commands: ['for', 'find', 'chmod'],
  }
}

/* =========================== 运维 =========================== */

const opsDiskAlert: Builder = (n) => {
  const pct = 84 + (n % 12)
  const size = (DISK_TOTAL * pct) / 100 - DISK_BASE
  return {
    id: 'ops-script-disk-alert',
    title: '写一个磁盘告警脚本',
    topic: TOPIC,
    level: 3,
    tracks: O,
    task: '写一段脚本：取出根分区 `/` 的使用率数字，如果 **超过 80**，就输出 `ALERT: / 使用率 N%`（N 为实际数字）。这就是监控脚本的雏形，可以放进 crontab 定时跑。',
    home: { 'notes.txt': '巡检脚本\n' },
    extra: { '/var/lib/backup': { [`snapshot-${n}.img`]: fileSpec('', { size, owner: 'root' }) } },
    check: (c) => usedTest(c) && c.last.stdout.trim() === `ALERT: / 使用率 ${pct}%`,
    hints: ["df / | tail -1 | awk '{print $5}' 能取到「92%」这样的值，再用 tr -d % 去掉百分号", 'u=$(...) 存进变量，然后 if [ "$u" -gt 80 ]; then ...; fi', 'u=$(df / | tail -1 | awk \'{print $5}\' | tr -d %); if [ "$u" -gt 80 ]; then echo "ALERT: / 使用率 ${u}%"; fi'],
    answer: 'u=$(df / | tail -1 | awk \'{print $5}\' | tr -d %); if [ "$u" -gt 80 ]; then echo "ALERT: / 使用率 ${u}%"; fi',
    explain: '`-gt` 只能比较整数，所以要先把 `%` 去掉。变量后面紧跟 `%` 时写成 `${u}%` 更清晰。把这段保存成 `disk_check.sh`，加一行 crontab：`*/5 * * * * /home/user/disk_check.sh`，再把 echo 换成发邮件 / 发钉钉的命令，就是一个最简单的监控。',
    commands: ['if', 'df', 'awk', '$( )'],
  }
}

const opsSvcStatus: Builder = (n) => {
  const svcs = pick([['nginx', 'mysql', 'redis'], ['nginx', 'php-fpm', 'mysql', 'redis'], ['docker', 'nginx'], ['mysql', 'redis', 'rabbitmq']], n)
  const active = svcs.map((_, k) => (n + k) % 3 !== 1)
  return {
    id: 'ops-script-svc-status',
    title: '一键检查服务状态',
    topic: TOPIC,
    level: 2,
    tracks: O,
    task: `用循环检查 \`${svcs.join('\`、\`')}\` 这几个服务是否在运行，结果写入 \`status.txt\`，每行格式 \`服务名 状态\`（状态就是 \`systemctl is-active\` 的输出）。`,
    home: { 'notes.txt': '巡检\n' },
    system: { services: svcs.map((s, k) => ({ name: s, active: active[k], enabled: true, description: `${s} service` })) },
    check: (c) => c.lines('status.txt').join('\n') === svcs.map((s, k) => `${s} ${active[k] ? 'active' : 'inactive'}`).join('\n'),
    hints: ['systemctl is-active 服务名 会输出 active 或 inactive', '在循环里用命令替换：echo "$s $(systemctl is-active $s)"', `for s in ${svcs.join(' ')}; do echo "$s $(systemctl is-active $s)"; done > status.txt`],
    answer: `for s in ${svcs.join(' ')}; do echo "$s $(systemctl is-active $s)"; done > status.txt`,
    explain: '`systemctl is-active` 的退出码也能直接用于判断：`systemctl is-active --quiet nginx || sudo systemctl restart nginx`——服务挂了就自动拉起，这就是一个最简单的「看门狗」。',
    commands: ['for', 'systemctl', '$( )'],
  }
}

const opsBackupSites: Builder = (n) => {
  const sites = pick([['blog', 'shop', 'wiki'], ['portal', 'admin'], ['api', 'web', 'docs', 'status']], n)
  const tree: Record<string, Record<string, string>> = {}
  for (const s of sites) tree[s] = { 'index.html': `<h1>${s} ${n}</h1>\n`, 'config.json': `{"site":"${s}"}\n` }
  return {
    id: 'ops-script-backup-sites',
    title: '批量备份所有站点',
    topic: TOPIC,
    level: 3,
    tracks: O,
    task: `\`sites/\` 下有 ${sites.length} 个站点目录。用循环把 **每个站点** 分别打包成 \`backup/站点名.tar.gz\`（如 \`backup/${sites[0]}.tar.gz\`）。`,
    home: { sites: tree, backup: {} },
    check: (c) => sites.every((s) => (c.read(`backup/${s}.tar.gz`) ?? '').startsWith('DOJOTAR1') && (c.read(`backup/${s}.tar.gz`) ?? '').includes(`${s}/index.html`)),
    hints: ['for d in sites/*; do ...; done，$(basename "$d") 取出站点名', '循环里 tar -czf backup/名字.tar.gz "$d"', 'for d in sites/*; do tar -czf "backup/$(basename "$d").tar.gz" "$d"; done'],
    answer: 'for d in sites/*; do tar -czf "backup/$(basename "$d").tar.gz" "$d"; done',
    explain: '`basename` 去掉路径只留名字（`basename sites/blog` → `blog`），也可以用参数展开 `${d##*/}`，不用启动新命令。正式的备份脚本通常还会在文件名里加日期：`backup/${name}-$(date +%F).tar.gz`，再配合 `find backup -mtime +7 -delete` 清理旧备份。',
    commands: ['for', 'tar', 'basename'],
  }
}

/* =========================== 汇总 =========================== */

const BUILDERS: Builder[] = [
  scriptVar, scriptSubst, scriptBrace, scriptForSeq, scriptRun, scriptForBackup, scriptIf, scriptWhileRead, scriptArgs,
  secCountIps, secBlock, secWorldWritable,
  opsSvcStatus, opsDiskAlert, opsBackupSites,
]

export const scriptChallenges: Challenge[] = BUILDERS.map((b) => b(0))

/** 复习变式：直接用同一个构造函数换参数 */
export const scriptVariants: Record<string, Generator> = Object.fromEntries(BUILDERS.map((b) => [b(0).id, (_ch: Challenge, n: number) => b(n)]))
