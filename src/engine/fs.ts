/**
 * 不可变（结构共享）的虚拟文件系统。
 * 每次修改只复制「根 → 被改节点」这一条路径，其他节点原样复用，
 * 这样界面层可以用引用比较精确地只重绘变化的节点。
 */

export interface BaseNode {
  /** 扩展属性（chattr），如 'i' = 不可修改 */
  attrs?: string
  id: string
  name: string
  mode: number // 权限位，如 0o755
  owner: string
  group: string
  mtime: number
}
export interface FileNode extends BaseNode {
  type: 'file'
  content: string
  /** 模拟大小（字节）：用来表示 GB 级的大文件而不真的生成内容；内容被改写后失效 */
  size?: number
}
export interface DirNode extends BaseNode {
  type: 'dir'
  children: Readonly<Record<string, FSNode>>
}
export type FSNode = FileNode | DirNode

export class FsError extends Error {}

let seq = 0
export const newId = () => `n${(++seq).toString(36)}`

export const USER = 'user'
export const HOME = '/home/user'
export const HOST = 'dojo'

export function mkFile(name: string, content = '', mode = 0o644, owner = USER): FileNode {
  return { type: 'file', id: newId(), name, content, mode, owner, group: owner, mtime: Date.now() }
}
export function mkDir(name: string, children: Record<string, FSNode> = {}, mode = 0o755, owner = USER): DirNode {
  return { type: 'dir', id: newId(), name, children, mode, owner, group: owner, mtime: Date.now() }
}

/* ---------------- 路径工具 ---------------- */

export function splitPath(abs: string): string[] {
  return abs.split('/').filter(Boolean)
}

/** 把任意路径（相对 / ~ / 绝对）解析成规范化的绝对路径 */
export function resolvePath(cwd: string, p: string): string {
  if (p === '~' || p.startsWith('~/')) p = HOME + p.slice(1)
  const base = p.startsWith('/') ? [] : splitPath(cwd)
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') base.pop()
    else base.push(seg)
  }
  return '/' + base.join('/')
}

export function dirname(abs: string): string {
  const s = splitPath(abs)
  s.pop()
  return '/' + s.join('/')
}
export function basename(abs: string): string {
  const s = splitPath(abs)
  return s[s.length - 1] ?? '/'
}

/** 显示用：把 /home/user 开头替换成 ~ */
export function prettyPath(abs: string): string {
  if (abs === HOME) return '~'
  if (abs.startsWith(HOME + '/')) return '~' + abs.slice(HOME.length)
  return abs
}

/* ---------------- 查询 ---------------- */

export function getNode(root: DirNode, abs: string): FSNode | null {
  let cur: FSNode = root
  for (const seg of splitPath(abs)) {
    if (cur.type !== 'dir') return null
    const next: FSNode | undefined = cur.children[seg]
    if (!next) return null
    cur = next
  }
  return cur
}

/** 带 Linux 风格错误的查询：路径中间某段是文件时报 Not a directory */
export function lookup(root: DirNode, abs: string): FSNode {
  let cur: FSNode = root
  for (const seg of splitPath(abs)) {
    if (cur.type !== 'dir') throw new FsError('Not a directory')
    const next: FSNode | undefined = cur.children[seg]
    if (!next) throw new FsError('No such file or directory')
    cur = next
  }
  return cur
}

export function sortedChildren(dir: DirNode): FSNode[] {
  return Object.values(dir.children).sort((a, b) => cmpName(a.name, b.name))
}

/** 近似 ls 的排序：忽略大小写和前导点 */
export function cmpName(a: string, b: string): number {
  const na = a.replace(/^\./, '').toLowerCase()
  const nb = b.replace(/^\./, '').toLowerCase()
  return na < nb ? -1 : na > nb ? 1 : a < b ? -1 : a > b ? 1 : 0
}

/* ---------------- 修改（全部返回新的 root） ---------------- */

function updateAt(root: DirNode, segs: string[], fn: (dir: DirNode) => DirNode): DirNode {
  if (segs.length === 0) return fn(root)
  const [head, ...rest] = segs
  const child = root.children[head]
  if (!child) throw new FsError('No such file or directory')
  if (child.type !== 'dir') throw new FsError('Not a directory')
  const updated = updateAt(child, rest, fn)
  if (updated === child) return root
  return { ...root, children: { ...root.children, [head]: updated } }
}

/** 在父目录下放入（新建或覆盖）一个节点 */
export function putNode(root: DirNode, parentAbs: string, node: FSNode): DirNode {
  return updateAt(root, splitPath(parentAbs), (dir) => ({
    ...dir,
    mtime: Date.now(),
    children: { ...dir.children, [node.name]: node },
  }))
}

