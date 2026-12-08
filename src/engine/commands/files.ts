import type { CommandDef, Shell, IO } from '../shell'
import {
  FSNode, DirNode, FsError, getNode, sortedChildren, modeString, sizeOf, cloneTree, dirname, basename, mkDir, mkFile, globToRegexSafe,
} from './fsx'
import { getopts, colorName, columns, lsDate, human, C } from './util'

const q = (s: string) => `'${s}'`

/* ================= pwd ================= */
const pwd: CommandDef = {
  name: 'pwd',
  summary: '显示当前所在目录的完整路径（print working directory）',
  usage: 'pwd',
  run(sh, _args, io) {
    io.out(sh.cwd + '\n')
    return 0
  },
}

/* ================= cd ================= */
const cd: CommandDef = {
  name: 'cd',
  summary: '切换目录（change directory）',
  usage: 'cd [目录]\n  cd        回到家目录\n  cd ..     回到上一级\n  cd -      回到上一次所在的目录\n  cd ~/a    ~ 代表家目录',
  run(sh, args, io) {
    if (args.length > 1) {
      io.err('-bash: cd: too many arguments\n')
      return 1
    }
    let target = args[0] ?? sh.env.HOME
    if (target === '-') {
      target = sh.oldpwd
      io.out(target + '\n')
    }
    try {
      sh.chdir(target)
      return 0
    } catch (e) {
      io.err(`-bash: cd: ${args[0]}: ${(e as Error).message}\n`)
      return 1
    }
  },
}

/* ================= ls ================= */
function lsLong(nodes: { n: FSNode; label: string }[], o: Record<string, string | true>, tty: boolean): string {
  const rows = nodes.map(({ n, label }) => ({
    mode: modeString(n),
    links: n.type === 'dir' ? String(2 + Object.values(n.children).filter((c) => c.type === 'dir').length) : '1',
    owner: n.owner,
    group: n.group,
    size: o.h ? human(sizeOf(n)) : String(sizeOf(n)),
    date: lsDate(n.mtime),
    name: colorName(n, label, tty),
  }))
  const w = (k: keyof (typeof rows)[0]) => Math.max(...rows.map((r) => r[k].length))
  const [wl, wo, wg, ws] = [w('links'), w('owner'), w('group'), w('size')]
  return rows
    .map((r) => `${r.mode} ${r.links.padStart(wl)} ${r.owner.padEnd(wo)} ${r.group.padEnd(wg)} ${r.size.padStart(ws)} ${r.date} ${r.name}`)
    .join('\n') + '\n'
}

function listEntries(dir: DirNode, o: Record<string, string | true>): { n: FSNode; label: string }[] {
  let kids = sortedChildren(dir).map((n) => ({ n, label: n.name }))
  if (!o.a && !o.A) kids = kids.filter((k) => !k.n.name.startsWith('.'))
  if (o.a) kids = [{ n: dir, label: '.' }, { n: dir, label: '..' }, ...kids]
  if (o.t) kids.sort((a, b) => b.n.mtime - a.n.mtime)
  if (o.S) kids.sort((a, b) => sizeOf(b.n) - sizeOf(a.n))
  if (o.r) kids.reverse()
  return kids
}

function renderList(items: { n: FSNode; label: string }[], o: Record<string, string | true>, sh: Shell, io: IO, withTotal: boolean): string {
  if (o.l) {
    if (!items.length) return withTotal ? 'total 0\n' : ''
    const total = items.reduce((s, i) => s + (i.n.type === 'dir' ? 4 : Math.max(4, Math.ceil(sizeOf(i.n) / 4096) * 4)), 0)
    return (withTotal ? `total ${total}\n` : '') + lsLong(items, o, io.tty)
  }
  const cells = items.map((i) => {
    const plain = i.label + (o.F ? (i.n.type === 'dir' ? '/' : i.n.mode & 0o111 ? '*' : '') : '')
    return { plain, colored: colorName(i.n, i.label, io.tty) + (o.F ? plain.slice(i.label.length) : '') }
  })
  if (o['1'] || !io.tty) return cells.map((c) => c.colored).join('\n') + (cells.length ? '\n' : '')
  return columns(cells, Number(sh.env.COLUMNS) || 80)
}

