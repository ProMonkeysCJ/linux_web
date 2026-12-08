import { useEffect, useRef } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { useSession, getShell, currentChallenge, nextLabel } from '../store/session'
import { useProgress } from '../store/progress'
import { prettyPath, getNode, resolvePath, sortedChildren } from '../engine/fs'
import { commandNames } from '../engine/commands'
import { builtinNames } from '../engine/interp'

const COMPLETIONS = [...new Set([...commandNames, ...builtinNames.filter((n) => /^[a-z]/.test(n)), 'for', 'while', 'until', 'if', 'case', 'function'])].sort()
import { stripAnsi, flattenForHistory } from '../engine/shell'
import { strWidth, charWidth } from '../lib/text'
import { bus } from '../lib/bus'
import type { VimSession as VimSessionT } from '../engine/vim'

const THEME = {
  background: '#0b0e14',
  foreground: '#d7dde8',
  cursor: '#67e8f9',
  cursorAccent: '#0b0e14',
  selectionBackground: 'rgba(103, 232, 249, 0.22)',
  black: '#1e2430',
  red: '#f87171',
  green: '#34d399',
  yellow: '#fbbf24',
  blue: '#60a5fa',
  magenta: '#c084fc',
  cyan: '#22d3ee',
  white: '#cbd5e1',
  brightBlack: '#64748b',
  brightRed: '#fca5a5',
  brightGreen: '#6ee7b7',
  brightYellow: '#fde68a',
  brightBlue: '#93c5fd',
  brightMagenta: '#d8b4fe',
  brightCyan: '#67e8f9',
  brightWhite: '#f8fafc',
  scrollbarSliderBackground: 'rgba(255, 255, 255, 0.06)',
  scrollbarSliderHoverBackground: 'rgba(255, 255, 255, 0.12)',
  scrollbarSliderActiveBackground: 'rgba(255, 255, 255, 0.16)',
}

const HIST_KEY = 'shell-dojo-history'
const nl = (s: string) => s.replace(/\r?\n/g, '\r\n')
const dim = (s: string) => `\x1b[38;2;100;116;139m${s}\x1b[0m`

/** 渐变色文字（真彩色逐字着色） */
function gradient(s: string, from = [34, 211, 238], to = [167, 139, 250]) {
  const chars = [...s]
  return (
    chars
      .map((ch, i) => {
        const t = chars.length > 1 ? i / (chars.length - 1) : 0
        const c = from.map((f, k) => Math.round(f + (to[k] - f) * t))
        return `\x1b[38;2;${c[0]};${c[1]};${c[2]}m${ch}`
      })
      .join('') + '\x1b[0m'
  )
}

function banner(cols = 80): string {
  const narrow = cols < 52
  const ch = currentChallenge()
  const s = useSession.getState()
  if (ch) {
    const { daily } = useProgress.getState()
    const idx = daily.ids.indexOf(ch.id)
    const where = s.mode === 'daily' && idx >= 0 ? `第 ${idx + 1}/${daily.ids.length} 题` : ch.topic
    return (
      `\r\n  ${gradient('◆')} \x1b[1m${where}\x1b[0m ${dim('·')} \x1b[1;38;2;226;232;240m${ch.title}\x1b[0m\r\n` +
      (narrow
        ? `  ${dim('按题目要求输入命令，help 查看命令')}\r\n\r\n`
        : `  ${dim('按上方题目要求输入命令。')}${dim('help')} ${dim('查看命令 ·')} ${dim('Tab')} ${dim('补全 ·')} ${dim('↑↓')} ${dim('历史')}\r\n\r\n`)
    )
  }
  const art = [
    '   _____ __         ____   ____        _',
    '  / ___// /_  ___  / / /  / __ \\____  (_)___',
    '  \\__ \\/ __ \\/ _ \\/ / /  / / / / __ \\/ / __ \\',
    ' ___/ / / / /  __/ / /  / /_/ / /_/ / / /_/ /',
    '/____/_/ /_/\\___/_/_/  /_____/\\____/_/\\____/',
    '                                  /___/',
  ]
  const intro =
    s.mode === 'daily'
      ? `  ${gradient('✦')} \x1b[1m今日练习已全部完成！\x1b[0m ${dim('这里是自由沙盒，随便敲，敲坏了点「重置」就行。')}`
      : `  ${gradient('✦')} \x1b[1m自由练习模式\x1b[0m ${dim('—— 随便敲，右侧实时可视化。输入')} \x1b[38;2;103;232;249mhelp\x1b[0m ${dim('查看可用命令。')}`
  if (narrow) {
    const short = s.mode === 'daily' ? '今日练习已完成，这里是自由沙盒' : '自由练习：随便敲，输入 help 查看命令'
    return `\r\n  ${gradient('Shell Dojo')}\r\n  ${gradient('✦')} ${dim(short)}\r\n\r\n`
  }
  return '\r\n' + art.map((l) => '  ' + gradient(l)).join('\r\n') + '\r\n\r\n' + intro + '\r\n\r\n'
}

