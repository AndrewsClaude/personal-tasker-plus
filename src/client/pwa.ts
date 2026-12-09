/* PWA helpers (pure, DOM-free): unit-tested in tests/pwa.test.ts.
 * Browser wiring lives in ./pwaRuntime (client tsconfig only).
 */

export type PwaTab = 'home' | 'tasks' | 'planner' | 'finance' | 'settings'

const TABS: PwaTab[] = ['home', 'tasks', 'planner', 'finance', 'settings']

/** Tab requested via `?tab=...` (used by the manifest "new task" shortcut). */
export function parseInitialTab(search: string): PwaTab | null {
  try {
    const tab = new URLSearchParams(search).get('tab')
    return tab !== null && (TABS as string[]).includes(tab)
      ? (tab as PwaTab)
      : null
  } catch {
    return null
  }
}

