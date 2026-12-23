import { useEffect, useState } from 'react'

export function Segmented<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: [T, string][]; onChange: (v: T) => void
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{text}</button>
      ))}
    </div>
  )
}

/** Renders nothing where the browser cannot show pages in full screen, such as on iPhones. */
export function FullscreenButton() {
  const [active, setActive] = useState(() => !!document.fullscreenElement)

  // Full screen can also end without the button, for example with Esc.
  useEffect(() => {
    const onChange = () => setActive(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', onChange)
    return () => {
      document.removeEventListener('fullscreenchange', onChange)
      // Other pages have no button to get back.
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
    }
  }, [])

  if (!document.fullscreenEnabled) return null
  const toggle = () => {
    const change = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
    change.catch(() => {}) // The browser refused, so the page stays as it is.
  }
  const label = active ? 'Exit full screen' : 'Full screen'
  return (
    <button type="button" className="fullscreen" onClick={toggle} aria-label={label} title={label}>
      <svg viewBox="0 0 18 18" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d={active ? 'M7 1v6H1M11 1v6h6M7 17v-6H1M11 17v-6h6' : 'M1 7V1h6M17 7V1h-6M1 11v6h6M17 11v6h-6'} />
      </svg>
    </button>
  )
}
