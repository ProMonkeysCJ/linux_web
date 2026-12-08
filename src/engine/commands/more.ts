import type { CommandDef, Shell } from '../shell'
import { FSNode, DirNode, getNode, modeString, sizeOf, dirname, basename, mkDir, mkFile, sortedChildren, USER } from '../fs'
import { splitLines, joinLines, C } from './util'
import { sha256, md5, b64decode, b64encode } from '../../lib/hash'

const q = (s: string) => `'${s}'`

/* ================= xargs ================= */
const xargs: CommandDef = {
  name: 'xargs',
  summary: '把标准输入转换成命令参数（常配合 find / grep 批量处理）',
  usage: 'xargs [选项] 命令\n  find . -name "*.log" | xargs rm\n  cat ips.txt | xargs -I {} echo "block {}"\n  -n 1 每次只传一个参数 · -I {} 用 {} 占位',
  run(sh, args, io) {
    let i = 0
    let n = Infinity
    let repl: string | null = null
    for (; i < args.length; i++) {
      if (args[i] === '-n') n = Number(args[++i])
      else if (args[i] === '-I') repl = args[++i]
      else if (args[i] === '-0' || args[i] === '-r') continue
      else break
    }
    const cmd = args.slice(i)
    if (!cmd.length) cmd.push('echo')
    const input = io.stdin ?? ''
    const items = repl ? splitLines(input) : input.split(/\s+/).filter(Boolean)
    if (!items.length) return 0
    let code = 0
    const batches: string[][] = []
    if (repl) for (const it of items) batches.push(cmd.map((a) => a.split(repl!).join(it)))
    else for (let k = 0; k < items.length; k += n === Infinity ? items.length : n) batches.push([...cmd, ...items.slice(k, k + (n === Infinity ? items.length : n))])
    for (const argv of batches) {
      const c = sh.invoke(argv, { ...io, stdin: null })
      if (c !== 0) code = 123
    }
    return code
  },
}

/* ================= tee ================= */
const tee: CommandDef = {
  name: 'tee',
  summary: '把输入同时输出到屏幕和文件（常用 sudo tee 写入系统文件）',
  usage: 'tee [-a] 文件...\n  echo "1.2.3.4 evil" | sudo tee -a /etc/hosts\n  -a 追加而不是覆盖',
  run(sh, args, io) {
    const append = args.includes('-a')
    const files = args.filter((a) => !a.startsWith('-'))
    const input = io.stdin ?? ''
    let code = 0
    for (const f of files) {
      try {
        sh.writeFile(f, input, append)
      } catch (e) {
        io.err(`tee: ${f}: ${(e as Error).message}\n`)
        code = 1
      }
    }
    io.out(input)
    return code
  },
}

/* ================= 哈希 / base64 ================= */
function hashCmd(name: 'sha256sum' | 'md5sum', fn: (s: string) => string): CommandDef {
  return {
    name,
    summary: `计算文件的 ${name === 'sha256sum' ? 'SHA-256' : 'MD5'} 校验值（检查文件是否被篡改）`,
    usage: `${name} 文件...\n  ${name} -c 校验文件   按清单逐个核对`,
    run(sh, args, io) {
      const check = args.includes('-c') || args.includes('--check')
      const files = args.filter((a) => !a.startsWith('-'))
      let code = 0
      if (check) {
        let failed = 0
        for (const f of files) {
          let list: string
          try {
            list = sh.readFile(f)
          } catch (e) {
            io.err(`${name}: ${f}: ${(e as Error).message}\n`)
            return 1
          }
          for (const line of splitLines(list)) {
            const m = /^([0-9a-f]+)\s+\*?(.+)$/.exec(line.trim())
            if (!m) continue
            try {
              const ok = fn(sh.readFile(m[2])) === m[1]
              io.out(`${m[2]}: ${ok ? (io.tty ? C.green + 'OK' + C.reset : 'OK') : io.tty ? C.match + 'FAILED' + C.reset : 'FAILED'}\n`)
              if (!ok) failed++
            } catch {
              io.out(`${m[2]}: FAILED open or read\n`)
              failed++
            }
          }
        }
        if (failed) {
          io.err(`${name}: WARNING: ${failed} computed checksum${failed > 1 ? 's' : ''} did NOT match\n`)
          code = 1
        }
        return code
      }
      if (!files.length) {
        io.out(`${fn(io.stdin ?? '')}  -\n`)
        return 0
      }
      for (const f of files) {
        try {
          io.out(`${fn(sh.readFile(f))}  ${f}\n`)
        } catch (e) {
          io.err(`${name}: ${f}: ${(e as Error).message}\n`)
          code = 1
        }
      }
      return code
    },
  }
}

