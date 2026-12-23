import { Link, useParams } from 'react-router'
import type { QualityOrderStatus } from '@kyvera/shared-types'
import { fetchQualityOrder } from '../api/qualityOrders'
import { useAuth } from '../auth/useAuth'
import { AsyncView } from '../components/AsyncView'
import { AssignQaResourceControl } from '../components/AssignQaResourceControl'
import { DecideQualityOrderControl } from '../components/DecideQualityOrderControl'
import { DownloadAttachmentButton } from '../components/DownloadAttachmentButton'
import { EnterInspectionResultControl } from '../components/EnterInspectionResultControl'
import { QualityOrderReviewHistory } from '../components/QualityOrderReviewHistory'
import { QualityOrderUpdateThread } from '../components/QualityOrderUpdateThread'
import { ReassignQualityOrderMerchandiserControl } from '../components/ReassignQualityOrderMerchandiserControl'
import { SetReinspectionDateControl } from '../components/SetReinspectionDateControl'
import { SubmitQualityOrderControl } from '../components/SubmitQualityOrderControl'
import { useAsyncWithReload } from '../hooks/useAsync'
import { formatDate } from '../lib/format'
import {
  canAssignQaResource,
  canDecideQualityOrder,
  canEnterInspectionResult,
  canPostQualityOrderUpdate,
  canReassignQualityOrderMerchandiser,
  canSetReinspectionDate,
  canSubmitQualityOrder,
} from '../lib/sopPermissions'

const STATUS_LABELS: Record<QualityOrderStatus, string> = {
  AWAITING_QA: 'awaiting QA',
  INSPECTED: 'inspected',
  SUBMITTED: 'submitted',
  REWORK: 'rework',
  APPROVED: 'approved',
}

/**
 * Stage 6 (ADR 0020): status (who/when for every progressive field) is
 * shown to everyone who can see the page at all - the same layer-A-only
 * visibility this Quality Order already has (ADR 0013/0015's precedent);
 * each action control decides for itself whether the current viewer may
 * use it (lib/sopPermissions.ts), mirroring `ProtoRequestStage4Panel`'s
 * own shape. The server enforces every gate regardless.
 */
