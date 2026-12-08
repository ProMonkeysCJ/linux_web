import { memo } from 'react'

type P = { className?: string }

export const FolderIcon = memo(function FolderIcon({ open, className }: P & { open?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <defs>
        <linearGradient id="fg-back" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#60a5fa" />
          <stop offset="1" stopColor="#3b82f6" />
        </linearGradient>
        <linearGradient id="fg-front" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7dd3fc" />
          <stop offset="1" stopColor="#818cf8" />
        </linearGradient>
      </defs>
      <path d="M3 6.5A2.5 2.5 0 0 1 5.5 4h3.6c.6 0 1.2.25 1.6.7l1.1 1.1c.2.2.5.3.8.3h5.9A2.5 2.5 0 0 1 21 8.6V17a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17z" fill="url(#fg-back)" opacity=".55" />
      {open ? (
        <path d="M4.6 10.2c.3-.8 1-1.2 1.8-1.2h14c1.2 0 2 1.2 1.6 2.3l-2.2 6.4a2.5 2.5 0 0 1-2.4 1.8H5.4A2 2 0 0 1 3.5 17z" fill="url(#fg-front)" />
      ) : (
        <path d="M3 9.2A1.7 1.7 0 0 1 4.7 7.5h14.6A1.7 1.7 0 0 1 21 9.2V17a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17z" fill="url(#fg-front)" />
      )}
    </svg>
  )
})

const EXT_COLOR: Record<string, string> = {
  md: '#60a5fa', txt: '#94a3b8', log: '#64748b', js: '#facc15', ts: '#38bdf8', json: '#f59e0b', yaml: '#a78bfa', yml: '#a78bfa',
  sh: '#34d399', html: '#fb923c', css: '#38bdf8', csv: '#10b981', jpg: '#f472b6', png: '#f472b6', pdf: '#ef4444', exe: '#94a3b8',
  php: '#818cf8', key: '#f87171', pub: '#fbbf24', bak: '#64748b',
}

export function fileColor(name: string, exec: boolean): string {
  if (/^id_rsa$|\.key$|\.pem$/.test(name)) return '#f87171'
  if (exec) return '#34d399'
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : ''
  return EXT_COLOR[ext] ?? '#94a3b8'
}

export const FileIcon = memo(function FileIcon({ name, exec, className }: P & { name: string; exec: boolean }) {
  const c = fileColor(name, exec)
  const ext = name.includes('.') && !name.startsWith('.') ? name.split('.').pop()!.slice(0, 3).toUpperCase() : ''
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path d="M6.5 3h7.2L19 8.3V19a2 2 0 0 1-2 2H6.5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" fill={c} fillOpacity=".14" stroke={c} strokeOpacity=".7" strokeWidth="1.2" />
      <path d="M13.5 3v3.8a1.5 1.5 0 0 0 1.5 1.5H19" fill="none" stroke={c} strokeOpacity=".7" strokeWidth="1.2" />
      {exec ? (
        <path d="M8.5 13l2 1.8-2 1.8M12.5 17h3" fill="none" stroke={c} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      ) : ext ? (
        <text x="11.7" y="17.6" textAnchor="middle" fontSize="5.2" fontWeight="700" fill={c} fontFamily="Inter Variable, sans-serif">
          {ext}
        </text>
      ) : (
        <path d="M8 13h7M8 16h5" stroke={c} strokeOpacity=".8" strokeWidth="1.3" strokeLinecap="round" />
      )}
    </svg>
  )
})

