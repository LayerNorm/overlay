import {
  fetchProducts,
  finishTransaction,
  getAvailablePurchases,
  initConnection,
  isUserCancelledError,
  purchaseErrorListener,
  purchaseUpdatedListener,
  requestPurchase,
  showManageSubscriptionsIOS,
  type ProductSubscription,
  type Purchase,
} from 'expo-iap'
import { appJson } from './appApi'

/** What this workspace may buy on iPhone (from `GET /api/v1/workspaces/:id/billing/apple`). */
export type AppStorePlanState = {
  canPurchase: boolean
  reason?: 'billing_off' | 'not_manager' | 'web_plan'
  appAccountToken?: string
  productIds: string[]
  currentTier?: 'personal' | 'teams'
}

export type AppStorePlanProduct = {
  id: string
  tier: 'personal' | 'teams'
  displayPrice: string
}

export class PurchaseCancelled extends Error {}

const TIER_BY_PRODUCT: Record<string, 'personal' | 'teams'> = {
  'com.layernorm.overlay_mobile.personal.monthly': 'personal',
  'com.layernorm.overlay_mobile.teams.monthly': 'teams',
}

const path = (workspaceId: string) => `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/billing/apple`

let connected: Promise<unknown> | null = null
function connect() {
  connected ??= initConnection().catch((error: unknown) => {
    connected = null
    throw error
  })
  return connected
}

export async function loadAppStorePlans(workspaceId: string): Promise<{
  state: AppStorePlanState
  products: AppStorePlanProduct[]
}> {
  const state = await appJson<AppStorePlanState>(path(workspaceId), { workspaceId })
  if (!state.canPurchase) return { state, products: [] }
  await connect()
  const found = (await fetchProducts({ skus: state.productIds, type: 'subs' })) as ProductSubscription[] | null
  const products = (found ?? [])
    .filter((product) => TIER_BY_PRODUCT[product.id])
    .map((product) => ({ id: product.id, tier: TIER_BY_PRODUCT[product.id]!, displayPrice: product.displayPrice }))
    .sort((a, b) => (a.tier === b.tier ? 0 : a.tier === 'personal' ? -1 : 1))
  return { state, products }
}

/** Sends Apple's signed transaction to Overlay, which funds the workspace, then tells StoreKit it was delivered. */
async function deliver(workspaceId: string, purchase: Purchase): Promise<boolean> {
  const signedTransaction = purchase.purchaseToken
  if (!signedTransaction) throw new Error('The App Store didn’t return this purchase. Try Restore purchases.')
  const result = await appJson<{ active: boolean }>(path(workspaceId), {
    method: 'POST',
    workspaceId,
    json: { signedTransaction },
  })
  await finishTransaction({ purchase, isConsumable: false })
  return result.active
}

/**
 * Buys a plan for this workspace. The workspace's account token goes into the purchase, so Apple signs which
 * workspace it is for. Resolves once Overlay has applied it.
 */
export async function buyAppStorePlan(workspaceId: string, productId: string, appAccountToken: string): Promise<void> {
  await connect()
  let cleanup = () => {}
  const done = new Promise<void>((resolve, reject) => {
    const updated = purchaseUpdatedListener((purchase) => {
      if (purchase.productId !== productId) return
      cleanup()
      deliver(workspaceId, purchase).then(() => resolve(), reject)
    })
    const failed = purchaseErrorListener((error) => {
      cleanup()
      reject(isUserCancelledError(error) ? new PurchaseCancelled() : new Error(error.message || 'The purchase didn’t go through.'))
    })
    cleanup = () => {
      updated.remove()
      failed.remove()
    }
  })
  try {
    await requestPurchase({ request: { apple: { sku: productId, appAccountToken } }, type: 'subs' })
  } catch (error) {
    cleanup()
    throw isUserCancelledError(error as never) ? new PurchaseCancelled() : error
  }
  await done
}

/**
 * Applies App Store plans this Apple Account already has to this workspace: purchases that weren't delivered yet,
 * or a plan bought before reinstalling. Returns whether the workspace now has a live App Store plan.
 */
export async function restoreAppStorePlans(workspaceId: string, options: { quiet?: boolean } = {}): Promise<boolean> {
  await connect()
  const purchases = ((await getAvailablePurchases()) ?? []).filter((purchase) => TIER_BY_PRODUCT[purchase.productId])
  let active = false
  let failure: unknown = null
  for (const purchase of purchases) {
    try {
      active = (await deliver(workspaceId, purchase)) || active
    } catch (error) {
      failure ??= error
    }
  }
  if (!active && failure && !options.quiet) throw failure
  return active
}

export async function manageAppStoreSubscription(): Promise<void> {
  await showManageSubscriptionsIOS()
}
