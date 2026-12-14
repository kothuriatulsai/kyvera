import { useState } from 'react'
import type { TechPackDetail, TechPackVersion } from '@kyvera/shared-types'
import { deleteTechPackVersion } from '../api/techPacks'
import { useAuth } from '../auth/useAuth'
import { formatDate } from '../lib/format'
import { canDeleteTechPackVersion, canRemark } from '../lib/sopPermissions'
import { ConfirmDialog } from './ConfirmDialog'
import { DownloadAttachmentButton } from './DownloadAttachmentButton'
import { RemarkThread } from './RemarkThread'

interface TechPackVersionTimelineProps {
  techPack: TechPackDetail
  /** Reload the page's data after a remark is posted or a version deleted. */
  onChanged: () => Promise<void>
}

interface DeleteVersionButtonProps {
  techPackId: string
  version: Pick<TechPackVersion, 'versionNumber' | 'canDelete'>
  onChanged: () => Promise<void>
}

/** ADR 0018 (D1): a mistaken upload with nothing downstream yet - same
 * ConfirmDialog shape as every other delete here. */
function DeleteVersionButton({ techPackId, version, onChanged }: DeleteVersionButtonProps) {
  const [confirming, setConfirming] = useState(false)

  async function handleDelete() {
    await deleteTechPackVersion(techPackId, version.versionNumber)
    setConfirming(false)
    await onChanged()
  }

  return (
    <>
      <button type="button" onClick={() => setConfirming(true)}>
        Delete version
      </button>
      <ConfirmDialog
        open={confirming}
        title={`Delete v${version.versionNumber}? It has no downstream history yet. This can't be undone.`}
        confirmLabel="Delete"
        danger
        onConfirm={handleDelete}
        onCancel={() => setConfirming(false)}
      />
    </>
  )
}

/** Newest first, as the API already returns them. Each version carries its
 * own status badges, files and remark thread - there is no separate "current
 * version" the way the old module has; every version stays visible. */
export function TechPackVersionTimeline({ techPack, onChanged }: TechPackVersionTimelineProps) {
  const { session } = useAuth()
  // ADR 0018 (D1): once the Project is CANCELLED, `assertProjectActive`
  // already blocks a new remark server-side - this just avoids offering
  // the post form.
  const canPost =
    session !== null && canRemark(session.user.role, techPack) && techPack.project.status === 'ACTIVE'
  // ADR 0018 (D1): same freeze reasoning as `canPost` - `deleteTechPackVersion`
  // also goes through `assertProjectActive`.
  const projectActive = techPack.project.status === 'ACTIVE'

  if (techPack.versions.length === 0) {
    return <p className="muted">No versions yet.</p>
  }

  return (
    <ul className="versions">
      {techPack.versions.map((version, index) => (
        <li key={version.id}>
          <h3>
            v{version.versionNumber}{' '}
            {index === 0 && <span className="badge badge-latest">Latest</span>}{' '}
            {version.confirmation && (
              <span className="badge badge-confirmed">Confirmed by {version.confirmation.confirmedBy.name}</span>
            )}{' '}
            {version.approval?.decision === 'APPROVED' && <span className="badge badge-approved">Approved</span>}
            {version.approval?.decision === 'REJECTED' && <span className="badge badge-rejected">Rejected</span>}
          </h3>
          <p className="muted">
            {version.uploadedBy.name} · {formatDate(version.uploadedAt)}
          </p>
          {version.notes && <p>{version.notes}</p>}
          {version.attachments.length > 0 && (
            <ul>
              {version.attachments.map((attachment) => (
                <li key={attachment.id}>
                  <DownloadAttachmentButton attachment={attachment} />
                </li>
              ))}
            </ul>
          )}
          {projectActive &&
            session !== null &&
            canDeleteTechPackVersion(session.user.role, version) && (
              <DeleteVersionButton techPackId={techPack.id} version={version} onChanged={onChanged} />
            )}
          <RemarkThread
            techPackId={techPack.id}
            versionNumber={version.versionNumber}
            remarks={version.remarks}
            canPost={canPost}
            projectActive={projectActive}
            onPosted={onChanged}
          />
        </li>
      ))}
    </ul>
  )
}
