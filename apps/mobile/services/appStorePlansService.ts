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
import { appJson, OverlayApiError } from './appApi'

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

export async function loadAppStorePlanState(workspaceId: string): Promise<AppStorePlanState> {
  return await appJson<AppStorePlanState>(path(workspaceId), { workspaceId })
}

export async function loadAppStoreProducts(productIds: string[]): Promise<AppStorePlanProduct[]> {
  await connect()
  const found = (await fetchProducts({ skus: productIds, type: 'subs' })) as ProductSubscription[] | null
  return (found ?? [])
    .filter((product) => TIER_BY_PRODUCT[product.id])
    .map((product) => ({ id: product.id, tier: TIER_BY_PRODUCT[product.id]!, displayPrice: product.displayPrice }))
    .sort((a, b) => (a.tier === b.tier ? 0 : a.tier === 'personal' ? -1 : 1))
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

/** Apple has the money by now, so a dropped connection or a busy server is tried again before the person sees an error. */
async function deliverWithRetry(workspaceId: string, purchase: Purchase): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await deliver(workspaceId, purchase)
      return
    } catch (error) {
      if (error instanceof OverlayApiError && error.status < 500) throw error
      if (attempt === 2) throw new Error('Apple confirmed your purchase, but Overlay couldn’t be reached. Tap Restore purchases to finish.')
      await new Promise((resolve) => setTimeout(resolve, 1_000 * (attempt + 1)))
    }
  }
}

const APPLE_CONFIRM_MS = 15_000

/** A running plan that will renew as `productId`. */
function changesTo(purchase: Purchase, productId: string): boolean {
  const { renewalInfoIOS } = purchase as { renewalInfoIOS?: { autoRenewPreference?: string | null } | null }
  return Boolean(TIER_BY_PRODUCT[purchase.productId]) && renewalInfoIOS?.autoRenewPreference === productId
}

/**
 * Buys a plan for this workspace. The workspace's account token goes into the purchase, so Apple signs which
 * workspace it is for. `onConfirmed` runs as soon as Apple's sheet closes; it resolves once Overlay has applied the
 * plan. Moving to a cheaper plan starts at the next renewal, and Apple then reports the plan that is still running:
 * that settles the purchase too (waiting only for the chosen product left the button spinning forever).
 */
export async function buyAppStorePlan(
  workspaceId: string,
  productId: string,
  appAccountToken: string,
  onConfirmed: () => void = () => {},
): Promise<{ startsAt?: number }> {
  await connect()
  let cleanup = () => {}
  const purchase = await new Promise<Purchase>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const fail = (error: unknown) => reject(isUserCancelledError(error as never)
      ? new PurchaseCancelled()
      : new Error((error as { message?: string } | null)?.message || 'The purchase didn’t go through.'))
    const updated = purchaseUpdatedListener((value) => {
      // An older purchase Apple is still delivering is not this one.
      if (value.productId === productId || changesTo(value, productId)) resolve(value)
    })
    const failed = purchaseErrorListener(fail)
    cleanup = () => {
      updated.remove()
      failed.remove()
      if (timer) clearTimeout(timer)
    }
    requestPurchase({ request: { apple: { sku: productId, appAccountToken } }, type: 'subs' }).then(async (result) => {
      const bought = Array.isArray(result) ? result[0] : result
      const settled = bought && TIER_BY_PRODUCT[bought.productId]
        ? bought
        : (await getAvailablePurchases().catch(() => [])).find((value) => changesTo(value, productId))
      if (settled) { resolve(settled); return }
      timer = setTimeout(() => reject(new Error('Apple hasn’t confirmed this purchase yet. If it needs approval, tap Restore purchases once it’s approved.')), APPLE_CONFIRM_MS)
    }, fail)
  }).finally(() => cleanup())
  onConfirmed()
  await deliverWithRetry(workspaceId, purchase)
  return purchase.productId === productId ? {} : { startsAt: (purchase as { expirationDateIOS?: number | null }).expirationDateIOS ?? undefined }
}

/**
 * Applies the plan this Apple Account already has, if it is this workspace's (for example the app closed mid-purchase).
 * `elsewhere` says it pays for another workspace: Apple allows one Overlay plan per Apple Account.
 */
export async function claimAppStorePlan(workspaceId: string): Promise<{ active: boolean; elsewhere?: string }> {
  try {
    return { active: await restoreAppStorePlans(workspaceId) }
  } catch (error) {
    if (error instanceof OverlayApiError && error.code === 'apple_plan_elsewhere') return { active: false, elsewhere: error.message }
    return { active: false }
  }
}

/**
 * Applies App Store plans this Apple Account already has to this workspace: purchases that weren't delivered yet,
 * or a plan bought before reinstalling. Returns whether the workspace now has a live App Store plan.
 */
export async function restoreAppStorePlans(workspaceId: string): Promise<boolean> {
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
  if (!active && failure) throw failure
  return active
}

export async function manageAppStoreSubscription(): Promise<void> {
  await showManageSubscriptionsIOS()
}
