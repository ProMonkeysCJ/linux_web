import type { Challenge } from './types'

/* ---------- 素材 ---------- */
const notes = '# 今日笔记\n\n- 学会了 cd、ls、mkdir\n- 明天学习 vim\n'

const configYaml = [
  '# 应用配置',
  'app:',
  '  name: shop-api',
  '  port: 8080',
  '',
  'database:',
  '  host: 127.0.0.1',
  '  port: 3306',
  '  user: shop',
  '  pool: 10',
  '',
  'redis:',
  '  host: 127.0.0.1',
  '  port: 6379',
  '',
  'log:',
  '  level: info',
  '  path: /var/log/shop/app.log',
  '',
  'feature:',
  '  new_checkout: true',
  '  recommend: false',
  '',
  'runtime:',
  '  workers: 4',
  '  timeout: 30',
  '  debug: false',
  '',
  'mail:',
  '  smtp: smtp.example.com',
  '  from: noreply@example.com',
].join('\n') + '\n'

const bashrc = "# ~/.bashrc\nexport PS1='\\u@\\h:\\w\\$ '\nalias ll='ls -l'\n"

const appJs = [
  "import express from 'express'",
  '',
  'const app = express()',
  '',
  "app.get('/user/:id', async (req, res) => {",
  '  const user = await db.findUser(req.params.id)',
  "  console.log('debug', user)",
  '  res.json(user)',
  '})',
  '',
  'app.listen(3000)',
].join('\n') + '\n'

const upstream = ['upstream backend {', '    server 10.0.0.1:8080;', '}'].join('\n') + '\n'

const nginxConf = [
  'server {',
  '    listen 80;',
  '    server_name example.com;',
  '',
  '    location / {',
  '        root /var/www/html;',
  '        index index.html;',
  '    }',
  '}',
].join('\n') + '\n'

const important = ['服务器账号清单', 'web01  10.0.0.11  ops', 'web02  10.0.0.12  ops', 'db01   10.0.0.21  dba'].join('\n') + '\n'

const links = [
  '# 常用链接',
  '',
  '- 官网：http://example.com',
  '- 文档：http://docs.example.com/guide',
  '- 下载：http://dl.example.com/v2/latest.tar.gz',
  '- 状态页：http://status.example.com',
].join('\n') + '\n'

const scriptLines = Array.from({ length: 40 }, (_, i) => {
  const n = i + 1
  if (n === 1) return '#!/usr/bin/env python3'
  if (n === 2) return '# 数据清洗脚本'
  if (n === 27) return '    pritn("done")'
  if (n === 26) return 'def finish():'
  return n % 5 === 0 ? '' : `x${n} = ${n} * 2`
})
const scriptPy = scriptLines.join('\n') + '\n'

const greetPy = ['def greet(name):', 'print("hi")', 'print(name)', 'return name', '', 'greet("vim")'].join('\n') + '\n'

const sqlList = ['DELETE FROM sessions WHERE expired = 1', 'DELETE FROM logs WHERE day < 30', 'DELETE FROM cache WHERE hit = 0', 'DELETE FROM tmp'].join('\n') + '\n'

const lines = (s: string | null) => (s ?? '').replace(/\n$/, '').split('\n')
/** 正常保存退出（不是 :q!） */
const quitOk = (c: { vimLog: string[] }) => c.vimLog.includes('quit')

