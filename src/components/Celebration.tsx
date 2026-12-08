import { memo, useMemo, type CSSProperties } from 'react'

const COLORS = ['#67e8f9', '#a78bfa', '#34d399', '#fbbf24', '#f472b6', '#93c5fd']

/** 轻量粒子爆发：纯 CSS 关键帧（只动 transform / opacity），不占用 JS 主线程 */
export default memo(function Celebration({ count = 26 }: { count?: number }) {
  const parts = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => {
        const angle = (Math.PI * 2 * i) / count + Math.random() * 0.5
        const dist = 50 + Math.random() * 90
        const size = 3 + Math.random() * 4
        const square = i % 3 === 0
        return {
          '--x': `${Math.cos(angle) * dist}px`,
          '--y': `${Math.sin(angle) * dist * 0.7 - 10}px`,
          '--r': `${Math.random() * 360}deg`,
          width: size,
          height: square ? size : size * 0.45,
          background: COLORS[i % COLORS.length],
          borderRadius: square ? 2 : 4,
          animationDelay: `${Math.random() * 80}ms`,
        } as CSSProperties
      }),
    [count],
  )
  return (
    <div className="pointer-events-none absolute left-9 top-8 z-10" aria-hidden>
      {parts.map((style, i) => (
        <span key={i} className="confetti absolute block" style={style} />
      ))}
    </div>
  )
})
