/** The part of the YouTube player API we use. */
export interface YouTubePlayer {
  getCurrentTime(): number
  getPlayerState(): number
  playVideo(): void
  pauseVideo(): void
  seekTo(seconds: number, allowSeekAhead: boolean): void
  mute(): void
  unMute(): void
  destroy(): void
}

declare global {
  interface Window {
    YT?: { Player: new (el: HTMLElement, options: object) => YouTubePlayer }
    onYouTubeIframeAPIReady?: () => void
  }
}

let ready: Promise<void> | null = null
export function loadYouTube(): Promise<void> {
  ready ??= new Promise((resolve, reject) => {
    window.onYouTubeIframeAPIReady = () => resolve()
    const s = document.createElement('script')
    s.src = 'https://www.youtube.com/iframe_api'
    s.onerror = () => { ready = null; reject(new Error('The YouTube player could not be loaded.')) }
    document.head.append(s)
  })
  return ready
}
