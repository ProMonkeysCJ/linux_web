import type { CommandDef } from '../shell'
import { HOST, USER } from '../fs'
import { C, commandHelp, fullDate } from './util'

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** date +FORMAT */
export function strftime(fmt: string, d: Date): string {
  const p = (n: number, w = 2) => String(n).padStart(w, '0')
  const map: Record<string, () => string> = {
    Y: () => String(d.getFullYear()), y: () => p(d.getFullYear() % 100), m: () => p(d.getMonth() + 1), d: () => p(d.getDate()), e: () => String(d.getDate()).padStart(2, ' '),
    H: () => p(d.getHours()), M: () => p(d.getMinutes()), S: () => p(d.getSeconds()), s: () => String(Math.floor(d.getTime() / 1000)),
    F: () => `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, T: () => `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`,
    D: () => `${p(d.getMonth() + 1)}/${p(d.getDate())}/${p(d.getFullYear() % 100)}`, R: () => `${p(d.getHours())}:${p(d.getMinutes())}`,
    a: () => DAYS[d.getDay()], A: () => ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getDay()], b: () => MONTHS[d.getMonth()], h: () => MONTHS[d.getMonth()],
    j: () => p(Math.floor((d.getTime() - new Date(d.getFullYear(), 0, 0).getTime()) / 86400000), 3), u: () => String(d.getDay() || 7), w: () => String(d.getDay()),
    Z: () => 'CST', z: () => '+0800', n: () => '\n', t: () => '\t', '%': () => '%',
  }
  return fmt.replace(/%([A-Za-z%])/g, (m, c: string) => (map[c] ? map[c]() : m))
}

const simple = (name: string, summary: string, text: () => string): CommandDef => ({
  name,
  summary,
  usage: name,
  run(_sh, _a, io) {
    io.out(text() + '\n')
    return 0
  },
})

const clear: CommandDef = {
  name: 'clear',
  summary: '清屏（快捷键 Ctrl+L）',
  usage: 'clear',
  run(sh) {
    sh.requestClear()
    return 0
  },
}

const history: CommandDef = {
  name: 'history',
  summary: '查看历史命令。小技巧：按 ↑ 调出上一条命令',
  usage: 'history',
  run(sh, _a, io) {
    io.out(sh.history.map((h, i) => `${String(i + 1).padStart(5)}  ${h}`).join('\n') + '\n')
    return 0
  },
}

const unsupported = (name: string, tip: string): CommandDef => ({
  name,
  summary: '（练习环境不支持交互式程序）',
  usage: name,
  run(_sh, _a, io) {
    io.err(`${C.amber}${name}${C.reset}${C.muted}：网页练习环境暂不支持交互式程序。${tip}${C.reset}\n`)
    return 1
  },
})

const editorTip = "写文件可以用 echo '内容' > 文件，追加用 >>"

export const miscCommands: CommandDef[] = [
  clear,
  history,
  {
    name: 'sudo',
    summary: '以管理员（root）身份执行命令',
    usage: 'sudo 命令 [参数...]\n  sudo systemctl restart nginx\n  注意：sudo echo x > /etc/f 不行（重定向由当前 shell 完成），要用 echo x | sudo tee /etc/f',
    run(_sh, _a, io) {
      io.err('usage: sudo command\n')
      return 1
    },
  },
  simple('whoami', '显示当前用户名', () => USER),
  simple('hostname', '显示主机名', () => HOST),
  {
    name: 'date',
    summary: '显示当前日期时间；date +%F 这类格式常用来给备份文件命名',
    usage: 'date [+格式]\n  date +%F          2026-12-06\n  date +%Y%m%d      20261206\n  date "+%F %T"     2026-12-06 09:30:00\n  date +%s          时间戳（秒）\n  %Y 年 %m 月 %d 日 %H 时 %M 分 %S 秒 %F=%Y-%m-%d %T=%H:%M:%S',
    run(_sh, args, io) {
      const fmt = args.find((a) => a.startsWith('+'))
      if (!fmt) {
        io.out(fullDate(Date.now()) + '\n')
        return 0
      }
      io.out(strftime(fmt.slice(1), new Date()) + '\n')
      return 0
    },
  },
  simple('id', '显示当前用户的 uid/gid', () => `uid=1000(${USER}) gid=1000(${USER}) groups=1000(${USER}),27(sudo)`),
  {
    name: 'uname',
    summary: '显示系统信息，-a 显示全部',
    usage: 'uname [-a]',
    run(_sh, a, io) {
      io.out(a.includes('-a') ? `Linux ${HOST} 6.8.0-dojo #1 SMP x86_64 GNU/Linux\n` : 'Linux\n')
      return 0
    },
  },
  {
    name: 'which',
    summary: '查看命令所在的位置',
    usage: 'which 命令',
    run(_sh, a, io) {
      let code = 0
      // 延迟引用，避免循环依赖
      for (const c of a) {
        if (registry()[c]) io.out(`/usr/bin/${c}\n`)
        else code = 1
      }
      return code
    },
  },
  {
    name: 'env',
    summary: '显示环境变量',
    usage: 'env',
    run(sh, _a, io) {
      io.out(Object.entries(sh.env).filter(([k]) => k !== '?').map(([k, v]) => `${k}=${v}`).join('\n') + '\n')
      return 0
    },
  },
  {
    name: 'export',
    summary: '设置环境变量',
    usage: 'export NAME=value',
    run(sh, a, io) {
      for (const kv of a) {
        const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(kv)
        if (m) sh.env[m[1]] = m[2]
        else if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(kv)) {
          io.err(`-bash: export: \`${kv}': not a valid identifier\n`)
          return 1
        }
      }
      return 0
    },
  },
  {
    name: 'exit',
    summary: '退出终端',
    usage: 'exit',
    run(_sh, _a, io) {
      io.out(`${C.muted}logout —— 开个玩笑，这里退不出去 😄 继续练习吧${C.reset}\n`)
      return 0
    },
  },
  {
    name: 'help',
    summary: '列出可用命令',
    usage: 'help',
    run(_sh, _a, io) {
      const groups: [string, string[]][] = [
        ['导航', ['pwd', 'cd', 'ls', 'tree']],
        ['文件操作', ['mkdir', 'touch', 'cp', 'mv', 'rm', 'rmdir', 'chmod']],
        ['查看内容', ['cat', 'less', 'head', 'tail', 'wc', 'echo']],
        ['搜索处理', ['grep', 'find', 'awk', 'sed', 'sort', 'uniq', 'cut', 'tr', 'xargs', 'tee', 'diff']],
        ['进程网络', ['ps', 'top', 'kill', 'pkill', 'ss', 'netstat', 'lsof', 'ip']],
        ['系统服务', ['systemctl', 'journalctl', 'crontab', 'df', 'du', 'free', 'uptime', 'tar']],
        ['用户安全', ['sudo', 'id', 'last', 'who', 'userdel', 'passwd', 'chown', 'chattr', 'lsattr', 'sha256sum', 'base64', 'stat', 'file', 'strings']],
        ['编辑器', ['vim']],
        ['脚本', ['for', 'while', 'if', 'case', 'read', 'test', 'printf', 'seq', 'expr', 'sleep', 'bash', 'source']],
        ['其他', ['clear', 'history', 'whoami', 'date', 'man', 'help']],
      ]
      const reg = registry()
      let out = `\n${C.bold}${C.cyan}  Shell Dojo 支持的命令${C.reset}  ${C.muted}（输入 man 命令名 查看详细用法）${C.reset}\n`
      for (const [g, names] of groups) {
        out += `\n  ${C.violet}${g}${C.reset}\n`
        for (const n of names) out += `    ${C.green}${n.padEnd(9)}${C.reset}${C.muted}${SHELL_HELP[n]?.summary ?? reg[n]?.summary ?? ''}${C.reset}\n`
      }
      out += `\n  ${C.amber}快捷键${C.reset}  ${C.muted}Tab 补全 · ↑↓ 历史 · Ctrl+R 搜索历史 · !! 上一条命令 · Ctrl+C 取消 · Ctrl+L 清屏 · Ctrl+A/E 行首/行尾 · Ctrl+U/K 删除到行首/行尾 · Ctrl+W 删一个词${C.reset}\n\n`
      io.out(out)
      return 0
    },
  },
  {
    name: 'man',
    summary: '查看命令手册（这里是精简的中文版）',
    usage: 'man 命令',
    run(_sh, a, io) {
      if (!a.length) {
        io.err('What manual page do you want?\nFor example, try \'man ls\'.\n')
        return 1
      }
      const alias: Record<string, string> = { '[': 'test', '[[': 'test', until: 'while', '.': 'source', sh: 'bash', elif: 'if', else: 'if', then: 'if', fi: 'if', do: 'for', done: 'for', esac: 'case' }
      const kw = SHELL_HELP[alias[a[0]] ?? a[0]]
      const def = registry()[a[0]] ?? (kw ? { name: alias[a[0]] ?? a[0], summary: kw.summary, usage: kw.usage, run: () => 0 } : undefined)
      if (!def) {
        io.err(`No manual entry for ${a[0]}\n`)
        return 16
      }
      commandHelp(def, io)
      return 0
    },
  },
  ...['vim', 'vi'].map(
    (name): CommandDef => ({
      name,
      summary: '强大的文本编辑器（模拟版：支持常用模式、移动、编辑、搜索替换、保存退出）',
      usage: `${name} [文件]\n  i 进入插入模式 · Esc 回到普通模式 · :w 保存 · :q 退出 · :wq 保存并退出 · :q! 不保存退出`,
      run(sh, args, io) {
        const files = args.filter((a) => !a.startsWith('-') && !a.startsWith('+'))
        if (files.length > 1) {
          io.err(`${C.muted}（练习环境一次只能打开一个文件）${C.reset}\n`)
        }
        const f = files[0]
        if (!f) {
          sh.vimRequest = { path: '', content: null }
          return 0
        }
        const abs = sh.abs(f)
        const n = sh.get(f)
        if (n && n.type === 'dir') {
          io.err(`"${f}" is a directory\n`)
          return 1
        }
        sh.vimRequest = { path: abs, content: n && n.type === 'file' ? n.content : null }
        return 0
      },
    }),
  ),
  unsupported('nano', editorTip),
  unsupported('ssh', '远程相关的命令会在后续版本中以模拟场景出现。'),
]