export function removeNode(root: DirNode, abs: string): DirNode {
  const segs = splitPath(abs)
  const name = segs.pop()
  if (!name) throw new FsError('Device or resource busy')
  return updateAt(root, segs, (dir) => {
    if (!dir.children[name]) throw new FsError('No such file or directory')
    const children = { ...dir.children }
    delete children[name]
    return { ...dir, mtime: Date.now(), children }
  })
}

/** 替换某个已存在的节点（用于改内容、改权限、touch） */
export function replaceNode(root: DirNode, abs: string, fn: (n: FSNode) => FSNode): DirNode {
  const segs = splitPath(abs)
  const name = segs.pop()
  if (!name) {
    const r = fn(root)
    if (r.type !== 'dir') throw new FsError('Invalid')
    return r
  }
  return updateAt(root, segs, (dir) => {
    const old = dir.children[name]
    if (!old) throw new FsError('No such file or directory')
    return { ...dir, children: { ...dir.children, [name]: fn(old) } }
  })
}

/** 深拷贝（cp 用）：全部换新 id，界面上表现为「新出现的节点」 */
export function cloneTree(node: FSNode, name = node.name): FSNode {
  const now = Date.now()
  if (node.type === 'file') return { ...node, id: newId(), name, mtime: now }
  const children: Record<string, FSNode> = {}
  for (const c of Object.values(node.children)) children[c.name] = cloneTree(c)
  return { ...node, id: newId(), name, mtime: now, children }
}

/* ---------------- 统计 & diff ---------------- */

export function walk(node: FSNode, abs: string, fn: (n: FSNode, abs: string) => void) {
  fn(node, abs)
  if (node.type === 'dir')
    for (const c of Object.values(node.children)) walk(c, abs === '/' ? '/' + c.name : abs + '/' + c.name, fn)
}

export function indexById(root: DirNode): Map<string, FSNode> {
  const m = new Map<string, FSNode>()
  const rec = (n: FSNode) => {
    m.set(n.id, n)
    if (n.type === 'dir') for (const c of Object.values(n.children)) rec(c)
  }
  rec(root)
  return m
}

export interface FsDiff {
  created: Set<string>
  modified: Set<string>
  removed: number
}

/** 比较两棵树：哪些节点是新的、哪些被改了。利用结构共享，没变的子树直接跳过 */
export function diffTrees(prev: DirNode, next: DirNode): FsDiff {
  const created = new Set<string>()
  const modified = new Set<string>()
  if (prev === next) return { created, modified, removed: 0 }
  const prevIdx = indexById(prev)
  let seen = 0
  const rec = (n: FSNode) => {
    const old = prevIdx.get(n.id)
    if (old === n) {
      seen += countNodes(n)
      return
    }
    if (!old) created.add(n.id)
    else {
      seen++
      if (
        old.name !== n.name ||
        old.mode !== n.mode ||
        (n.type === 'file' && old.type === 'file' && old.content !== n.content) ||
        (n.type === 'file' && old.mtime !== n.mtime)
      )
        modified.add(n.id)
    }
    if (n.type === 'dir') for (const c of Object.values(n.children)) rec(c)
  }
  rec(next)
  return { created, modified, removed: Math.max(0, prevIdx.size - seen) }
}

const countCache = new WeakMap<FSNode, number>()
function countNodes(n: FSNode): number {
  if (n.type === 'file') return 1
  const c = countCache.get(n)
  if (c !== undefined) return c
  let total = 1
  for (const ch of Object.values(n.children)) total += countNodes(ch)
  countCache.set(n, total)
  return total
}

/* ---------------- 权限显示 ---------------- */

export function modeString(n: FSNode): string {
  const t = n.type === 'dir' ? 'd' : '-'
  const special = [n.mode & 0o4000, n.mode & 0o2000, n.mode & 0o1000] // suid sgid sticky
  const ch = ['s', 's', 't']
  let s = ''
  for (let i = 2; i >= 0; i--) {
    const b = (n.mode >> (i * 3)) & 7
    const sp = special[2 - i]
    const x = b & 1 ? (sp ? ch[2 - i] : 'x') : sp ? ch[2 - i].toUpperCase() : '-'
    s += (b & 4 ? 'r' : '-') + (b & 2 ? 'w' : '-') + x
  }
  return t + s
}

const enc = new TextEncoder()
export function sizeOf(n: FSNode): number {
  if (n.type === 'dir') return 4096
  return n.size ?? enc.encode(n.content).length
}
/** 目录（含子孙）的总占用，du 用 */
export function diskUsage(n: FSNode): number {
  if (n.type === 'file') return Math.max(4096, Math.ceil(sizeOf(n) / 4096) * 4096)
  let t = 4096
  for (const c of Object.values(n.children)) t += diskUsage(c)
  return t
}

