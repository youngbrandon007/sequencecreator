import { createRouter, createWebHistory } from 'vue-router'

export const SESSION_TABS = ['events', 'people', 'entries', 'show', 'analysis', 'live'] as const
export type SessionTab = (typeof SESSION_TABS)[number]

export const SESSION_TAB_LABELS: Record<SessionTab, string> = {
  events: 'Events',
  people: 'People',
  entries: 'Entries',
  show: 'Show',
  analysis: 'Analysis',
  live: 'Live',
}

const LAST_TAB_KEY = 'sequencecreator:lastTab'
const CHUNK_RELOAD_KEY = 'sequencecreator:chunkReload'
const CHUNK_ERROR_RE =
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i

export function rememberTab(code: string, tab: SessionTab) {
  try {
    const all = JSON.parse(localStorage.getItem(LAST_TAB_KEY) || '{}')
    all[code] = tab
    localStorage.setItem(LAST_TAB_KEY, JSON.stringify(all))
  } catch {
    /* storage unavailable */
  }
}

function lastTab(code: string): SessionTab {
  try {
    const tab = JSON.parse(localStorage.getItem(LAST_TAB_KEY) || '{}')[code]
    if (SESSION_TABS.includes(tab)) return tab
  } catch {
    /* storage unavailable */
  }
  return 'events'
}

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      name: 'lobby',
      component: () => import('@/views/LobbyView.vue'),
      beforeEnter: (to) => {
        // Links from before the router: /?code=ABC123&view=display
        const code = typeof to.query.code === 'string' ? to.query.code.trim().toUpperCase() : ''
        if (!code) return true
        const { code: _, view, ...query } = to.query
        return view === 'display'
          ? { name: 'legacy-display', params: { code }, query }
          : { name: 'session', params: { code, tab: lastTab(code) } }
      },
    },
    {
      // Fixed stage display — longer path so /v/:code stays the short show-order link
      path: '/v/:code/d',
      name: 'display',
      component: () => import('@/views/DisplayRoute.vue'),
      props: (to) => ({
        code: String(to.params.code).toUpperCase(),
        mode: 'display' as const,
      }),
    },
    {
      // Scrollable full show order (phones / review) — shortest public link
      path: '/v/:code',
      name: 'view',
      component: () => import('@/views/DisplayRoute.vue'),
      props: (to) => ({
        code: String(to.params.code).toUpperCase(),
        mode: 'review' as const,
      }),
    },
    {
      path: '/d/:code',
      redirect: (to) => ({
        name: 'display',
        params: { code: String(to.params.code).toUpperCase() },
      }),
    },
    {
      path: '/s/:code',
      redirect: (to) => {
        const code = String(to.params.code).toUpperCase()
        return { name: 'session', params: { code, tab: lastTab(code) } }
      },
    },
    {
      // Old display URLs used the edit join code — resolve and send to /d/:viewCode.
      path: '/s/:code/display',
      name: 'legacy-display',
      component: () => import('@/views/LegacyDisplayRedirect.vue'),
      props: (to) => ({ code: String(to.params.code).toUpperCase() }),
    },
    {
      path: `/s/:code/:tab(${SESSION_TABS.join('|')})`,
      name: 'session',
      component: () => import('@/views/SessionRoute.vue'),
      props: (to) => ({
        code: String(to.params.code).toUpperCase(),
        tab: to.params.tab as SessionTab,
      }),
    },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})

router.afterEach((to) => {
  try {
    sessionStorage.removeItem(CHUNK_RELOAD_KEY)
  } catch {
    /* storage unavailable */
  }
  if (to.name === 'lobby') {
    document.title = 'Sequence Creator'
  }
})

router.onError((err) => {
  const message = err instanceof Error ? err.message : String(err)
  if (!CHUNK_ERROR_RE.test(message)) return
  try {
    if (sessionStorage.getItem(CHUNK_RELOAD_KEY)) return
    sessionStorage.setItem(CHUNK_RELOAD_KEY, '1')
  } catch {
    /* storage unavailable — avoid reload loop */
    return
  }
  location.reload()
})
