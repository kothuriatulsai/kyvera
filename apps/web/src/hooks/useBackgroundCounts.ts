import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchMyTasksSilently } from '../api/tasks'
import { fetchUnreadCountSilently } from '../api/notifications'
import { myActivityChanged, myCountsRefreshed } from '../lib/activityEvents'
import { usePolling } from './usePolling'

const POLL_INTERVAL_MS = 60_000

/**
 * ADR 0014: the "My tasks" nav badge and the notification bell's unread
 * count. Only ever mounted inside `AppHeader`'s `{session && ...}` branch,
 * so it naturally stops polling on logout along with everything else in
 * there - no explicit "only while logged in" check needed here.
 *
 * B2: refreshed on the existing 60s poll *and* immediately whenever
 * `myActivityChanged` fires (api/client.ts, after this user's own
 * mutation) - the count no longer waits out the rest of the interval or a
 * window-focus resync to reflect something the user just did themselves.
 *
 * B3: a refresh broadcasts `myCountsRefreshed` so a currently-open list (My
 * Tasks, the bell dropdown, /notifications) can reload in step with it -
 * but only when there's actually something to reload for: either this
 * user's own action triggered it (their list may have changed even if the
 * *count* happens to land back on the same number - e.g. one task cleared
 * while a different one appeared), or a plain poll tick found the count
 * genuinely different from last time. A poll tick that comes back
 * unchanged stays silent, so an open list doesn't quietly re-fetch and
 * reset its own scroll/pagination for no visible reason.
 */
export function useBackgroundCounts() {
  const [taskCount, setTaskCount] = useState<number | null>(null)
  const [unreadCount, setUnreadCount] = useState<number | null>(null)
  // The very first fetch (on mount) is populating state from nothing, not
  // reflecting a change a page sitting open could be stale relative to -
  // broadcasting on it too would make every fresh page mount immediately
  // re-trigger every other mounted list, for no real reason.
  const hasLoadedOnce = useRef(false)
  // Mirrors `taskCount`/`unreadCount` for synchronous before/after
  // comparison inside `refresh` - reading the state values directly there
  // would see whatever was current when the callback was created, not
  // necessarily the latest tick's.
  const taskCountRef = useRef<number | null>(null)
  const unreadCountRef = useRef<number | null>(null)

  const refresh = useCallback((reason: 'poll' | 'activity') => {
    void Promise.all([fetchMyTasksSilently(), fetchUnreadCountSilently()]).then(([tasks, unread]) => {
      const taskChanged = tasks !== null && tasks.length !== taskCountRef.current
      const unreadChanged = unread !== null && unread.count !== unreadCountRef.current
      if (tasks !== null) {
        taskCountRef.current = tasks.length
        setTaskCount(tasks.length)
      }
      if (unread !== null) {
        unreadCountRef.current = unread.count
        setUnreadCount(unread.count)
      }
      // Only broadcast once this tick actually got *something* back. A
      // silent poll that 401s (both null - ADR 0014 point 6: that must stay
      // inert) must not cascade into a page's own *real*, non-silent reload
      // - which does react to a 401 - via this signal. That would launder
      // exactly the failure `apiGetSilent` exists to swallow back into the
      // reactive refresh/session-ended path it's deliberately kept out of.
      if (
        hasLoadedOnce.current &&
        (tasks !== null || unread !== null) &&
        (reason === 'activity' || taskChanged || unreadChanged)
      ) {
        myCountsRefreshed.emit()
      }
      hasLoadedOnce.current = true
    })
  }, [])

  usePolling(() => refresh('poll'), POLL_INTERVAL_MS)

  useEffect(() => myActivityChanged.on(() => refresh('activity')), [refresh])

  return { taskCount, unreadCount }
}
