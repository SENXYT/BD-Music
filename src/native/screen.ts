/** Bildschirm während der Aufnahme anlassen (Android: eigenes Plugin, Browser: Wake Lock). */
import { Capacitor, registerPlugin } from '@capacitor/core'

const Screen = registerPlugin<{ keepOn(o: { on: boolean }): Promise<void> }>('Screen')

let lock: { release(): Promise<void> } | null = null

export async function keepScreenOn(on: boolean) {
  try {
    if (Capacitor.isNativePlatform()) {
      await Screen.keepOn({ on })
      return
    }
    const wl = (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock
    if (on && wl && !lock) lock = await wl.request('screen')
    if (!on && lock) {
      await lock.release()
      lock = null
    }
  } catch {
    /* nicht so wichtig: dann geht der Bildschirm evtl. aus */
  }
}
