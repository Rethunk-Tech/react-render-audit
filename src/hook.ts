export interface HookOptions {
  /** The window property the counters are read from. */
  global?: string
  /** Components whose commits alone do not count as the page changing, such as an animation's own. */
  ignoreCommitsOf?: readonly string[]
  /** Periodic timers at or above this many ms run a no-op, so a poll landing in a measured window is not counted. */
  quietIntervalsFromMs?: number
  /** Library building blocks (such as `muiPreset.libraryNames`): `cost` charges their re-renders to the app component above them. */
  libraryNames?: RegExp
}

export const DEFAULT_GLOBAL = '__renderAudit'
const QUIET_INTERVAL_MS = 5000

// Installed before the app loads: React reports every commit to a DevTools hook, production builds included. A
// component counts when React did work on it in that commit (PerformedWork), as a mount without a previous fiber or as
// an update with one; subtrees React reused untouched are not walked.
export function hookScript({
  global = DEFAULT_GLOBAL,
  ignoreCommitsOf: ignore = [],
  quietIntervalsFromMs: quietFromMs = QUIET_INTERVAL_MS,
  libraryNames,
}: HookOptions = {}): string {
  if (!Number.isFinite(quietFromMs)) {
    throw new Error(`quietIntervalsFromMs must be finite, got ${String(quietFromMs)}`)
  }
  return `(() => {
const LIBRARY = ${libraryNames ? libraryNames.toString() : 'null'}
  const st = { commits: 0, mounts: 0, updates: 0, names: {}, roots: {}, why: {}, own: {}, cost: {}, mutations: 0, longTasks: 0, longMs: 0, t0: performance.now(), last: 0, lastWhy: [] }
  // What started the cascades of the commit being walked, so the last commit of an action can be named.
  let current = []
  const IGNORE = ${JSON.stringify(ignore)}
  const QUIET_FROM_MS = ${JSON.stringify(quietFromMs)}
  const COMPONENT = new Set([0, 1, 11, 14, 15])
  const nameOf = (f) => {
    const t = f.type
    if (typeof t === 'function') return t.displayName || t.name || 'anonymous'
    const inner = t && (t.type || t.render)
    return (inner && (inner.displayName || inner.name)) || (t && t.displayName) || 'anonymous'
  }
  // Why a cascade started: its root's props that changed, or the state hooks whose value changed, by position.
  const peek = (v) => {
    if (v === null || typeof v !== 'object') return typeof v === 'function' ? 'fn' : String(v).slice(0, 24)
    if (Array.isArray(v)) return 'array(' + v.length + ')'
    return '{' + Object.keys(v).slice(0, 3).join(',') + '}'
  }
  const noteWhy = (f, a, n) => {
    const out = []
    if (f.memoizedProps !== a.memoizedProps && f.memoizedProps && a.memoizedProps) {
      for (const k of Object.keys(f.memoizedProps)) if (f.memoizedProps[k] !== a.memoizedProps[k]) out.push('prop ' + k)
    }
    for (let x = f.memoizedState, y = a.memoizedState, i = 0; x && y && out.length < 3; x = x.next, y = y.next, i++) {
      if (x.queue && x.memoizedState !== y.memoizedState) out.push('hook ' + i + ' ' + peek(x.memoizedState))
    }
    return n + ': ' + (out.join('; ') || 'context or parent')
  }
  // root: why the cascade of updates started, at the component it started at (one whose nearest component above did
  // not render), which every update in the cascade is counted against; null while walking components React did not
  // touch.
  const walk = (f, root, site) => {
    for (; f; f = f.sibling) {
      const a = f.alternate
      const component = COMPONENT.has(f.tag)
      const worked = component ? (f.flags & 1) !== 0 : root !== null
      let here = root
      let sub = site
      if (component) {
        here = null
        if (worked && a) {
          const n = nameOf(f)
          // own: why this component re-rendered, whoever started the cascade; "context or parent" under a parent
          // that re-rendered with equal props says a memo would have stopped it there.
          const own = noteWhy(f, a, n)
          st.own[own] = (st.own[own] || 0) + 1
          if (!site || (!own.endsWith(': context or parent') && !LIBRARY?.test(n))) sub = own
          st.cost[sub] = (st.cost[sub] || 0) + 1
          if (root === null) {
            here = own
            current.push(here)
          } else {
            here = root
          }
          const started = here.slice(0, here.indexOf(': '))
          st.updates++
          st.names[n] = (st.names[n] || 0) + 1
          st.roots[started] = (st.roots[started] || 0) + 1
          st.why[here] = (st.why[here] || 0) + 1
        } else if (worked) {
          st.mounts++
          here = root
        }
      }
      if (f.child && (!a || a.child !== f.child)) walk(f.child, here, here === null ? null : sub)
    }
  }
  // A periodic timer of quietIntervalsFromMs or more (a state poll, a minute clock) would fire inside a
  // measured window at random and be counted as its work, so here it runs a no-op. A shorter one, a live readout a
  // screen shows, still runs, and the idle watch counts it.
  const realSetInterval = window.setInterval.bind(window)
  window.setInterval = (fn, ms, ...args) => (ms >= QUIET_FROM_MS ? realSetInterval(() => {}, ms) : realSetInterval(fn, ms, ...args))
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    renderers: new Map(),
    inject(r) { this.renderers.set(this.renderers.size + 1, r); return this.renderers.size },
    onScheduleFiberRoot() {},
    onCommitFiberRoot(_id, root) {
      st.commits++
      const now = performance.now()
      current = []
      try { walk(root.current.child, null, null) } catch {}
      if (!(current.length > 0 && current.every((w) => IGNORE.some((n) => w.startsWith(n + ': '))))) {
        st.last = now
        st.lastWhy = current.slice(0, 3)
      }
    },
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    checkDCE() {},
  }
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) { st.longTasks++; st.longMs += e.duration }
    }).observe({ type: 'longtask', buffered: true })
  } catch {}
  const watchMutations = () => {
    new MutationObserver((m) => { st.mutations += m.length }).observe(document.documentElement, {
      subtree: true, childList: true, attributes: true, characterData: true,
    })
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watchMutations)
  else watchMutations()
  window[${JSON.stringify(global)}] = {
    reset() { Object.assign(st, { commits: 0, mounts: 0, updates: 0, names: {}, roots: {}, why: {}, own: {}, cost: {}, mutations: 0, longTasks: 0, longMs: 0, t0: performance.now(), last: 0, lastWhy: [] }) },
    // settledMs: from the reset to the last commit, the wall time until the screen stopped changing.
    // stillMs: how long since the last commit, or since the reset when none came after it.
    stillMs() { return performance.now() - Math.max(st.last, st.t0) },
    read() { return { ...st, lastWhy: [...st.lastWhy], settledMs: st.last > 0 ? st.last - st.t0 : 0, names: { ...st.names }, roots: { ...st.roots }, why: { ...st.why }, own: { ...st.own }, cost: { ...st.cost } } },
  }
})()`
}
