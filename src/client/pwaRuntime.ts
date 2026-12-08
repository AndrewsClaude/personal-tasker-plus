/* Browser-only PWA wiring (needs DOM; client tsconfig only, never tests). */

export interface InstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

/** Forget `?tab=` after it was consumed, so reloads don't jump tabs. */
export function cleanTabParam(): void {
  try {
    const url = new URL(window.location.href)
    if (url.searchParams.has('tab')) {
      url.searchParams.delete('tab')
      window.history.replaceState(null, '', url)
    }
  } catch {
    /* ignore */
  }
}

/** True when launched from the installed icon (Android / desktop). */
export function isStandalone(): boolean {
  try {
    if (window.matchMedia?.('(display-mode: standalone)').matches) return true
    return (navigator as { standalone?: boolean }).standalone === true
  } catch {
    return false
  }
}

/** SW only makes sense outside local dev: localhost has no stable shell. */
export function shouldRegisterServiceWorker(hostname: string): boolean {
  if (!('serviceWorker' in navigator)) return false
  return hostname !== 'localhost' && hostname !== '127.0.0.1'
}

/** Register /sw.js; call onUpdate when a newer worker is waiting. */
export function registerServiceWorker(onUpdate: () => void): void {
  if (!shouldRegisterServiceWorker(window.location.hostname)) return
  const start = () => {
    void navigator.serviceWorker
      .register('/sw.js')
      .then((reg) => {
        // Toast only when an older worker already controls this page:
        // on a first visit there is nothing to "update" from.
        const announce = () => {
          if (navigator.serviceWorker.controller) onUpdate()
        }
        if (reg.waiting) announce()
        reg.addEventListener('updatefound', () => {
          const next = reg.installing
          if (!next) return
          next.addEventListener('statechange', () => {
            if (next.state === 'installed') announce()
          })
        })
      })
      .catch(() => {
        /* offline on first visit: page still works, SW retries next load */
      })
  }
  // Passive React effects can lose the race with `load` on a fast page.
  if (document.readyState === 'complete') start()
  else window.addEventListener('load', start)
}

/** Activate the waiting worker (user clicked "Обновить"), then reload. */
export function applyServiceWorkerUpdate(): void {
  try {
    void navigator.serviceWorker
      .getRegistration()
      .then((reg) => reg?.waiting?.postMessage({ type: 'SKIP_WAITING' }))
    navigator.serviceWorker.addEventListener(
      'controllerchange',
      () => window.location.reload(),
      { once: true },
    )
  } catch {
    window.location.reload()
  }
}

/** Push support: service worker + PushManager + Notification API. */
export function pushSupported(): boolean {
  try {
    return (
      'serviceWorker' in navigator &&
      'PushManager' in window &&
      'Notification' in window
    )
  } catch {
    return false
  }
}

export type PushState = 'unsupported' | 'denied' | 'off' | 'on'

/** Existing push subscription, if the browser has one. */
export async function getPushSubscription(): Promise<PushSubscription | null> {
  try {
    const reg = await navigator.serviceWorker.ready
    return await reg.pushManager.getSubscription()
  } catch {
    return null
  }
}

/** Ask permission and subscribe. Throws when denied or failed. */
export async function subscribePush(
  vapidKey: string,
): Promise<PushSubscription> {
  const reg = await navigator.serviceWorker.ready
  return reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: vapidKey,
  })
}

/** Remove the browser-side subscription. True when nothing is left. */
export async function unsubscribePush(): Promise<boolean> {
  const sub = await getPushSubscription()
  return sub ? sub.unsubscribe() : true
}

/** Track navigator.onLine; returns an unsubscribe function. */
export function subscribeOnline(cb: (online: boolean) => void): () => void {
  const emit = () => cb(navigator.onLine)
  window.addEventListener('online', emit)
  window.addEventListener('offline', emit)
  return () => {
    window.removeEventListener('online', emit)
    window.removeEventListener('offline', emit)
  }
}
