import type { Notification } from '@kyvera/shared-types'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import {
  fetchMyNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../api/notifications'
import { myCountsRefreshed } from '../lib/activityEvents'

type State =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'success'; items: Notification[]; nextCursor: string | null }

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong'
}

/** ADR 0014: the full notification history, newest first, behind the bell.
 * Clicking one marks it read and navigates to where it points; "Mark all
 * as read" clears every unread one for this viewer only.
 *
 * B3: reloads whenever the nav badge's own count refreshes
 * (`myCountsRefreshed`, which only fires when there's something worth
 * reloading for - see useBackgroundCounts.ts) - the same "don't go stale
 * while sitting on the page" fix as My Tasks and the bell's own dropdown.
 * Unlike the initial load, this background reload merges the refetched
 * first page into whatever's already on screen (updating known items in
 * place, prepending any brand new ones) rather than replacing the list
 * wholesale - so it doesn't collapse pagination back to page 1 or jump the
 * reader's scroll position out from under them, and a failure here is
 * swallowed rather than surfaced, since it's a quiet background refresh,
 * not the page's primary load. */
export function NotificationsPage() {
  const [state, setState] = useState<State>({ status: 'loading' })
  const [loadingMore, setLoadingMore] = useState(false)
  const navigate = useNavigate()

  function load() {
    fetchMyNotifications().then(
      (page) => setState({ status: 'success', items: page.items, nextCursor: page.nextCursor }),
      (err: unknown) => setState({ status: 'error', message: messageOf(err) }),
    )
  }

  function reloadQuietly() {
    fetchMyNotifications()
      .then((page) => {
        setState((prev) => {
          if (prev.status !== 'success') return prev
          const fresh = new Map(page.items.map((n) => [n.id, n]))
          const merged = prev.items.map((n) => fresh.get(n.id) ?? n)
          const newOnes = page.items.filter((n) => !prev.items.some((p) => p.id === n.id))
          return { ...prev, items: [...newOnes, ...merged] }
        })
      })
      .catch(() => {
        // Quiet background refresh - a failure here isn't worth surfacing
        // over whatever's already successfully on screen.
      })
  }

  // Initial state is already 'loading' - no need to set it again here, just
  // to resolve it once the first page arrives.
  useEffect(load, [])
  useEffect(() => myCountsRefreshed.on(reloadQuietly), [])

  async function loadMore() {
    if (state.status !== 'success' || state.nextCursor === null) return
    setLoadingMore(true)
    try {
      const page = await fetchMyNotifications(state.nextCursor)
      setState({ status: 'success', items: [...state.items, ...page.items], nextCursor: page.nextCursor })
    } finally {
      setLoadingMore(false)
    }
  }

  async function openNotification(notification: Notification) {
    if (!notification.readAt) {
      await markNotificationRead(notification.id)
      if (state.status === 'success') {
        setState({
          ...state,
          items: state.items.map((n) =>
            n.id === notification.id ? { ...n, readAt: new Date().toISOString() } : n,
          ),
        })
      }
    }
    navigate(notification.link)
  }

  async function markAllRead() {
    await markAllNotificationsRead()
    if (state.status === 'success') {
      setState({ ...state, items: state.items.map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() })) })
    }
  }

  return (
    <section>
      <h1>Notifications</h1>

      {state.status === 'loading' && <p className="muted">Loading…</p>}
      {state.status === 'error' && (
        <p role="alert" className="error">
          {state.message}
        </p>
      )}
      {state.status === 'success' && (
        <>
          <button type="button" onClick={markAllRead} disabled={state.items.every((n) => n.readAt)}>
            Mark all as read
          </button>
          {state.items.length === 0 ? (
            <p className="muted">No notifications yet.</p>
          ) : (
            <ul className="notification-list">
              {state.items.map((notification) => (
                <li key={notification.id} className={notification.readAt ? 'read' : 'unread'}>
                  <button type="button" className="link-button" onClick={() => openNotification(notification)}>
                    {notification.message}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {state.nextCursor !== null && (
            <button type="button" onClick={loadMore} disabled={loadingMore}>
              Load more
            </button>
          )}
        </>
      )}
    </section>
  )
}