const base64: CommandDef = {
  name: 'base64',
  summary: 'Base64 编码 / 解码（-d 解码，常用来还原可疑脚本里藏的内容）',
  usage: 'base64 [-d] [文件]\n  echo aGVsbG8= | base64 -d',
  run(sh, args, io) {
    const decode = args.includes('-d') || args.includes('--decode')
    const f = args.find((a) => !a.startsWith('-'))
    let input: string
    try {
      input = f ? sh.readFile(f) : io.stdin ?? ''
    } catch (e) {
      io.err(`base64: ${f}: ${(e as Error).message}\n`)
      return 1
    }
    try {
      if (decode) io.out(b64decode(input.trim()))
      else io.out((b64encode(input).match(/.{1,76}/g) ?? ['']).join('\n') + '\n')
      return 0
    } catch {
      io.err('base64: invalid input\n')
      return 1
    }
  },
}

/* ================= stat / file / strings ================= */
const stat: CommandDef = {
  name: 'stat',
  summary: '查看文件的详细元数据（权限、所有者、修改时间）',
  usage: 'stat 文件',
  run(sh, args, io) {
    let code = 0
    for (const f of args.filter((a) => !a.startsWith('-'))) {
      const n = sh.get(f)
      if (!n) {
        io.err(`stat: cannot statx ${q(f)}: No such file or directory\n`)
        code = 1
        continue
      }
      const d = new Date(n.mtime)
      const p2 = (x: number) => String(x).padStart(2, '0')
      const ts = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}.000000000 +0800`
      const uid = n.owner === 'root' ? 0 : n.owner === USER ? 1000 : 1001
      io.out(
        `  File: ${f}\n  Size: ${String(sizeOf(n)).padEnd(15)} Blocks: ${String(Math.ceil(sizeOf(n) / 512)).padEnd(10)} IO Block: 4096   ${n.type === 'dir' ? 'directory' : sizeOf(n) ? 'regular file' : 'regular empty file'}\nAccess: (${(n.mode & 0o7777).toString(8).padStart(4, '0')}/${modeString(n)})  Uid: (${String(uid).padStart(5)}/${n.owner.padStart(8)})   Gid: (${String(uid).padStart(5)}/${n.group.padStart(8)})\nModify: ${ts}\nChange: ${ts}\n`,
      )
    }
    return code
  },
}

function detectType(n: FSNode): string {
  if (n.type === 'dir') return 'directory'
  const c = n.content
  if (!c && !n.size) return 'empty'
  if (c.startsWith('\x7fELF') || c.startsWith('ELF')) return 'ELF 64-bit LSB executable, x86-64, dynamically linked, stripped'
  if (c.startsWith('\x89PNG') || c.startsWith('PNG')) return 'PNG image data, 800 x 600, 8-bit/color RGBA'
  if (c.startsWith('JPG') || c.startsWith('\xff\xd8')) return 'JPEG image data, JFIF standard 1.01'
  if (c.startsWith('%PDF')) return 'PDF document, version 1.4'
  if (c.startsWith('DOJOTAR')) return 'gzip compressed data'
  if (c.startsWith('MZ')) return 'PE32 executable (GUI) Intel 80386, for MS Windows'
  if (/^#!.*\b(bash|sh)\b/.test(c)) return `Bourne-Again shell script, ASCII text executable`
  if (/^#!.*python/.test(c)) return 'Python script, ASCII text executable'
  if (/^<\?php/.test(c)) return 'PHP script, ASCII text'
  // eslint-disable-next-line no-control-regex
  return /[^\x00-\x7f]/.test(c) ? 'UTF-8 Unicode text' : 'ASCII text'
}

const fileCmd: CommandDef = {
  name: 'file',
  summary: '识别文件类型（不看扩展名，看内容）',
  usage: 'file 文件...',
  run(sh, args, io) {
    let code = 0
    for (const f of args.filter((a) => !a.startsWith('-'))) {
      const n = sh.get(f)
      if (!n) {
        io.out(`${f}: cannot open \`${f}' (No such file or directory)\n`)
        code = 1
      } else io.out(`${f}: ${detectType(n)}\n`)
    }
    return code
  },
}