export default function TerminalPane() {
  const hostRef = useRef<HTMLDivElement>(null)
  const cwd = useSession((s) => s.cwd)

  useEffect(() => {
    const host = hostRef.current!
    let disposed = false
    const term = new Terminal({
      fontFamily: '"JetBrains Mono", ui-monospace, Menlo, Consolas, monospace',
      fontSize: 14,
      lineHeight: 1.4,
      letterSpacing: 0,
      cursorBlink: true,
      cursorStyle: 'bar',
      cursorWidth: 2,
      cursorInactiveStyle: 'outline',
      scrollback: 3000,
      theme: THEME,
      allowProposedApi: true,
      smoothScrollDuration: 90,
      customGlyphs: true,
      drawBoldTextInBrightColors: false,
    })
    const fit = new FitAddon()
    term.loadAddon(fit)

    /* ---------------- 行编辑器状态 ---------------- */
    let buf: string[] = []
    let cur = 0
    let cursorRow = 0 // 光标相对于提示符起始行的行偏移
    let history: string[] = []
    try {
      history = JSON.parse(localStorage.getItem(HIST_KEY) ?? '[]')
    } catch { /* ignore */ }
    let histIdx = history.length
    let draft = ''
    // Ctrl+R 反向搜索
    let search: { query: string; idx: number; failed: boolean; saved: string[] } | null = null
    let viaCtrlR = false
    // Vim
    let vim: VimSessionT | null = null
    let vimLogSeen = 0
    let VimCtor: typeof VimSessionT | null = null
    const loadVim = () => import('../engine/vim').then((m) => (VimCtor = m.VimSession))

    // 多行输入：命令没写完时（for 缺 done、引号没闭合……）先攒起来，显示 PS2 提示符「> 」
    let pending: string | null = null
    const PS2 = '\x1b[38;2;100;116;139m>\x1b[0m '
    const prompt = () => (pending !== null ? PS2 : getShell().prompt())

    /** 重绘当前输入行（支持自动换行与中文宽字符） */
    const searchPrompt = () =>
      search ? `\x1b[38;2;148;163;184m(${search.failed ? 'failed ' : ''}reverse-i-search)\x1b[0m\`\x1b[38;2;251;191;36m${search.query}\x1b[0m': ` : ''
    const render = () => {
      const cols = term.cols
      const p = search ? searchPrompt() : prompt()
      const pw = strWidth(stripAnsi(p))
      const text = buf.join('')
      const total = pw + strWidth(text)
      let out = ''
      if (cursorRow > 0) out += `\x1b[${cursorRow}A`
      out += '\r\x1b[J' + p + text
      if (total > 0 && total % cols === 0) out += ' \b' // 处理行尾挂起换行
      const endRow = Math.floor(total / cols)
      const curOff = pw + strWidth(buf.slice(0, cur).join(''))
      const curRow = Math.floor(curOff / cols)
      const curCol = curOff % cols
      if (endRow > curRow) out += `\x1b[${endRow - curRow}A`
      out += '\r' + (curCol ? `\x1b[${curCol}C` : '')
      cursorRow = curRow
      term.write(out)
    }

    const newPrompt = () => {
      buf = []
      cur = 0
      cursorRow = 0
      term.write(prompt())
    }

    const finishLine = () => {
      // 把光标移到输入末尾再换行
      cur = buf.length
      render()
      term.write('\r\n')
      cursorRow = 0
    }

    const submit = () => {
      const typed = buf.join('')
      finishLine()
      const line = pending !== null ? pending + '\n' + typed : typed
      if (line.trim() && getShell().needsMore(line)) {
        pending = line
        newPrompt()
        return
      }
      pending = null
      const histLine = flattenForHistory(line)
      if (histLine.trim()) {
        if (history[history.length - 1] !== histLine) history.push(histLine)
        if (history.length > 300) history = history.slice(-300)
        try {
          localStorage.setItem(HIST_KEY, JSON.stringify(history))
        } catch { /* ignore */ }
      }
      histIdx = history.length
      draft = ''
      const before = useSession.getState()
      const wasSolved = before.solved
      const epoch = before.epoch
      const via = viaCtrlR ? 'ctrl-r' : undefined
      viaCtrlR = false
      const r = useSession.getState().run(line, via)
      if (r.clear) term.write('\x1b[2J\x1b[3J\x1b[H')
      if (r.output) {
        term.write(nl(r.output))
        if (!r.output.endsWith('\n')) term.write('\r\n')
      }
      const after = useSession.getState()
      if (!wasSolved && after.solved && after.epoch === epoch) {
        term.write(
          `\r\n  \x1b[1;38;2;52;211;153m✔ 任务完成！\x1b[0m ${dim('输入')} \x1b[38;2;103;232;249mnext\x1b[0m ${dim('或点击「' + nextLabel(after) + '」继续。')}\r\n\r\n`,
        )
      } else if (after.feedback && !after.feedback.full && after.feedback.tick !== before.feedback?.tick && after.epoch === epoch) {
        // 做错时的简短提示：只显示第一条，详情看题目卡片或输入 check
        const fb = after.feedback.items
        const more = fb.length > 1 ? dim(`（还有 ${fb.length - 1} 处，输入 check 查看）`) : ''
        term.write(`  \x1b[38;2;251;191;36m↳ 还差一点：\x1b[0m\x1b[38;2;253;230;138m${fb[0].text}\x1b[0m${more}\r\n`)
      }
      // 如果触发了切题（next），由 epoch 订阅负责重绘
      if (r.special === 'next' && after.solved) return
      if (r.special === 'vim' && r.vim) {
        enterVim(r.vim.path, r.vim.content, r.sudo.includes('vim') || r.sudo.includes('vi') || r.commands.some((c) => c[0] === 'crontab'))
        return
      }
      newPrompt()
    }

    /* ---------------- Vim ---------------- */
    const enterVim = async (path: string, content: string | null, asRoot: boolean) => {
      if (!VimCtor) await loadVim()
      const sh = getShell()
      vim = new VimCtor!({
        path,
        content,
        rows: term.rows,
        cols: term.cols,
        displayPath: (abs) => {
          const rel = abs.startsWith(sh.cwd + '/') ? abs.slice(sh.cwd.length + 1) : prettyPath(abs)
          return rel
        },
        onSave: (p, c) => {
          const was = sh.sudo
          sh.sudo = asRoot || was
          try {
            sh.writeFile(p, c)
            return null
          } catch (e) {
            const msg = (e as Error).message
            return msg.includes('Permission') ? `"${prettyPath(p)}" E212: Can't open file for writing（权限不足？用 sudo vim 打开）` : `"${prettyPath(p)}" ${msg}`
          } finally {
            sh.sudo = was
          }
        },
      })
      vimLogSeen = 0
      term.write('\x1b[?1049h\x1b[H\x1b[2J')
      term.write(vim.render())
      syncVim()
    }
    const syncVim = () => {
      if (!vim) return
      const st = useSession.getState()
      const events = vim.log.slice(vimLogSeen)
      vimLogSeen = vim.log.length
      if (vim.done) {
        st.setVim(null)
        const wasSolved = st.solved
        if (events.length) st.vimEvents(events)
        vim = null
        term.write('\x1b[?1049l\x1b[5 q')
        cursorRow = 0
        const after = useSession.getState()
        if (!wasSolved && after.solved)
          term.write(`\r\n  \x1b[1;38;2;52;211;153m✔ 任务完成！\x1b[0m ${dim('输入')} \x1b[38;2;103;232;249mnext\x1b[0m ${dim('或点击「' + nextLabel(after) + '」继续。')}\r\n\r\n`)
        newPrompt()
        return
      }
      st.setVim({ mode: vim.mode, pending: vim.pendingKeys, path: '' })
      if (events.length) st.vimEvents(events)
    }
    const feedVim = (data: string) => {
      if (!vim) return
      vim.feed(data)
      if (!vim.done) term.write(vim.render())
      syncVim()
    }

    /* ---------------- Tab 补全 ---------------- */
    const complete = () => {
      const left = buf.slice(0, cur).join('')
      const m = /(\S*)$/.exec(left)!
      const word = m[1]
      const isCmd = left.slice(0, left.length - word.length).trim() === '' || /([|;&({]|\b(do|then|else|elif|if|while|until|sudo|time))\s*$/.test(left.slice(0, left.length - word.length))
      let candidates: { text: string; dir: boolean }[] = []
      let base = ''
      let prefix = word
      if (isCmd && !word.includes('/')) {
        candidates = COMPLETIONS.filter((c) => c.startsWith(word)).map((c) => ({ text: c, dir: false }))
      } else {
        const sh = getShell()
        const slash = word.lastIndexOf('/')
        base = slash >= 0 ? word.slice(0, slash + 1) : ''
        prefix = slash >= 0 ? word.slice(slash + 1) : word
        const dirAbs = resolvePath(sh.cwd, base === '' ? '.' : base.replace(/^~(?=\/|$)/, sh.env.HOME))
        const dir = getNode(sh.root, dirAbs)
        if (dir && dir.type === 'dir')
          candidates = sortedChildren(dir)
            .filter((c) => c.name.startsWith(prefix) && (prefix.startsWith('.') || !c.name.startsWith('.')))
            .map((c) => ({ text: c.name, dir: c.type === 'dir' }))
      }
      if (!candidates.length) return
      const insert = (s: string) => {
        const chars = [...s]
        buf.splice(cur, 0, ...chars)
        cur += chars.length
      }
      const escape = (s: string) => s.replace(/([ '"\\()&;|<>*?])/g, '\\$1')
      if (candidates.length === 1) {
        const c = candidates[0]
        insert(escape(c.text.slice(prefix.length)) + (c.dir ? '/' : ' '))
        render()
        return
      }
      // 公共前缀
      let common = candidates[0].text
      for (const c of candidates) while (!c.text.startsWith(common)) common = common.slice(0, -1)
      if (common.length > prefix.length) {
        insert(escape(common.slice(prefix.length)))
        render()
        return
      }
      // 列出候选
      finishLine()
      const items = candidates.map((c) => (c.dir ? `\x1b[1;38;2;96;165;250m${c.text}/\x1b[0m` : c.text))
      const width = Math.max(...candidates.map((c) => strWidth(c.text) + (c.dir ? 1 : 0))) + 2
      const perRow = Math.max(1, Math.floor(term.cols / width))
      let out = ''
      items.forEach((it, i) => {
        const w = strWidth(candidates[i].text) + (candidates[i].dir ? 1 : 0)
        out += it + ((i + 1) % perRow === 0 || i === items.length - 1 ? '\r\n' : ' '.repeat(width - w))
      })
      term.write(out)
      const keep = buf.slice()
      const keepCur = cur
      newPrompt()
      buf = keep
      cur = keepCur
      render()
    }

    /* ---------------- 键盘输入 ---------------- */
    const wordLeft = () => {
      let i = cur
      while (i > 0 && buf[i - 1] === ' ') i--
      while (i > 0 && buf[i - 1] !== ' ') i--
      return i
    }
    const wordRight = () => {
      let i = cur
      while (i < buf.length && buf[i] === ' ') i++
      while (i < buf.length && buf[i] !== ' ') i++
      return i
    }

    const handleSeq = (seq: string) => {
      switch (seq) {
        case '\x1b[A': // ↑
          if (histIdx > 0) {
            if (histIdx === history.length) draft = buf.join('')
            histIdx--
            buf = [...history[histIdx]]
            cur = buf.length
            render()
          }
          return
        case '\x1b[B': // ↓
          if (histIdx < history.length) {
            histIdx++
            buf = [...(histIdx === history.length ? draft : history[histIdx])]
            cur = buf.length
            render()
          }
          return
        case '\x1b[C':
          if (cur < buf.length) {
            cur++
            render()
          }
          return
        case '\x1b[D':
          if (cur > 0) {
            cur--
            render()
          }
          return
        case '\x1b[H':
        case '\x1bOH':
        case '\x1b[1~':
          cur = 0
          render()
          return
        case '\x1b[F':
        case '\x1bOF':
        case '\x1b[4~':
          cur = buf.length
          render()
          return
        case '\x1b[3~': // Delete
          if (cur < buf.length) {
            buf.splice(cur, 1)
            render()
          }
          return
        case '\x1b[1;5D':
        case '\x1bb':
          cur = wordLeft()
          render()
          return
        case '\x1b[1;5C':
        case '\x1bf':
          cur = wordRight()
          render()
          return
      }
    }

    const handleChar = (ch: string) => {
      switch (ch) {
        case '\r':
        case '\n':
          submit()
          return
        case '\x7f':
        case '\b':
          if (cur > 0) {
            buf.splice(cur - 1, 1)
            cur--
            render()
          }
          return
        case '\t':
          complete()
          return
        case '\x03': // Ctrl+C
          cur = buf.length
          render()
          term.write('\x1b[38;2;100;116;139m^C\x1b[0m\r\n')
          histIdx = history.length
          pending = null
          newPrompt()
          return
        case '\x0c': // Ctrl+L
          term.write('\x1b[2J\x1b[3J\x1b[H')
          cursorRow = 0
          render()
          return
        case '\x01':
          cur = 0
          render()
          return
        case '\x05':
          cur = buf.length
          render()
          return
        case '\x15': // Ctrl+U
          buf.splice(0, cur)
          cur = 0
          render()
          return
        case '\x0b': // Ctrl+K
          buf.splice(cur)
          render()
          return
        case '\x17': {
          // Ctrl+W
          const i = wordLeft()
          buf.splice(i, cur - i)
          cur = i
          render()
          return
        }
        case '\x12': // Ctrl+R
          startSearch()
          return
        case '\x04': // Ctrl+D
          if (!buf.length) {
            term.write('\r\n' + dim('（这里退不出去哦 😄）') + '\r\n')
            newPrompt()
          }
          return
      }
      if (ch < ' ' && ch !== '\t') return
      buf.splice(cur, 0, ch)
      cur++
      // 快速路径：在行尾追加且不换行时直接输出，避免整行重绘
      const p = stripAnsi(prompt())
      const total = strWidth(p) + strWidth(buf.join(''))
      if (cur === buf.length && total % term.cols !== 0 && Math.floor((total - charWidth(ch)) / term.cols) === Math.floor(total / term.cols)) term.write(ch)
      else render()
    }

    const historySearch = (from: number, q: string): number => {
      if (!q) return -1
      for (let k = Math.min(from, history.length - 1); k >= 0; k--) if (history[k].includes(q)) return k
      return -1
    }
    const startSearch = () => {
      search = { query: '', idx: history.length, failed: false, saved: buf.slice() }
      buf = []
      cur = 0
      render()
    }
    const updateSearch = (from: number) => {
      if (!search) return
      const k = historySearch(from, search.query)
      if (k >= 0) {
        search.idx = k
        search.failed = false
        buf = [...history[k]]
        cur = Math.max(0, history[k].indexOf(search.query))
      } else search.failed = !!search.query
      render()
    }
    /** 结束搜索：accept=true 把匹配结果放到命令行 */
    const endSearch = (accept: boolean) => {
      if (!search) return
      const saved = search.saved
      const matched = !search.failed && search.query !== '' && search.idx < history.length
      search = null
      if (!accept || !matched) {
        buf = accept && matched ? buf : saved
      } else viaCtrlR = true
      cur = buf.length
      render()
    }
    const handleSearchKey = (k: string) => {
      if (!search) return
      if (k === '\x12') return updateSearch(search.idx - 1) // 再按 Ctrl+R 找更早的
      if (k === '\r' || k === '\n') {
        const ok = !search.failed && search.query !== ''
        endSearch(true)
        if (ok) submit()
        return
      }
      if (k === '\x03' || k === '\x07') return endSearch(false) // Ctrl+C / Ctrl+G 取消
      if (k === '\x7f' || k === '\b') {
        search.query = [...search.query].slice(0, -1).join('')
        return updateSearch(history.length - 1)
      }
      if (k.startsWith('\x1b') || k === '\x01' || k === '\x05' || k === '\t') {
        endSearch(true)
        if (k.startsWith('\x1b[')) handleSeq(k)
        return
      }
      if (k < ' ') return
      search.query += k
      updateSearch(search.idx === history.length ? history.length - 1 : search.idx)
    }

    const onData = (data: string) => {
      if (vim) return feedVim(data)
      if (search) {
        let i = 0
        while (i < data.length) {
          const m = data[i] === '\x1b' ? /^\x1b(\[[0-9;]*[A-Za-z~]|O[A-Za-z])?/.exec(data.slice(i))! : null
          const k = m ? m[0] : String.fromCodePoint(data.codePointAt(i)!)
          i += k.length
          if (search) handleSearchKey(k)
          else onData(data.slice(i - k.length))
          if (!search) {
            // 搜索结束后剩余输入按普通方式处理
            if (i < data.length) onData(data.slice(i))
            return
          }
        }
        return
      }
      let i = 0
      while (i < data.length) {
        if (data[i] === '\x1b') {
          const m = /^\x1b(\[[0-9;]*[A-Za-z~]|O[A-Za-z]|[bf])/.exec(data.slice(i))
          if (m) {
            handleSeq(m[0])
            i += m[0].length
            continue
          }
          i++
          continue
        }
        const cp = data.codePointAt(i)!
        const ch = String.fromCodePoint(cp)
        handleChar(ch === '\r\n' ? '\r' : ch)
        i += ch.length
        if (ch === '\r' && data[i] === '\n') i++
      }
    }

    const onType = (text: string) => {
      if (vim) return
      if (search) endSearch(false)
      // 外部「插入命令」：替换当前输入
      buf = [...text]
      cur = buf.length
      render()
      term.focus()
    }

    /* ---------------- 挂载 ---------------- */
    let ro: ResizeObserver | null = null
    let raf = 0
    let fitTimer = 0
    // 尺寸变化停止后再重算（避免上方卡片展开动画期间每帧重排终端）
    const doFit = () => {
      clearTimeout(fitTimer)
      fitTimer = window.setTimeout(() => (raf = requestAnimationFrame(() => {
        if (disposed || !host.clientWidth) return
        try {
          fit.fit()
          getShell().env.COLUMNS = String(term.cols)
          if (vim) {
            vim.resize(term.rows, term.cols)
            term.write(vim.render())
          }
        } catch { /* ignore */ }
      })), 120)
    }

    const unsubs: (() => void)[] = []
    ;(async () => {
      try {
        await Promise.all([document.fonts.load('14px "JetBrains Mono"'), document.fonts.load('bold 14px "JetBrains Mono"')])
      } catch { /* ignore */ }
      if (disposed) return
      term.open(host)
      term.attachCustomKeyEventHandler((event) => {
        if (vim && (vim.mode === 'normal' || vim.mode.startsWith('visual')) &&
            event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey && event.code === 'KeyV') {
          event.preventDefault()
          if (event.type === 'keydown') feedVim('\x16')
          return false
        }
        return true
      })
      try {
        const { WebglAddon } = await import('@xterm/addon-webgl')
        if (disposed) return
        const webgl = new WebglAddon()
        webgl.onContextLoss(() => webgl.dispose())
        term.loadAddon(webgl)
        // 自检：部分设备/驱动下 WebGL 画布没有按像素密度放大，文字会被放大并裁掉。
        // 发现画布像素尺寸和 CSS 尺寸 × devicePixelRatio 对不上时，退回 DOM 渲染器。
        const verify = () => {
          if (disposed) return
          const c = host.querySelector<HTMLCanvasElement>('.xterm-screen canvas:not(.xterm-link-layer)')
          if (!c) return
          const want = Math.round(c.getBoundingClientRect().width * devicePixelRatio)
          if (want > 0 && Math.abs(c.width - want) > 2) {
            console.warn(`WebGL 画布尺寸异常（${c.width} ≠ ${want}），改用 DOM 渲染`)
            webgl.dispose()
            fit.fit()
          }
        }
        setTimeout(() => requestAnimationFrame(verify), 300)
      } catch (e) {
        console.warn('WebGL 渲染不可用，回退到 DOM 渲染', e)
      }
      fit.fit()
      getShell().env.COLUMNS = String(term.cols)
      ro = new ResizeObserver(doFit)
      ro.observe(host)
      term.onData(onData)
      term.write(banner(term.cols))
      const ch0 = currentChallenge()
      if (ch0?.history) {
        history = [...history.filter((h) => !ch0.history!.includes(h)), ...ch0.history]
        histIdx = history.length
      }
      newPrompt()
      term.focus()
      // 空闲时预加载 Vim 模块，第一次打开 vim 不用等
      const ric = (window as unknown as { requestIdleCallback?: (cb: () => void) => void }).requestIdleCallback
      if (ric) ric(() => void loadVim())
      else setTimeout(() => void loadVim(), 2000)

      // 切题 / 重置时清屏
      unsubs.push(
        useSession.subscribe((s, prev) => {
          if (s.epoch !== prev.epoch) {
            if (vim) {
              vim = null
              term.write('\x1b[?1049l\x1b[5 q')
              useSession.getState().setVim(null)
            }
            search = null
            viaCtrlR = false
            pending = null
            const ch = currentChallenge()
            if (ch?.history) {
              history = [...history.filter((h) => !ch.history!.includes(h)), ...ch.history]
              histIdx = history.length
            }
            term.write('\x1b[2J\x1b[3J\x1b[H')
            getShell().env.COLUMNS = String(term.cols)
            term.write(banner(term.cols))
            newPrompt()
            term.focus()
          }
        }),
      )
      unsubs.push(bus.on('type', onType))
      unsubs.push(bus.on('focus', () => term.focus()))
    })()

    return () => {
      disposed = true
      clearTimeout(fitTimer)
      cancelAnimationFrame(raf)
      ro?.disconnect()
      unsubs.forEach((u) => u())
      term.dispose()
    }
  }, [])

  return (
    <div className="panel panel-solid flex min-h-0 flex-1 flex-col overflow-hidden" onClick={() => bus.emit('focus')}>
      <div className="flex h-10 shrink-0 items-center gap-3 border-b border-white/[0.06] px-4">
        <div className="flex gap-1.5">
          <span className="h-3 w-3 rounded-full bg-[#ff5f57]/90" />
          <span className="h-3 w-3 rounded-full bg-[#febc2e]/90" />
          <span className="h-3 w-3 rounded-full bg-[#28c840]/90" />
        </div>
        <div className="flex-1 truncate text-center font-mono text-[12px] text-slate-400">
          user@dojo: <span className="text-sky-300/90">{prettyPath(cwd)}</span>
        </div>
        <div className="hidden items-center gap-1.5 text-[11px] text-slate-500 xl:flex">
          <span className="kbd">Tab</span>补全
          <span className="kbd ml-1.5">↑↓</span>历史
          <span className="kbd ml-1.5">^R</span>搜索
          <span className="kbd ml-1.5">^C</span>取消
        </div>
      </div>
      <div className="relative min-h-0 flex-1 px-3 pb-2 pt-1">
        <div ref={hostRef} className="h-full w-full" />
      </div>
    </div>
  )
}

