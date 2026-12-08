import type { CommandDef } from '../shell'
import { HOST, USER } from '../fs'
import { C, commandHelp, fullDate } from './util'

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
  simple('date', '显示当前日期时间', () => fullDate(Date.now())),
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
        ['其他', ['clear', 'history', 'whoami', 'date', 'man', 'help']],
      ]
      const reg = registry()
      let out = `\n${C.bold}${C.cyan}  Shell Dojo 支持的命令${C.reset}  ${C.muted}（输入 man 命令名 查看详细用法）${C.reset}\n`
      for (const [g, names] of groups) {
        out += `\n  ${C.violet}${g}${C.reset}\n`
        for (const n of names) out += `    ${C.green}${n.padEnd(9)}${C.reset}${C.muted}${reg[n]?.summary ?? ''}${C.reset}\n`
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
      const def = registry()[a[0]]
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

let reg: Record<string, CommandDef> = {}
export const registry = () => reg
export function setRegistry(r: Record<string, CommandDef>) {
  reg = r
}