const ls: CommandDef = {
  name: 'ls',
  summary: '列出目录内容（list）',
  usage: 'ls [选项] [路径...]\n  -l  详细信息（权限、大小、时间）\n  -a  显示隐藏文件（以 . 开头）\n  -h  配合 -l，大小显示为 K/M\n  -R  递归列出子目录\n  -t  按修改时间排序\n  -r  反向排序\n  -d  只显示目录本身',
  run(sh, args, io) {
    const p = getopts('ls', args, { flags: 'laAhR1dtrSF', long: { all: 'a', 'almost-all': 'A', recursive: 'R', reverse: 'r', 'human-readable': 'h' } }, io)
    if (!p) return 2
    const { o } = p
    const targets = p.rest.length ? p.rest : ['.']
    let code = 0
    const files: { n: FSNode; label: string }[] = []
    const dirs: { n: DirNode; label: string }[] = []
    for (const t of targets) {
      try {
        const n = sh.stat(t)
        if (n.type === 'dir' && !o.d) dirs.push({ n, label: t })
        else files.push({ n, label: t })
      } catch (e) {
        io.err(`ls: cannot access ${q(t)}: ${(e as Error).message}\n`)
        code = 2
      }
    }
    let out = ''
    if (files.length) out += renderList(files, o, sh, io, false)
    const showHeader = targets.length > 1 || !!o.R
    const emitDir = (d: DirNode, label: string, first: boolean) => {
      if (showHeader) out += (first && !files.length ? '' : '\n') + (io.tty ? C.dir + label + C.reset : label) + ':\n'
      const items = listEntries(d, o)
      out += renderList(items, o, sh, io, true)
      if (o.R)
        for (const it of items)
          if (it.n.type === 'dir' && it.label !== '.' && it.label !== '..')
            emitDir(it.n, label === '/' ? '/' + it.label : `${label}/${it.label}`, false)
    }
    dirs.forEach((d, i) => emitDir(d.n, d.label, i === 0))
    io.out(out)
    return code
  },
}

/* ================= mkdir ================= */
const mkdir: CommandDef = {
  name: 'mkdir',
  summary: '创建目录（make directory）',
  usage: 'mkdir [选项] 目录名...\n  -p  连同不存在的父目录一起创建，已存在也不报错\n  -v  显示创建过程',
  run(sh, args, io) {
    const p = getopts('mkdir', args, { flags: 'pv', long: { parents: 'p', verbose: 'v' } }, io)
    if (!p) return 1
    if (!p.rest.length) {
      io.err("mkdir: missing operand\nTry 'mkdir --help' for more information.\n")
      return 1
    }
    let code = 0
    for (const d of p.rest) {
      try {
        if (p.o.p) {
          const abs = sh.abs(d)
          const segs = abs.split('/').filter(Boolean)
          let cur = ''
          for (const s of segs) {
            cur += '/' + s
            const n = getNode(sh.root, cur)
            if (n) {
              if (n.type !== 'dir') throw new FsError('File exists')
              continue
            }
            sh.put(dirname(cur), mkDir(s))
            if (p.o.v) io.out(`mkdir: created directory ${q(cur)}\n`)
          }
        } else {
          sh.mkdir(d)
          if (p.o.v) io.out(`mkdir: created directory ${q(d)}\n`)
        }
      } catch (e) {
        io.err(`mkdir: cannot create directory ${q(d)}: ${(e as Error).message}\n`)
        code = 1
      }
    }
    return code
  },
}

