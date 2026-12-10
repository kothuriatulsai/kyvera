import { useEffect, useRef, type ReactNode } from 'react'

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

interface ModalProps {
  open: boolean
  /** Click-outside/Escape - the caller decides what that means (usually
   * "cancel", but a one-time reveal might just treat it the same as its
   * own "Done" button). */
  onClose: () => void
  /** `aria-label` for the dialog. */
  label: string
  children: ReactNode
}

/**
 * N2: a focus-trapped modal overlay - the shared shell `ConfirmDialog` and
 * the one-time temporary-password reveal both build on, the same way U2's
 * floating-panel mechanics got pulled into `Popover` (N1) rather than
 * duplicated per call site.
 */
export function Modal({ open, onClose, label, children }: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null)

  // Focus moves into the dialog as soon as it opens - its first focusable
  // element if it has one, otherwise the panel itself.
  useEffect(() => {
    if (!open) return
    const focusable = panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
    ;(focusable?.[0] ?? panelRef.current)?.focus()
  }, [open])

  // Escape closes; Tab/Shift+Tab cycle within the dialog rather than
  // escaping into the page behind it.
  useEffect(() => {
    if (!open) return

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onClose()
        return
      }
      if (event.key !== 'Tab' || !panelRef.current) return

      const focusable = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [open, onClose])

  if (!open) return null

  return (
    <div
      className="modal-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="modal-panel" ref={panelRef} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
        {children}
      </div>
    </div>
  )
}
