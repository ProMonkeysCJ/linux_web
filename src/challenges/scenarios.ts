import { fileSpec } from '../engine/fs'
import type { Challenge } from './types'

type Steps = NonNullable<Challenge['steps']>

function listenerScenario(attempt: number): Challenge {
  const service = attempt ? 'preview-sync-' + attempt : 'sync-preview'
  const port = attempt ? 9300 + attempt % 4000 : 9127
  const pid = 4620 + attempt % 4000
  const listenerAlert = `09:12:04 ${service}[${pid}]: ALERT unapproved listener on tcp/${port}`
  const listenerSteps: Steps = [
    {
      title: '记录监听进程',
      task: `基线只允许 SSH 对外监听。调查新增的 TCP \`${port}\` 端口，把占用它的进程名（只写名称）保存到 \`~/listener.txt\`。`,
      hints: [
        'lsof 可以按端口查进程，查看其他用户的进程需要 sudo。',
        `sudo lsof -i :${port} 输出中，COMMAND 列是进程名。`,
        `sudo lsof -i :${port} | tail -1 | awk '{print $1}' > ~/listener.txt`,
      ],
      check: (c) => c.read('listener.txt')?.trim() === service,
    },
    {
      title: '保存告警记录',
      task: '负责人确认刚查出的同名服务未经批准。它的服务日志中有一条含 `ALERT` 的记录，把完整的告警行保存到 `~/alert.log`。',
      hints: [
        'journalctl -u 服务名 可以查看单个服务的日志。',
        '用 grep 筛出 ALERT，再用 > 把完整记录写入文件。',
        `journalctl -u ${service} | grep ALERT > ~/alert.log`,
      ],
      check: (c) => c.read('alert.log')?.trim() === listenerAlert,
    },
    {
      title: '关闭异常监听',
      task: `停止已确认的 \`${service}\` 服务，释放 \`${port}\` 端口。保留正常的 SSH 服务和 \`22\` 端口。`,
      hints: [
        'systemctl 可以单独停止一个服务。',
        '操作系统服务需要 sudo，stop 会终止该服务管理的进程。',
        `sudo systemctl stop ${service}`,
      ],
      check: (c) => c.services.some(s => s.name === service && !s.active)
        && !c.procs.some(p => p.ports.includes(port))
        && c.services.some(s => s.name === 'ssh' && s.active)
        && c.procs.some(p => p.service === 'ssh' && p.ports.includes(22)),
    },
    {
      title: '取消开机自启',
      task: `让 \`${service}\` 在下次开机时继续保持停用。保留前面的调查记录。`,
      hints: [
        '服务的运行状态和开机自启是两个独立的设置。',
        'systemctl disable 会移除该服务的开机启动配置。',
        `sudo systemctl disable ${service}`,
      ],
      check: (c) => c.services.some(s => s.name === service && !s.enabled),
    },
  ]
  return {
    id: 'scenario-unapproved-listener',
    title: '值班告警：谁打开了新的监听端口？',
    tracks: ['security'], topic: '入侵排查', level: 2,
    task: '一台只开放 SSH 的主机出现了额外的监听端口。定位进程、保留日志，再关闭未经批准的服务。',
    home: {},
    extra: { '/var/log': { [service + '.log']: `09:12:02 ${service}[${pid}]: INFO started\n` + listenerAlert + '\n' } },
    system: {
      procs: [{ pid, user: 'root', cmd: `/usr/local/bin/${service}`, ports: [port], service }],
      services: [{ name: service, description: 'Preview sync service', active: true, enabled: true }],
    },
    steps: listenerSteps,
    check: (c) => listenerSteps.every(step => step.check(c)),
    hints: listenerSteps[0].hints,
    answer: listenerSteps.map(step => step.hints[2]).join('\n'),
    explain: '停止服务会释放当前监听端口；取消开机自启决定了服务在重启后的状态。调查记录里保留了进程名和处置前的告警，便于交接。',
    commands: ['lsof', 'awk', 'journalctl', 'grep', 'systemctl'],
  }
}