/* ================= touch ================= */
const touch: CommandDef = {
  name: 'touch',
  summary: '创建空文件；文件已存在则更新它的修改时间',
  usage: 'touch 文件名...',
  run(sh, args, io) {
    const p = getopts('touch', args, { flags: 'ac' }, io)
    if (!p) return 1
    if (!p.rest.length) {
      io.err("touch: missing file operand\nTry 'touch --help' for more information.\n")
      return 1
    }
    let code = 0
    for (const f of p.rest) {
      try {
        if (sh.get(f)) sh.update(f, (n) => ({ ...n, mtime: Date.now() }))
        else if (!p.o.c) {
          const abs = sh.abs(f)
          const parent = getNode(sh.root, dirname(abs))
          if (!parent) throw new FsError('No such file or directory')
          if (parent.type !== 'dir') throw new FsError('Not a directory')
          sh.put(dirname(abs), mkFile(basename(abs)))
        }
      } catch (e) {
        io.err(`touch: cannot touch ${q(f)}: ${(e as Error).message}\n`)
        code = 1
      }
    }
    return code
  },
}

/* ================= rm ================= */
const rm: CommandDef = {
  name: 'rm',
  summary: '删除文件或目录（remove）。Linux 没有回收站，删了就没了！',
  usage: 'rm [选项] 文件...\n  -r  递归删除目录及其内容\n  -f  强制删除，不存在也不报错\n  -v  显示删除过程\n  -i  删除前确认（练习环境中自动同意）',
  run(sh, args, io) {
    const p = getopts('rm', args, { flags: 'rRfvid', long: { recursive: 'r', force: 'f', verbose: 'v' } }, io)
    if (!p) return 1
    const { o } = p
    const rec = o.r || o.R
    if (!p.rest.length) {
      if (o.f) return 0
      io.err("rm: missing operand\nTry 'rm --help' for more information.\n")
      return 1
    }
    let code = 0
    for (const f of p.rest) {
      const abs = sh.abs(f)
      const base = f.replace(/\/+$/, '').split('/').pop()
      if (base === '.' || base === '..') {
        io.err(`rm: refusing to remove '.' or '..' directory: skipping ${q(f)}\n`)
        code = 1
        continue
      }
      if (abs === '/') {
        io.err("rm: it is dangerous to operate recursively on '/'\nrm: use --no-preserve-root to override this failsafe\n")
        code = 1
        continue
      }
      const n = getNode(sh.root, abs)
      if (!n) {
        if (!o.f) {
          io.err(`rm: cannot remove ${q(f)}: No such file or directory\n`)
          code = 1
        }
        continue
      }
      if (n.type === 'dir' && !rec) {
        if (o.d && Object.keys(n.children).length === 0) {
          sh.remove(f)
          continue
        }
        io.err(`rm: cannot remove ${q(f)}: Is a directory\n`)
        code = 1
        continue
      }
      sh.remove(f)
      if (o.v) io.out(n.type === 'dir' ? `removed directory ${q(f)}\n` : `removed ${q(f)}\n`)
    }
    return code
  },
}

/* ================= rmdir ================= */
const rmdir: CommandDef = {
  name: 'rmdir',
  summary: '删除空目录（目录里有东西会拒绝删除，比 rm -r 安全）',
  usage: 'rmdir 目录...',
  run(sh, args, io) {
    const p = getopts('rmdir', args, { flags: 'pv' }, io)
    if (!p) return 1
    if (!p.rest.length) {
      io.err("rmdir: missing operand\nTry 'rmdir --help' for more information.\n")
      return 1
    }
    let code = 0
    for (const d of p.rest) {
      const n = sh.get(d)
      let msg = ''
      if (!n) msg = 'No such file or directory'
      else if (n.type !== 'dir') msg = 'Not a directory'
      else if (Object.keys(n.children).length) msg = 'Directory not empty'
      if (msg) {
        io.err(`rmdir: failed to remove ${q(d)}: ${msg}\n`)
        code = 1
      } else sh.remove(d)
    }
    return code
  },
}