const strings: CommandDef = {
  name: 'strings',
  summary: '从二进制文件中提取可读字符串（分析可疑程序常用）',
  usage: 'strings 文件',
  run(sh, args, io) {
    const f = args.find((a) => !a.startsWith('-'))
    if (!f) {
      io.err('Usage: strings [option(s)] [file(s)]\n')
      return 1
    }
    try {
      const c = sh.readFile(f)
      // eslint-disable-next-line no-control-regex
      io.out(joinLines(c.split(/[\x00-\x08\x0e-\x1f\x7f-\x9f]+|\n/).map((s) => s.trim()).filter((s) => s.length >= 4)))
      return 0
    } catch (e) {
      io.err(`strings: '${f}': ${(e as Error).message}\n`)
      return 1
    }
  },
}

/* ================= tar ================= */
interface TarEntry {
  path: string
  type: 'dir' | 'file'
  content?: string
  mode: number
  size?: number
}
const TAR_MAGIC = 'DOJOTAR1\n'

const tar: CommandDef = {
  name: 'tar',
  summary: '打包 / 解包归档文件（备份必备）',
  usage: 'tar [选项] ...\n  tar -czvf backup.tar.gz dir/    打包并压缩\n  tar -tzvf backup.tar.gz         查看包内容\n  tar -xzvf backup.tar.gz [-C 目录]   解包\n  c 创建 · x 解压 · t 列出 · z gzip · v 显示过程 · f 指定文件名',
  run(sh, args, io) {
    let flags = ''
    const rest: string[] = []
    let archive: string | null = null
    let dest = '.'
    for (let i = 0; i < args.length; i++) {
      const a = args[i]
      if (a === '-C') dest = args[++i] ?? '.'
      else if (i === 0 && /^-?[cxtzvfjJ]+$/.test(a)) flags += a.replace('-', '')
      else if (a.startsWith('-') && !a.startsWith('--')) flags += a.slice(1)
      else rest.push(a)
      if ((flags.endsWith('f') || /^-?[cxtzvj]*f$/.test(a)) && archive === null && /f/.test(a.replace('-', ''))) {
        // f 的参数是紧跟的下一个非选项参数
        const next = args[i + 1]
        if (next !== undefined && !next.startsWith('-')) {
          archive = next
          i++
        }
      }
    }
    const mode = flags.includes('c') ? 'c' : flags.includes('x') ? 'x' : flags.includes('t') ? 't' : null
    const verbose = flags.includes('v')
    if (!mode) {
      io.err("tar: You must specify one of the '-Acdtrux', '--delete' or '--test-label' options\nTry 'tar --help' for more information.\n")
      return 2
    }
    if (!archive) {
      io.err('tar: 练习环境需要用 f 指定归档文件，例如 tar -czf a.tar.gz dir\n')
      return 2
    }
    if (mode === 'c') {
      if (!rest.length) {
        io.err('tar: Cowardly refusing to create an empty archive\n')
        return 2
      }
      const entries: TarEntry[] = []
      for (const r of rest) {
        const n = sh.get(r)
        if (!n) {
          io.err(`tar: ${r}: Cannot stat: No such file or directory\n`)
          continue
        }
        const rec = (node: FSNode, path: string) => {
          if (verbose) io.out(path + (node.type === 'dir' ? '/' : '') + '\n')
          if (node.type === 'dir') {
            entries.push({ path, type: 'dir', mode: node.mode })
            for (const c of sortedChildren(node)) rec(c, `${path}/${c.name}`)
          } else entries.push({ path, type: 'file', content: node.content, mode: node.mode, size: node.size })
        }
        rec(n, r.replace(/\/+$/, '').replace(/^\//, ''))
      }
      sh.writeFile(archive, TAR_MAGIC + JSON.stringify(entries))
      return 0
    }
    let data: string
    try {
      data = sh.readFile(archive)
    } catch (e) {
      io.err(`tar: ${archive}: Cannot open: ${(e as Error).message}\n`)
      return 2
    }
    if (!data.startsWith(TAR_MAGIC)) {
      io.err('tar: This does not look like a tar archive\n')
      return 2
    }
    const entries = JSON.parse(data.slice(TAR_MAGIC.length)) as TarEntry[]
    if (mode === 't') {
      io.out(entries.map((e) => (verbose ? `${e.type === 'dir' ? 'd' : '-'}rw-r--r-- user/user ${String(e.size ?? e.content?.length ?? 0).padStart(8)} ${e.path}` : e.path + (e.type === 'dir' ? '/' : ''))).join('\n') + '\n')
      return 0
    }
    const base = sh.abs(dest)
    for (const e of entries) {
      const abs = base === '/' ? '/' + e.path : `${base}/${e.path}`
      if (verbose) io.out(e.path + (e.type === 'dir' ? '/' : '') + '\n')
      if (e.type === 'dir') {
        if (!getNode(sh.root, abs)) sh.put(dirname(abs), mkDir(basename(abs), {}, e.mode))
      } else {
        const existing = getNode(sh.root, abs)
        if (existing && existing.type === 'file') sh.writeFile(abs, e.content ?? '')
        else {
          const f = mkFile(basename(abs), e.content ?? '', e.mode)
          if (e.size !== undefined) f.size = e.size
          sh.put(dirname(abs), f)
        }
      }
    }
    return 0
  },
}

/* ================= crontab ================= */
const CRON_DIR = '/var/spool/cron/crontabs'
const crontab: CommandDef = {
  name: 'crontab',
  summary: '查看 / 管理定时任务',
  usage: 'crontab -l [-u 用户]   查看定时任务\n  crontab -r            删除当前用户的全部定时任务\n  crontab -e            编辑（会打开 vim）\n  格式：分 时 日 月 周 命令，如 0 2 * * * /backup.sh = 每天 2 点',
  run(sh, args, io) {
    const ui = args.indexOf('-u')
    const user = ui >= 0 ? args[ui + 1] : USER
    if (user !== USER && !sh.sudo) {
      io.err('must be privileged to use -u\n')
      return 1
    }
    const path = `${CRON_DIR}/${user}`
    const node = getNode(sh.root, path)
    if (args.includes('-l')) {
      if (!node || node.type !== 'file') {
        io.err(`no crontab for ${user}\n`)
        return 1
      }
      io.out(node.content)
      return 0
    }
    if (args.includes('-r')) {
      if (!node) {
        io.err(`no crontab for ${user}\n`)
        return 1
      }
      const was = sh.sudo
      sh.sudo = true // crontab 是 setuid 程序，可以操作自己的文件
      try {
        sh.remove(path)
      } finally {
        sh.sudo = was
      }
      return 0
    }
    if (args.includes('-e')) {
      if (!getNode(sh.root, CRON_DIR)) {
        io.err('crontab: 练习环境中这台机器没有 cron 目录\n')
        return 1
      }
      sh.vimRequest = { path, content: node && node.type === 'file' ? node.content : '# m h  dom mon dow   command\n' }
      return 0
    }
    io.err('usage: crontab [-u user] { -l | -r | -e }\n')
    return 1
  },
}

/* ================= 用户管理 ================= */
function editLines(sh: Shell, path: string, fn: (lines: string[]) => string[]) {
  const n = getNode(sh.root, path)
  if (!n || n.type !== 'file') return false
  const before = splitLines(n.content)
  const after = fn(before)
  if (after.join('\n') !== before.join('\n')) {
    const was = sh.sudo
    sh.sudo = true
    try {
      sh.writeFile(path, joinLines(after))
    } finally {
      sh.sudo = was
    }
  }
  return true
}

const userdel: CommandDef = {
  name: 'userdel',
  summary: '删除用户（-r 连同家目录一起删除）',
  usage: 'sudo userdel [-r] 用户名',
  run(sh, args, io) {
    const rmHome = args.includes('-r')
    const name = args.filter((a) => !a.startsWith('-')).pop()
    if (!name) {
      io.err('Usage: userdel [options] LOGIN\n')
      return 2
    }
    if (!sh.sudo) {
      io.err(`userdel: Permission denied.\nuserdel: cannot lock /etc/passwd; try again later.\n`)
      return 1
    }
    const passwd = getNode(sh.root, '/etc/passwd')
    if (!passwd || passwd.type !== 'file' || !splitLines(passwd.content).some((l) => l.startsWith(name + ':'))) {
      io.err(`userdel: user '${name}' does not exist\n`)
      return 6
    }
    if (name === 'root' || name === USER) {
      io.err(`userdel: user ${name} is currently used by process 1\n`)
      return 8
    }
    const homeLine = splitLines(passwd.content).find((l) => l.startsWith(name + ':'))!
    const home = homeLine.split(':')[5]
    for (const f of ['/etc/passwd', '/etc/shadow', '/etc/group']) editLines(sh, f, (ls) => ls.filter((l) => !l.startsWith(name + ':')))
    if (rmHome && home && getNode(sh.root, home)) sh.remove(home)
    sh.sys.procs = sh.sys.procs.filter((p) => p.user !== name)
    return 0
  },
}

function lockCmd(name: 'passwd' | 'usermod'): CommandDef {
  return {
    name,
    summary: name === 'passwd' ? '修改密码；-l 锁定账户，-u 解锁' : '修改用户属性；-L 锁定账户，-U 解锁',
    usage: name === 'passwd' ? 'sudo passwd -l 用户名   锁定\nsudo passwd -u 用户名   解锁' : 'sudo usermod -L 用户名   锁定\nsudo usermod -s /usr/sbin/nologin 用户名   禁止登录',
    run(sh, args, io) {
      const user = args.filter((a) => !a.startsWith('-')).pop()
      const lock = args.includes(name === 'passwd' ? '-l' : '-L')
      const unlock = args.includes(name === 'passwd' ? '-u' : '-U')
      const si = args.indexOf('-s')
      if (!lock && !unlock && si < 0) {
        io.err(`${C.muted}（练习环境支持：${name === 'passwd' ? 'passwd -l / -u' : 'usermod -L / -U / -s'}）${C.reset}\n`)
        return 1
      }
      if (!sh.sudo) {
        io.err(`${name}: Permission denied.\n`)
        return 1
      }
      if (!user || !editLines(sh, '/etc/shadow', (ls) => ls)) {
        io.err(`${name}: user '${user}' does not exist\n`)
        return 1
      }
      let found = false
      if (lock || unlock)
        editLines(sh, '/etc/shadow', (ls) =>
          ls.map((l) => {
            if (!l.startsWith(user + ':')) return l
            found = true
            const parts = l.split(':')
            parts[1] = lock ? (parts[1].startsWith('!') ? parts[1] : '!' + parts[1]) : parts[1].replace(/^!+/, '')
            return parts.join(':')
          }),
        )
      if (si >= 0)
        editLines(sh, '/etc/passwd', (ls) =>
          ls.map((l) => {
            if (!l.startsWith(user + ':')) return l
            found = true
            const parts = l.split(':')
            parts[6] = args[si + 1]
            return parts.join(':')
          }),
        )
      if (!found) {
        io.err(`${name}: user '${user}' does not exist\n`)
        return 1
      }
      if (name === 'passwd') io.out(`passwd: password ${lock ? 'expiry information changed' : 'changed'}.\n`)
      return 0
    },
  }
}

const chown: CommandDef = {
  name: 'chown',
  summary: '修改文件所有者（需要 sudo）',
  usage: 'sudo chown [-R] 用户[:组] 文件...',
  run(sh, args, io) {
    const rec = args.includes('-R')
    const rest = args.filter((a) => !a.startsWith('-'))
    if (rest.length < 2) {
      io.err("chown: missing operand\nTry 'chown --help' for more information.\n")
      return 1
    }
    const [spec, ...files] = rest
    const [owner, group] = spec.split(':')
    let code = 0
    const apply = (p: string) => {
      const n = sh.get(p)
      if (!n) {
        io.err(`chown: cannot access ${q(p)}: No such file or directory\n`)
        code = 1
        return
      }
      if (!sh.sudo) {
        io.err(`chown: changing ownership of ${q(p)}: Operation not permitted\n`)
        code = 1
        return
      }
      sh.update(p, (x) => ({ ...x, owner: owner || x.owner, group: group ?? (owner || x.group) }), { meta: true })
      if (rec && n.type === 'dir') for (const c of Object.keys(n.children)) apply(sh.abs(p) + '/' + c)
    }
    files.forEach(apply)
    return code
  },
}

const chattr: CommandDef = {
  name: 'chattr',
  summary: '修改文件扩展属性（+i 设为不可修改，连 root 都删不掉）',
  usage: 'sudo chattr +i 文件   加锁\nsudo chattr -i 文件   解锁',
  run(sh, args, io) {
    const spec = args.find((a) => /^[+-=][a-zA-Z]+$/.test(a))
    const files = args.filter((a) => a !== spec && !a.startsWith('-R'))
    if (!spec || !files.length) {
      io.err('Usage: chattr [-RVf] [-+=aAcCdDeijPsStTuF] [-v version] files...\n')
      return 1
    }
    let code = 0
    for (const f of files) {
      const n = sh.get(f)
      if (!n) {
        io.err(`chattr: No such file or directory while trying to stat ${f}\n`)
        code = 1
        continue
      }
      if (!sh.sudo) {
        io.err(`chattr: Operation not permitted while setting flags on ${f}\n`)
        code = 1
        continue
      }
      const letters = spec.slice(1)
      sh.update(
        f,
        (x) => {
          let a = x.attrs ?? ''
          if (spec[0] === '+') for (const l of letters) if (!a.includes(l)) a += l
          if (spec[0] === '-') a = [...a].filter((l) => !letters.includes(l)).join('')
          if (spec[0] === '=') a = letters
          const next: FSNode = { ...x, attrs: a }
          if (!a) delete next.attrs
          return next
        },
        { meta: true },
      )
    }
    return code
  },
}

const lsattr: CommandDef = {
  name: 'lsattr',
  summary: '查看文件扩展属性（i = 不可修改）',
  usage: 'lsattr [文件...]',
  run(sh, args, io) {
    const files = args.filter((a) => !a.startsWith('-'))
    const list: [string, FSNode][] = []
    if (!files.length) {
      const d = sh.get('.') as DirNode
      for (const c of sortedChildren(d)) if (!c.name.startsWith('.')) list.push(['./' + c.name, c])
    } else
      for (const f of files) {
        const n = sh.get(f)
        if (!n) {
          io.err(`lsattr: No such file or directory while trying to stat ${f}\n`)
          continue
        }
        if (n.type === 'dir' && !args.includes('-d')) for (const c of sortedChildren(n)) list.push([`${f.replace(/\/$/, '')}/${c.name}`, c])
        else list.push([f, n])
      }
    io.out(list.map(([p, n]) => `${(n.attrs?.includes('i') ? '----i' : '-----') + (n.attrs?.includes('a') ? 'a' : '-')}--------e------- ${p}`).join('\n') + (list.length ? '\n' : ''))
    return 0
  },
}

/* ================= diff ================= */
const diff: CommandDef = {
  name: 'diff',
  summary: '比较两个文件的差异',
  usage: 'diff [-u] 文件1 文件2\n  < 表示只在文件1，> 表示只在文件2；-u 统一格式（+/-）',
  run(sh, args, io) {
    const unified = args.includes('-u')
    const files = args.filter((a) => !a.startsWith('-'))
    if (files.length !== 2) {
      io.err(`diff: missing operand after '${files[0] ?? 'diff'}'\ndiff: Try 'diff --help' for more information.\n`)
      return 2
    }
    let a: string[], b: string[]
    try {
      a = splitLines(sh.readFile(files[0]))
      b = splitLines(sh.readFile(files[1]))
    } catch (e) {
      io.err(`diff: ${(e as Error).message}\n`)
      return 2
    }
    // LCS
    const n = a.length
    const m = b.length
    const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    const ops: { t: ' ' | '-' | '+'; s: string; i: number; j: number }[] = []
    let i = 0
    let j = 0
    while (i < n || j < m) {
      if (i < n && j < m && a[i] === b[j]) ops.push({ t: ' ', s: a[i++], i, j: j++ })
      else if (j < m && (i >= n || dp[i][j + 1] >= dp[i + 1][j])) ops.push({ t: '+', s: b[j++], i, j })
      else ops.push({ t: '-', s: a[i++], i, j })
    }
    if (ops.every((o) => o.t === ' ')) return 0
    const red = (s: string) => (io.tty ? C.match + s + C.reset : s)
    const green = (s: string) => (io.tty ? C.green + s + C.reset : s)
    let out = ''
    if (unified) {
      out += `--- ${files[0]}\n+++ ${files[1]}\n@@ -1,${n} +1,${m} @@\n`
      for (const o of ops) out += o.t === '-' ? red('-' + o.s) + '\n' : o.t === '+' ? green('+' + o.s) + '\n' : ' ' + o.s + '\n'
    } else {
      // 普通格式：把连续的增删合成一块
      let k = 0
      while (k < ops.length) {
        if (ops[k].t === ' ') {
          k++
          continue
        }
        const start = k
        while (k < ops.length && ops[k].t !== ' ') k++
        const blk = ops.slice(start, k)
        const del = blk.filter((o) => o.t === '-')
        const add = blk.filter((o) => o.t === '+')
        const ai = del.length ? del[0].i : blk[0].i
        const bj = add.length ? add[0].j : blk[0].j
        const rng = (s: number, len: number) => (len <= 1 ? String(s + (len ? 0 : 0)) : `${s},${s + len - 1}`)
        const head = del.length && add.length ? `${rng(ai, del.length)}c${rng(bj, add.length)}` : del.length ? `${rng(ai, del.length)}d${bj - 1}` : `${ai - 1}a${rng(bj, add.length)}`
        out += head + '\n'
        out += del.map((o) => red('< ' + o.s)).join('\n') + (del.length ? '\n' : '')
        if (del.length && add.length) out += '---\n'
        out += add.map((o) => green('> ' + o.s)).join('\n') + (add.length ? '\n' : '')
      }
    }
    io.out(out)
    return 1
  },
}

/* ================= 其他小工具 ================= */
const id: CommandDef = {
  name: 'id',
  summary: '显示用户的 uid / gid / 所属组',
  usage: 'id [用户]',
  run(sh, args, io) {
    const name = args[0] ?? USER
    if (name === USER) {
      io.out(`uid=1000(${USER}) gid=1000(${USER}) groups=1000(${USER}),27(sudo)\n`)
      return 0
    }
    const passwd = getNode(sh.root, '/etc/passwd')
    const line = passwd && passwd.type === 'file' ? splitLines(passwd.content).find((l) => l.startsWith(name + ':')) : null
    if (!line) {
      io.err(`id: '${name}': no such user\n`)
      return 1
    }
    const [, , uid, gid] = line.split(':')
    io.out(`uid=${uid}(${name}) gid=${gid}(${uid === '0' ? 'root' : name}) groups=${gid}(${uid === '0' ? 'root' : name})\n`)
    return 0
  },
}

const nl: CommandDef = {
  name: 'nl',
  summary: '给文件加上行号输出',
  usage: 'nl 文件',
  run(sh, args, io) {
    const f = args.find((a) => !a.startsWith('-'))
    try {
      const lines = splitLines(f ? sh.readFile(f) : io.stdin ?? '')
      let k = 0
      io.out(joinLines(lines.map((l) => (l.trim() ? `${String(++k).padStart(6)}\t${l}` : ''))))
      return 0
    } catch (e) {
      io.err(`nl: ${f}: ${(e as Error).message}\n`)
      return 1
    }
  },
}

const truncate: CommandDef = {
  name: 'truncate',
  summary: '把文件截断到指定大小（truncate -s 0 清空文件但保留文件本身）',
  usage: 'truncate -s 0 文件',
  run(sh, args, io) {
    const si = args.indexOf('-s')
    const size = si >= 0 ? args[si + 1] : undefined
    const files = args.filter((a, i) => !a.startsWith('-') && i !== si + 1)
    if (size !== '0' || !files.length) {
      io.err(`${C.muted}（练习环境只支持 truncate -s 0 文件）${C.reset}\n`)
      return 1
    }
    let code = 0
    for (const f of files) {
      try {
        sh.writeFile(f, '')
      } catch (e) {
        io.err(`truncate: cannot open '${f}' for writing: ${(e as Error).message}\n`)
        code = 1
      }
    }
    return code
  },
}

const seq: CommandDef = {
  name: 'seq',
  summary: '生成数字序列（常配合 for 循环）',
  usage: 'seq [选项] [起始 [步长]] 结束\n  seq 5          1 到 5\n  seq 2 2 10     2 4 6 8 10\n  seq -w 1 10    补零：01 02 … 10\n  seq -s , 1 5   用逗号分隔\n  for i in $(seq 1 3); do echo $i; done',
  run(_sh, args, io) {
    let sep = '\n'
    let pad = false
    const nums: string[] = []
    for (let i = 0; i < args.length; i++) {
      const a = args[i]
      if (a === '-s') sep = args[++i] ?? '\n'
      else if (a.startsWith('-s') && a.length > 2) sep = a.slice(2)
      else if (a === '-w') pad = true
      else nums.push(a)
    }
    if (!nums.length || nums.length > 3 || nums.some((n) => Number.isNaN(Number(n)))) {
      io.err(nums.length ? `seq: invalid floating point argument: '${nums.find((n) => Number.isNaN(Number(n))) ?? nums[3]}'\n` : 'seq: missing operand\n')
      return 1
    }
    const [first, inc, last] = nums.length === 1 ? [1, 1, Number(nums[0])] : nums.length === 2 ? [Number(nums[0]), 1, Number(nums[1])] : nums.map(Number)
    if (inc === 0) {
      io.err("seq: invalid Zero increment value: '0'\n")
      return 1
    }
    const out: string[] = []
    for (let v = first; inc > 0 ? v <= last : v >= last; v += inc) {
      out.push(String(+v.toFixed(10)))
      if (out.length > 100000) break
    }
    const width = pad ? Math.max(...out.map((x) => x.length)) : 0
    io.out(out.map((x) => (pad ? x.padStart(width, '0') : x)).join(sep) + (out.length ? '\n' : ''))
    return 0
  },
}

const sleep: CommandDef = {
  name: 'sleep',
  summary: '暂停若干秒（练习环境中不会真的等待）',
  usage: 'sleep 秒数   如 sleep 1、sleep 0.5、sleep 2m',
  run(_sh, args, io) {
    if (!args.length) {
      io.err("sleep: missing operand\nTry 'sleep --help' for more information.\n")
      return 1
    }
    if (!args.every((a) => /^\d+(\.\d+)?[smhd]?$/.test(a))) {
      io.err(`sleep: invalid time interval '${args.find((a) => !/^\d+(\.\d+)?[smhd]?$/.test(a))}'\n`)
      return 1
    }
    return 0
  },
}

const expr: CommandDef = {
  name: 'expr',
  summary: '老式的整数计算 / 字符串处理（新脚本推荐用 $(( ))）',
  usage: 'expr 1 + 2      注意运算符两边要有空格，乘号要写成 \\*\n  expr length "abc"',
  run(_sh, args, io) {
    if (args[0] === 'length' && args.length === 2) {
      io.out([...args[1]].length + '\n')
      return 0
    }
    if (args.length === 1) {
      io.out(args[0] + '\n')
      return args[0] === '' || args[0] === '0' ? 1 : 0
    }
    if (args.length !== 3) {
      io.err('expr: syntax error\n')
      return 2
    }
    const [a, op, b] = args
    const isInt = (x: string) => /^-?\d+$/.test(x)
    let r: number
    if (['+', '-', '*', '/', '%'].includes(op)) {
      if (!isInt(a) || !isInt(b)) {
        io.err('expr: non-integer argument\n')
        return 2
      }
      const x = Number(a)
      const y = Number(b)
      if ((op === '/' || op === '%') && y === 0) {
        io.err('expr: division by zero\n')
        return 2
      }
      r = op === '+' ? x + y : op === '-' ? x - y : op === '*' ? x * y : op === '/' ? Math.trunc(x / y) : x % y
    } else if (['=', '!=', '<', '>', '<=', '>='].includes(op)) {
      const cmp = isInt(a) && isInt(b) ? Number(a) - Number(b) : a < b ? -1 : a > b ? 1 : 0
      r = { '=': cmp === 0, '!=': cmp !== 0, '<': cmp < 0, '>': cmp > 0, '<=': cmp <= 0, '>=': cmp >= 0 }[op] ? 1 : 0
    } else {
      io.err(`expr: syntax error: unexpected argument '${op}'\n`)
      return 2
    }
    io.out(r + '\n')
    return r === 0 ? 1 : 0
  },
}

const realpath: CommandDef = {
  name: 'realpath',
  summary: '显示文件的绝对路径',
  usage: 'realpath 路径',
  run(sh, args, io) {
    for (const a of args) io.out(sh.abs(a) + '\n')
    return 0
  },
}

export const moreCommands: CommandDef[] = [
  xargs, tee, hashCmd('sha256sum', sha256), hashCmd('md5sum', md5), base64, stat, fileCmd, strings, tar, crontab, userdel,
  lockCmd('passwd'), lockCmd('usermod'), chown, chattr, lsattr, diff, id, nl, realpath, truncate, seq, sleep, expr,
]