function recoveryScenario(attempt: number): Challenge {
  const service = attempt ? 'report-worker-' + attempt : 'report-worker'
  const configDir = '/etc/' + service
  const configPath = configDir + '/worker.conf'
  const pid = 1490 + attempt % 500
  const workers = attempt ? 5 + attempt % 16 : 4
  const invalidValue = attempt ? workers + 'x' : 'four'
  const goodConfig = `queue=reports\nworkers=${workers}\n`
  const configError = `07:31:02 ${service}[${pid}]: ERROR invalid workers value: ${invalidValue}`
  const recoverySteps: Steps = [
    {
      title: '找出启动错误',
      task: `配置发布后，报表队列停止消费。查看 \`${service}\` 的服务日志，把含 \`ERROR\` 的完整一行存入 \`~/cause.log\`。`,
      hints: [
        '用 journalctl -u 指定服务名。',
        '在服务日志中筛选 ERROR，再重定向到自己的家目录。',
        `journalctl -u ${service} | grep ERROR > ~/cause.log`,
      ],
      check: (c) => c.read('cause.log')?.trim() === configError,
    },
    {
      title: '还原已验证的配置',
      task: `同事在 \`${configPath}.good\` 留了上一版配置。将 \`worker.conf\` 恢复到这一版，并保留备份。`,
      hints: [
        '用 cat 对比同目录下的两个配置文件。',
        'cp 的第一个参数是来源，第二个参数是目的地。写系统配置需要 sudo。',
        `sudo cp ${configPath}.good ${configPath}`,
      ],
      check: (c) => c.read(configPath) === goodConfig && c.read(configPath + '.good') === goodConfig,
    },
    {
      title: '恢复报表进程',
      task: `启动 \`${service}\` 服务，让它重新消费报表队列。`,
      hints: [
        'systemctl status 可以先确认当前状态。',
        '配置恢复后，用 sudo 启动服务。',
        `sudo systemctl start ${service}`,
      ],
      check: (c) => c.services.some(s => s.name === service && s.active)
        && c.procs.some(p => p.service === service),
    },
    {
      title: '记录恢复结果',
      task: '用 `systemctl is-active` 查询报表服务的运行状态，将输出保存到 `~/recovery.txt`，作为本次交班记录。',
      hints: [
        'is-active 会输出一个简短的状态词。',
        '查询运行状态无需 sudo，用 > 保存结果。',
        `systemctl is-active ${service} > ~/recovery.txt`,
      ],
      check: (c) => c.read('recovery.txt')?.trim() === 'active',
    },
  ]

  return {
    id: 'scenario-report-recovery',
    title: '发布排障：报表队列为何停了？',
    tracks: ['ops'], topic: '服务运维', level: 2,
    task: '报表服务在更新配置后未能启动。从日志定位故障，恢复配置，再验证进程状态。',
    home: {},
    extra: {
      '/var/log': { [service + '.log']: `07:31:01 ${service}[${pid}]: INFO loading configuration\n` + configError + '\n' },
      [configDir]: {
        'worker.conf': fileSpec(`queue=reports\nworkers=${invalidValue}\n`, { owner: 'root' }),
        'worker.conf.good': fileSpec(goodConfig, { owner: 'root' }),
      },
    },
    system: { services: [{ name: service, description: 'Report queue worker', active: false, enabled: true }] },
    steps: recoverySteps,
    check: (c) => recoverySteps.every(step => step.check(c)),
    hints: recoverySteps[0].hints,
    answer: recoverySteps.map(step => step.hints[2]).join('\n'),
    explain: `日志里的 workers 值 ${invalidValue} 无法解析为数字。还原已验证的配置后，先启动服务，再查询运行状态，交班记录就同时保留了故障原因和恢复结果。`,
    commands: ['journalctl', 'grep', 'cp', 'systemctl'],
  }
}

