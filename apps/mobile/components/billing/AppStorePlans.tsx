import React, { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { Image } from 'expo-image'
import { useTheme } from '../../hooks/useTheme'
import { useAppSession } from '../../contexts/AppSessionContext'
import { AUTH_BASE_URL } from '../../services/appConfig'
import {
  buyAppStorePlan,
  claimAppStorePlan,
  loadAppStorePlanState,
  loadAppStoreProducts,
  manageAppStoreSubscription,
  PurchaseCancelled,
  restoreAppStorePlans,
  type AppStorePlanProduct,
  type AppStorePlanState,
} from '../../services/appStorePlansService'

const TIER_COPY = {
  personal: {
    name: 'Personal',
    description: 'For one person. 8,000 credits a month for hosted models and cloud computers, and 10 GB of storage.',
  },
  teams: {
    name: 'Teams',
    description: 'For people and agents working together. Invite your team and share 50,000 credits a month. No seat fee.',
  },
} as const

const REASON_COPY: Record<NonNullable<AppStorePlanState['reason']>, string> = {
  not_manager: 'Only this workspace’s owners and admins can choose a plan.',
  web_plan: 'This workspace already has a plan. It is managed outside the app.',
  billing_off: 'Plans aren’t available for this workspace.',
}

/**
 * Opens the plans screen for a workspace. Plans are a native sheet route (`/plans`), not a React Native Modal: a Modal
 * opened right after another sheet closed could fail to show, so "Choose a plan" sometimes took several taps.
 */
export function useOpenPlans() {
  const router = useRouter()
  return useCallback((workspaceId: string | null | undefined, workspaceName?: string) => {
    if (!workspaceId) return
    router.push({ pathname: '/plans', params: { workspaceId, ...(workspaceName ? { workspaceName } : {}) } })
  }, [router])
}

/**
 * Plans for a workspace, sold through Apple In-App Purchase. A purchase funds the workspace exactly like a plan bought
 * on the web; Apple bills it, and it is changed or canceled in the App Store. Shown by the `/plans` sheet route.
 */
export function AppStorePlans({
  workspaceId,
  workspaceName,
  onClose,
}: {
  workspaceId: string | null
  workspaceName?: string
  onClose: () => void
}) {
  const { theme, isDark } = useTheme()
  // A new plan changes which models and features this workspace has: reload them so nothing stays locked.
  const { refresh: refreshSession } = useAppSession()
  const [state, setState] = useState<AppStorePlanState | null>(null)
  const [products, setProducts] = useState<AppStorePlanProduct[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'buy' | 'activate' | 'restore' | null>(null)
  // Null until this Apple Account's existing plan has been checked; nobody can pay before then.
  const [claim, setClaim] = useState<{ elsewhere?: string } | null>(null)

  const load = useCallback(async () => {
    if (!workspaceId) return
    setError(null)
    try {
      const next = await loadAppStorePlanState(workspaceId)
      setState(next)
      if (!next.canPurchase) return
      const checked = claimAppStorePlan(workspaceId).then(async (claimed) => {
        if (claimed.active) {
          void refreshSession({ forceRefresh: true })
          setState(await loadAppStorePlanState(workspaceId))
        }
        setClaim({ elsewhere: claimed.elsewhere })
      })
      const found = await loadAppStoreProducts(next.productIds)
      setProducts(found)
      setSelected((current) => current
        ?? found.find((product) => product.tier !== next.currentTier)?.id
        ?? found[0]?.id
        ?? null)
      await checked
      if (!found.length) setError('Plans couldn’t be loaded from the App Store. Try again in a moment.')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Plans couldn’t be loaded.')
    }
  }, [workspaceId, refreshSession])

  useEffect(() => {
    void load()
  }, [load])

  const product = products.find((item) => item.id === selected) ?? null
  const isCurrent = Boolean(product && state?.currentTier === product.tier)

  async function buy() {
    if (!workspaceId || !product || !state?.appAccountToken || busy) return
    setBusy('buy')
    setError(null)
    try {
      const { startsAt } = await buyAppStorePlan(workspaceId, product.id, state.appAccountToken, () => setBusy('activate'))
      void refreshSession({ forceRefresh: true })
      onClose()
      const name = TIER_COPY[product.tier].name
      if (startsAt) Alert.alert(`${name} starts ${new Date(startsAt).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}`, 'Your current plan stays on until then.')
      else Alert.alert(`${name} is active`, 'This workspace’s monthly credit is ready to use.')
    } catch (reason) {
      if (!(reason instanceof PurchaseCancelled)) setError(reason instanceof Error ? reason.message : 'The purchase didn’t go through.')
    } finally {
      setBusy(null)
    }
  }

  async function restore() {
    if (!workspaceId || busy) return
    setBusy('restore')
    setError(null)
    try {
      const active = await restoreAppStorePlans(workspaceId)
      if (active) void refreshSession({ forceRefresh: true })
      await load()
      Alert.alert(active ? 'Purchases restored' : 'Nothing to restore', active
        ? 'Your App Store plan is active for this workspace.'
        : 'This Apple Account has no active Overlay plan.')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Purchases couldn’t be restored.')
    } finally {
      setBusy(null)
    }
  }

  const buttonBackground = isDark ? theme.surfaceMuted : theme.foreground
  const buttonText = isDark ? theme.foreground : theme.background

  return (
      <View style={{ flex: 1, backgroundColor: theme.background }}>
        <View style={{ flexDirection: 'row', padding: 16 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={onClose}
            style={({ pressed }) => ({
              width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center',
              backgroundColor: pressed ? theme.surfaceMuted : theme.surfaceSubtle,
            })}
          >
            <Image source="sf:xmark" style={{ width: 14, height: 14 }} tintColor={theme.foreground as string} />
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 40, gap: 20 }}>
          <View style={{ gap: 6 }}>
            <Text style={{ fontFamily: 'GeistSemibold', fontSize: 28, letterSpacing: -0.6, color: theme.foreground }}>
              {state?.currentTier ? 'Your plan' : 'Choose a plan'}
            </Text>
            <Text style={{ fontFamily: 'Geist', fontSize: 15, lineHeight: 21, color: theme.muted }}>
              {workspaceName ? `For ${workspaceName}. ` : ''}Monthly credit for hosted models and cloud computers, billed by Apple.
            </Text>
          </View>

          {!state && !error ? <ActivityIndicator color={theme.muted as string} style={{ marginTop: 24 }} /> : null}

          {state && !state.canPurchase && state.reason ? (
            <Text style={{ fontFamily: 'Geist', fontSize: 15, lineHeight: 21, color: theme.foreground }}>{REASON_COPY[state.reason]}</Text>
          ) : null}

          {claim?.elsewhere ? (
            <View style={{ borderRadius: 18, borderCurve: 'continuous', padding: 16, gap: 6, backgroundColor: theme.surfaceSubtle }}>
              <Text style={{ fontFamily: 'GeistSemibold', fontSize: 17, lineHeight: 23, color: theme.foreground }}>{claim.elsewhere}</Text>
              <Text style={{ fontFamily: 'Geist', fontSize: 15, lineHeight: 21, color: theme.muted }}>
                Apple allows one Overlay plan per Apple Account. To use it for {workspaceName ?? 'this workspace'}, cancel it, then
                subscribe here once it ends.
              </Text>
            </View>
          ) : null}

          {products.length && !claim?.elsewhere ? (
            <View style={{ gap: 12 }}>
              {products.map((item) => {
                const active = item.id === selected
                const current = state?.currentTier === item.tier
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: active }}
                    onPress={() => setSelected(item.id)}
                    style={({ pressed }) => ({
                      borderRadius: 18,
                      borderCurve: 'continuous',
                      padding: 16,
                      gap: 6,
                      backgroundColor: pressed ? theme.surfaceMuted : theme.surfaceSubtle,
                      borderWidth: 1.5,
                      borderColor: active ? theme.foreground : 'transparent',
                    })}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                      <Text style={{ flex: 1, fontFamily: 'GeistSemibold', fontSize: 17, color: theme.foreground }}>
                        {TIER_COPY[item.tier].name}
                        {current ? <Text style={{ fontFamily: 'Geist', fontSize: 14, color: theme.muted }}>{'  ·  Current plan'}</Text> : null}
                      </Text>
                      <Text style={{ fontFamily: 'GeistMedium', fontSize: 16, color: theme.foreground }}>
                        {item.displayPrice}
                        <Text style={{ fontFamily: 'Geist', fontSize: 14, color: theme.muted }}>/month</Text>
                      </Text>
                    </View>
                    <Text style={{ fontFamily: 'Geist', fontSize: 14, lineHeight: 20, color: theme.muted }}>{TIER_COPY[item.tier].description}</Text>
                  </Pressable>
                )
              })}
            </View>
          ) : null}

          {error ? <Text style={{ fontFamily: 'Geist', fontSize: 14, lineHeight: 20, color: '#dc2626' }}>{error}</Text> : null}

          {state?.canPurchase && claim?.elsewhere ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => void manageAppStoreSubscription().then(load).catch(() => undefined)}
              style={({ pressed }) => ({
                height: 50, borderRadius: 25, alignItems: 'center', justifyContent: 'center',
                backgroundColor: buttonBackground, opacity: pressed ? 0.8 : 1,
              })}
            >
              <Text style={{ fontFamily: 'GeistSemibold', fontSize: 16, color: buttonText }}>Manage subscription</Text>
            </Pressable>
          ) : null}

          {state?.canPurchase && product && !claim?.elsewhere ? (
            <View style={{ gap: 12 }}>
              <Pressable
                accessibilityRole="button"
                disabled={busy !== null || isCurrent || !claim}
                onPress={() => void buy()}
                style={({ pressed }) => ({
                  height: 50, borderRadius: 25, alignItems: 'center', justifyContent: 'center',
                  backgroundColor: buttonBackground, opacity: isCurrent ? 0.4 : pressed || busy ? 0.8 : 1,
                })}
              >
                {busy === 'activate' ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <ActivityIndicator color={buttonText as string} />
                    <Text style={{ fontFamily: 'GeistSemibold', fontSize: 16, color: buttonText }}>Turning on {TIER_COPY[product.tier].name}…</Text>
                  </View>
                ) : busy === 'buy' || !claim ? <ActivityIndicator color={buttonText as string} /> : (
                  <Text style={{ fontFamily: 'GeistSemibold', fontSize: 16, color: buttonText }}>
                    {isCurrent ? 'Current plan' : state.currentTier ? `Switch to ${TIER_COPY[product.tier].name}` : `Subscribe for ${product.displayPrice}/month`}
                  </Text>
                )}
              </Pressable>
              <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 24 }}>
                <TextButton label={busy === 'restore' ? 'Restoring…' : 'Restore purchases'} onPress={() => void restore()} />
                {state.currentTier ? <TextButton label="Manage subscription" onPress={() => void manageAppStoreSubscription().catch(() => undefined)} /> : null}
              </View>
            </View>
          ) : null}

          {state?.canPurchase && !claim?.elsewhere ? (
            <Text style={{ fontFamily: 'Geist', fontSize: 12, lineHeight: 17, color: theme.mutedLight }}>
              Payment is charged to your Apple Account when you confirm. The subscription renews automatically each month
              at the same price unless it’s canceled at least 24 hours before the period ends. Manage or cancel it in
              Settings under your Apple Account’s Subscriptions. Credit doesn’t carry over to the next month.{'\n\n'}
              <Text style={{ textDecorationLine: 'underline' }} onPress={() => void Linking.openURL(`${AUTH_BASE_URL}/terms`)}>Terms of Use</Text>
              {'   '}
              <Text style={{ textDecorationLine: 'underline' }} onPress={() => void Linking.openURL(`${AUTH_BASE_URL}/privacy`)}>Privacy Policy</Text>
            </Text>
          ) : null}
        </ScrollView>
      </View>
  )
}

function TextButton({ label, onPress }: { label: string; onPress: () => void }) {
  const { theme } = useTheme()
  return (
    <Pressable accessibilityRole="button" onPress={onPress} hitSlop={8}>
      {({ pressed }) => (
        <Text style={{ fontFamily: 'GeistMedium', fontSize: 15, color: theme.foreground, opacity: pressed ? 0.6 : 1 }}>{label}</Text>
      )}
    </Pressable>
  )
}