export const Chevron = ({ className }: P) => (
  <svg viewBox="0 0 16 16" className={className} aria-hidden>
    <path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

export const Pin = ({ className }: P) => (
  <svg viewBox="0 0 16 16" className={className} aria-hidden>
    <path d="M8 1.5a4.5 4.5 0 0 1 4.5 4.5c0 3.2-4.5 8.5-4.5 8.5S3.5 9.2 3.5 6A4.5 4.5 0 0 1 8 1.5z" fill="currentColor" />
    <circle cx="8" cy="6" r="1.6" fill="#0b0e14" />
  </svg>
)

export const Eye = ({ className }: P) => (
  <svg viewBox="0 0 16 16" className={className} aria-hidden>
    <path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" fill="none" stroke="currentColor" strokeWidth="1.3" />
    <circle cx="8" cy="8" r="2" fill="currentColor" />
  </svg>
)

export const Flame = ({ className }: P) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden>
    <defs>
      <linearGradient id="flame" x1="0" y1="1" x2="0" y2="0">
        <stop offset="0" stopColor="#f97316" />
        <stop offset="1" stopColor="#fde047" />
      </linearGradient>
    </defs>
    <path d="M12 2.5c.6 3-1.8 4.6-3.3 6.6C7.3 11 6 12.8 6 15.2A6 6 0 0 0 12 21.5a6 6 0 0 0 6-6.3c0-2.8-1.6-4.5-2.6-5.6-.2 1.6-.9 2.7-2 3.2.4-3.6-.4-7.2-1.4-10.3z" fill="url(#flame)" />
    <path d="M12 21.5a3 3 0 0 1-3-3.1c0-1.7 1.3-2.6 2.2-3.9.4 1.2 1.2 1.8 2 2 .9.3 1.8 1 1.8 2a3 3 0 0 1-3 3z" fill="#fef3c7" opacity=".9" />
  </svg>
)

export const Logo = ({ className }: P) => (
  <svg viewBox="0 0 64 64" className={className} aria-hidden>
    <defs>
      <linearGradient id="lg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#22d3ee" />
        <stop offset="1" stopColor="#a78bfa" />
      </linearGradient>
    </defs>
    <rect x="2" y="2" width="60" height="60" rx="16" fill="#0b0e14" stroke="url(#lg)" strokeOpacity=".6" strokeWidth="2" />
    <path d="M18 22l12 10-12 10" fill="none" stroke="url(#lg)" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M34 44h13" stroke="url(#lg)" strokeWidth="5" strokeLinecap="round" />
  </svg>
)

export const Bulb = ({ className }: P) => (
  <svg viewBox="0 0 16 16" className={className} aria-hidden>
    <path d="M8 1.8a4.4 4.4 0 0 0-2.6 8c.5.4.8.9.8 1.5v.4h3.6v-.4c0-.6.3-1.1.8-1.5A4.4 4.4 0 0 0 8 1.8z" fill="none" stroke="currentColor" strokeWidth="1.3" />
    <path d="M6.3 13.6h3.4M6.8 15h2.4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </svg>
)

export const Reset = ({ className }: P) => (
  <svg viewBox="0 0 16 16" className={className} aria-hidden>
    <path d="M2.8 8a5.2 5.2 0 1 0 1.6-3.8" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    <path d="M2.5 1.8v3h3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

export const Key = ({ className }: P) => (
  <svg viewBox="0 0 16 16" className={className} aria-hidden>
    <circle cx="5" cy="8" r="2.8" fill="none" stroke="currentColor" strokeWidth="1.3" />
    <path d="M7.8 8H14M12 8v2.2M14 8v1.6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </svg>
)

export const Arrow = ({ className }: P) => (
  <svg viewBox="0 0 16 16" className={className} aria-hidden>
    <path d="M3 8h10M9 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

export const Close = ({ className }: P) => (
  <svg viewBox="0 0 16 16" className={className} aria-hidden>
    <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
)

export const Check = ({ className }: P) => (
  <svg viewBox="0 0 16 16" className={className} aria-hidden>
    <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

export const Lock = ({ className }: P) => (
  <svg viewBox="0 0 16 16" className={className} aria-hidden>
    <rect x="3" y="7" width="10" height="7" rx="1.6" fill="currentColor" />
    <path d="M5.2 7V5.2a2.8 2.8 0 0 1 5.6 0V7" fill="none" stroke="currentColor" strokeWidth="1.5" />
  </svg>
)

export const Scan = ({ className }: P) => (
  <svg viewBox="0 0 16 16" className={className} aria-hidden>
    <path d="M2 5V3.5A1.5 1.5 0 0 1 3.5 2H5M11 2h1.5A1.5 1.5 0 0 1 14 3.5V5M14 11v1.5a1.5 1.5 0 0 1-1.5 1.5H11M5 14H3.5A1.5 1.5 0 0 1 2 12.5V11" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    <path d="M5 8.2l2 2 4-4.2" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)