/* ================= cp ================= */
const cp: CommandDef = {
  name: 'cp',
  summary: '复制文件或目录（copy）',
  usage: 'cp [选项] 源... 目标\n  -r  递归复制整个目录\n  -v  显示复制过程\n  目标是已存在的目录时，会复制到该目录里面',
  run(sh, args, io) {
    const p = getopts('cp', args, { flags: 'rRavfipn', long: { recursive: 'r', verbose: 'v', force: 'f' } }, io)
    if (!p) return 1
    const { o } = p
    const rec = o.r || o.R || o.a
    if (p.rest.length < 2) {
      io.err(p.rest.length ? `cp: missing destination file operand after ${q(p.rest[0])}\n` : 'cp: missing file operand\n')
      io.err("Try 'cp --help' for more information.\n")
      return 1
    }
    const dest = p.rest[p.rest.length - 1]
    const srcs = p.rest.slice(0, -1)
    const destNode = sh.get(dest)
    if (srcs.length > 1 && (!destNode || destNode.type !== 'dir')) {
      io.err(`cp: target ${q(dest)} is not a directory\n`)
      return 1
    }
    let code = 0
    for (const s of srcs) {
      try {
        const src = sh.stat(s)
        if (src.type === 'dir' && !rec) {
          io.err(`cp: -r not specified; omitting directory ${q(s)}\n`)
          code = 1
          continue
        }
        const srcAbs = sh.abs(s)
        let targetAbs = sh.abs(dest)
        const dn = getNode(sh.root, targetAbs)
        if (dn && dn.type === 'dir') targetAbs = (targetAbs === '/' ? '' : targetAbs) + '/' + src.name
        if (targetAbs === srcAbs) {
          io.err(`cp: ${q(s)} and ${q(dest)} are the same file\n`)
          code = 1
          continue
        }
        if (src.type === 'dir' && (targetAbs + '/').startsWith(srcAbs + '/')) {
          io.err(`cp: cannot copy a directory, ${q(s)}, into itself, ${q(dest)}\n`)
          code = 1
          continue
        }
        const existing = getNode(sh.root, targetAbs)
        if (existing && existing.type === 'file' && src.type === 'dir') {
          io.err(`cp: cannot overwrite non-directory ${q(dest)} with directory ${q(s)}\n`)
          code = 1
          continue
        }
        if (existing && existing.type === 'dir' && src.type === 'file') {
          io.err(`cp: cannot overwrite directory ${q(dest)} with non-directory\n`)
          code = 1
          continue
        }
        const parent = getNode(sh.root, dirname(targetAbs))
        if (!parent) throw new FsError('No such file or directory')
        if (parent.type !== 'dir') throw new FsError('Not a directory')
        if (existing && existing.type === 'file' && src.type === 'file') {
          if (o.n) continue
          sh.update(targetAbs, (n) => ({ ...n, content: src.content, mtime: Date.now() }))
        } else if (existing && existing.type === 'dir' && src.type === 'dir') {
          // 合并：把源目录的内容逐个复制进去
          for (const c of Object.values(src.children)) sh.put(targetAbs, cloneTree(c))
        } else sh.put(dirname(targetAbs), cloneTree(src, basename(targetAbs)))
        if (o.v) io.out(`${q(s)} -> ${q(targetAbs)}\n`)
      } catch (e) {
        io.err(`cp: cannot stat ${q(s)}: ${(e as Error).message}\n`)
        code = 1
      }
    }
    return code
  },
}

