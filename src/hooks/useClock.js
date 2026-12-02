import { useEffect, useReducer, useState } from 'react'

// Re-checks after the computer wakes up or the tab becomes visible again,
// when timers may have been paused.
function onWake(callback) {
  const handler = () => {
    if (document.visibilityState !== 'hidden') callback()
  }
  document.addEventListener('visibilitychange', handler)
  window.addEventListener('focus', handler)
  return () => {
    document.removeEventListener('visibilitychange', handler)
    window.removeEventListener('focus', handler)
  }
}

/** Current time (ms), refreshed every `intervalMs` and when the tab wakes up. */
export function useNow(intervalMs = 60 * 1000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const tick = () => setNow(Date.now())
    const id = setInterval(tick, intervalMs)
    const stopWake = onWake(tick)
    return () => {
      clearInterval(id)
      stopWake()
    }
  }, [intervalMs])
  return now
}

/**
 * Whether the instant `atMs` (null = no restriction) has been reached.
 * The answer is computed from the clock on every render, so it can never be
 * stale when `atMs` changes (another booking selected, a new status); the
 * timer only schedules a re-render at that instant.
 */
export function useInstantReached(atMs) {
  const [, rerender] = useReducer((n) => n + 1, 0)
  const reached = atMs == null || Date.now() >= atMs

  useEffect(() => {
    if (atMs == null) return undefined
    let timer
    const schedule = () => {
      clearTimeout(timer)
      const remaining = atMs - Date.now()
      if (remaining <= 0) {
        rerender()
        return
      }
      // Capped so that long waits (and clock changes) are re-checked.
      timer = setTimeout(schedule, Math.min(remaining + 250, 60 * 1000))
    }
    schedule()
    const stopWake = onWake(schedule)
    return () => {
      clearTimeout(timer)
      stopWake()
    }
  }, [atMs])

  return reached
}