/* ---------------- 便捷构建（题目用） ---------------- */

export interface FileSpec {
  __file: true
  content: string
  mode?: number
  owner?: string
  /** 修改时间：多少天前（可以是小数，0.5 = 12 小时前） */
  daysAgo?: number
  /** 模拟大小（字节） */
  size?: number
  /** chattr 属性 */
  attrs?: string
}
export type TreeSpec = { [name: string]: string | FileSpec | TreeSpec }

export const file = (content: string, mode?: number, owner?: string, daysAgo?: number): FileSpec => ({ __file: true, content, mode, owner, daysAgo })
/** 指定「几天前修改」的文件 */
export const aged = (content: string, daysAgo: number, mode?: number, owner?: string): FileSpec => ({ __file: true, content, mode, owner, daysAgo })
/** 任意属性的文件 */
export const fileSpec = (content: string, opts: Omit<FileSpec, '__file' | 'content'> = {}): FileSpec => ({ __file: true, content, ...opts })
export const GB = 1024 ** 3
export const MB = 1024 ** 2
/** 默认的「旧」时间：大部分初始文件都是 30 天前的，方便 find -mtime 类题目 */
export const DEFAULT_AGE_DAYS = 30
const ageMs = (days: number) => Date.now() - days * 86400_000
export const exe = (content: string): FileSpec => file(content, 0o755)

export function buildDir(name: string, spec: TreeSpec, owner = USER): DirNode {
  const children: Record<string, FSNode> = {}
  for (const [k, v] of Object.entries(spec)) {
    if (typeof v === 'string') children[k] = { ...mkFile(k, v, 0o644, owner), mtime: ageMs(DEFAULT_AGE_DAYS) }
    else if ((v as FileSpec).__file === true) {
      const f = v as FileSpec
      const node: FileNode = { ...mkFile(k, f.content, f.mode ?? 0o644, f.owner ?? owner), mtime: ageMs(f.daysAgo ?? DEFAULT_AGE_DAYS) }
      if (f.size !== undefined) node.size = f.size
      if (f.attrs) node.attrs = f.attrs
      children[k] = node
    } else children[k] = buildDir(k, v as TreeSpec, owner)
  }
  return { ...mkDir(name, children, 0o755, owner), mtime: ageMs(DEFAULT_AGE_DAYS) }
}

const BASHRC = `# ~/.bashrc
export PS1='\\u@\\h:\\w\\$ '
alias ll='ls -l'
`

/** 构造一台完整的「机器」：/、/home/user、/tmp、/etc …… */
export function buildMachine(home: TreeSpec, extra?: { [absDir: string]: TreeSpec }): DirNode {
  const homeDir = buildDir('user', { '.bashrc': BASHRC, ...home })
  let root = mkDir('', {
    home: mkDir('home', { user: homeDir }, 0o755, 'root'),
    tmp: mkDir('tmp', {}, 0o1777, 'root'),
    root: mkDir('root', {}, 0o700, 'root'),
    opt: mkDir('opt', {}, 0o755, 'root'),
    etc: buildDir('etc', { hostname: HOST + '\n', 'os-release': 'NAME="Dojo Linux"\nVERSION="1.0"\n' }, 'root'),
    var: mkDir('var', { log: mkDir('log', {}, 0o755, 'root') }, 0o755, 'root'),
    usr: mkDir('usr', { bin: mkDir('bin', {}, 0o755, 'root') }, 0o755, 'root'),
  }, 0o755, 'root')
  if (extra) {
    for (const [absDir, spec] of Object.entries(extra)) {
      const built = buildDir(basename(absDir), spec, 'root')
      // 确保父目录存在
      const segs = splitPath(absDir)
      let cur = '/'
      for (const s of segs.slice(0, -1)) {
        const next = cur === '/' ? '/' + s : cur + '/' + s
        if (!getNode(root, next)) root = putNode(root, cur, mkDir(s, {}, 0o755, 'root'))
        cur = next
      }
      const existing = getNode(root, absDir)
      if (existing && existing.type === 'dir') {
        for (const c of Object.values(built.children)) root = putNode(root, absDir, c)
      } else root = putNode(root, dirname(absDir), built)
      // /root 永远只有 root 能进
      if (absDir === '/root' || absDir.startsWith('/root/')) root = replaceNode(root, '/root', (n) => ({ ...n, mode: 0o700 }))
    }
  }
  return root
}