/* ================= mv ================= */
const mv: CommandDef = {
  name: 'mv',
  summary: '移动或重命名文件/目录（move）',
  usage: 'mv [选项] 源... 目标\n  目标是已存在的目录 → 移动进去\n  目标不存在         → 重命名\n  -v  显示过程',
  run(sh, args, io) {
    const p = getopts('mv', args, { flags: 'vfin', long: { verbose: 'v', force: 'f' } }, io)
    if (!p) return 1
    if (p.rest.length < 2) {
      io.err(p.rest.length ? `mv: missing destination file operand after ${q(p.rest[0])}\n` : 'mv: missing file operand\n')
      io.err("Try 'mv --help' for more information.\n")
      return 1
    }
    const dest = p.rest[p.rest.length - 1]
    const srcs = p.rest.slice(0, -1)
    const destNode = sh.get(dest)
    if (srcs.length > 1 && (!destNode || destNode.type !== 'dir')) {
      io.err(`mv: target ${q(dest)} is not a directory\n`)
      return 1
    }
    let code = 0
    for (const s of srcs) {
      const src = sh.get(s)
      if (!src) {
        io.err(`mv: cannot stat ${q(s)}: No such file or directory\n`)
        code = 1
        continue
      }
      const srcAbs = sh.abs(s)
      let targetAbs = sh.abs(dest)
      const dn = getNode(sh.root, targetAbs)
      if (dn && dn.type === 'dir') targetAbs = (targetAbs === '/' ? '' : targetAbs) + '/' + src.name
      if (targetAbs === srcAbs) {
        io.err(`mv: ${q(s)} and ${q(dest)} are the same file\n`)
        code = 1
        continue
      }
      if (src.type === 'dir' && (targetAbs + '/').startsWith(srcAbs + '/')) {
        io.err(`mv: cannot move ${q(s)} to a subdirectory of itself, ${q(targetAbs)}\n`)
        code = 1
        continue
      }
      const existing = getNode(sh.root, targetAbs)
      if (existing) {
        if (existing.type === 'dir' && src.type === 'file') {
          io.err(`mv: cannot overwrite directory ${q(targetAbs)} with non-directory\n`)
          code = 1
          continue
        }
        if (existing.type === 'file' && src.type === 'dir') {
          io.err(`mv: cannot overwrite non-directory ${q(targetAbs)} with directory ${q(s)}\n`)
          code = 1
          continue
        }
        if (existing.type === 'dir' && Object.keys((existing as DirNode).children).length) {
          io.err(`mv: cannot move ${q(s)} to ${q(targetAbs)}: Directory not empty\n`)
          code = 1
          continue
        }
        if (p.o.n) continue
      }
      const parent = getNode(sh.root, dirname(targetAbs))
      if (!parent || parent.type !== 'dir') {
        io.err(`mv: cannot move ${q(s)} to ${q(dest)}: ${parent ? 'Not a directory' : 'No such file or directory'}\n`)
        code = 1
        continue
      }
      sh.remove(srcAbs)
      if (existing) sh.remove(targetAbs)
      // 保留原 id：界面上会表现为「同一个节点滑到新位置」
      sh.put(dirname(targetAbs), { ...src, name: basename(targetAbs) })
      if (p.o.v) io.out(`renamed ${q(s)} -> ${q(dest)}\n`)
    }
    return code
  },
}

/* ================= tree ================= */
const tree: CommandDef = {
  name: 'tree',
  summary: '以树状图显示目录结构',
  usage: 'tree [选项] [目录]\n  -a    显示隐藏文件\n  -d    只显示目录\n  -L n  最多显示 n 层',
  run(sh, args, io) {
    const p = getopts('tree', args, { flags: 'adf', values: 'L' }, io)
    if (!p) return 1
    const target = p.rest[0] ?? '.'
    const max = p.o.L ? Number(p.o.L) : Infinity
    let n: FSNode
    try {
      n = sh.stat(target)
    } catch (e) {
      io.err(`${target} [error opening dir]\n`)
      void e
      return 2
    }
    let dirs = 0
    let files = 0
    let out = (n.type === 'dir' ? colorName(n, target, io.tty) : target) + '\n'
    const rec = (d: DirNode, prefix: string, depth: number) => {
      if (depth > max) return
      let kids = sortedChildren(d)
      if (!p.o.a) kids = kids.filter((k) => !k.name.startsWith('.'))
      if (p.o.d) kids = kids.filter((k) => k.type === 'dir')
      kids.forEach((k, i) => {
        const last = i === kids.length - 1
        out += `${io.tty ? C.dim : ''}${prefix}${last ? '└── ' : '├── '}${io.tty ? C.reset : ''}${colorName(k, k.name, io.tty)}\n`
        if (k.type === 'dir') {
          dirs++
          rec(k, prefix + (last ? '    ' : '│   '), depth + 1)
        } else files++
      })
    }
    if (n.type === 'dir') rec(n, '', 1)
    out += `\n${dirs} director${dirs === 1 ? 'y' : 'ies'}${p.o.d ? '' : `, ${files} file${files === 1 ? '' : 's'}`}\n`
    io.out(out)
    return 0
  },
}