function incidentScenario(attempt: number): Challenge {
  const service = attempt ? 'preview-index-' + attempt : 'preview-index'
  const port = 8617 + attempt % 2500
  const pid = 4810 + attempt % 2500
  const actor = attempt ? 'archived-sync-' + attempt : 'retired-sync'
  const policyDir = '/etc/node-agent/managed.d'
  const policyFile = attempt ? 'preview-' + attempt + '.json' : 'preview.json'
  const previewPolicy = JSON.stringify({ service, desiredState: 'running', change: 'staging-preview' }) + '\n'
  const gatewayPolicy = '{"service":"nginx","desiredState":"running","change":"gateway-baseline"}\n'
  const policyEvent = `08:17:42 node-agent[1800]: APPLY service=${service} actor=${actor} source=${policyDir}/${policyFile}`
  const incidentSteps: Steps = [
    {
      title: '找出基线外的监听',
      task: '网关登记的 TCP 端口只有 SSH 的 `22` 和 HTTPS 的 `443`。把额外的监听行（含端口和进程名）单独保存到 `~/unexpected.txt`。',
      hints: [
        'sudo ss -tlnp 可以同时查看监听端口和进程名。',
        '保留 LISTEN 行，再排除本地端口为 22 或 443 的行。',
        "sudo ss -tlnp | grep LISTEN | grep -Ev ':(22|443) ' > ~/unexpected.txt",
      ],
      check: (c) => {
        const lines = c.lines('unexpected.txt')
        return lines.length === 1 && new RegExp(':' + port + '\\b').test(lines[0]) && lines[0].includes(service)
      },
    },
    {
      title: '追查配置来源',
      task: '节点管理服务 `node-agent` 会记录配置变动。在它的日志中找到应用这个异常服务策略的 `APPLY` 记录，将完整一行保存到 `~/origin.log`。',
      hints: [
        'journalctl -u node-agent 可以查看节点管理服务的日志。',
        '筛选 APPLY 记录，再按上一阶段发现的进程名过滤。',
        `journalctl -u node-agent | grep APPLY | grep ${service} > ~/origin.log`,
      ],
      check: (c) => c.read('origin.log')?.trim() === policyEvent,
    },
    {
      title: '保全原始配置',
      task: '日志的 `source` 字段指向把预发布服务带到网关的策略。先将这份配置原样复制到 `~/preview-evidence.json`。',
      hints: [
        'cat ~/origin.log 可以重新查看策略的绝对路径。',
        '配置只有 root 能读取，用 sudo cp 按原样复制。',
        `sudo cp ${policyDir}/${policyFile} ~/preview-evidence.json`,
      ],
      check: (c) => c.read('preview-evidence.json') === previewPolicy,
    },
    {
      title: '移除未授权策略',
      task: '节点管理服务会依照 `managed.d` 中的策略恢复服务。移除预发布策略，保留 `gateway.json` 里的正常业务配置和刚才的证据副本。',
      hints: [
        '只移除日志中 source 指向的那一份策略。',
        'rm 可以指定单个绝对路径。修改系统目录需要 sudo。',
        `sudo rm ${policyDir}/${policyFile}`,
      ],
      check: (c) => !c.exists(`${policyDir}/${policyFile}`)
        && c.read(policyDir + '/gateway.json') === gatewayPolicy
        && !c.list(policyDir).some(name => name.endsWith('.json') && c.read(policyDir + '/' + name)?.includes(service)),
    },
    {
      title: '停止未授权服务',
      task: `节点策略已经清理。停止仍在运行的 \`${service}\` 服务，关闭它占用的监听端口。`,
      hints: [
        '移除配置之后，已经启动的服务仍可能在运行。',
        '用 systemctl stop 停止该服务。',
        `sudo systemctl stop ${service}`,
      ],
      check: (c) => c.services.some(s => s.name === service && !s.active)
        && !c.procs.some(p => p.service === service || p.ports.includes(port)),
    },
    {
      title: '复核业务与证据',
      task: '重新检查网关。确认 SSH 和 HTTPS 仍由原服务监听，把全部 TCP 监听行（带进程名，去掉表头）保存到 `~/verified.txt`。保留之前的调查文件用于交班。',
      hints: [
        '重新运行 sudo ss -tlnp 并检查本地端口与进程名。',
        '只保留 LISTEN 行，让交班记录列出当前的全部监听进程。',
        'sudo ss -tlnp | grep LISTEN > ~/verified.txt',
      ],
      check: (c) => {
        const rows = c.lines('verified.txt')
        const baseline = [{ service: 'ssh', process: 'sshd', port: 22 }, { service: 'nginx', process: 'nginx', port: 443 }]
        return rows.length === baseline.length && baseline.every(b =>
          c.services.some(s => s.name === b.service && s.active)
          && c.procs.some(p => p.service === b.service && p.ports.includes(b.port))
          && rows.some(row => new RegExp(':' + b.port + '\\b').test(row) && row.includes(b.process))
        )
      },
    },
  ]

  return {
    id: 'scenario-gateway-incident',
    title: '应急响应：网关多开了一个端口',
    tracks: ['security'], topic: '入侵排查', level: 3,
    task: `生产网关出现清单以外的监听。值班记录显示同步身份 ${actor} 已下线。查清谁下发了新服务，留存证据，再清除未授权策略并验证业务。`,
    home: {},
    extra: {
      '/var/log': { 'node-agent.log': [
        '08:00:00 node-agent[1800]: APPLY service=nginx actor=release-control source=' + policyDir + '/gateway.json',
        policyEvent,
        `08:17:43 node-agent[1800]: READY service=${service}`,
      ].join('\n') + '\n' },
      [policyDir]: {
        [policyFile]: fileSpec(previewPolicy, { owner: 'root', mode: 0o600 }),
        'gateway.json': fileSpec(gatewayPolicy, { owner: 'root', mode: 0o600 }),
      },
    },
    system: {
      procs: [
        { pid: 1800, user: 'root', cmd: '/usr/sbin/node-agent', service: 'node-agent' },
        { pid: 1801, user: 'www-data', cmd: '/usr/sbin/nginx', ports: [443], service: 'nginx' },
        { pid, user: 'preview', cmd: `/usr/bin/${service}`, ports: [port], service },
      ],
      services: [
        { name: 'node-agent', active: true, enabled: true, description: 'Node policy manager' },
        { name: 'nginx', active: true, enabled: true, description: 'HTTPS gateway' },
        { name: service, active: true, enabled: false, description: 'Staging preview index' },
      ],
    },
    steps: incidentSteps,
    check: (c) => incidentSteps.every(step => step.check(c)),
    hints: incidentSteps[0].hints,
    answer: incidentSteps.map(step => step.hints[2]).join('\n'),
    explain: `日志显示，原本已下线的 ${actor} 身份下发了预发布服务策略。先留存原件，再移除策略并停止现有服务；处置后的监听表与两份原始记录一起构成了本次交班依据。`,
    commands: ['ss', 'grep', 'journalctl', 'cp', 'rm', 'systemctl'],
  }
}

const factories = [listenerScenario, recoveryScenario, incidentScenario]
export const scenarios = factories.map(create => create(0))
const byId = new Map(scenarios.map((scenario, i) => [scenario.id, factories[i]]))

export function scenarioVariant(ch: Challenge, attempt: number): Challenge {
  if (!Number.isSafeInteger(attempt) || attempt <= 0) return ch
  return byId.get(ch.id)?.(attempt) ?? ch
}
