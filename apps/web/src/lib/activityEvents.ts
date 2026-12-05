type Listener = () => void

function makeSignal() {
  const listeners = new Set<Listener>()
  return {
    on(listener: Listener): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    emit() {
      for (const listener of listeners) listener()
    },
  }
}

/**
 * B2/B3: two small signals connecting "something just changed" to "go
 * refetch", without needing a server push (that's R1's job, ADR 0016) - a
 * purely client-side fix for the user's *own* actions not reflecting in
 * their own badge/bell count or an open list until the next 60s poll.
 *
 * `myActivityChanged` fires once after every successful write
 * (`api/client.ts`'s `rawRequest`, every non-GET authenticated request) -
 * deliberately coarse, since that one choke point has no way to know which
 * specific write affected tasks vs. notifications vs. neither.
 * Over-triggering costs a harmless extra background GET; under-triggering
 * is the bug this exists to fix.
 *
 * `myCountsRefreshed` fires once `useBackgroundCounts` has actually
 * refetched both counts - whether that refresh was triggered by its own
 * 60s poll or by `myActivityChanged` - so any page currently showing a
 * list (My Tasks, the notification bell's open dropdown, /notifications)
 * can reload in step with the badge/bell number, instead of the count
 * updating while the list on screen goes stale (B3).
 */
export const myActivityChanged = makeSignal()
export const myCountsRefreshed = makeSignal()
