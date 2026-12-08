import type { Challenge } from './types'
import { aged, fileSpec, GB, MB } from '../engine/fs'
import { tarArchive } from './fixtures'

const O: Challenge['tracks'] = ['ops']
const home = { 'notes.txt': '值班记录：\n' }

const NGINX_PROCS = [
  { pid: 1022, user: 'root', cmd: 'nginx: master process /usr/sbin/nginx', cpu: 0.1, mem: 0.4, ports: [80, 443], service: 'nginx' },
  { pid: 1023, user: 'www-data', cmd: 'nginx: worker process', cpu: 0.6, mem: 0.7, service: 'nginx' },
  { pid: 1024, user: 'www-data', cmd: 'nginx: worker process', cpu: 0.5, mem: 0.7, service: 'nginx' },
  { pid: 1025, user: 'www-data', cmd: 'nginx: worker process', cpu: 0.4, mem: 0.7, service: 'nginx' },
  { pid: 1026, user: 'www-data', cmd: 'nginx: worker process', cpu: 0.7, mem: 0.7, service: 'nginx' },
]
const APP_PROCS = [
  { pid: 1101, user: 'mysql', cmd: '/usr/sbin/mysqld', cpu: 2.1, mem: 18.4, ports: [3306], service: 'mysql' },
  { pid: 1180, user: 'redis', cmd: '/usr/bin/redis-server 127.0.0.1:6379', cpu: 0.3, mem: 2.2, ports: [6379], service: 'redis' },
  { pid: 2201, user: 'app', cmd: 'java -Xmx2g -jar /opt/shop/shop-api.jar', cpu: 6.5, mem: 31.7, ports: [8080] },
]
const SERVICES = [
  { name: 'nginx', active: true, enabled: true, description: 'A high performance web server and a reverse proxy server' },
  { name: 'mysql', active: true, enabled: true, description: 'MySQL Community Server' },
  { name: 'redis', active: true, enabled: true, description: 'Advanced key-value store' },
]

/** 一台「磁盘快满了」的机器 */
const fullDiskVar = {
  '/var/log': {
    syslog: fileSpec('Dec  6 09:00:01 dojo systemd[1]: Started.\n', { size: 120 * MB, owner: 'root' }),
    nginx: {
      'access.log': fileSpec('10.0.0.21 - - "GET / HTTP/1.1" 200\n', { size: 800 * MB, owner: 'root' }),
      'access.log.1.gz': fileSpec('gz', { size: 90 * MB, owner: 'root', daysAgo: 1 }),
      'access.log.9.gz': fileSpec('gz', { size: 85 * MB, owner: 'root', daysAgo: 9 }),
      'access.log.15.gz': fileSpec('gz', { size: 88 * MB, owner: 'root', daysAgo: 15 }),
      'access.log.30.gz': fileSpec('gz', { size: 92 * MB, owner: 'root', daysAgo: 30 }),
    },
    shop: {
      'app.log': fileSpec('2026-12-06 09:00:00 INFO started\n', { size: 300 * MB }),
      'debug.log': fileSpec('2026-12-06 09:00:00 DEBUG sql=select * from orders where id=1\n'.repeat(3), { size: 26 * GB }),
    },
  },
  '/var/lib/mysql': { 'ibdata1': fileSpec('', { size: 2 * GB, owner: 'mysql' }), shop: { 'orders.ibd': fileSpec('', { size: 1.5 * GB, owner: 'mysql' }) } },
  '/var/cache/apt': { archives: { 'linux-image.deb': fileSpec('', { size: 300 * MB, owner: 'root' }) } },
}

const MYSQL_LOG = `2026-12-06T09:30:01.123456Z 0 [System] [MY-010116] [Server] /usr/sbin/mysqld (mysqld 8.0.36) starting as process 3301
2026-12-06T09:30:01.234567Z 0 [ERROR] [MY-000067] [Server] unknown variable 'max_connection=500' in /etc/mysql/mysql.conf.d/mysqld.cnf.
2026-12-06T09:30:01.234890Z 0 [ERROR] [MY-010119] [Server] Aborting
2026-12-06T09:30:01.345678Z 0 [System] [MY-010910] [Server] /usr/sbin/mysqld: Shutdown complete.
`

