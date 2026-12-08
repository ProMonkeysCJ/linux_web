import { AnimatePresence, motion } from 'motion/react'
import { nextLabel, useSession } from '../store/session'
import { challengeMap } from '../challenges/data'
import type { Challenge } from '../challenges/types'
import { answerLines } from '../challenges/session'
import { useProgress } from '../store/progress'
import { Rich } from '../lib/rich'
import { Bulb, Reset, Key, Arrow, Check, Scan } from './icons'
import type { FeedbackItem } from '../challenges/feedback'
import Celebration from './Celebration'
import { bus } from '../lib/bus'

const LEVEL = ['', '入门', '进阶', '挑战']

/** 成功面板里展示的参考写法：多步用 → 串起来，Vim 题附上按键 */
function refAnswer(ch: Challenge): string {
  const lines = answerLines(ch)
  if (ch.vimKeys) return `${lines[0]} → ${ch.vimKeys.replace(/<CR>/g, '⏎').replace(/<Esc>/g, ' Esc ')}`
  return lines.length <= 3 ? lines.join(' → ') : lines.slice(-2).join(' → ')
}
const ease = [0.22, 1, 0.36, 1] as const

export default function ChallengeCard() {
  const ch = useSession((s) => s.challenge)
  const mode = useSession((s) => s.mode)

  return (
    <div className="relative shrink-0">
      <AnimatePresence mode="wait" initial={false}>
        {ch ? (
          <motion.div
            key={ch.id}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0, transition: { duration: 0.28, ease } }}
            exit={{ opacity: 0, y: -6, transition: { duration: 0.12, ease: 'easeIn' } }}
          >
            <TaskCard ch={ch} />
          </motion.div>
        ) : (
          <motion.div
            key={'empty-' + mode}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0, transition: { duration: 0.28, ease } }}
            exit={{ opacity: 0, y: -6, transition: { duration: 0.12, ease: 'easeIn' } }}
          >
            {mode === 'daily' ? <DailyDone /> : <FreeCard />}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function TaskCard({ ch }: { ch: Challenge }) {
  const mode = useSession((s) => s.mode)
  const solved = useSession((s) => s.solved)
  const hintLevel = useSession((s) => s.hintLevel)
  const revealed = useSession((s) => s.revealed)
  const continueLabel = useSession(nextLabel)
  const completed = useSession((s) => s.completedSteps)
  const grade = useSession((s) => s.grade)
  const step = ch.steps?.[completed]
  const wins = useSession((s) => s.wins)
  const { hint, reveal, reset, next } = useSession.getState()
  const feedback = useSession((s) => s.feedback)
  const daily = useProgress((s) => s.daily)
  const days = useProgress((s) => s.days)
  const rec = useProgress((s) => s.records[ch.id])
  const doneToday = days[daily.date] ?? []
  const varied = ch !== challengeMap[ch.id]
  const isReview = varied || (!!rec && rec.last !== daily.date)

  return (
    <div className={`panel overflow-hidden transition-[border-color] duration-500 ${solved ? 'ring-gradient border-transparent' : ''}`}>
      {/* 顶部光带 */}
      <div
        className={`absolute inset-x-0 top-0 h-px transition-opacity duration-700 ${solved ? 'opacity-100' : 'opacity-60'}`}
        style={{ background: solved ? 'linear-gradient(90deg,transparent,#34d399,#22d3ee,transparent)' : 'linear-gradient(90deg,transparent,rgba(34,211,238,.5),rgba(167,139,250,.5),transparent)' }}
      />
      <div className="p-5 pb-4">
        {/* 进度 & 标签 */}
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {mode === 'daily' && (
            <div className="mr-1 flex items-center gap-1">
              {daily.ids.map((id) => {
                const done = doneToday.includes(id)
                const active = id === ch.id
                return (
                  <motion.span
                    key={id}
                    layout
                    className={`h-1.5 rounded-full ${active ? 'w-6' : 'w-3'} ${
                      done ? 'bg-gradient-to-r from-emerald-400 to-cyan-400' : active ? 'bg-gradient-to-r from-cyan-400 to-violet-400' : 'bg-white/10'
                    }`}
                    transition={{ type: 'spring', stiffness: 500, damping: 35 }}
                  />
                )
              })}
              <span className="ml-1.5 text-[11px] tabular-nums text-slate-500">
                {daily.ids.indexOf(ch.id) + 1}/{daily.ids.length}
              </span>
            </div>
          )}
          {mode === 'library' && (
            <button onClick={() => useSession.getState().browse()} className="text-[11px] text-slate-500 transition-colors hover:text-slate-300">
              ← 题库
            </button>
          )}
          <Chip className="border-sky-400/20 bg-sky-400/[0.07] text-sky-200">{ch.topic}</Chip>
          <Chip className="border-white/10 bg-white/[0.03] text-slate-300">
            <span className="mr-1 inline-flex gap-[2px]">
              {[1, 2, 3].map((i) => (
                <span key={i} className={`h-1.5 w-1.5 rounded-full ${i <= ch.level ? 'bg-amber-300' : 'bg-white/15'}`} />
              ))}
            </span>
            {LEVEL[ch.level]}
          </Chip>
          {isReview && <Chip className="border-violet-400/25 bg-violet-400/10 text-violet-200">{varied ? '变式复习' : '复习'}</Chip>}
          <div className="ml-auto flex gap-1">
            {ch.commands.map((c) => (
              <span key={c} className="rounded-md bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10.5px] text-slate-400">
                {c}
              </span>
            ))}
          </div>
        </div>

        <h1 className="text-[21px] font-semibold tracking-tight text-slate-50">{ch.title}</h1>
        <p className="mt-2 text-[14.5px] leading-7 text-slate-300">
          <Rich text={ch.task} />
        </p>

        {ch.steps && (
          <div className="mt-3 border-t border-white/[0.07] pt-3">
            <ol aria-label="关卡时间线" className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {ch.steps.map((item, i) => (
                <li key={item.title} aria-current={i === completed ? 'step' : undefined}
                  className={`flex items-center gap-1.5 text-[12px] ${i < completed ? 'text-emerald-300' : i === completed ? 'font-semibold text-cyan-200' : 'text-slate-500'}`}>
                  <span className="font-mono">{i < completed ? '✓' : i + 1}</span>{item.title}
                </li>
              ))}
            </ol>
            <div aria-live="polite" className="mt-1.5 text-[14px] leading-6 text-slate-200">
              {step && <Rich text={step.task} />}
            </div>
            <StepHistory steps={ch.steps} />
          </div>
        )}

        {/* 提示 */}
        <AnimatePresence initial={false}>
          {hintLevel > 0 && !solved && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.3, ease }}
              className="overflow-hidden"
            >
              <div className="mt-3 space-y-1.5">
                {(step?.hints ?? ch.hints).slice(0, hintLevel).map((h, i) => (
                  <motion.div
                    key={i}
                    initial={{ opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: 0.3, ease }}
                    className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-[13px] ${
                      i === 2 ? 'border-amber-400/20 bg-amber-400/[0.06] text-amber-100' : 'border-white/[0.06] bg-white/[0.025] text-slate-300'
                    }`}
                  >
                    <span className={`mt-0.5 text-[10px] font-bold ${i === 2 ? 'text-amber-300' : 'text-cyan-300'}`}>{i === 2 ? '答案' : `提示 ${i + 1}`}</span>
                    {i === 2 && ch.vimKeys ? (
                      <span className="min-w-0 break-words">
                        <button onClick={() => bus.emit('type', answerLines(ch)[0])} title="填入打开文件的命令"
                          className="font-mono text-amber-100 underline underline-offset-4">{answerLines(ch)[0]}</button>
                        <span className="ml-2">打开后按 </span>
                        <kbd className="whitespace-pre-wrap font-mono">{ch.vimKeys.replaceAll('<CR>', '⏎').replaceAll('<Esc>', ' Esc ').replace(/<C-(.)>/g, ' Ctrl+$1 ')}</kbd>
                      </span>
                    ) : i === 2 ? (
                      <button
                        onClick={() => bus.emit('type', h)}
                        title="点击填入终端"
                        className="font-mono text-amber-100 underline decoration-amber-300/30 decoration-dashed underline-offset-4 hover:decoration-amber-300"
                      >
                        {h}
                      </button>
                    ) : (
                      <span>
                        <Rich text={h} />
                      </span>
                    )}
                  </motion.div>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* 做错时的反馈 */}
        <AnimatePresence initial={false}>
          {feedback && !solved && <FeedbackPanel key="fb" items={feedback.items} full={feedback.full} tick={feedback.tick} />}
        </AnimatePresence>

        {/* 操作栏 */}
        {!solved && (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Btn onClick={hint} disabled={hintLevel >= 2} icon={<Bulb className="h-3.5 w-3.5" />}>
              提示 <span className="tabular-nums text-slate-500">{Math.min(hintLevel, 2)}/2</span>
            </Btn>
            <Btn onClick={reveal} disabled={revealed} icon={<Key className="h-3.5 w-3.5" />}>
              看答案
            </Btn>
            <Btn onClick={() => useSession.getState().check()} icon={<Scan className="h-3.5 w-3.5" />}>
              检查
            </Btn>
            <Btn onClick={reset} icon={<Reset className="h-3.5 w-3.5" />}>
              重置
            </Btn>
            <span className="ml-auto hidden text-[11px] text-slate-500 sm:inline">
              {grade === 'perfect' ? '独立完成会更快升级熟练度 ✦' : grade === 'revealed' ? '看了答案也没关系，明天会再出现巩固一下' : '用了提示，这道题会更早安排复习'}
            </span>
          </div>
        )}
      </div>

      {/* 成功面板 */}
      <AnimatePresence>
        {solved && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            transition={{ duration: 0.45, ease }}
            className="overflow-hidden"
          >
            <div className="relative border-t border-emerald-400/15 bg-gradient-to-b from-emerald-400/[0.07] to-transparent px-5 pb-5 pt-4">
              <Celebration key={wins} />
              <div className="flex items-center gap-3">
                <motion.span
                  initial={{ scale: 0, rotate: -30 }}
                  animate={{ scale: 1, rotate: 0 }}
                  transition={{ type: 'spring', stiffness: 500, damping: 18, delay: 0.05 }}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-emerald-400 to-cyan-400 text-ink-950 shadow-[0_0_24px_-2px_rgba(52,211,153,0.7)]"
                >
                  <Check className="h-4 w-4" />
                </motion.span>
                <div className="min-w-0 flex-1">
                  <div className="text-[15px] font-semibold text-emerald-200">
                    {grade === 'revealed' ? '完成！' : grade === 'hinted' ? '漂亮，完成了！' : '完美！独立完成 🎉'}
                  </div>
                  <div className="text-[12px] text-slate-400">
                    {ch.steps ? '已完成全部 ' + ch.steps.length + ' 个步骤' : <>参考写法：<code className="code-inline">{refAnswer(ch)}</code></>}
                  </div>
                </div>
                <button
                  onClick={next}
                  className="press shimmer relative ml-auto flex shrink-0 items-center whitespace-nowrap gap-2 overflow-hidden rounded-xl bg-gradient-to-r from-cyan-400 to-violet-400 px-4 py-2 text-[13px] font-semibold text-ink-950 shadow-[0_8px_30px_-8px_rgba(103,232,249,0.6)]"
                >
                  {continueLabel}
                  <Arrow className="h-4 w-4" />
                </button>
              </div>
              <motion.p
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.2, duration: 0.4, ease }}
                className="mt-3 rounded-xl border border-white/[0.05] bg-black/20 px-3.5 py-2.5 text-[13px] leading-6 text-slate-300"
              >
                <span className="mr-1.5 text-[11px] font-bold text-cyan-300">知识点</span>
                <Rich text={ch.explain} />
              </motion.p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })

function StepHistory({ steps }: { steps: NonNullable<Challenge['steps']> }) {
  const history = useSession(s => s.stepHistory)
  if (!history.length) return null
  return (
    <details className="mt-2 text-xs text-slate-400">
      <summary className="w-fit cursor-pointer rounded py-1 hover:text-cyan-200 focus-visible:outline-cyan-300">
        本关操作记录（{history.length}）
      </summary>
      <ol className="mt-1 max-h-36 space-y-2 overflow-y-auto rounded-lg border border-white/[0.07] bg-black/15 px-3 py-2">
        {history.map(({ from, to, command, at }, i) => {
          const advanced = to > from
          const stepLabel = advanced
            ? steps.slice(from, to).map((step, j) => `${from + j + 1}. ${step.title}`).join('、')
            : `${to + 1}. ${steps[to].title}`
          return (
            <li key={i}>
              <div className="flex flex-wrap items-baseline gap-x-2">
                <time className="font-mono text-[10px] tabular-nums">{clock.format(at)}</time>
                <span className={advanced ? 'text-emerald-300' : 'text-amber-300'}>
                  {advanced ? '完成' : '退回'} {stepLabel}
                </span>
              </div>
              <code className="break-all text-slate-300">{command}</code>
            </li>
          )
        })}
      </ol>
    </details>
  )
}

function DailyDone() {
  const daily = useProgress((s) => s.daily)
  const records = useProgress((s) => s.records)
  const perfect = daily.ids.filter((id) => records[id]?.last === daily.date && records[id]?.best === 'perfect').length
  return (
    <div className="panel ring-gradient overflow-hidden p-6">
      <Celebration />
      <div className="flex items-center gap-4">
        <div className="text-4xl">🏆</div>
        <div>
          <h1 className="text-gradient text-[22px] font-bold tracking-tight">今日练习全部完成！</h1>
          <p className="mt-1 text-[13.5px] text-slate-400">
            完成 {daily.ids.length} 道题，其中独立完成 <span className="font-semibold text-emerald-300">{perfect}</span> 道。做错或用了提示的题，会在接下来几天再出现，帮你巩固。
          </p>
        </div>
      </div>
      <div className="mt-4 flex gap-2">
        <Btn onClick={() => useSession.getState().setMode('library')} icon={<Arrow className="h-3.5 w-3.5" />}>
          去题库加练
        </Btn>
        <Btn onClick={() => useSession.getState().setMode('free')} icon={<Arrow className="h-3.5 w-3.5" />}>
          自由练习
        </Btn>
      </div>
    </div>
  )
}

const QUICK = ['ls -la', 'tree', 'vim notes.txt', 'grep -rn ERROR .', "awk -F, '{print $2}' downloads/data.csv", 'ps aux', 'sudo ss -tlnp', 'systemctl status nginx', 'df -h', 'sudo tail /var/log/auth.log', 'help']

function FreeCard() {
  return (
    <div className="panel p-5">
      <div className="flex items-center gap-2">
        <Chip className="border-violet-400/25 bg-violet-400/10 text-violet-200">沙盒</Chip>
        <h1 className="text-[18px] font-semibold tracking-tight text-slate-50">自由练习</h1>
        <button onClick={() => useSession.getState().reset()} className="ml-auto flex items-center gap-1.5 text-[12px] text-slate-500 transition-colors hover:text-slate-300">
          <Reset className="h-3.5 w-3.5" /> 重置沙盒
        </button>
      </div>
      <p className="mt-2 text-[13.5px] leading-6 text-slate-400">没有题目，随便敲。右侧可查看文件变化、运行进程和监听端口。点下面的命令可以直接填入终端：</p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {QUICK.map((q) => (
          <button
            key={q}
            onClick={() => bus.emit('type', q)}
            className="press rounded-lg border border-white/[0.07] bg-white/[0.03] px-2.5 py-1 font-mono text-[12px] text-slate-300 transition-colors hover:border-cyan-400/30 hover:text-cyan-200"
          >
            {q}
          </button>
        ))}
      </div>
    </div>
  )
}

function Chip({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <span className={`inline-flex items-center rounded-full border px-2 py-[2px] text-[11px] font-medium ${className}`}>{children}</span>
}

function Btn({ children, onClick, disabled, icon }: { children: React.ReactNode; onClick: () => void; disabled?: boolean; icon?: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="press flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/[0.08] bg-white/[0.035] px-3 py-1.5 text-[12.5px] text-slate-300 transition-colors hover:border-white/15 hover:bg-white/[0.06] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
    >
      {icon}
      {children}
    </button>
  )
}

const KIND_ICON: Record<FeedbackItem['kind'], string> = {
  missing: '○', content: '≠', mode: '⚿', delete: '✕', protect: '⚠', typo: 'Aa',
  proc: '⚙', 'proc-wrong': '⚠', service: '⚙', cwd: '⌂', output: '≠', method: '✎',
}

/** 做错时的具体反馈：自动提示只列出刚改动的地方；点「检查」列出全部 */
function FeedbackPanel({ items, full, tick }: { items: FeedbackItem[]; full: boolean; tick: number }) {
  const ok = full && items.length === 0
  return (
    <motion.div
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      exit={{ opacity: 0, height: 0 }}
      transition={{ duration: 0.25, ease }}
      className="overflow-hidden"
    >
      <motion.div
        key={tick}
        initial={{ x: -4 }}
        animate={{ x: [-4, 3, -2, 0] }}
        transition={{ duration: 0.35 }}
        className={`mt-3 rounded-xl border px-3.5 py-2.5 ${ok ? 'border-white/[0.07] bg-white/[0.02]' : 'border-amber-400/25 bg-amber-400/[0.06]'}`}
      >
        <div className={`mb-1 flex items-center gap-2 text-[12px] font-semibold ${ok ? 'text-slate-400' : 'text-amber-200'}`}>
          {ok ? '还没有检测到具体的问题' : full ? `还差 ${items.length} 处` : '还差一点'}
          {!full && <span className="font-normal text-amber-200/50">· 点「检查」查看全部</span>}
        </div>
        {ok ? (
          <div className="text-[12.5px] text-slate-500">按题目要求执行命令试试；如果卡住了，可以点「提示」。</div>
        ) : (
          <ul className="space-y-1">
            {items.map((it, i) => (
              <li key={i} className="flex items-start gap-2 text-[13px] leading-6 text-amber-50/90">
                <span className="mt-[3px] flex h-[18px] min-w-[18px] items-center justify-center rounded-md bg-amber-400/15 px-1 font-mono text-[10px] text-amber-200">{KIND_ICON[it.kind]}</span>
                <span className="min-w-0 break-words">{it.text}</span>
              </li>
            ))}
          </ul>
        )}
      </motion.div>
    </motion.div>
  )
}
