# Shell Dojo · Linux 每日一练

纯前端的 Linux 命令练习工具：网页里有一个模拟终端，敲命令后右侧文件树会实时用动画展示效果。不连接任何真实机器。

## 运行

```bash
source ~/.nvm/nvm.sh
npm install
npm run dev        # 开发：http://<主机>:5173
npm run build      # 打包到 dist/，纯静态文件，可直接用 nginx 托管
npm test           # 引擎测试 + 「每道题的参考答案都能通过判题」测试
```

## 功能

- **三条练习路线**：通用入门 / 网络安全（日志分析、入侵排查、安全加固）/ 运维 SRE（磁盘、进程端口、服务、备份、定时任务）。首次进入选择方向，每日 5 题 = 3 道专业题 + 2 道通用题（只选通用则 5 道通用），配合间隔重复复习。
- **变式复习**：全部 97 道内置题都会按已完成次数更换目录、文件、日志、IP、PID、端口或计划任务时间。重置当前题会恢复这一轮的初始数据。
- **多步关卡**：在「题库 → 多步关卡」可进入两道四步关卡（异常监听处置、报表服务恢复）及六步网关应急响应。每关共用一台模拟主机，操作记录可回看推进或退回某一步的命令，通关时统一记录成绩。
- **进程与端口**：在右侧切换到「进程与端口」，可查看 CPU、内存、监听端口和所属进程。停止或启动服务后，面板同步显示进程和端口变化。
- **Vim 模拟器**：普通 / 插入 / 可视 / 命令行模式，移动、操作符 + 文本对象、撤销重做、`.` 重复、搜索替换和 `:wq`。可用 `qa` / `@a` 录制与回放宏，用 `ma` 设置局部标记，用命名寄存器保存文本，用 `Ctrl+V` 选中矩形区域进行批量编辑。题库有对应练习，编辑时右侧显示键位速查。
- **Shell 脚本**：变量、`$(...)` 命令替换、`$((...))` 算术、`{a,b}` / `{1..10}` 花括号展开、`if` / `for` / `while` / `until` / `case`、函数、数组、`[ ]` / `[[ ]]`、`read`、here-doc、执行脚本（`./x.sh` 需要执行权限）与位置参数。终端支持多行输入（`> ` 续行提示符），死循环会被自动中止。行为与真实 bash 逐条比对过（`src/engine/__fixtures__/bash-ref.json`）。
- **做错时的具体反馈**：题目开始时在影子环境里把参考答案跑一遍得到「正确状态」，每条命令后自动对比，指出差在哪（缺文件、第几行多了什么、`>` 覆盖了原内容、权限缺哪一位、删错 / 改错了文件、结束了不该结束的进程……），只描述差异、不泄露答案；点「检查」或在终端输入 `check` 查看全部。不需要为每道题手写提示。
- **终端技巧**：Tab 补全、↑↓ 历史、`Ctrl+R` 反向搜索、`!!` / `!$` / `!n` 历史展开、`Ctrl+A/E/U/K/W/L`。
- **模拟系统**：权限与 `sudo`（读 root 文件、写系统目录、杀别人的进程都需要 sudo）、SUID / chattr 属性、进程表、监听端口、systemd 服务、登录记录、磁盘空间（文件可设模拟大小，`df` 随之变化）。
- **约 90 个命令**：ls cd cp mv rm find grep awk sed sort uniq cut tr xargs tee diff tar ps top kill ss netstat lsof systemctl journalctl crontab df du free last userdel passwd chown chattr lsattr sha256sum base64 stat file strings vim ……（终端里输入 `help` 查看全部）。

## 目录结构

```
src/
  engine/            模拟 Linux（与界面无关，可单独测试）
    fs.ts            不可变虚拟文件系统（结构共享 + diff）
    parser.ts        bash 语法 → 语法树（复合命令、here-doc、不完整输入检测）
    interp.ts        解释器：展开、复合命令、重定向、内置命令、脚本执行
    arith.ts         $(( )) 算术求值
    shell.ts         Shell 状态（文件系统、权限、历史）与入口
    commands/        命令实现（files / text / awk / sed / sys / more / misc）
    vim/             Vim 模拟器（纯逻辑，按需加载）
  challenges/
    data.ts          通用基础题 + 汇总所有题库
    vim.ts           Vim 题
    shortcuts.ts     终端技巧题
    security.ts      网络安全题
    ops.ts           运维题
    scripts.ts       Shell 脚本题
    scenarios.ts     多步场景关卡
    variants*.ts     复习变式生成器
    feedback.ts      做错时的反馈：参考状态推算与差异诊断
    fixtures.ts      公共素材（/etc/passwd、auth.log、nginx 日志生成器……）
    types.ts         题目格式与判题辅助（CheckCtx）
  store/             zustand：session（当前会话）、progress（进度，存 localStorage）
  components/        界面：TerminalPane（xterm.js + 自写行编辑器）、FileTree、ChallengeCard、Library…
```

## 加一道题

在 `src/challenges/data.ts` 的数组里加一项：

```ts
{
  id: 'grep-warn',
  title: '找警告',
  topic: '搜索过滤',
  level: 2,
  task: '找出 `app.log` 中所有 `WARN` 行，保存到 `warn.txt`。',
  home: { 'app.log': '...' },                  // 家目录初始内容
  check: (c) => c.lines('warn.txt').length === 2, // 只检查结果，不限写法
  hints: ['提示1', '提示2', 'grep WARN app.log > warn.txt'],  // 第 3 条是答案
  answer: 'grep WARN app.log > warn.txt',
  explain: '知识点讲解……',
  commands: ['grep'],
}
```

- 归属路线：`tracks: ['security']`（不写默认是通用）。
- 系统目录里的文件：`extra: { '/var/log': { 'auth.log': fileSpec(内容, { owner: 'root', mode: 0o640 }) } }`。
- 进程 / 服务 / 登录记录：`system: { procs: [...], services: [...], logins: [...] }`。
- Vim 题：`answer: 'vim 文件'` + `vimKeys: '/debug<CR>cwtrue<Esc>:wq<CR>'`，判题可用 `c.vim('quit')` 等事件。

然后跑 `npm test`：会自动验证每道题的参考答案（含 Vim 按键）都能通过判题，并且什么都不做时不会误判通过。

## 性能设计

- 打字不经过 React，由 xterm.js 处理，使用 WebGL 渲染。
- 文件系统不可变、结构共享，一次修改只复制变化的路径；界面行组件按引用 memo，只重绘变化的行。
- 文件树行高固定，按 `translateY(序号 × 行高)` 定位，位置变化交给 CSS transition（GPU 合成），不读取 DOM 布局。
- 只渲染可视区域内的行，上千个文件也不影响动画。
- 动画只改 `transform` / `opacity` / `translate`；系统开启"减少动画"时自动降级。
