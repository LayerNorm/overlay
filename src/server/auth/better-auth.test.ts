import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { KeyObject } from 'node:crypto'
import type { AuthConfig } from 'convex/server'
import { createLocalJWKSet, exportJWK, generateKeyPair, jwtVerify, SignJWT } from 'jose'
import type { Pool } from 'pg'
import {
  buildBetterAuthDefaultSsoProviders,
  buildBetterAuthTrustedOrigins,
  createBetterAuthOptions,
  resolveBetterAuthRuntimeConfig,
} from '@/server/auth/better-auth'
import { getAuthUiOptionsForConfig } from '@/server/auth/auth-ui-options'
import { evaluateBetterAuthAccessPolicy } from '@/server/auth/connections'
import {
  parseOverlayRuntimeConfig,
  type OverlayRuntimeConfig,
} from '@/shared/config'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '../../..')
const baseConfig = parseOverlayRuntimeConfig(JSON.parse(
  readFileSync(path.join(repoRoot, 'tests/fixtures/config/saas-staging.json'), 'utf8'),
))

function canonicalBetterAuthConfig(): OverlayRuntimeConfig {
  return parseOverlayRuntimeConfig({
    ...baseConfig,
    providers: {
      ...baseConfig.providers,
      auth: { provider: 'better-auth' },
    },
    auth: {
      provider: 'better-auth',
      allowDevFallbacks: false,
      workos: {},
      oidc: {},
      betterAuth: {
        baseUrl: 'https://staging.getoverlay.io',
        secret: 'better_auth_secret',
        databaseUrl: 'postgresql://overlay_auth:secret@localhost/overlay_auth',
        trustedOrigins: ['https://admin.getoverlay.io'],
        connections: [
          {
            id: 'workspace',
            preset: 'google-workspace',
            label: 'Continue with School Google',
            domains: ['school.edu', 'students.school.edu'],
            clientId: 'google-client',
            clientSecret: 'google-secret',
          },
          {
            id: 'microsoft',
            preset: 'entra-id',
            domains: ['corp.example.com'],
            tenantId: '4d38d1b7-5f35-4fd9-a522-8c85ec9ecb43',
            clientId: 'entra-client',
            clientSecret: 'entra-secret',
          },
        ],
        accessPolicy: {
          requireVerifiedEmail: true,
          allowedEmailDomains: ['school.edu', 'students.school.edu', 'corp.example.com'],
        },
      },
    },
  })
}

test('Better Auth runtime resolves multiple canonical connections', () => {
  const resolved = resolveBetterAuthRuntimeConfig(canonicalBetterAuthConfig())

  assert.deepEqual(resolved.connections.map(({ id, label, icon }) => ({ id, label, icon })), [
    {
      id: 'workspace',
      label: 'Continue with School Google',
      icon: 'google',
    },
    {
      id: 'microsoft',
      label: 'Continue with Microsoft Entra ID',
      icon: 'microsoft',
    },
  ])
  assert.deepEqual(resolved.accessPolicy.allowedEmailDomains, [
    'school.edu',
    'students.school.edu',
    'corp.example.com',
  ])
})

test('Better Auth builds one stable provider entry for every routed domain', () => {
  const resolved = resolveBetterAuthRuntimeConfig(canonicalBetterAuthConfig())
  const providers = buildBetterAuthDefaultSsoProviders(resolved)

  assert.deepEqual(providers.map(({ providerId, domain }) => ({ providerId, domain })), [
    { providerId: 'workspace', domain: 'school.edu' },
    { providerId: 'workspace', domain: 'students.school.edu' },
    { providerId: 'microsoft', domain: 'corp.example.com' },
  ])
  assert.deepEqual(providers[0]?.oidcConfig.scopes, ['openid', 'email', 'profile'])
  assert.equal(providers[0]?.oidcConfig.pkce, true)
})

test('Better Auth trusts configured app and OIDC discovery origins', () => {
  const resolved = resolveBetterAuthRuntimeConfig(canonicalBetterAuthConfig())

  assert.deepEqual(buildBetterAuthTrustedOrigins(resolved), [
    'https://staging.getoverlay.io',
    'https://admin.getoverlay.io',
    'https://accounts.google.com',
    'https://oauth2.googleapis.com',
    'https://openidconnect.googleapis.com',
    'https://www.googleapis.com',
    'https://login.microsoftonline.com',
  ])
})

function rsaModulusBits(key: unknown): number | undefined {
  if (!key || typeof key !== 'object') return undefined
  if ('algorithm' in key) {
    const algorithm = (key as CryptoKey).algorithm
    if (algorithm && 'modulusLength' in algorithm && typeof algorithm.modulusLength === 'number') {
      return algorithm.modulusLength
    }
  }
  if ('asymmetricKeyDetails' in key) {
    return (key as KeyObject).asymmetricKeyDetails?.modulusLength
  }
  return undefined
}