export const opsChallenges: Challenge[] = [
  /* =========================== 磁盘存储 =========================== */
  {
    id: 'ops-df',
    title: '磁盘还剩多少？',
    topic: '磁盘存储',
    level: 1,
    tracks: O,
    task: '监控告警说磁盘快满了。用 **人类可读** 的格式查看磁盘使用情况，把根分区 `/` 的 **使用率**（如 `85%`）写入 `~/usage.txt`。',
    home,
    extra: fullDiskVar,
    check: (c) => /\b9[0-9]%/.test(c.read('usage.txt') ?? ''),
    hints: ['disk free 命令，加 -h 显示成 G/M', "看 Mounted on 是 / 的那一行；可以 df -h / 只看根分区", "df -h / | tail -1 | awk '{print $5}' > ~/usage.txt"],
    answer: "df -h / | tail -1 | awk '{print $5}' > ~/usage.txt",
    explain: '`df -h` 看分区整体使用率；`df -i` 看 inode（小文件太多时会出现「空间没满却写不进去」）。一般 80% 告警、90% 必须处理。',
    commands: ['df'],
  },
  {
    id: 'ops-du-top',
    title: '空间都去哪了？',
    topic: '磁盘存储',
    level: 2,
    tracks: O,
    task: '找出 `/var` 下 **占用空间最大的子目录**，把它的路径（如 `/var/xxx`）写入 `~/biggest.txt`。',
    home,
    extra: fullDiskVar,
    check: (c) => /^\s*(\S+\s+)?\/var\/log\/?\s*$/.test(c.read('biggest.txt') ?? ''),
    hints: ['du -sh 目录/* 可以列出每个子目录的大小', '配合 sort -h（按人类可读大小排序）和 tail -1', "du -sh /var/* | sort -h | tail -1 | awk '{print $2}' > ~/biggest.txt"],
    answer: "du -sh /var/* | sort -h | tail -1 | awk '{print $2}' > ~/biggest.txt",
    explain: '`du -sh /path/* | sort -h` 是排查磁盘空间的标准动作，一层层往下钻就能找到元凶。`sort -h` 能正确比较 `900M` 和 `26G`，而 `sort -n` 不行。',
    commands: ['du', 'sort'],
  },
  {
    id: 'ops-find-big',
    title: '揪出超大文件',
    topic: '磁盘存储',
    level: 2,
    tracks: O,
    task: '用 `find` 找出 `/var` 下所有 **大于 1G** 的文件，把列表保存到 `~/bigfiles.txt`。',
    home,
    extra: fullDiskVar,
    check: (c) => {
      const l = c.lines('bigfiles.txt')
      return l.length === 3 && l.some((x) => x.endsWith('debug.log')) && l.some((x) => x.endsWith('ibdata1'))
    },
    hints: ['find 的 -size 可以按大小筛选，+ 表示大于', '-size +1G，配合 -type f', 'find /var -type f -size +1G > ~/bigfiles.txt'],
    answer: 'find /var -type f -size +1G > ~/bigfiles.txt',
    explain: '`find -size`：`+100M` 大于、`-1k` 小于，单位 c/k/M/G。全盘搜索可以用 `find / -xdev -size +1G 2>/dev/null`，`-xdev` 表示不跨越到其他文件系统（避免扫描挂载的网络盘）。',
    commands: ['find'],
  },
  {
    id: 'ops-truncate-log',
    title: '清空正在写入的日志',
    topic: '磁盘存储',
    level: 2,
    tracks: O,
    task: '元凶找到了：`/var/log/shop/debug.log` 有 26G！但应用还在往里写，**直接 rm 不会释放空间**（文件被进程占用）。正确做法是 **清空文件内容但保留文件**。清空后磁盘使用率应该降到 80% 以下。',
    home,
    extra: fullDiskVar,
    check: (c) => c.isFile('/var/log/shop/debug.log') && (c.node('/var/log/shop/debug.log') as { size?: number; content: string }).size === undefined && (c.read('/var/log/shop/debug.log') ?? 'x').length === 0,
    hints: ['truncate -s 0 文件 可以把文件清空成 0 字节；文件属于 root，要 sudo', '注意 sudo > file 不行（重定向不受 sudo 影响），用 sudo truncate', 'sudo truncate -s 0 /var/log/shop/debug.log'],
    answer: 'sudo truncate -s 0 /var/log/shop/debug.log\ndf -h /',
    explain: 'Linux 删除文件只是删掉目录项，如果有进程还打开着它，空间要等进程关闭文件才释放（`lsof | grep deleted` 能看到这类「幽灵文件」）。所以对正在写的日志要用 `> file` 或 `truncate -s 0 file` 清空。长期方案：配置 logrotate 自动轮转。',
    commands: ['truncate', 'df'],
  },
  {
    id: 'ops-clean-old-gz',
    title: '只删 7 天前的旧日志',
    topic: '磁盘存储',
    level: 3,
    tracks: O,
    task: '`/var/log/nginx` 下有很多压缩过的历史日志（`.gz`）。按规定保留 7 天：**删除 7 天以前的 `.gz` 文件**，最近的和正在写的 `access.log` 都要保留。',
    home,
    extra: fullDiskVar,
    check: (c) => {
      const l = c.list('/var/log/nginx')
      return l.includes('access.log') && l.includes('access.log.1.gz') && !l.includes('access.log.9.gz') && !l.includes('access.log.15.gz') && !l.includes('access.log.30.gz')
    },
    hints: ['find 可以同时按名字和修改时间筛选：-name "*.gz" -mtime +7', '先不加删除动作，确认列表无误后再加 -delete（目录属于 root，记得 sudo）', 'sudo find /var/log/nginx -name "*.gz" -mtime +7 -delete'],
    answer: 'find /var/log/nginx -name "*.gz" -mtime +7\nsudo find /var/log/nginx -name "*.gz" -mtime +7 -delete',
    explain: '**先 find 看结果，确认无误再加 -delete**，这是批量删除的安全习惯。`-mtime +7` 表示修改时间在 7 天以前。这条命令很适合放进 crontab 每天自动执行。',
    commands: ['find'],
  },

  /* =========================== 进程网络 =========================== */
  {
    id: 'ops-port-owner',
    title: '8080 端口被谁占了？',
    topic: '进程网络',
    level: 1,
    tracks: O,
    task: '新服务启动失败，报 `Address already in use: 8080`。查出 **哪个进程** 占用了 8080 端口，把它的 **PID** 写入 `~/pid.txt`。',
    home,
    system: { procs: [...NGINX_PROCS, ...APP_PROCS], services: SERVICES },
    check: (c) => /\b2201\b/.test(c.read('pid.txt') ?? ''),
    hints: ['ss -tlnp 可以列出监听端口和进程；别人的进程要 sudo 才能看到', '可以 | grep 8080 过滤；或者 sudo lsof -i :8080', "sudo lsof -i :8080 | tail -1 | awk '{print $2}' > ~/pid.txt"],
    answer: "sudo lsof -i :8080 | tail -1 | awk '{print $2}' > ~/pid.txt",
    explain: '查端口占用三选一：`ss -tlnp | grep 8080`、`lsof -i :8080`、`netstat -tlnp | grep 8080`。拿到 PID 后可以 `ps -fp PID` 看完整命令，确认能不能停掉。',
    commands: ['ss', 'lsof'],
  },
  {
    id: 'ops-count-workers',
    title: '数一数 worker 进程',
    topic: '进程网络',
    level: 2,
    tracks: O,
    task: '确认 nginx 启动了几个 **worker 进程**（命令行包含 `nginx: worker`），把 **数量** 写入 `~/workers.txt`。',
    home,
    system: { procs: [...NGINX_PROCS, ...APP_PROCS], services: SERVICES },
    check: (c) => (c.read('workers.txt') ?? '').trim().split(/\s+/)[0] === '4',
    hints: ['ps aux 列出所有进程，grep 过滤', 'grep "nginx: worker" 之后再 wc -l 数行数', "ps aux | grep 'nginx: worker' | grep -v grep | wc -l > ~/workers.txt"],
    answer: "ps aux | grep 'nginx: worker' | grep -v grep | wc -l > ~/workers.txt",
    explain: '真实环境里 `ps aux | grep xxx` 会把 grep 进程自己也列出来，所以习惯加 `grep -v grep`，或者用 `pgrep -c -f "nginx: worker"`。nginx 的 worker 数一般等于 CPU 核数（`worker_processes auto;`）。',
    commands: ['ps', 'grep', 'wc'],
  },
  {
    id: 'ops-top-mem',
    title: '谁最吃内存？',
    topic: '进程网络',
    level: 2,
    tracks: O,
    task: '内存告警了。找出 **内存占用最高** 的进程，把它的 **PID** 写入 `~/memhog.txt`。',
    home,
    system: { procs: [...NGINX_PROCS, ...APP_PROCS], services: SERVICES },
    check: (c) => /\b2201\b/.test(c.read('memhog.txt') ?? ''),
    hints: ['ps aux 的第 4 列是 %MEM，第 2 列是 PID', '按第 4 列数字倒序：sort -k4 -rn，然后 head', "ps aux | sort -k4 -rn | head -1 | awk '{print $2}' > ~/memhog.txt"],
    answer: "ps aux | sort -k4 -rn | head -1 | awk '{print $2}' > ~/memhog.txt",
    explain: '`sort -k4 -rn`：按第 4 列、数字、倒序。也可以 `ps aux --sort=-%mem | head`，或者 `top` 里按 `M`。先看 `free -h` 确认是真的内存不足（buff/cache 是可回收的，不算真正占用）。',
    commands: ['ps', 'sort'],
  },
  {
    id: 'ops-kill-runaway',
    title: '结束失控的脚本',
    topic: '进程网络',
    level: 1,
    tracks: O,
    task: '你昨天跑的数据处理脚本 `python3 etl.py` 陷入死循环，CPU 占满。找到它并 **结束** 这个进程。',
    home: { ...home, 'etl.py': 'while True:\n    pass\n' },
    system: { procs: [...NGINX_PROCS, { pid: 5120, user: 'user', cmd: 'python3 etl.py', cpu: 99.6, mem: 1.2 }], services: SERVICES },
    check: (c) => !c.procs.some((p) => p.pid === 5120) && c.procs.some((p) => p.pid === 1022),
    hints: ['ps aux | grep etl 找到 PID', '自己的进程不需要 sudo；先试 kill，不行再 kill -9', 'kill 5120'],
    answer: 'ps aux | grep etl\nkill 5120',
    explain: '先用 `kill PID`（SIGTERM）给进程一个体面退出、清理现场的机会，不响应再用 `kill -9`（SIGKILL）强杀。也可以按名字杀：`pkill -f etl.py`。',
    commands: ['ps', 'kill'],
  },

  /* =========================== 服务运维 =========================== */
  {
    id: 'ops-start-nginx',
    title: '网站挂了！',
    topic: '服务运维',
    level: 1,
    tracks: O,
    task: '网站打不开了。检查 **nginx 服务的状态**，发现它停了，把它 **启动** 起来。',
    home,
    system: { procs: APP_PROCS, services: [{ ...SERVICES[0], active: false }, SERVICES[1], SERVICES[2]] },
    check: (c) => c.services.find((s) => s.name === 'nginx')?.active === true,
    hints: ['systemctl status nginx 查看状态', 'systemctl start 服务名，需要 sudo', 'sudo systemctl start nginx'],
    answer: 'systemctl status nginx\nsudo systemctl start nginx',
    explain: '`systemctl status` 是排查服务的第一步，会显示是否运行、主进程 PID 和最近几行日志。启动后用 `ss -tlnp | grep :80` 确认端口真的在监听。',
    commands: ['systemctl'],
  },
  {
    id: 'ops-enable-redis',
    title: '重启后服务没起来',
    topic: '服务运维',
    level: 1,
    tracks: O,
    task: '上次机器重启后 redis 没有自动启动，导致业务报错。把 redis 设置为 **开机自启**。',
    home,
    system: { procs: [...NGINX_PROCS, ...APP_PROCS], services: [SERVICES[0], SERVICES[1], { ...SERVICES[2], enabled: false }] },
    check: (c) => c.services.find((s) => s.name === 'redis')?.enabled === true,
    hints: ['systemctl 有一个专门管「开机自启」的动作', 'enable 开机自启 / disable 取消', 'sudo systemctl enable redis'],
    answer: 'sudo systemctl enable redis',
    explain: '`start` 只管现在，`enable` 只管开机，两者互不影响。`systemctl enable --now redis` 可以一步完成「现在启动 + 开机自启」。',
    commands: ['systemctl'],
  },
  {
    id: 'ops-mysql-journal',
    title: 'MySQL 为什么起不来？',
    topic: '服务运维',
    level: 2,
    tracks: O,
    task: 'MySQL 启动失败。查看 **mysql 服务的日志**，找到报错里提到的 **配置文件路径**，写入 `~/bad_conf.txt`。',
    home,
    extra: { '/var/log': { 'mysql.log': fileSpec(MYSQL_LOG, { owner: 'root' }) } },
    system: { procs: NGINX_PROCS, services: [SERVICES[0], { ...SERVICES[1], active: false }] },
    check: (c) => (c.read('bad_conf.txt') ?? '').includes('/etc/mysql/mysql.conf.d/mysqld.cnf'),
    hints: ['journalctl -u 服务名 查看某个服务的日志', '找 ERROR 那一行，路径在 in 后面', "journalctl -u mysql | grep ERROR | grep -o '/etc/[^ ]*cnf' > ~/bad_conf.txt"],
    answer: "journalctl -u mysql | grep ERROR | grep -o '/etc/[^ ]*cnf' > ~/bad_conf.txt",
    explain: '服务起不来，先看日志：`journalctl -u mysql -n 50`（最近 50 行）、`-f` 实时跟踪、`--since "10 min ago"`。这里的原因是配置项拼错了（`max_connection` 应为 `max_connections`）。',
    commands: ['journalctl', 'grep'],
  },
  {
    id: 'ops-change-port',
    title: '批量改配置',
    topic: '服务运维',
    level: 2,
    tracks: O,
    task: '`~/app/app.conf` 中所有的 `8080` 都要改成 `9090`。用 **一条命令** 直接修改文件（不打开编辑器）。',
    home: { ...home, app: { 'app.conf': 'listen=8080\nhealth_check=http://127.0.0.1:8080/health\nupstream=10.0.0.5:3306\nmetrics_port=18080\n' } },
    check: (c) => {
      const s = c.read('app/app.conf') ?? ''
      return s.includes('listen=9090') && s.includes('127.0.0.1:9090/health') && s.includes('10.0.0.5:3306')
    },
    hints: ['sed 可以查找替换，-i 直接修改文件', "s/旧/新/g 的 g 表示一行里全部替换", "sed -i 's/8080/9090/g' ~/app/app.conf"],
    answer: "sed -i 's/8080/9090/g' ~/app/app.conf",
    explain: '注意 `metrics_port=18080` 也被改成了 `19090`！批量替换前先 `grep -n 8080 file` 看看会影响哪些行，或者用更精确的模式（如 `s/:8080/:9090/`、`s/\\b8080\\b/9090/`）。改之前用 `sed -i.bak` 自动备份是好习惯。',
    commands: ['sed'],
  },
  {
    id: 'ops-backup-tar',
    title: '上线前先备份',
    topic: '服务运维',
    level: 2,
    tracks: O,
    task: '发布新版本前，把整个 `~/site` 目录打包压缩成 `~/backup/site.tar.gz`。',
    home: { ...home, backup: {}, site: { 'index.html': '<h1>v1</h1>\n', css: { 'main.css': 'body{}\n' }, 'config.json': '{"version":1}\n' } },
    check: (c) => {
      const s = c.read('backup/site.tar.gz') ?? ''
      return s.startsWith('DOJOTAR1') && s.includes('site/css/main.css') && s.includes('site/index.html')
    },
    hints: ['tar：c 创建、z 压缩、f 指定文件名，可以加 v 看过程', 'tar -czf 归档名 要打包的目录', 'tar -czvf ~/backup/site.tar.gz site'],
    answer: 'tar -czvf ~/backup/site.tar.gz site',
    explain: '记忆口诀：**c**reate / e**x**tract / lis**t** + **z**ip + **v**erbose + **f**ile。归档名习惯带上日期：`site-$(date +%F).tar.gz`。打包完用 `tar -tzf` 检查一下内容。',
    commands: ['tar'],
  },
  {
    id: 'ops-restore-tar',
    title: '从备份恢复配置',
    topic: '服务运维',
    level: 2,
    tracks: O,
    task: '配置被改坏了。把备份 `~/backup/conf-1205.tar.gz` **解压到 `~/restore` 目录** 中（目录已存在）。',
    home: { ...home, restore: {}, backup: { 'conf-1205.tar.gz': tarArchive([{ path: 'conf/nginx.conf', content: 'worker_processes auto;\n' }, { path: 'conf/app.yaml', content: 'port: 8080\n' }]) } },
    check: (c) => c.isFile('restore/conf/nginx.conf') && c.isFile('restore/conf/app.yaml'),
    hints: ['解压用 x，-C 指定解压到哪个目录', '可以先 tar -tzf 看看包里有什么', 'tar -xzvf ~/backup/conf-1205.tar.gz -C ~/restore'],
    answer: 'tar -tzf ~/backup/conf-1205.tar.gz\ntar -xzvf ~/backup/conf-1205.tar.gz -C ~/restore',
    explain: '解压前先 `tar -tzf` 看一眼内容和目录结构，避免把文件散落一地或覆盖现有文件。`-C 目录` 指定解压位置。',
    commands: ['tar'],
  },
  {
    id: 'ops-crontab-time',
    title: '备份几点跑？',
    topic: '服务运维',
    level: 1,
    tracks: O,
    task: '查看 **当前用户的定时任务**，数据库备份脚本 `backup_db.sh` 每天几点执行？把时间按 `HH:MM` 格式（如 `03:00`）写入 `~/backup_time.txt`。',
    home,
    extra: { '/var/spool/cron/crontabs': { user: fileSpec('# m h  dom mon dow   command\n30 2 * * * /home/user/scripts/backup_db.sh\n*/10 * * * * /home/user/scripts/health.sh\n', { owner: 'user', mode: 0o600 }) } },
    check: (c) => (c.read('backup_time.txt') ?? '').trim() === '02:30',
    hints: ['crontab -l 列出当前用户的定时任务', '格式是「分 时 日 月 周 命令」', 'crontab -l 看到 30 2 * * *，即每天 02:30 → echo 02:30 > ~/backup_time.txt'],
    answer: 'crontab -l\necho 02:30 > ~/backup_time.txt',
    explain: 'cron 五个时间字段：**分 时 日 月 周**。`*/10 * * * *` = 每 10 分钟；`0 9 * * 1-5` = 工作日早上 9 点；`0 0 1 * *` = 每月 1 号零点。拿不准的时候可以去 crontab.guru 验证。',
    commands: ['crontab'],
  },
  {
    id: 'ops-log-error-rate',
    title: '今天报了多少错？',
    topic: '服务运维',
    level: 3,
    tracks: O,
    task: '`~/shop.log` 是应用日志。按 **日志级别**（第 3 列：INFO/WARN/ERROR）统计各有多少条，结果保存到 `~/levels.txt`，格式每行 `数量 级别`，**按数量从多到少** 排列。',
    home: {
      ...home,
      'shop.log': [
        '2026-12-06 09:00:01 INFO order created id=1001', '2026-12-06 09:00:05 INFO order paid id=1001', '2026-12-06 09:01:12 WARN slow query 1203ms',
        '2026-12-06 09:02:30 ERROR payment timeout id=1002', '2026-12-06 09:03:00 INFO order created id=1003', '2026-12-06 09:03:10 ERROR redis connection refused',
        '2026-12-06 09:04:00 INFO order paid id=1003', '2026-12-06 09:05:00 INFO order created id=1004', '2026-12-06 09:06:42 WARN retry payment id=1002',
      ].join('\n') + '\n',
    },
    check: (c) => {
      const l = c.lines('levels.txt').map((x) => x.split(/\s+/))
      return l.length === 3 && l[0][0] === '5' && l[0][1] === 'INFO' && l[2][1] !== 'INFO' && l.every((x) => ['INFO', 'WARN', 'ERROR'].includes(x[1]))
    },
    hints: ["awk '{print $3}' 取出级别列", '再 sort | uniq -c 计数，sort -rn 倒序', "awk '{print $3}' ~/shop.log | sort | uniq -c | sort -rn > ~/levels.txt"],
    answer: "awk '{print $3}' ~/shop.log | sort | uniq -c | sort -rn > ~/levels.txt",
    explain: '也可以完全用 awk 完成：`awk \'{n[$3]++} END {for (k in n) print n[k], k}\' shop.log | sort -rn`。awk 的关联数组非常适合做分组统计。',
    commands: ['awk', 'sort', 'uniq'],
  },
  {
    id: 'ops-old-files-move',
    title: '归档 30 天前的报表',
    topic: '磁盘存储',
    level: 3,
    tracks: O,
    task: '`~/reports` 里堆满了每日报表。把 **30 天以前** 的 `.csv` 文件 **移动** 到 `~/reports/archive/` 目录（新报表留在原地）。',
    home: {
      ...home,
      reports: {
        archive: {},
        'r-1205.csv': aged('d', 1), 'r-1201.csv': aged('d', 5), 'r-1101.csv': aged('d', 35), 'r-1015.csv': aged('d', 52), 'r-0920.csv': aged('d', 77), 'summary.txt': aged('s', 60),
      },
    },
    check: (c) => {
      const top = c.list('reports')
      const arc = c.list('reports/archive')
      return ['r-1101.csv', 'r-1015.csv', 'r-0920.csv'].every((f) => arc.includes(f)) && top.includes('r-1205.csv') && top.includes('r-1201.csv') && top.includes('summary.txt') && !top.includes('r-1101.csv')
    },
    hints: ['find -name "*.csv" -mtime +30 可以找出旧文件；注意别把 archive 目录里的再找一遍（-maxdepth 1）', '找到之后可以用 -exec mv {} 目标 \\; 或者 | xargs mv -t', 'find ~/reports -maxdepth 1 -name "*.csv" -mtime +30 -exec mv {} ~/reports/archive/ \\;'],
    answer: 'find ~/reports -maxdepth 1 -name "*.csv" -mtime +30 -exec mv {} ~/reports/archive/ \\;',
    explain: '`-exec 命令 {} \\;` 会对每个结果执行一次命令，`{}` 是文件名占位符，`\\;` 表示命令结束。批量操作还可以 `find ... | xargs mv -t 目标`。',
    commands: ['find', 'mv'],
  },
]
