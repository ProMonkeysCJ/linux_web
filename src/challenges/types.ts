import type { TreeSpec, DirNode, FSNode } from '../engine/fs'
import { getNode, resolvePath, HOME } from '../engine/fs'
import type { RunResult, Shell } from '../engine/shell'

export type Topic =
  | '基础导航' | '文件操作' | '查看内容' | '搜索过滤' | '权限管理'
  | 'Vim 编辑器' | '终端技巧' | 'Shell 脚本'
  | '日志分析' | '入侵排查' | '安全加固'
  | '进程网络' | '磁盘存储' | '服务运维'
export const TOPICS: Topic[] = [
  '基础导航', '文件操作', '查看内容', '搜索过滤', '权限管理', 'Vim 编辑器', '终端技巧', 'Shell 脚本',
  '日志分析', '入侵排查', '安全加固', '进程网络', '磁盘存储', '服务运维',
]

/** 行业路线：general 是所有人共享的基础题 */
export type Track = 'general' | 'security' | 'ops'
export const TRACKS: { key: Track; name: string; icon: string; desc: string }[] = [
  { key: 'general', name: '通用入门', icon: '🌱', desc: '文件、目录、文本处理、Vim 与终端技巧，所有人的基本功' },
  { key: 'security', name: '网络安全', icon: '🛡️', desc: '日志分析、入侵排查、应急响应、安全加固' },
  { key: 'ops', name: '运维 / SRE', icon: '⚙️', desc: '进程与端口、磁盘空间、服务管理、备份与定时任务' },
]

export interface ChallengeStep {
  title: string
  task: string
  hints: [string, string, string]
  check: (c: CheckCtx) => boolean
}

export interface Challenge {
  /** 每步描述一个需保留到通关的结果，第一项未满足的条件是当前步骤。 */
  steps?: ChallengeStep[]
  id: string
  title: string
  topic: Topic
  level: 1 | 2 | 3
  /** 题目描述，`反引号` 包裹的内容会显示为代码 */
  task: string
  /** 家目录初始内容 */
  home: TreeSpec
  /** 其他绝对路径下的内容 */
  extra?: { [absDir: string]: TreeSpec }
  /** 初始所在目录（相对家目录），默认 ~ */
  cwd?: string
  check: (c: CheckCtx) => boolean
  hints: [string, string, string]
  answer: string
  explain: string
  /** 本题涉及的命令 */
  commands: string[]
  /** 所属路线，默认 ['general'] */
  tracks?: Track[]
  /** 模拟的系统状态（进程、端口、服务、登录记录） */
  system?: SystemSpec
  /**
   * Vim 题的参考按键（用于自动化测试）：在执行完 answer 中的 shell 命令（通常是 `vim 文件`）后依次输入。
   * 记法：<Esc> <CR> <BS> <Tab> <C-r> <C-v> 等，其余字符原样输入。
   */
  vimKeys?: string
  /** 进入题目时预置到终端历史里的命令（Ctrl+R / ↑ 类题目用） */
  history?: string[]
  /** 仅测试用：参考答案的最后一行视为通过该方式输入 */
  answerVia?: 'ctrl-r'
}

/* ---------- 模拟系统状态 ---------- */
export interface ProcSpec {
  pid: number
  user: string
  cmd: string
  cpu?: number
  mem?: number
  /** 监听的端口 */
  ports?: number[]
  /** 所属服务名（systemctl 用） */
  service?: string
}
export interface ServiceSpec {
  name: string
  active: boolean
  enabled: boolean
  description?: string
}
export interface LoginSpec {
  user: string
  from: string
  time: string
  tty?: string
}
export interface SystemSpec {
  procs?: ProcSpec[]
  services?: ServiceSpec[]
  logins?: LoginSpec[]
  /** df 显示的磁盘使用率（%），默认按文件计算 */
  diskUsedPct?: number
}

export class CheckCtx {
  constructor(
    public sh: Shell,
    public last: RunResult,
    /** 本题内执行过的所有命令（argv） */
    public all: string[][],
    /**
     * 本题内 Vim 产生的事件，例如：
     * 'open:/home/user/a.txt'  'save:/home/user/a.txt'  'quit'  'quit!'
     * 'ex:wq'  'ex:%s/a/b/g'  'normal:dd'  'normal:yy'  'normal:p'  'normal:u'  'insert'  'search:foo'
     */
    public vimLog: string[] = [],
  ) {}
  /** Vim 是否出现过某个事件（前缀匹配） */
  vim(prefix: string) {
    return this.vimLog.some((e) => e === prefix || e.startsWith(prefix))
  }
  /** 当前进程表（模拟） */
  get procs() {
    return this.sh.sys.procs
  }
  get services() {
    return this.sh.sys.services
  }
  get root(): DirNode {
    return this.sh.root
  }
  /** 路径相对家目录解析 */
  node(p: string): FSNode | null {
    return getNode(this.sh.root, resolvePath(HOME, p))
  }
  isDir(p: string) {
    return this.node(p)?.type === 'dir'
  }
  isFile(p: string) {
    return this.node(p)?.type === 'file'
  }
  exists(p: string) {
    return this.node(p) !== null
  }
  read(p: string): string | null {
    const n = this.node(p)
    return n && n.type === 'file' ? n.content : null
  }
  list(p: string): string[] {
    const n = this.node(p)
    return n && n.type === 'dir' ? Object.keys(n.children) : []
  }
  mode(p: string): number {
    return this.node(p)?.mode ?? 0
  }
  /** 当前目录是否是某路径（相对家目录） */
  cwdIs(p: string) {
    return this.sh.cwd === resolvePath(HOME, p)
  }
  /** 这一行是否执行了某个命令（可带参数要求） */
  ran(cmd: string, pred?: (args: string[]) => boolean) {
    return this.last.commands.some((c) => c[0] === cmd && (!pred || pred(c.slice(1))))
  }
  /** 本题内是否执行过某个命令 */
  everRan(cmd: string, pred?: (args: string[]) => boolean) {
    return this.all.some((c) => c[0] === cmd && (!pred || pred(c.slice(1))))
  }
  /** 本行输出是否包含文本 */
  printed(s: string) {
    return this.last.stdout.includes(s)
  }
  lines(p: string): string[] {
    const s = this.read(p)
    if (s === null) return []
    return s.split('\n').map((l) => l.trim()).filter(Boolean)
  }
}

/** 选项里是否包含某个短开关，如 hasFlag(args,'a') 匹配 -a / -la / -al */
export const hasFlag = (args: string[], f: string) => args.some((a) => /^-[^-]/.test(a) && a.includes(f))
