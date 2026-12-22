import { Link, useParams } from 'react-router'
import type { ProtoRequest, ProtoWork, QualityOrder } from '@kyvera/shared-types'
import { fetchProtoRequest } from '../api/protoRequests'
import { fetchProtoWork } from '../api/protoWork'
import { fetchQualityOrderList } from '../api/qualityOrders'
import { useAuth } from '../auth/useAuth'
import { AsyncView } from '../components/AsyncView'
import { AssignMerchandiserControl } from '../components/AssignMerchandiserControl'
import { CompleteProtoWorkControl } from '../components/CompleteProtoWorkControl'
import { DeliveryConfirmationControl } from '../components/DeliveryConfirmationControl'
import { ProtoWorkUpdateThread } from '../components/ProtoWorkUpdateThread'
import { useAsyncWithReload } from '../hooks/useAsync'
import { formatDate } from '../lib/format'
import { canAssignMerchandiser, canCompleteProtoWork, canPostProtoWorkUpdate, canReconfirmDeliveryDate } from '../lib/sopPermissions'

interface ProtoWorkDetail {
  protoWork: ProtoWork
  protoRequest: ProtoRequest
  /** ADR 0020: ProtoWork's own response has no qualityOrder field, so this
   * is found client-side from the Project's own Quality Order list - the
   * same "no API change needed, just a second fetch" shape every other
   * cross-link on this page already uses. Null until the Proto Work
   * completes (Stage 6's auto-create, same transaction as that). */
  qualityOrder: QualityOrder | null
}

// ProtoWork's own response has no manufacturer/agreedDeliveryDate - those
// live on its parent ProtoRequest (ADR 0015 point 4). Anyone who can see
// this ProtoWork can see that ProtoRequest too (same layer-A visibility,
// same Project), so a second fetch is safe rather than widening ProtoWork's
// own payload just for this page.
async function loadDetail(id: string): Promise<ProtoWorkDetail> {
  const protoWork = await fetchProtoWork(id)
  const protoRequest = await fetchProtoRequest(protoWork.protoRequestId)
  const qualityOrders = await fetchQualityOrderList(protoWork.projectId)
  const qualityOrder = qualityOrders.find((qo) => qo.protoWorkId === protoWork.id) ?? null
  return { protoWork, protoRequest, qualityOrder }
}

export function ProtoWorkDetailPage() {
  const { id = '' } = useParams()
  const { session } = useAuth()
  const { state, reload } = useAsyncWithReload(() => loadDetail(id), id)

  return (
    <section>
      <p>
        <Link to="/proto-work">← Work Queue</Link>
      </p>
      <AsyncView state={state}>
        {({ protoWork, protoRequest, qualityOrder }) => {
          const role = session?.user.role
          const actorId = session?.user.id ?? ''
          const showAssign = role !== undefined && canAssignMerchandiser(role, protoWork)
          const showReconfirm = role !== undefined && canReconfirmDeliveryDate(role, actorId, protoWork)
          const showPostUpdate = role !== undefined && canPostProtoWorkUpdate(role, actorId, protoWork)
          const showComplete = role !== undefined && canCompleteProtoWork(role, actorId, protoWork)

          return (
            <>
              <header className="detail-header">
                <h1>{protoWork.code}</h1>
                <span className="muted">({protoWork.status.toLowerCase()})</span>
              </header>

              <dl className="facts">
                <div>
                  <dt>Project</dt>
                  <dd>
                    <Link to={`/projects/${protoWork.project.id}`}>{protoWork.project.name}</Link>
                  </dd>
                </div>
                <div>
                  <dt>Proto Request</dt>
                  <dd>
                    <Link to={`/proto-requests/${protoWork.protoRequest.id}`}>{protoWork.protoRequest.code}</Link>
                  </dd>
                </div>
                <div>
                  <dt>Manufacturer</dt>
                  <dd>
                    {protoRequest.manufacturer ? (
                      <>
                        {protoRequest.manufacturer.name}
                        {!protoRequest.manufacturer.isActive && (
                          <span className="badge badge-inactive"> Inactive</span>
                        )}
                      </>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Agreed delivery date</dt>
                  <dd>{formatDate(protoRequest.agreedDeliveryDate)}</dd>
                </div>
                <div>
                  <dt>Current delivery date</dt>
                  <dd>{formatDate(protoWork.currentDeliveryDate)}</dd>
                </div>
                <div>
                  <dt>Assigned to</dt>
                  <dd>
                    {protoWork.assignedMerchandiser ? (
                      <>
                        {protoWork.assignedMerchandiser.name} ·{' '}
                        <span className="muted">{formatDate(protoWork.assignedAt)}</span>
                      </>
                    ) : (
                      <span className="muted">Not yet assigned.</span>
                    )}
                  </dd>
                </div>
                {protoWork.completedAt && (
                  <div>
                    <dt>Completed</dt>
                    <dd>
                      {protoWork.completedBy?.name} · {formatDate(protoWork.completedAt)}
                    </dd>
                  </div>
                )}
              </dl>

              {qualityOrder && (
                <p>
                  <Link to={`/quality-orders/${qualityOrder.id}`}>View {qualityOrder.code}</Link>
                </p>
              )}

              {showAssign && <AssignMerchandiserControl protoWork={protoWork} onChanged={reload} />}

              <h2>Delivery confirmations</h2>
              {protoWork.deliveryConfirmations.length === 0 ? (
                <p className="muted">No reconfirmations yet.</p>
              ) : (
                <ul>
                  {protoWork.deliveryConfirmations.map((confirmation) => (
                    <li key={confirmation.id}>
                      {formatDate(confirmation.deliveryDate)} — {confirmation.confirmedBy.name} ·{' '}
                      {formatDate(confirmation.confirmedAt)}
                      {confirmation.notes && <p>{confirmation.notes}</p>}
                    </li>
                  ))}
                </ul>
              )}
              {showReconfirm && <DeliveryConfirmationControl protoWorkId={protoWork.id} onChanged={reload} />}

              <h2>Updates</h2>
              <ProtoWorkUpdateThread
                protoWorkId={protoWork.id}
                updates={protoWork.updates}
                canPost={showPostUpdate}
                onPosted={reload}
              />

              {showComplete && (
                <CompleteProtoWorkControl protoWorkId={protoWork.id} code={protoWork.code} onChanged={reload} />
              )}
            </>
          )
        }}
      </AsyncView>
    </section>
  )
}