export function QualityOrderDetailPage() {
  const { id = '' } = useParams()
  const { session } = useAuth()
  const { state, reload } = useAsyncWithReload(() => fetchQualityOrder(id), id)

  return (
    <section>
      <p>
        <Link to="/quality-orders">← Quality Orders</Link>
      </p>
      <AsyncView state={state}>
        {(qualityOrder) => {
          const role = session?.user.role
          const actorId = session?.user.id ?? ''
          const showAssignQa = role !== undefined && canAssignQaResource(role, actorId, qualityOrder)
          const showEnterInspection = role !== undefined && canEnterInspectionResult(role, actorId, qualityOrder)
          const showSubmit = role !== undefined && canSubmitQualityOrder(role, actorId, qualityOrder)
          const showDecide = role !== undefined && canDecideQualityOrder(role, qualityOrder)
          const showReinspectionDate = role !== undefined && canSetReinspectionDate(role, actorId, qualityOrder)
          const showPostUpdate = role !== undefined && canPostQualityOrderUpdate(role, actorId, qualityOrder)
          const showReassign = role !== undefined && canReassignQualityOrderMerchandiser(role)

          return (
            <>
              <header className="detail-header">
                <h1>{qualityOrder.code}</h1>
                <span className="muted">
                  ({STATUS_LABELS[qualityOrder.status]}, round {qualityOrder.currentRound})
                </span>
              </header>

              <dl className="facts">
                <div>
                  <dt>Project</dt>
                  <dd>
                    <Link to={`/projects/${qualityOrder.project.id}`}>{qualityOrder.project.name}</Link>
                  </dd>
                </div>
                {qualityOrder.protoWork && (
                  <div>
                    <dt>Proto Work</dt>
                    <dd>
                      <Link to={`/proto-work/${qualityOrder.protoWork.id}`}>{qualityOrder.protoWork.code}</Link>
                    </dd>
                  </div>
                )}
                <div>
                  <dt>Assigned to</dt>
                  <dd>
                    {qualityOrder.assignedMerchandiser ? (
                      <>
                        {qualityOrder.assignedMerchandiser.name}
                        {qualityOrder.merchandiserAssignedAt && (
                          <>
                            {' '}
                            ·{' '}
                            <span className="muted">
                              reassigned {formatDate(qualityOrder.merchandiserAssignedAt)} by{' '}
                              {qualityOrder.merchandiserAssignedBy?.name}
                            </span>
                          </>
                        )}
                      </>
                    ) : (
                      <span className="muted">Not yet assigned.</span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>QA resource</dt>
                  <dd>
                    {qualityOrder.qaResource ? (
                      <>
                        {qualityOrder.qaResource.name}
                        {!qualityOrder.qaResource.isActive && <span className="badge badge-inactive"> Inactive</span>}
                        <br />
                        <span className="muted">
                          Assigned by {qualityOrder.qaResourceAssignedBy?.name} ·{' '}
                          {formatDate(qualityOrder.qaResourceAssignedAt)}
                        </span>
                      </>
                    ) : (
                      <span className="muted">Not yet assigned.</span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Inspection result</dt>
                  <dd>
                    {qualityOrder.inspectionResult ? (
                      <>
                        {qualityOrder.inspectionResult}
                        {qualityOrder.inspectionNotes && <p>{qualityOrder.inspectionNotes}</p>}
                        <br />
                        <span className="muted">
                          {qualityOrder.inspectionEnteredBy?.name} · {formatDate(qualityOrder.inspectionEnteredAt)}
                        </span>
                        {qualityOrder.attachments.length > 0 && (
                          <ul>
                            {qualityOrder.attachments.map((attachment) => (
                              <li key={attachment.id}>
                                <DownloadAttachmentButton attachment={attachment} />
                              </li>
                            ))}
                          </ul>
                        )}
                      </>
                    ) : (
                      <span className="muted">Not yet entered.</span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Submitted</dt>
                  <dd>
                    {qualityOrder.submittedAt ? (
                      <span className="muted">
                        {qualityOrder.submittedBy?.name} · {formatDate(qualityOrder.submittedAt)}
                      </span>
                    ) : (
                      <span className="muted">Not yet submitted.</span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Product Designer decision</dt>
                  <dd>
                    {qualityOrder.productDesignerDecision ? (
                      <>
                        {qualityOrder.productDesignerDecision}
                        <br />
                        <span className="muted">
                          {qualityOrder.productDesignerDecidedBy?.name} ·{' '}
                          {formatDate(qualityOrder.productDesignerDecidedAt)}
                        </span>
                        {qualityOrder.productDesignerNotes && <p>{qualityOrder.productDesignerNotes}</p>}
                      </>
                    ) : (
                      <span className="muted">Not yet decided.</span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>PMO decision</dt>
                  <dd>
                    {qualityOrder.pmoDecision ? (
                      <>
                        {qualityOrder.pmoDecision}
                        <br />
                        <span className="muted">
                          {qualityOrder.pmoDecidedBy?.name} · {formatDate(qualityOrder.pmoDecidedAt)}
                        </span>
                        {qualityOrder.pmoNotes && <p>{qualityOrder.pmoNotes}</p>}
                      </>
                    ) : (
                      <span className="muted">Not yet decided.</span>
                    )}
                  </dd>
                </div>
                {qualityOrder.status === 'REWORK' && (
                  <div>
                    <dt>Expected re-inspection date</dt>
                    <dd>{formatDate(qualityOrder.reworkExpectedReinspectionDate)}</dd>
                  </div>
                )}
              </dl>

              {qualityOrder.shipping && (
                <p>
                  <Link to={`/shipping/${qualityOrder.shipping.id}`}>View {qualityOrder.shipping.code}</Link>
                </p>
              )}

              {showAssignQa && (
                <AssignQaResourceControl
                  qualityOrderId={qualityOrder.id}
                  code={qualityOrder.code}
                  currentQaResourceId={qualityOrder.qaResourceId}
                  currentQaResourceName={qualityOrder.qaResource?.name ?? null}
                  onChanged={reload}
                />
              )}

              {showEnterInspection && (
                <EnterInspectionResultControl qualityOrderId={qualityOrder.id} onChanged={reload} />
              )}

              {showSubmit && (
                <SubmitQualityOrderControl qualityOrderId={qualityOrder.id} code={qualityOrder.code} onChanged={reload} />
              )}

              {showDecide && (
                <DecideQualityOrderControl qualityOrderId={qualityOrder.id} code={qualityOrder.code} onChanged={reload} />
              )}

              {showReinspectionDate && (
                <SetReinspectionDateControl qualityOrderId={qualityOrder.id} onChanged={reload} />
              )}

              {showReassign && (
                <ReassignQualityOrderMerchandiserControl
                  qualityOrderId={qualityOrder.id}
                  code={qualityOrder.code}
                  projectId={qualityOrder.projectId}
                  currentMerchandiserId={qualityOrder.assignedMerchandiserId}
                  currentMerchandiserName={qualityOrder.assignedMerchandiser?.name ?? null}
                  onChanged={reload}
                />
              )}

              <h2>Rework history</h2>
              <QualityOrderReviewHistory entries={qualityOrder.reviewHistory} />

              <h2>Updates</h2>
              <QualityOrderUpdateThread
                qualityOrderId={qualityOrder.id}
                updates={qualityOrder.updates}
                canPost={showPostUpdate}
                onPosted={reload}
              />
            </>
          )
        }}
      </AsyncView>
    </section>
  )
}
