import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import type { Notification } from '@kyvera/shared-types'
import { fetchMyNotifications, markAllNotificationsRead, markNotificationRead } from '../api/notifications'
import { myCountsRefreshed } from '../lib/activityEvents'

interface NotificationBellProps {
  unreadCount: number | null
}

/**
 * ADR 0014: a bell showing the live-polled unread count (`unreadCount`,
 * from `useBackgroundCounts`); opening the panel fetches the first page of
 * real notifications through the normal `apiGet` path (a deliberate user
 * action, not the silent background poll). Clicking one marks it read and
 * navigates to its link.
 *
 * U2: a floating panel anchored under the bell (GitHub/Linear/Slack-style),
 * positioned so it never pushes the nav bar or page content around (CSS:
 * `.notification-bell`/`.notification-dropdown` in index.css) - not the
 * plain in-flow block this was before. Closes on click-outside and
 * `Escape`, returning focus to the bell button either way; focus moves
 * into the panel itself on open. Its own internal scroll (`max-height` +
 * `overflow-y`) once there are more notifications than fit, rather than
 * growing the page.
 *
 * B3: when the badge's own count refreshes (`myCountsRefreshed`), the open
 * panel's list reloads in step with it; if it's closed, the cached list is
 * just invalidated so the next open fetches fresh rather than showing a
 * stale one.
 */
export function NotificationBell({ unreadCount }: NotificationBellProps) {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<Notification[] | null>(null)
  const navigate = useNavigate()
  const containerRef = useRef<HTMLDivElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  async function load() {
    const page = await fetchMyNotifications()
    setItems(page.items)
  }

  useEffect(
    () =>
      myCountsRefreshed.on(() => {
        if (open) void load()
        else setItems(null)
      }),
    [open],
  )

  function close() {
    setOpen(false)
    toggleRef.current?.focus()
  }

  async function toggle() {
    if (!open && items === null) {
      await load()
    }
    setOpen((was) => !was)
  }

  // U2: focus lands inside the panel as soon as it opens.
  useEffect(() => {
    if (open) panelRef.current?.focus()
  }, [open])

  // U2: click-outside and Escape both close the panel.
  useEffect(() => {
    if (!open) return

    function handlePointerDown(event: MouseEvent) {
      if (!containerRef.current?.contains(event.target as Node)) close()
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') close()
    }

    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  async function openNotification(notification: Notification) {
    close()
    if (!notification.readAt) {
      await markNotificationRead(notification.id)
    }
    navigate(notification.link)
  }

  async function markAllRead() {
    await markAllNotificationsRead()
    setItems((prev) => prev?.map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() })) ?? prev)
  }

  return (
    <div className="notification-bell" ref={containerRef}>
      <button
        type="button"
        className="link-button"
        ref={toggleRef}
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="true"
      >
        Notifications{unreadCount ? ` (${unreadCount})` : ''}
      </button>
      {/* U2: the panel's own container takes focus on open (tabIndex={-1}
          makes it programmatically focusable without adding it to the Tab
          order) - same pattern as a native dialog's default focus target. */}
      {open && (
        <div
          className="notification-dropdown"
          ref={panelRef}
          tabIndex={-1}
          role="region"
          aria-label="Notifications"
        >
          <div className="notification-dropdown-header">
            <strong>Notifications</strong>
            <button
              type="button"
              className="link-button"
              onClick={markAllRead}
              disabled={items === null || items.every((n) => n.readAt)}
            >
              Mark all as read
            </button>
          </div>
          <div className="notification-dropdown-list">
            {items === null ? (
              <p className="muted">Loading…</p>
            ) : items.length === 0 ? (
              <p className="muted">No notifications yet.</p>
            ) : (
              <ul>
                {items.map((notification) => (
                  <li key={notification.id} className={notification.readAt ? 'read' : 'unread'}>
                    <button type="button" className="link-button" onClick={() => openNotification(notification)}>
                      {notification.message}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <Link to="/notifications" onClick={close}>
            View all
          </Link>
        </div>
      )}
    </div>
  )
}