/* ================= chmod ================= */
function applyMode(mode: number, spec: string, isDir: boolean): number | null {
  if (/^[0-7]{3,4}$/.test(spec)) return parseInt(spec, 8) & 0o7777
  for (const part of spec.split(',')) {
    const m = /^([ugoa]*)([+\-=])([rwxXst]*)$/.exec(part)
    if (!m) return null
    const who = m[1] || 'a'
    let bits = 0
    let special = 0
    for (const ch of m[3]) {
      if (ch === 's') special |= (who.includes('u') || who === 'a' ? 0o4000 : 0) | (who.includes('g') || who === 'a' ? 0o2000 : 0)
      else if (ch === 't') special |= 0o1000
      else bits |= ch === 'r' ? 4 : ch === 'w' ? 2 : ch === 'x' || (ch === 'X' && (isDir || mode & 0o111)) ? 1 : 0
    }
    if (m[2] === '+') mode |= special
    else if (m[2] === '-') mode &= ~special
    let mask = 0
    let val = 0
    for (const w of who === 'a' ? 'ugo' : who) {
      const shift = w === 'u' ? 6 : w === 'g' ? 3 : 0
      mask |= 7 << shift
      val |= bits << shift
    }
    if (m[2] === '+') mode |= val
    else if (m[2] === '-') mode &= ~val
    else mode = (mode & ~mask) | val
  }
  return mode & 0o7777
}

const chmod: CommandDef = {
  name: 'chmod',
  summary: '修改文件权限（change mode）',
  usage: 'chmod [选项] 权限 文件...\n  数字写法：chmod 755 file   (r=4 w=2 x=1，依次是 所有者/组/其他人)\n  符号写法：chmod u+x file   (u 所有者 g 组 o 其他人 a 全部；+ 加 - 减 = 设为)\n  -R  递归修改目录下所有文件',
  run(sh, args, io) {
    // 允许 chmod -x file 这种写法：手动区分
    const rec = args.includes('-R')
    const rest = args.filter((a) => a !== '-R' && a !== '-v')
    if (rest.length < 2) {
      io.err(rest.length ? `chmod: missing operand after ${q(rest[0])}\n` : 'chmod: missing operand\n')
      io.err("Try 'chmod --help' for more information.\n")
      return 1
    }
    const [spec, ...targets] = rest
    let code = 0
    const apply = (path: string) => {
      const n = sh.get(path)
      if (!n) {
        io.err(`chmod: cannot access ${q(path)}: No such file or directory\n`)
        code = 1
        return
      }
      const nm = applyMode(n.mode, spec, n.type === 'dir')
      if (nm === null) {
        io.err(`chmod: invalid mode: ${q(spec)}\nTry 'chmod --help' for more information.\n`)
        code = 1
        return
      }
      sh.update(path, (x) => ({ ...x, mode: nm }), { meta: true })
      if (rec && n.type === 'dir') for (const c of Object.keys(n.children)) apply(sh.abs(path) + '/' + c)
    }
    for (const t of targets) apply(t)
    return code
  },
}

