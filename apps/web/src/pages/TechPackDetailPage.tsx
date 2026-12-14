import { Link, useNavigate, useParams } from 'react-router'
import { fetchTechPack } from '../api/techPacks'
import { AsyncView } from '../components/AsyncView'
import { TechPackActions } from '../components/TechPackActions'
import { TechPackVersionTimeline } from '../components/TechPackVersionTimeline'
import { useAsyncWithReload } from '../hooks/useAsync'

export function TechPackDetailPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const { state, reload } = useAsyncWithReload(() => fetchTechPack(id), id)

  return (
    <section>
      <AsyncView state={state}>
        {(techPack) => (
          <>
            <p>
              <Link to={`/projects/${techPack.project.id}`}>← {techPack.project.name}</Link>
            </p>
            <header className="detail-header">
              <h1>{techPack.code}</h1>
            </header>

            {techPack.voidedAt && (
              <p className="notice">
                Voided{techPack.voidReason ? ` — ${techPack.voidReason}` : ''}.{' '}
                {techPack.supersededBy && (
                  <>
                    Continue on{' '}
                    <Link to={`/tech-packs/${techPack.supersededBy.id}`}>{techPack.supersededBy.code}</Link>.
                  </>
                )}
              </p>
            )}

            {/* ADR 0018 (D1): once the Project is CANCELLED, `assertProjectActive`
                already blocks every one of these actions server-side - this
                just avoids offering a control that would always 409.
                `!techPack.voidedAt` unmounts TechPackActions once voided (by
                this cancel, or a Management rejection) - its own ephemeral
                "Decision recorded"/outcome banner gives way to the page-level
                voided notice above, driven by the reloaded TechPack's real
                voidedAt/supersededBy rather than in-component state. */}
            {!techPack.voidedAt && techPack.project.status === 'ACTIVE' && (
              <TechPackActions
                techPack={techPack}
                onChanged={reload}
                onDeleted={() => navigate(`/projects/${techPack.project.id}`)}
              />
            )}

            <h2>Versions</h2>
            <TechPackVersionTimeline techPack={techPack} onChanged={reload} />
          </>
        )}
      </AsyncView>
    </section>
  )
}
