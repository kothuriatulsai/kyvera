import { useCallback, useEffect, useRef, type ReactNode } from 'react'

interface PopoverProps {
  /** The trigger button's own label. */
  label: string
  open: boolean
  /** Click handler for the trigger button - toggle logic (including any
   * pre-open async work, e.g. lazily loading the panel's content) stays
   * with the caller; `Popover` only owns the anchoring/focus/dismiss
   * mechanics once it's told whether it's open. */
  onToggle: () => void
  /** Called to close the panel for a reason other than the trigger being
   * clicked again - click-outside or Escape, or the caller's own content
   * (e.g. "click this row, then navigate away" - call this directly
   * there too; only the click-outside/Escape path also returns focus to
   * the trigger, since those are the two cases nothing else moves focus
   * afterward). Usually just `setOpen(false)`. */
  onOpenChange: (open: boolean) => void
  /** `aria-label` for the floating panel region. */
  panelLabel: string
  /** Extra class appended to the panel's own `popover-panel`, for a
   * caller that already has specific inner-content CSS keyed off its own
   * class name (e.g. `NotificationBell`'s `notification-dropdown`). */
  panelClassName?: string
  children: ReactNode
}

/**
 * N1: the floating-panel behavior U2 built for `NotificationBell` (anchored
 * under its trigger, fixed width + internal scroll, closes on click-outside/
 * Escape with focus returned to the trigger, focus moves into the panel on
 * open), pulled out so a second popover (the Users page's "Projects" list)
 * doesn't duplicate that logic. `open` stays owned by the caller rather than
 * this component, since opening one of these is often paired with lazily
 * loading its content first (see `onToggle`) - this just reacts to `open`
 * once it's told.
 */
export function Popover({ label, open, onToggle, onOpenChange, panelLabel, panelClassName, children }: PopoverProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  const close = useCallback(() => {
    onOpenChange(false)
    toggleRef.current?.focus()
  }, [onOpenChange])

  // Focus lands inside the panel as soon as it opens.
  useEffect(() => {
    if (open) panelRef.current?.focus()
  }, [open])

  // Click-outside and Escape both close the panel.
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
  }, [open, close])

  return (
    <div className="popover" ref={containerRef}>
      <button
        type="button"
        className="link-button"
        ref={toggleRef}
        onClick={onToggle}
        aria-expanded={open}
        aria-haspopup="true"
      >
        {label}
      </button>
      {/* The panel's own container takes focus on open (tabIndex={-1} makes
          it programmatically focusable without adding it to the Tab order) -
          same pattern as a native dialog's default focus target. */}
      {open && (
        <div
          className={`popover-panel${panelClassName ? ` ${panelClassName}` : ''}`}
          ref={panelRef}
          tabIndex={-1}
          role="region"
          aria-label={panelLabel}
        >
          {children}
        </div>
      )}
    </div>
  )
}