export const vimChallenges: Challenge[] = [
  {
    id: 'vim-quit',
    title: '进得去，出得来',
    topic: 'Vim 编辑器',
    level: 1,
    tracks: ['general'],
    task: '传说中「最难的 Vim 操作是退出」。用 vim 打开 `notes.txt` 看一眼，然后**不做任何修改，正常退出**。',
    home: { 'notes.txt': notes },
    check: (c) => c.vim('open:') && quitOk(c) && c.read('notes.txt') === notes,
    hints: ['vim 文件名 打开文件；退出要先输入冒号进入命令行模式', '在普通模式下输入 :q 再回车', 'vim notes.txt → 输入 :q → 回车'],
    answer: 'vim notes.txt\n# 打开后输入 :q 回车',
    vimKeys: ':q<CR>',
    explain:
      'Vim 是**模式编辑器**：打开时处于「普通模式」，按键是命令而不是输入文字。`:` 进入命令行模式，`:q` 退出。如果你不小心按到别的键改了内容，`:q` 会被拒绝（E37），这时用 `:q!` 放弃修改。迷路时先按几下 `Esc` 回到普通模式。',
    commands: ['vim'],
  },
  {
    id: 'vim-force-quit',
    title: '改乱了？不保存退出',
    topic: 'Vim 编辑器',
    level: 1,
    tracks: ['general'],
    task: '用 vim 打开 `config.yaml`，按 `dd` 删掉一行（模拟误操作），然后**放弃所有修改强制退出**，保证文件内容没有变化。',
    home: { 'config.yaml': configYaml },
    check: (c) => c.vimLog.includes('quit!') && c.read('config.yaml') === configYaml,
    hints: ['有修改时 :q 会报错 E37，提示你加 !', '感叹号表示「强制」：:q! 不保存直接退出', 'vim config.yaml → dd → :q! → 回车'],
    answer: 'vim config.yaml\n# dd 删一行，再 :q! 回车',
    vimKeys: 'dd:q!<CR>',
    explain:
      '`:q!` 放弃修改强制退出，`:wq` 保存并退出，`:w` 只保存不退出。还有两个快捷键：`ZZ` 等于 `:x`（有修改才保存，然后退出），`ZQ` 等于 `:q!`。改配置改乱了，`:q!` 就是后悔药。',
    commands: ['vim'],
  },
  {
    id: 'vim-insert-wq',
    title: '写下第一行',
    topic: 'Vim 编辑器',
    level: 1,
    tracks: ['general'],
    task: '用 vim **新建** 文件 `hello.txt`，写入一行 `Hello Vim`，然后**保存并退出**。',
    home: {},
    check: (c) => (c.read('hello.txt') ?? '').trim() === 'Hello Vim' && quitOk(c),
    hints: ['普通模式下按 i 进入插入模式，左下角会显示 -- INSERT --', '输入完按 Esc 回到普通模式，再 :wq 保存退出', 'vim hello.txt → i → 输入 Hello Vim → Esc → :wq → 回车'],
    answer: 'vim hello.txt\n# i 输入文字，Esc，:wq 回车',
    vimKeys: 'iHello Vim<Esc>:wq<CR>',
    explain:
      '进入插入模式有好几个键：`i` 在光标前插入、`a` 在光标后、`I` 行首、`A` 行尾、`o` 在下方新开一行、`O` 在上方新开一行。记住口诀：**改完就按 Esc**，养成随时回到普通模式的习惯。',
    commands: ['vim'],
  },
  {
    id: 'vim-dd',
    title: '删掉调试代码',
    topic: 'Vim 编辑器',
    level: 1,
    tracks: ['general'],
    task: '上线前要清理调试代码。用 vim 打开 `app.js`，**删除** `console.log(...)` 那一整行，保存退出。',
    home: { 'app.js': appJs },
    check: (c) => {
      const s = c.read('app.js') ?? ''
      return !s.includes('console.log') && s.includes('res.json(user)') && s.includes('db.findUser') && lines(s).length === 10 && quitOk(c)
    },
    hints: ['先把光标移到那一行：用 j 往下移，或者 /console 搜索', 'dd 删除整行（d 是删除，连按两次作用于当前行）', 'vim app.js → /console 回车 → dd → :wq'],
    answer: 'vim app.js\n# /console 回车，dd，:wq',
    vimKeys: '/console<CR>dd:wq<CR>',
    explain:
      '`dd` 删除当前行，`3dd` 删除 3 行，`D` 删除到行尾。删掉的内容会进入寄存器，可以用 `p` 粘贴回来——所以 `dd` + `p` 其实就是「剪切 + 粘贴」，`ddp` 能交换上下两行。',
    commands: ['vim'],
  },
  {
    id: 'vim-typo',
    title: '修正错别字',
    topic: 'Vim 编辑器',
    level: 1,
    tracks: ['general'],
    task: '`readme.txt` 里有两个拼写错误：`Helllo` 多了一个 l，`Linnx` 应该是 `Linux`。用 vim 改正它们，保存退出。',
    home: { 'readme.txt': 'Helllo, welcome to Linnx world!\n' },
    check: (c) => (c.read('readme.txt') ?? '').trim() === 'Hello, welcome to Linux world!' && quitOk(c),
    hints: ['x 删除光标下的一个字符；r 加一个字符可以替换光标下的字符', '把光标移到多余的 l 上按 x；移到第二个 n 上按 ru', 'vim readme.txt → llx 删掉多余的 l → /Linnx 回车 → 3l → ru → :wq'],
    answer: 'vim readme.txt\n# llx，/Linnx 回车，3l，ru，:wq',
    vimKeys: '/Helllo<CR>llx/Linnx<CR>3lru:wq<CR>',
    explain:
      '`x` 删字符、`r` 替换一个字符（不用进插入模式，改完自动留在普通模式）、`R` 进入连续替换模式。移动可以带数字：`3l` 右移 3 格、`5j` 下移 5 行。',
    commands: ['vim'],
  },
  {
    id: 'vim-bashrc-alias',
    title: '给自己加个快捷命令',
    topic: 'Vim 编辑器',
    level: 2,
    tracks: ['general'],
    task: "每次敲 `git status` 太长了。用 vim 打开 `~/.bashrc`，在**文件末尾新增一行** `alias gs='git status'`，保存退出。",
    home: { '.bashrc': bashrc },
    check: (c) => {
      const l = lines(c.read('.bashrc'))
      return l[l.length - 1]?.trim() === "alias gs='git status'" && l.includes("alias ll='ls -l'") && l.length === 4 && quitOk(c)
    },
    hints: ['G 跳到最后一行', 'o 在当前行下方新开一行并进入插入模式', "vim ~/.bashrc → G → o → 输入 alias gs='git status' → Esc → :wq"],
    answer: 'vim ~/.bashrc\n# G，o，输入内容，Esc，:wq',
    vimKeys: "Goalias gs='git status'<Esc>:wq<CR>",
    explain:
      '`gg` 跳到第一行、`G` 跳到最后一行、`数字G`（如 `10G`）跳到第 10 行。`o`/`O` 在下方/上方开新行，比「移到行尾按 A 再回车」少按好几个键。改完 `.bashrc` 记得执行 `source ~/.bashrc` 让它生效。',
    commands: ['vim'],
  },
  {
    id: 'vim-yyp',
    title: '加一台后端服务器',
    topic: 'Vim 编辑器',
    level: 2,
    tracks: ['general'],
    task: '`upstream.conf` 里只有一台后端 `10.0.0.1`。**复制** `server` 那一行，把复制出来的那行改成 `10.0.0.2`，保存退出。',
    home: { 'upstream.conf': upstream },
    check: (c) => {
      const l = lines(c.read('upstream.conf')).map((x) => x.trim())
      return l.includes('server 10.0.0.1:8080;') && l.includes('server 10.0.0.2:8080;') && l.length === 4 && l[0] === 'upstream backend {' && l[3] === '}' && quitOk(c)
    },
    hints: ['yy 复制当前行，p 粘贴到下一行', '在新行上把 1 改成 2：可以用 f1 找到它…注意前面还有 10 里的 1；也可以用 :s 替换', 'vim upstream.conf → /server 回车 → yyp → :s/10.0.0.1/10.0.0.2/ → :wq'],
    answer: 'vim upstream.conf\n# /server 回车，yyp，:s/10.0.0.1/10.0.0.2/ 回车，:wq',
    vimKeys: '/server<CR>yyp:s/10.0.0.1/10.0.0.2/<CR>:wq<CR>',
    explain:
      '`y` 是复制（yank），`yy` 复制整行，`yw` 复制一个单词；`p` 粘贴到光标后（整行则粘贴到下一行），`P` 粘贴到前面。`:s/旧/新/` 只替换**当前行**的第一个匹配，配合 `yyp` 改配置非常顺手。',
    commands: ['vim'],
  },
  {
    id: 'vim-cw',
    title: '改监听端口',
    topic: 'Vim 编辑器',
    level: 2,
    tracks: ['general'],
    task: '把 `nginx.conf` 里的 `listen 80;` 改成 `listen 8080;`，保存退出。试试用 `cw` 一步改掉一个单词。',
    home: { 'nginx.conf': nginxConf },
    check: (c) => {
      const s = c.read('nginx.conf') ?? ''
      return s.includes('    listen 8080;') && !/listen 80;/.test(s) && lines(s).length === 9 && quitOk(c)
    },
    hints: ['先用 /listen 定位，再用 w 跳到 80 上', 'cw = change word：删除到单词结尾并进入插入模式', 'vim nginx.conf → /listen 回车 → w → cw → 输入 8080 → Esc → :wq'],
    answer: 'vim nginx.conf\n# /listen 回车，w，cw 输入 8080，Esc，:wq',
    vimKeys: '/listen<CR>wcw8080<Esc>:wq<CR>',
    explain:
      'Vim 的精髓是「**操作符 + 动作**」：`c`(change)、`d`(delete)、`y`(yank) 可以和 `w`(单词)、`$`(行尾)、`}`(段落) 等任意组合。`cw` 改单词、`c$` 改到行尾、`ciw` 改整个单词（光标在单词中间也行）、`ci"` 改引号里的内容。',
    commands: ['vim'],
  },
  {
    id: 'vim-undo',
    title: '手滑了？撤销！',
    topic: 'Vim 编辑器',
    level: 2,
    tracks: ['general'],
    task: '用 vim 打开 `servers.txt`，先按 `dd` 删掉第一行（模拟手滑），然后用**撤销**把它恢复，最后保存退出，文件内容要和原来一模一样。',
    home: { 'servers.txt': important },
    check: (c) => c.vim('normal:dd') && c.vim('normal:u') && c.read('servers.txt') === important && quitOk(c),
    hints: ['普通模式下有一个键专门撤销上一步', 'u 撤销（undo），Ctrl+R 重做（redo）', 'vim servers.txt → dd → u → :wq'],
    answer: 'vim servers.txt\n# dd，u，:wq',
    vimKeys: 'ddu:wq<CR>',
    explain:
      '`u` 撤销、`Ctrl+R` 重做，可以连续按多次。一次「插入」（从按 i 到按 Esc）算一个撤销单位，所以输入一大段话后按一次 `u` 会整段撤掉。如果改得乱七八糟，还可以 `:e!` 直接丢弃所有修改、重新载入文件。',
    commands: ['vim'],
  },
  {
    id: 'vim-search-debug',
    title: '在长配置里找到 debug',
    topic: 'Vim 编辑器',
    level: 2,
    tracks: ['general'],
    task: '`config.yaml` 有 30 多行，`debug: false` 藏在下面某处。用**搜索**快速定位，把它改成 `debug: true`，保存退出。',
    home: { 'config.yaml': configYaml },
    check: (c) => {
      const s = c.read('config.yaml') ?? ''
      return s.includes('  debug: true') && !s.includes('debug: false') && lines(s).length === lines(configYaml).length && quitOk(c)
    },
    hints: ['普通模式下按 / 输入关键字回车，就能跳过去；n 跳到下一个匹配', '跳到 debug 后，$ 到行尾，ciw 把 false 整个改掉', 'vim config.yaml → /debug 回车 → $ → ciw 输入 true → Esc → :wq'],
    answer: 'vim config.yaml\n# /debug 回车，$，ciw 输入 true，Esc，:wq',
    vimKeys: '/debug<CR>$ciwtrue<Esc>:wq<CR>',
    explain:
      '`/关键字` 向下搜索、`?关键字` 向上搜索，`n`/`N` 在匹配之间跳转。把光标放在某个单词上按 `*`，可以直接搜索这个单词。匹配会高亮显示，`:noh` 取消高亮。',
    commands: ['vim'],
  },
  {
    id: 'vim-goto-line',
    title: '跳到报错的那一行',
    topic: 'Vim 编辑器',
    level: 2,
    tracks: ['general'],
    task: '运行脚本报错：`script.py` 第 **27** 行 `NameError: name \'pritn\' is not defined`。打开行号显示，跳到第 27 行，把 `pritn` 改成 `print`，保存退出。',
    home: { 'script.py': scriptPy },
    check: (c) => {
      const l = lines(c.read('script.py'))
      return l.length === 40 && l[26] === '    print("done")' && quitOk(c)
    },
    hints: [':set nu 显示行号', ':27 回车直接跳到第 27 行（也可以用 27G）', 'vim script.py → :set nu → :27 → cw 输入 print → Esc → :wq'],
    answer: 'vim script.py\n# :set nu 回车，:27 回车，cw 输入 print，Esc，:wq',
    vimKeys: ':set nu<CR>:27<CR>cwprint<Esc>:wq<CR>',
    explain:
      '`:set nu` 显示行号、`:set nonu` 关闭。`:数字` 或 `数字G` 跳到指定行，`gg`/`G` 到首尾。看报错日志时还可以直接用 `vim +27 script.py` 打开文件并定位到第 27 行。',
    commands: ['vim'],
  },
  {
    id: 'vim-substitute',
    title: '全站升级 HTTPS',
    topic: 'Vim 编辑器',
    level: 2,
    tracks: ['general'],
    task: '`links.md` 里所有链接都还是 `http://`。用 vim 的**全局替换**把它们一次性全部改成 `https://`，保存退出。',
    home: { 'links.md': links },
    check: (c) => {
      const s = c.read('links.md') ?? ''
      return !s.includes('http://') && (s.match(/https:\/\//g) ?? []).length === 4 && lines(s).length === lines(links).length && quitOk(c)
    },
    hints: ['命令行模式的 :s 可以替换，% 表示整个文件', '末尾的 g 表示一行里所有匹配都替换', 'vim links.md → :%s/http:/https:/g → 回车 → :wq'],
    answer: 'vim links.md\n# :%s/http:/https:/g 回车，:wq',
    vimKeys: ':%s/http:/https:/g<CR>:wq<CR>',
    explain:
      '`:%s/旧/新/g` 是 Vim 最常用的批量替换：`%` 是范围（全文），`g` 是一行内全部替换，加 `c` 会逐个确认，加 `i` 忽略大小写。分隔符不一定要用 `/`，替换路径时用 `:%s#/old/path#/new/path#g` 就不用转义斜杠了。',
    commands: ['vim'],
  },
  {
    id: 'vim-visual-indent',
    title: '批量缩进',
    topic: 'Vim 编辑器',
    level: 2,
    tracks: ['general'],
    task: '`greet.py` 的函数体忘了缩进，Python 会报错。用**可视行模式**选中函数体的 3 行，一次性缩进，保存退出。',
    home: { 'greet.py': greetPy },
    check: (c) => {
      const l = lines(c.read('greet.py'))
      return (
        l[0] === 'def greet(name):' &&
        /^\s+print\("hi"\)$/.test(l[1]) &&
        /^\s+print\(name\)$/.test(l[2]) &&
        /^\s+return name$/.test(l[3]) &&
        l[5] === 'greet("vim")' &&
        quitOk(c)
      )
    },
    hints: ['V 进入可视行模式，j 向下扩展选区', '选中后按 > 向右缩进一级（< 是向左）', 'vim greet.py → j → V → jj → > → :wq'],
    answer: 'vim greet.py\n# j，V，jj，>，:wq',
    vimKeys: 'jVjj>:wq<CR>',
    explain:
      '`v` 按字符选择、`V` 按行选择、`Ctrl+V` 按列（块）选择。选中后可以 `d` 删除、`y` 复制、`>`/`<` 缩进、`~` 切换大小写。不用可视模式也行：`3>>` 直接缩进 3 行。',
    commands: ['vim'],
  },
  {
    id: 'vim-dot',
    title: '一个点，重复一切',
    topic: 'Vim 编辑器',
    level: 3,
    tracks: ['general'],
    task: '`cleanup.sql` 里 4 条 SQL 都忘了写结尾的分号。给**每一行末尾**加上 `;`，保存退出。提示：只需要完整输入一次。',
    home: { 'cleanup.sql': sqlList },
    check: (c) => {
      const l = lines(c.read('cleanup.sql'))
      const orig = lines(sqlList)
      return l.length === 4 && l.every((x, i) => x === orig[i] + ';') && quitOk(c)
    },
    hints: ['A 跳到行尾进入插入模式，输入 ; 后 Esc', '. 会重复上一次修改：j 下移一行，再按 . 就加好了', 'vim cleanup.sql → A ; Esc → j. → j. → j. → :wq'],
    answer: 'vim cleanup.sql\n# A;<Esc>，然后 j. j. j.，:wq',
    vimKeys: 'A;<Esc>j.j.j.:wq<CR>',
    explain:
      '`.` 重复上一次「修改」，是 Vim 效率的秘密武器：`dd...` 连删 4 行、`cw新词<Esc>` 后在别处按 `.` 就能把另一个单词也换掉。配合 `n`（下一个搜索结果）使用，`n.n.n.` 可以有选择地替换。',
    commands: ['vim'],
  },
  {
    id: 'vim-block-prefix', title: '给三行配置一起加注释', topic: 'Vim 编辑器', level: 2,
    task: '用块选择在 `jobs.conf` 的前三行开头一起插入 `# `，保留最后一行，然后保存退出。',
    home: { 'jobs.conf': 'daily=true\nweekly=true\nmonthly=true\nalerts=true\n' },
    check: c => c.vim('block:I') && quitOk(c) && c.read('jobs.conf') === '# daily=true\n# weekly=true\n# monthly=true\nalerts=true\n',
    hints: ['普通模式按 Ctrl+V，再用 j 扩展矩形选区。', '按大写 I 输入 # 和一个空格。Esc 会把这次插入应用到其他选中行。', 'vim jobs.conf → Ctrl+V → jj → I → # 空格 → Esc → :wq'],
    answer: 'vim jobs.conf', vimKeys: '<C-v>jjI# <Esc>:wq<CR>',
    explain: 'Ctrl+V 选择矩形区域，I 在左边界批量插入。输入时先改第一行，按 Esc 后其余各行才会更新。', commands: ['vim'],
  },
  {
    id: 'vim-macro', title: '录一个宏整理清单', topic: 'Vim 编辑器', level: 3,
    task: '在 `checks.txt` 中给三项检查各加上后缀 ` [ok]`。录制一次宏，再回放它，保存退出。',
    home: { 'checks.txt': 'disk\nqueue\nbackup\n' },
    check: c => c.vim('macro:play:') && quitOk(c) && c.read('checks.txt') === 'disk [ok]\nqueue [ok]\nbackup [ok]\n',
    hints: ['普通模式下 qa 开始录入寄存器 a，再按 q 停止。', '录下在行尾追加后缀、退出插入并向下移动的按键，再用 2@a 处理另外两行。', 'vim checks.txt → qa → A [ok] → Esc → jq → 2@a → :wq'],
    answer: 'vim checks.txt', vimKeys: 'qaA [ok]<Esc>jq2@a:wq<CR>',
    explain: '宏保存一串按键。把移动到下一行也录进去，就可以用次数加 @a 在后续行重复同一套编辑操作。', commands: ['vim'],
  },
  {
    id: 'vim-mark', title: '用标记返回待改配置', topic: 'Vim 编辑器', level: 2,
    task: '在 `limits.ini` 首行设置标记，去文件末尾查看推荐值，再跳回标记，把首行改成 `limit=24`。保留其余行，保存退出。',
    home: { 'limits.ini': 'limit=10\nretry=3\ntimeout=5\n# recommended limit=24\n' },
    check: c => c.vim('mark:jump:') && quitOk(c) && c.read('limits.ini') === 'limit=24\nretry=3\ntimeout=5\n# recommended limit=24\n',
    hints: ['小写 ma 将当前位置记为标记 a。', "G 跳至末行，'a 回到标记所在行，f= 再按 l 可到达数值。", "vim limits.ini → ma → G → 'a → f=l → cw24 → Esc → :wq"],
    answer: 'vim limits.ini', vimKeys: "maG'af=lcw24<Esc>:wq<CR>",
    explain: '单引号加标记名回到该行的首个非空字符。反引号加标记名可以回到标记所在的具体列。', commands: ['vim'],
  },
  {
    id: 'vim-named-register', title: '留一份可随时粘贴的模板', topic: 'Vim 编辑器', level: 2,
    task: '把 `services.ini` 首行复制到命名寄存器。删除第二行 old=true 后，把保存的首行粘贴到 [replica] 下面，再保存退出。',
    home: { 'services.ini': 'enabled=true\nold=true\n[replica]\n' },
    check: c => c.vim('register:write:') && c.vim('register:read:') && quitOk(c) && c.read('services.ini') === 'enabled=true\n[replica]\nenabled=true\n',
    hints: ['在 yy 前加双引号和小写字母即可指定寄存器。', 'dd 会更新默认寄存器，刚才另存的命名寄存器仍可用于粘贴。', 'vim services.ini → "ayy → jdd → "ap → :wq'],
    answer: 'vim services.ini', vimKeys: '"ayyjdd"ap:wq<CR>',
    explain: '在复制和粘贴前指定同一个寄存器，就能在两次操作之间继续剪切其他内容。', commands: ['vim'],
  },
]