/** Shell 语法关键字与内置命令的中文手册（它们不在命令注册表里） */
export const SHELL_HELP: Record<string, { summary: string; usage: string }> = {
  for: { summary: '循环：依次处理一组值', usage: 'for 变量 in 值1 值2 ...; do 命令; done\n  for f in *.log; do echo $f; done\n  for i in $(seq 1 5); do echo $i; done\n  for ((i=0; i<3; i++)); do echo $i; done' },
  while: { summary: '循环：条件为真就一直执行', usage: 'while 条件; do 命令; done\n  while read line; do echo $line; done < file   逐行读文件\n  n=0; while [ $n -lt 3 ]; do n=$((n+1)); done\n  until 和 while 相反：条件为假时执行' },
  if: { summary: '条件判断', usage: 'if 条件; then 命令; elif 条件; then 命令; else 命令; fi\n  if [ -f a.txt ]; then echo 存在; fi\n  if grep -q ERROR app.log; then echo 有错误; fi\n  条件就是一条命令：退出码 0 表示真' },
  case: { summary: '多分支匹配', usage: 'case $变量 in\n    start) 命令 ;;\n    stop|halt) 命令 ;;\n    *) 默认 ;;\n  esac' },
  test: { summary: '条件测试（等价于 [ ]）', usage: '[ 表达式 ]   注意方括号两边要有空格\n  文件：-f 是文件 -d 是目录 -e 存在 -s 非空 -x 可执行\n  字符串：= 相等 != 不等 -z 为空 -n 非空\n  数字：-eq 等于 -ne -gt 大于 -ge -lt 小于 -le\n  组合：! 取反  -a 并且  -o 或者；[[ ]] 里可以用 && || 和 == 通配' },
  read: { summary: '从输入读取一行到变量', usage: 'read [-r] 变量...\n  while read -r line; do ...; done < file\n  echo "a b" | { read x y; echo $y; }\n  -r 不处理反斜杠（推荐总是加上）' },
  printf: { summary: '按格式输出（比 echo 更可控）', usage: 'printf 格式 [参数...]\n  printf "%s=%d\\n" age 18\n  printf "%-10s|\\n" name   左对齐占 10 格\n  printf "%.2f\\n" 3.14159' },
  bash: { summary: '运行脚本', usage: 'bash 脚本.sh [参数...]   不需要执行权限\n  ./脚本.sh                需要先 chmod +x\n  bash -c "命令"\n  脚本里用 $1 $2 取参数，$# 是参数个数，$@ 是全部参数' },
  source: { summary: '在当前 shell 中执行脚本（脚本里设置的变量会保留下来）', usage: 'source 文件   或   . 文件\n  source ~/.bashrc   让修改过的配置立即生效' },
  exit: { summary: '退出脚本并返回退出码', usage: 'exit [n]   0 表示成功，非 0 表示失败\n  脚本里：[ -f config ] || { echo 缺少配置; exit 1; }' },
  break: { summary: '跳出循环', usage: 'break [n]   跳出 n 层循环；continue [n] 跳过本轮' },
  continue: { summary: '跳过本轮循环', usage: 'continue [n]' },
  function: { summary: '定义函数', usage: '名字() { 命令; }\n  greet() { echo "hi $1"; }\n  greet tom\n  函数里用 local 定义局部变量，用 return n 返回状态' },
  local: { summary: '在函数中定义局部变量', usage: 'local 变量=值' },
  shift: { summary: '参数左移（丢掉 $1）', usage: 'shift [n]\n  while [ $# -gt 0 ]; do echo $1; shift; done' },
  export: { summary: '设置环境变量（子进程也能看到）', usage: 'export 名字=值' },
}

let reg: Record<string, CommandDef> = {}
export const registry = () => reg
export function setRegistry(r: Record<string, CommandDef>) {
  reg = r
}