test('Better Auth session JWTs use RS256, a 3072-bit modulus, and library key rotation', () => {
  const resolved = resolveBetterAuthRuntimeConfig(canonicalBetterAuthConfig())
  const options = createBetterAuthOptions(resolved, {} as Pool)
  const jwtPlugin = options.plugins.find((plugin) => plugin.id === 'jwt')
  assert.ok(jwtPlugin)
  assert.equal(jwtPlugin.options?.jwks?.keyPairConfig?.alg, 'RS256')
  assert.equal(jwtPlugin.options?.jwks?.keyPairConfig?.modulusLength, 3072)
  assert.equal(jwtPlugin.options?.jwks?.rotationInterval, 60 * 60 * 24 * 90)
  assert.equal(jwtPlugin.options?.jwks?.gracePeriod, 60 * 60 * 24 * 30)
})

test('jose verifies a 3072-bit RS256 JWT and Convex customJwt stays on RS256', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256', {
    modulusLength: 3072,
    extractable: true,
  })
  assert.equal(rsaModulusBits(publicKey), 3072)
  const publicJwk = await exportJWK(publicKey)
  assert.equal(publicJwk.kty, 'RSA')
  assert.equal(Buffer.from(publicJwk.n ?? '', 'base64url').length, 384)
  publicJwk.alg = 'RS256'
  publicJwk.use = 'sig'
  publicJwk.kid = 'session-rsa-3072'

  const issuer = 'https://auth.example.test'
  const audience = 'https://auth.example.test'
  const token = await new SignJWT({ sub: 'user-1' })
    .setProtectedHeader({ alg: 'RS256', kid: publicJwk.kid, typ: 'JWT' })
    .setIssuer(issuer)
    .setAudience(audience)
    .setExpirationTime('15m')
    .sign(privateKey)
  const verified = await jwtVerify(token, createLocalJWKSet({ keys: [publicJwk] }), {
    issuer,
    audience,
    algorithms: ['RS256'],
  })
  assert.equal(verified.protectedHeader.alg, 'RS256')
  assert.equal(verified.payload.sub, 'user-1')

  const convexAuth = {
    providers: [{
      type: 'customJwt',
      issuer,
      applicationID: audience,
      jwks: `data:application/json,${encodeURIComponent(JSON.stringify({ keys: [publicJwk] }))}`,
      algorithm: 'RS256',
    }],
  } satisfies AuthConfig
  assert.equal(convexAuth.providers[0]?.algorithm, 'RS256')
})

test('Better Auth options disable implicit linking and reject disallowed new users', async () => {
  const resolved = resolveBetterAuthRuntimeConfig(canonicalBetterAuthConfig())
  const options = createBetterAuthOptions(resolved, {} as Pool)

  assert.equal(options.account.accountLinking.disableImplicitLinking, true)
  const beforeCreate = options.databaseHooks.user.create.before
  assert.equal(await beforeCreate({
    email: 'student@school.edu',
    emailVerified: true,
  } as Parameters<typeof beforeCreate>[0]), true)
  assert.equal(await beforeCreate({
    email: 'student@gmail.com',
    emailVerified: true,
  } as Parameters<typeof beforeCreate>[0]), false)
  assert.equal(await beforeCreate({
    email: 'student@school.edu',
    emailVerified: false,
  } as Parameters<typeof beforeCreate>[0]), false)
})

test('Better Auth access policy requires exact configured domains', () => {
  const policy = {
    requireVerifiedEmail: true,
    allowedEmailDomains: ['school.edu'],
  }

  assert.deepEqual(evaluateBetterAuthAccessPolicy({
    email: 'teacher@school.edu',
    emailVerified: true,
  }, policy), { allowed: true })
  assert.deepEqual(evaluateBetterAuthAccessPolicy({
    email: 'teacher@sub.school.edu',
    emailVerified: true,
  }, policy), { allowed: false, reason: 'email_domain_not_allowed' })
  assert.deepEqual(evaluateBetterAuthAccessPolicy({
    email: 'teacher@school.edu',
    emailVerified: false,
  }, policy), { allowed: false, reason: 'email_unverified' })
})

test('auth UI options are derived from the active auth provider', () => {
  const betterAuthOptions = getAuthUiOptionsForConfig(canonicalBetterAuthConfig())
  assert.equal(betterAuthOptions.provider, 'better-auth')
  assert.equal(betterAuthOptions.supportsPasswordSignIn, false)
  assert.deepEqual(betterAuthOptions.ssoProviders, [
    { id: 'workspace', label: 'Continue with School Google', icon: 'google' },
    { id: 'microsoft', label: 'Continue with Microsoft Entra ID', icon: 'microsoft' },
  ])

  const workOsOptions = getAuthUiOptionsForConfig(baseConfig)
  assert.equal(workOsOptions.provider, 'workos')
  assert.equal(workOsOptions.supportsPasswordSignIn, true)
  assert.deepEqual(workOsOptions.ssoProviders.map(({ id, icon }) => ({ id, icon })), [
    { id: 'google', icon: 'google' },
    { id: 'apple', icon: 'apple' },
    { id: 'microsoft', icon: 'microsoft' },
  ])

  const unsupportedWebFlowConfig = parseOverlayRuntimeConfig({
    ...baseConfig,
    providers: {
      ...baseConfig.providers,
      auth: { provider: 'oidc' },
    },
  })
  assert.deepEqual(getAuthUiOptionsForConfig(unsupportedWebFlowConfig).ssoProviders, [])
})
