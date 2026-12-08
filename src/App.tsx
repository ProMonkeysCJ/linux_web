import { useEffect, useState } from 'react'
import { MotionConfig } from 'motion/react'
import Header from './components/Header'
import ChallengeCard from './components/ChallengeCard'
import TerminalPane from './components/TerminalPane'
import FileTree from './components/FileTree'
import Library from './components/Library'
import TrackPicker from './components/TrackPicker'
import { bus } from './lib/bus'
import { useSession } from './store/session'
import { useProgress } from './store/progress'

export default function App() {
  const browsing = useSession((s) => s.browsing)
  const onboarded = useProgress((s) => s.profile.onboarded)
  const [pickerOpen, setPickerOpen] = useState(false)
  useEffect(() => bus.on('open-tracks', () => setPickerOpen(true)), [])
  // 题库首次打开后常驻（之后切换只是 CSS 显隐，不再重新挂载）；空闲时预挂载
  const [libMounted, setLibMounted] = useState(false)
  useEffect(() => {
    if (browsing) setLibMounted(true)
  }, [browsing])
  useEffect(() => {
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback
    const id = ric ? ric(() => setLibMounted(true)) : window.setTimeout(() => setLibMounted(true), 1500)
    return () => void id
  }, [])

  useEffect(() => {
    // 首次进入：开始今日第一道没做的题
    useProgress.getState().ensureDaily()
    const { daily, days } = useProgress.getState()
    const done = days[daily.date] ?? []
    useSession.getState().start(daily.ids.find((id) => !done.includes(id)) ?? null, 'daily')
  }, [])

  return (
    <MotionConfig reducedMotion="user">
      <div className="bg-stage" />
      <div className="relative flex h-full flex-col">
        <Header />
        <main className="relative min-h-0 flex-1">
          {/* 工作区常驻（保持终端实例不被销毁），题库以覆盖层形式出现 */}
          <div
            className={`view scroll-thin grid h-full grid-cols-1 gap-4 overflow-y-auto px-5 pb-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(340px,1fr)] lg:overflow-visible ${
              browsing ? 'view-hidden' : ''
            }`}
          >
            <div className="flex min-h-[560px] flex-col gap-4 lg:min-h-0">
              <ChallengeCard />
              <TerminalPane />
            </div>
            <div className="relative flex min-h-[320px] flex-col">
              <FileTree />
            </div>
          </div>
          {libMounted && (
            <div className={`view absolute inset-0 ${browsing ? '' : 'view-hidden'}`}>
              <Library />
            </div>
          )}
        </main>
      </div>
      <TrackPicker open={pickerOpen || !onboarded} onClose={() => setPickerOpen(false)} />
    </MotionConfig>
  )
}
