import type { QualityOrderReviewHistoryEntry } from '@kyvera/shared-types'
import { formatDate } from '../lib/format'

interface QualityOrderReviewHistoryProps {
  entries: QualityOrderReviewHistoryEntry[]
}

const TRIGGER_LABELS: Record<QualityOrderReviewHistoryEntry['reworkTrigger'], string> = {
  INSPECTION_FAILED: 'Inspection failed',
  PRODUCT_DESIGNER_REJECTED: 'Rejected by Product Designer',
  PMO_REJECTED: 'Rejected by PMO',
}

/** ADR 0020 point 2b: every past round this Quality Order was reset off
 * of - nothing is ever lost, including a decision that was APPROVED and
 * got superseded by the other party's rejection. Newest first, as given. */
export function QualityOrderReviewHistory({ entries }: QualityOrderReviewHistoryProps) {
  if (entries.length === 0) {
    return <p className="muted">No earlier rounds.</p>
  }

  return (
    <ul className="notes">
      {entries.map((entry) => (
        <li key={entry.id}>
          <p>
            <strong>Round {entry.roundNumber}</strong> — {TRIGGER_LABELS[entry.reworkTrigger]}
          </p>
          {entry.reworkReason && <p>{entry.reworkReason}</p>}
          <p className="muted">
            Inspection: {entry.inspectionResult ?? '—'}
            {entry.inspectionNotes && ` — ${entry.inspectionNotes}`}
          </p>
          <p className="muted">
            Product Designer: {entry.productDesignerDecision ?? 'not decided'} · PMO:{' '}
            {entry.pmoDecision ?? 'not decided'}
          </p>
          <span className="muted">
            Closed {formatDate(entry.reworkClosedAt)} by {entry.reworkClosedBy.name}
          </span>
        </li>
      ))}
    </ul>
  )
}
