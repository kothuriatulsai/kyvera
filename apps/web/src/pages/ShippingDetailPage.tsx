import { Link, useParams } from 'react-router'
import type { QualityOrder, Shipping } from '@kyvera/shared-types'
import { fetchQualityOrder } from '../api/qualityOrders'
import { fetchShipping } from '../api/shipping'
import { useAuth } from '../auth/useAuth'
import { AsyncView } from '../components/AsyncView'
import { CompleteShippingControl } from '../components/CompleteShippingControl'
import { useAsyncWithReload } from '../hooks/useAsync'
import { formatDate } from '../lib/format'
import { canCompleteShipping } from '../lib/sopPermissions'

interface ShippingDetail {
  shipping: Shipping
  qualityOrder: QualityOrder
}

// Shipping's own response has no assignedMerchandiserId - that lives on its
// parent QualityOrder (ADR 0020 point 4, Shipping has no ownership column
// of its own). Anyone who can see this Shipping can see that Quality Order
// too (same layer-A visibility, same Project), so a second fetch is safe.
async function loadDetail(id: string): Promise<ShippingDetail> {
  const shipping = await fetchShipping(id)
  const qualityOrder = await fetchQualityOrder(shipping.qualityOrder.id)
  return { shipping, qualityOrder }
}

/** Stage 6's final output (ADR 0020) - reached from a Quality Order's own
 * "View SHP-..." link, or a SHIPPING_COMPLETED notification. */
export function ShippingDetailPage() {
  const { id = '' } = useParams()
  const { session } = useAuth()
  const { state, reload } = useAsyncWithReload(() => loadDetail(id), id)

  return (
    <section>
      <p>
        <Link to="/quality-orders">← Quality Orders</Link>
      </p>
      <AsyncView state={state}>
        {({ shipping, qualityOrder }) => {
          const role = session?.user.role
          const actorId = session?.user.id ?? ''
          const showComplete = role !== undefined && canCompleteShipping(role, actorId, qualityOrder, shipping)

          return (
            <>
              <header className="detail-header">
                <h1>{shipping.code}</h1>
                <span className="muted">({shipping.completedAt ? 'completed' : 'pending'})</span>
              </header>

              <dl className="facts">
                <div>
                  <dt>Project</dt>
                  <dd>
                    <Link to={`/projects/${shipping.project.id}`}>{shipping.project.name}</Link>
                  </dd>
                </div>
                <div>
                  <dt>Quality Order</dt>
                  <dd>
                    <Link to={`/quality-orders/${shipping.qualityOrder.id}`}>{shipping.qualityOrder.code}</Link>
                  </dd>
                </div>
                <div>
                  <dt>Courier</dt>
                  <dd>{shipping.courier ?? <span className="muted">—</span>}</dd>
                </div>
                <div>
                  <dt>Tracking number</dt>
                  <dd>{shipping.trackingNumber ?? <span className="muted">—</span>}</dd>
                </div>
                <div>
                  <dt>Expected delivery date</dt>
                  <dd>{formatDate(shipping.expectedDeliveryDate)}</dd>
                </div>
                {shipping.completedAt && (
                  <div>
                    <dt>Completed</dt>
                    <dd>
                      {shipping.completedBy?.name} · {formatDate(shipping.completedAt)}
                    </dd>
                  </div>
                )}
              </dl>

              {showComplete && (
                <CompleteShippingControl shippingId={shipping.id} code={shipping.code} onChanged={reload} />
              )}
            </>
          )
        }}
      </AsyncView>
    </section>
  )
}
