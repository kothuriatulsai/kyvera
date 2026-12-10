import { useState } from 'react'
import { Modal } from './Modal'

interface TemporaryPasswordModalProps {
  /** Null when there's nothing to show - the modal just stays closed. */
  reveal: { email: string; temporaryPassword: string } | null
  onClose: () => void
}

/**
 * N2 (reset-password UX fix): a freshly generated temporary password is
 * shown exactly once, here - never re-displayed inline in a table row,
 * where a second reset (by this admin or anyone else) would silently swap
 * out the one someone already copied.
 */
export function TemporaryPasswordModal({ reveal, onClose }: TemporaryPasswordModalProps) {
  const [copied, setCopied] = useState(false)

  async function handleCopy() {
    if (!reveal) return
    try {
      await navigator.clipboard.writeText(reveal.temporaryPassword)
      setCopied(true)
    } catch {
      // Clipboard access can be denied (permissions, insecure context) -
      // the password is still right there to copy by hand either way.
    }
  }

  function handleClose() {
    setCopied(false)
    onClose()
  }

  if (!reveal) return null

  return (
    <Modal open onClose={handleClose} label={`Temporary password for ${reveal.email}`}>
      <p>
        Temporary password for <strong>{reveal.email}</strong>:
      </p>
      <p>
        <code>{reveal.temporaryPassword}</code>
      </p>
      <p className="muted">This won&rsquo;t be shown again.</p>
      <div className="confirm-buttons">
        <button type="button" onClick={handleCopy}>
          {copied ? 'Copied' : 'Copy'}
        </button>
        <button type="button" onClick={handleClose}>
          Done
        </button>
      </div>
    </Modal>
  )
}
