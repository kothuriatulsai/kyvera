import { Link } from 'react-router'
import type { ProtoRequest } from '@kyvera/shared-types'
import { useAuth } from '../auth/useAuth'
import { formatDate } from '../lib/format'
import { canAssignManufacturer, canConfirmProtoRequest, canUploadPo } from '../lib/sopPermissions'
import { AssignManufacturerControl } from './AssignManufacturerControl'
import { ConfirmProtoRequestControl } from './ConfirmProtoRequestControl'
import { DownloadAttachmentButton } from './DownloadAttachmentButton'
import { UploadPoControl } from './UploadPoControl'

interface ProtoRequestStage4PanelProps {
  protoRequest: ProtoRequest
  onChanged: () => Promise<void>
}

/**
 * Stage 4 (ADR 0015): manufacturer assignment, PO upload, and confirmation.
 * Status (who/when) is shown to everyone who can see the page at all - the
 * same visibility this Proto Request already has (ADR 0013, layer A only);
 * each action control decides for itself whether the current viewer may use
 * it (lib/sopPermissions.ts), mirroring `TechPackActions`' own shape. The
 * server enforces every gate regardless - hiding a control is courtesy, not
 * security.
 */
export function ProtoRequestStage4Panel({ protoRequest, onChanged }: ProtoRequestStage4PanelProps) {
  const { session } = useAuth()
  if (!session) return null
  const role = session.user.role

  const showAssign = canAssignManufacturer(role, protoRequest)
  const showUploadPo = canUploadPo(role, protoRequest)
  const showConfirm = canConfirmProtoRequest(role, protoRequest)

  return (
    <section>
      <h2>Stage 4: Manufacturer &amp; confirmation</h2>

      <dl className="facts">
        <div>
          <dt>Manufacturer</dt>
          <dd>
            {protoRequest.manufacturer ? (
              <>
                {protoRequest.manufacturer.name}
                {!protoRequest.manufacturer.isActive && <span className="badge badge-inactive"> Inactive</span>}
                <br />
                <span className="muted">
                  Assigned by {protoRequest.manufacturerAssignedBy?.name} ·{' '}
                  {formatDate(protoRequest.manufacturerAssignedAt)}
                </span>
                {protoRequest.commercialNotes && <p>{protoRequest.commercialNotes}</p>}
              </>
            ) : (
              <span className="muted">Not yet assigned.</span>
            )}
          </dd>
        </div>

        <div>
          <dt>Purchase order</dt>
          <dd>
            {protoRequest.poAttachment ? (
              <>
                <DownloadAttachmentButton attachment={protoRequest.poAttachment} />
                <br />
                <span className="muted">
                  Uploaded by {protoRequest.poAttachment.uploadedBy.name} ·{' '}
                  {formatDate(protoRequest.poAttachment.uploadedAt)}
                </span>
              </>
            ) : (
              <span className="muted">Not yet uploaded.</span>
            )}
          </dd>
        </div>

        <div>
          <dt>Confirmed</dt>
          <dd>
            {protoRequest.confirmedAt ? (
              <>
                <span className="muted">
                  Confirmed by {protoRequest.confirmedBy?.name} · {formatDate(protoRequest.confirmedAt)}
                </span>
                <br />
                Agreed delivery date: {formatDate(protoRequest.agreedDeliveryDate)}
                {protoRequest.confirmationNote && <p>{protoRequest.confirmationNote}</p>}
              </>
            ) : (
              <span className="muted">Not yet confirmed.</span>
            )}
          </dd>
        </div>
      </dl>

      {protoRequest.protoWork && (
        <p>
          <Link to={`/proto-work/${protoRequest.protoWork.id}`}>View {protoRequest.protoWork.code}</Link>
        </p>
      )}

      {(showAssign || showUploadPo || showConfirm) && (
        <div className="actions-panel">
          {showAssign && (
            <AssignManufacturerControl
              protoRequestId={protoRequest.id}
              code={protoRequest.code}
              current={protoRequest.manufacturer}
              currentCommercialNotes={protoRequest.commercialNotes}
              onChanged={onChanged}
            />
          )}
          {showUploadPo && <UploadPoControl protoRequestId={protoRequest.id} onChanged={onChanged} />}
          {showConfirm && (
            <ConfirmProtoRequestControl protoRequestId={protoRequest.id} code={protoRequest.code} onChanged={onChanged} />
          )}
        </div>
      )}
    </section>
  )
}