/* ================= find ================= */
const find: CommandDef = {
  name: 'find',
  summary: '按条件查找文件（名字、类型、深度……）',
  usage:
    'find [路径...] [条件] [动作]\n  -name "*.txt"   按名字匹配（支持通配符，记得加引号）\n  -iname          同上但忽略大小写\n  -type f|d       只找文件 / 只找目录\n  -maxdepth n     最多往下找 n 层\n  -size +100M     大于 100M\n  -mtime -1       最近 1 天内修改过\n  -perm -4000     带 SUID 权限\n  -user root      属于某用户\n  ! -name x       取反\n  -exec cmd {} \\;  对每个结果执行命令\n  -delete         删除找到的文件',
  run(sh, args, io) {
    const paths: string[] = []
    let i = 0
    while (i < args.length && !args[i].startsWith('-')) paths.push(args[i++])
    if (!paths.length) paths.push('.')
    const tests: ((n: FSNode, depth: number, label: string) => boolean)[] = []
    const actions: { kind: 'exec' | 'delete'; argv?: string[] }[] = []
    let maxdepth = Infinity
    let mindepth = 0
    let negateNext = false
    const push = (t: (n: FSNode, depth: number, label: string) => boolean) => {
      const neg = negateNext
      negateNext = false
      tests.push(neg ? (n, d, l) => !t(n, d, l) : t)
    }
    const DAY = 86400_000
    for (; i < args.length; i++) {
      const a = args[i]
      const v = args[i + 1]
      const need = () => {
        if (v === undefined) {
          io.err(`find: missing argument to \`${a}'\n`)
          throw new Error('stop')
        }
        i++
        return v
      }
      try {
        if (a === '!' || a === '-not') negateNext = true
        else if (a === '-name' || a === '-iname') {
          const re = globToRegexSafe(need(), a === '-iname')
          push((n) => re.test(n.name))
        } else if (a === '-path') {
          const re = new RegExp(globToRegexSafe(need()).source.replace(/\[\^\/\]\*/g, '.*'))
          push((_n, _d, l) => re.test(l))
        } else if (a === '-type') {
          const t = need()
          if (t !== 'f' && t !== 'd') {
            io.err(`find: Unknown argument to -type: ${t}\n`)
            return 1
          }
          push((n) => (t === 'f' ? n.type === 'file' : n.type === 'dir'))
        } else if (a === '-maxdepth') maxdepth = Number(need())
        else if (a === '-mindepth') mindepth = Number(need())
        else if (a === '-empty') push((n) => (n.type === 'dir' ? Object.keys(n.children).length === 0 : sizeOf(n) === 0))
        else if (a === '-user') {
          const u = need()
          push((n) => n.owner === u)
        } else if (a === '-perm') {
          const spec = need()
          const m = /^([-/]?)([0-7]+)$/.exec(spec)
          if (!m) {
            io.err(`find: invalid mode '${spec}'\n`)
            return 1
          }
          const bits = parseInt(m[2], 8)
          push((n) => (m[1] === '-' ? (n.mode & bits) === bits : m[1] === '/' ? (n.mode & bits) !== 0 : (n.mode & 0o7777) === bits))
        } else if (a === '-mtime' || a === '-mmin') {
          const spec = need()
          const m = /^([+-]?)(\d+)$/.exec(spec)
          if (!m) {
            io.err(`find: invalid argument \`${spec}' to \`${a}'\n`)
            return 1
          }
          const unit = a === '-mtime' ? DAY : 60_000
          const k = Number(m[2])
          push((n) => {
            const age = Math.floor((Date.now() - n.mtime) / unit)
            return m[1] === '-' ? age < k : m[1] === '+' ? age > k : age === k
          })
        } else if (a === '-newer') {
          const ref = sh.get(need())
          if (!ref) {
            io.err(`find: '${v}': No such file or directory\n`)
            return 1
          }
          push((n) => n.mtime > ref.mtime)
        } else if (a === '-size') {
          const m = /^([+-]?)(\d+)([ckMG]?)$/.exec(need())
          if (!m) {
            io.err(`find: invalid -size argument\n`)
            return 1
          }
          const unit = m[3] === 'k' ? 1024 : m[3] === 'M' ? 1024 ** 2 : m[3] === 'G' ? 1024 ** 3 : m[3] === 'c' ? 1 : 512
          const lim = Number(m[2]) * unit
          push((n) => {
            if (n.type === 'dir') return false
            const s = sizeOf(n)
            return m[1] === '+' ? s > lim : m[1] === '-' ? s < lim : Math.ceil(s / unit) === Number(m[2])
          })
        } else if (a === '-exec' || a === '-ok') {
          const argv: string[] = []
          i++
          while (i < args.length && args[i] !== ';' && args[i] !== '+') argv.push(args[i++])
          if (i >= args.length) {
            io.err("find: missing argument to `-exec'\n")
            return 1
          }
          actions.push({ kind: 'exec', argv })
        } else if (a === '-delete') actions.push({ kind: 'delete' })
        else if (a === '-print' || a === '-o' || a === '-a') continue
        else {
          io.err(`find: unknown predicate \`${a}'\n`)
          return 1
        }
      } catch {
        return 1
      }
    }
    let out = ''
    let code = 0
    for (const root of paths) {
      const n = sh.get(root)
      if (!n) {
        io.err(`find: ‘${root}’: No such file or directory\n`)
        code = 1
        continue
      }
      const hits: string[] = []
      let denied = false
      const rec = (node: FSNode, label: string, depth: number) => {
        if (depth >= mindepth && tests.every((t) => t(node, depth, label))) hits.push(label)
        if (node.type === 'dir' && depth < maxdepth) {
          if (!sh.canRead(node) && depth > 0) {
            io.err(`find: '${label}': Permission denied\n`)
            denied = true
            return
          }
          for (const c of sortedChildren(node)) rec(c, label.endsWith('/') ? label + c.name : `${label}/${c.name}`, depth + 1)
        }
      }
      rec(n, root, 0)
      if (denied) code = 1
      if (!actions.length) out += hits.map((h) => h + '\n').join('')
      else {
        // -delete 需要从深到浅删除
        const ordered = actions.some((x) => x.kind === 'delete') ? [...hits].reverse() : hits
        for (const h of ordered)
          for (const act of actions) {
            if (act.kind === 'delete') {
              try {
                const node = sh.get(h)
                if (node?.type === 'dir' && Object.keys(node.children).length) throw new Error('Directory not empty')
                sh.remove(h)
              } catch (e) {
                io.err(`find: cannot delete '${h}': ${(e as Error).message}\n`)
                code = 1
              }
            } else {
              const argv = act.argv!.map((x) => x.split('{}').join(h))
              const c = sh.invoke(argv, { ...io, stdin: null })
              if (c !== 0) code = 1
            }
          }
      }
    }
    io.out(out)
    return code
  },
}

/* ================= basename / dirname ================= */
const basenameCmd: CommandDef = {
  name: 'basename',
  summary: '取路径中的文件名部分',
  usage: 'basename 路径 [后缀]',
  run(_sh, args, io) {
    if (!args.length) {
      io.err('basename: missing operand\n')
      return 1
    }
    let b = args[0].replace(/\/+$/, '').split('/').pop() || '/'
    if (args[1] && b.endsWith(args[1]) && b !== args[1]) b = b.slice(0, -args[1].length)
    io.out(b + '\n')
    return 0
  },
}
const dirnameCmd: CommandDef = {
  name: 'dirname',
  summary: '取路径中的目录部分',
  usage: 'dirname 路径',
  run(_sh, args, io) {
    if (!args.length) {
      io.err('dirname: missing operand\n')
      return 1
    }
    const s = args[0].replace(/\/+$/, '')
    const idx = s.lastIndexOf('/')
    io.out((idx < 0 ? '.' : idx === 0 ? '/' : s.slice(0, idx)) + '\n')
    return 0
  },
}

export const fileCommands = [pwd, cd, ls, mkdir, touch, rm, rmdir, cp, mv, tree, chmod, find, basenameCmd, dirnameCmd]
