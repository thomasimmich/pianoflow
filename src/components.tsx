import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

/** Follows a CSS media query, for example when a phone is turned. */
export function useMedia(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const media = window.matchMedia(query)
    const onChange = () => setMatches(media.matches)
    onChange()
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [query])
  return matches
}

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

/** Safari before version 16.4 only knows full screen under these names, and its calls return no promise. */
type OldDocument = Document & { webkitFullscreenEnabled?: boolean; webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void }
type OldElement = HTMLElement & { webkitRequestFullscreen?: () => void }

const fullscreen = {
  possible: () => !!(document.fullscreenEnabled ?? (document as OldDocument).webkitFullscreenEnabled),
  active: () => !!(document.fullscreenElement ?? (document as OldDocument).webkitFullscreenElement),
  enter() {
    const el = document.documentElement as OldElement
    // A refusal by the browser leaves the page as it is.
    if (el.requestFullscreen) el.requestFullscreen().catch(() => {})
    else el.webkitRequestFullscreen?.()
  },
  exit() {
    if (document.exitFullscreen) document.exitFullscreen().catch(() => {})
    else (document as OldDocument).webkitExitFullscreen?.()
  },
}
const FULLSCREEN_EVENTS = ['fullscreenchange', 'webkitfullscreenchange']

/** iPhones cannot show pages in full screen, but they can open the app from the Home Screen without browser bars. */
const canInstall = () => /iPhone|iPod/.test(navigator.userAgent) && !(navigator as Navigator & { standalone?: boolean }).standalone

/** Ends full screen when the page is left: other pages have no button to get back. */
export function useLeaveFullscreen() {
  useEffect(() => () => { if (fullscreen.active()) fullscreen.exit() }, [])
}

/** Explains the way via the Home Screen on iPhones. Renders nothing where neither way exists. */
export function FullscreenButton() {
  const [active, setActive] = useState(fullscreen.active)
  const [help, setHelp] = useState(false)

  // Full screen can also end without the button, for example with Esc.
  useEffect(() => {
    const onChange = () => setActive(fullscreen.active())
    FULLSCREEN_EVENTS.forEach((name) => document.addEventListener(name, onChange))
    return () => FULLSCREEN_EVENTS.forEach((name) => document.removeEventListener(name, onChange))
  }, [])

  const possible = fullscreen.possible()
  if (!possible && !canInstall()) return null
  const toggle = () => { if (!possible) setHelp(true); else if (fullscreen.active()) fullscreen.exit(); else fullscreen.enter() }
  const label = active ? 'Exit full screen' : 'Full screen'
  return <>
    <button type="button" className="fullscreen icon" onClick={toggle} aria-label={label} title={label}>
      <svg viewBox="0 0 18 18" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d={active ? 'M7 1v6H1M11 1v6h6M7 17v-6H1M11 17v-6h6' : 'M1 7V1h6M17 7V1h-6M1 11v6h6M17 11v6h-6'} />
      </svg>
    </button>
    {help && createPortal(
      <dialog className="setup" ref={(el) => { if (el && !el.open) el.showModal() }} onClose={() => setHelp(false)}>
        <h2>Full screen on iPhone</h2>
        <p>Safari on iPhone cannot hide its bars for a web page. Open the Share menu, choose “Add to Home Screen”, and start PianoFlow from there.</p>
        <p>The Home Screen app keeps its own songs, so open your song or library file there once.</p>
        <div className="row end"><button className="primary" onClick={() => setHelp(false)}>OK</button></div>
      </dialog>, document.body)}
  </>
}
