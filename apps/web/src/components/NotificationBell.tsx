import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import type { Notification } from '@kyvera/shared-types'
import { fetchMyNotifications, markAllNotificationsRead, markNotificationRead } from '../api/notifications'
import { myCountsRefreshed } from '../lib/activityEvents'
import { Popover } from './Popover'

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
 * U2/N1: the floating-panel mechanics (anchored under the bell, closes on
 * click-outside/Escape, focus management) live in the shared `Popover`
 * component now - this just supplies the bell's own label and content.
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

  async function handleToggle() {
    if (!open && items === null) {
      await load()
    }
    setOpen((was) => !was)
  }

  async function openNotification(notification: Notification) {
    setOpen(false)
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
    <Popover
      label={`Notifications${unreadCount ? ` (${unreadCount})` : ''}`}
      open={open}
      onToggle={handleToggle}
      onOpenChange={setOpen}
      panelLabel="Notifications"
      panelClassName="notification-dropdown"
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
      <Link to="/notifications" onClick={() => setOpen(false)}>
        View all
      </Link>
    </Popover>
  )
}
