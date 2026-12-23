import { useState } from 'react'
import { Link } from 'react-router'
import { QUALITY_ORDER_STATUSES, type QualityOrderStatus } from '@kyvera/shared-types'
import { fetchQualityOrderList } from '../api/qualityOrders'
import { AsyncView } from '../components/AsyncView'
import { useAuth } from '../auth/useAuth'
import { useAsyncWithReload } from '../hooks/useAsync'
import { formatDate } from '../lib/format'

const TAB_LABELS: Record<QualityOrderStatus, string> = {
  AWAITING_QA: 'Awaiting QA',
  INSPECTED: 'Inspected',
  SUBMITTED: 'Submitted',
  REWORK: 'Rework',
  APPROVED: 'Approved',
}

function tabEmptyMessage(tab: QualityOrderStatus): string {
  switch (tab) {
    case 'AWAITING_QA':
      return 'Nothing waiting. A Quality Order appears here once a Proto Work completes.'
    case 'INSPECTED':
      return 'Nothing inspected and awaiting submission right now.'
    case 'SUBMITTED':
      return 'Nothing awaiting approval right now.'
    case 'REWORK':
      return 'Nothing in rework right now.'
    case 'APPROVED':
      return 'Nothing approved yet.'
  }
}

// U5-style distinction (ADR 0015): "there's stuff in this tab, just none of
// it is yours" vs. "this tab is empty for everyone".
function mineEmptyMessage(tab: QualityOrderStatus): string {
  switch (tab) {
    case 'AWAITING_QA':
      return 'Nothing here is yours yet, though other Quality Orders are waiting on QA.'
    case 'INSPECTED':
      return "Nothing of yours is inspected and awaiting submission."
    case 'SUBMITTED':
      return "Nothing of yours is awaiting approval."
    case 'REWORK':
      return "Nothing of yours is in rework."
    case 'APPROVED':
      return "Nothing of yours has been approved yet."
  }
}

/** ADR 0020: tabbed by status, same shape as the Work Queue (ADR 0015) -
 * reads are layer A only, so this isn't a role-restricted *page*. A
 * Merchandiser gets a "Mine" toggle, filtered client-side the same way. */
export function QualityOrderListPage() {
  const { session } = useAuth()
  const [tab, setTab] = useState<QualityOrderStatus>('AWAITING_QA')
  const [mineOnly, setMineOnly] = useState(false)
  const { state } = useAsyncWithReload(() => fetchQualityOrderList(), 'all')

  return (
    <section>
      <h1>Quality Orders</h1>
      <div className="tabs" role="tablist">
        {QUALITY_ORDER_STATUSES.map((status) => (
          <button
            key={status}
            type="button"
            role="tab"
            aria-selected={tab === status}
            className={tab === status ? 'active' : undefined}
            onClick={() => setTab(status)}
          >
            {TAB_LABELS[status]}
          </button>
        ))}
      </div>

      {session?.user.role === 'MERCHANDISER' && (
        <label className="choice">
          <input type="checkbox" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} />
          Mine
        </label>
      )}

      <AsyncView state={state}>
        {(qualityOrders) => {
          const inTab = qualityOrders.filter((qo) => qo.status === tab)
          const visible = mineOnly ? inTab.filter((qo) => qo.assignedMerchandiserId === session?.user.id) : inTab

          if (visible.length === 0) {
            const message = mineOnly && inTab.length > 0 ? mineEmptyMessage(tab) : tabEmptyMessage(tab)
            return <p className="muted">{message}</p>
          }

          return (
            <table>
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Project</th>
                  <th>Proto Work</th>
                  <th>Assigned to</th>
                  <th>Created</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((qualityOrder) => (
                  <tr key={qualityOrder.id}>
                    <td>
                      <Link to={`/quality-orders/${qualityOrder.id}`}>{qualityOrder.code}</Link>
                    </td>
                    <td>
                      <Link to={`/projects/${qualityOrder.project.id}`}>{qualityOrder.project.name}</Link>
                    </td>
                    <td>
                      {qualityOrder.protoWork ? (
                        <Link to={`/proto-work/${qualityOrder.protoWork.id}`}>{qualityOrder.protoWork.code}</Link>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td>{qualityOrder.assignedMerchandiser?.name ?? <span className="muted">—</span>}</td>
                    <td>{formatDate(qualityOrder.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        }}
      </AsyncView>
    </section>
  )
}
