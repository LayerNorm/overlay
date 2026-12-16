import { beforeEach, expect, test, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { POST as image } from '@/server/app-api/v1/generate-image/route'
import { POST as video } from '@/server/app-api/v1/generate-video/route'
import { executeGenerateImage, executeGenerateVideo } from '@/server/tools/tools/overlay-executes'
import { runImageGenerationBatch, runVideoGenerationBatch } from '@/features/chat/components/chat/chatMediaGeneration'
import { registerGatewayCatalogModels, VIDEO_MODELS, IMAGE_MODELS } from '@/shared/ai/gateway/model-data'
import { mediaToolResolver } from '@/server/ai/media-tool-call'
import { calculateGatewayVideoCostOrNull } from '@/shared/ai/gateway/model-pricing'

const mocks = vi.hoisted(() => ({
  sign: vi.fn(), remove: vi.fn(), read: vi.fn(), image: vi.fn(), video: vi.fn(), charge: vi.fn(), update: vi.fn(), upload: vi.fn(),
  create: vi.fn(), dispatch: vi.fn(), budget: vi.fn(), price: vi.fn(),
}))
vi.mock('@/server/files/http', () => ({ fileService: { readFileBytes: mocks.read } }))
vi.mock('@/server/web/app-url', () => ({ getBaseUrl: () => 'https://canonical.test' }))
vi.mock('server-only', () => ({}))
vi.mock('@/server/observability/logger', () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }))
vi.mock('@/server/app-api/bff-context', () => ({ getBillingProgrammaticSubjectId: () => 'subject', getTrustedAutomationBillingSubjectId: vi.fn() }))
vi.mock('@/server/app-api/route-errors', () => ({ handleRouteError: (err: Error) => { throw err } }))
vi.mock('@/server/ai/sdk', () => ({ generateImage: mocks.image, experimental_generateVideo: mocks.video }))
vi.mock('@/server/ai/model-runtime', () => ({ getGatewayImageModel: String, getGatewayVideoModel: String }))
vi.mock('@/server/ai/gateway/gateway-runtime', () => ({ getOrCreateGateway: vi.fn() }))
vi.mock('@/server/ai/model-policy-authority', () => ({
  resolveAuthorizedModelIds: () => ({ image: new Set(['example/image']), video: new Set(['example/video', 'example/motion-control']) }),
}))
vi.mock('@/server/ai/gateway/live-model-pricing', () => ({ calculateImageModelCostOrNull: mocks.price, calculateVideoModelCostOrNull: mocks.price }))
vi.mock('@/server/outputs/http', () => ({ outputService: { create: mocks.create, update: mocks.update } }))
vi.mock('@/server/storage/r2-budget', () => ({ checkGlobalR2Budget: vi.fn(), R2GlobalBudgetError: class extends Error {} }))
vi.mock('@/server/storage/object-store', () => ({ keyForOutput: () => 'key', uploadBuffer: mocks.upload, deleteObject: mocks.remove, generatePresignedDownloadUrl: mocks.sign }))
vi.mock('@/server/billing/billing-runtime', () => ({ isPaidPlan: () => true }))
vi.mock('@/server/bootstrap', () => ({ getOverlayServerContext: () => ({ generationUsagePolicy: {
  getEntitlements: () => ({ overlayStorageBytesLimit: 10000 }), ensureBudgetNotLow: mocks.budget, charge: mocks.charge,
} }) }))
vi.mock('@/server/tools/tools/internal-api', () => ({ callInternalApi: mocks.dispatch, toolAuthBody: () => ({}) }))
vi.mock('@/shared/app/overlay-app-client', () => ({ overlayAppClient: { chat: {
  generateVideoResponse: (body: unknown) => mocks.dispatch('video', body),
  generateImageResponse: (body: unknown) => mocks.dispatch('image', body),
} } }))

beforeEach(() => {
  vi.resetAllMocks()
  mocks.sign.mockResolvedValue('https://storage.test/frame.png')
  registerGatewayCatalogModels(['image', 'video', 'motion-control', 'unpriced'].map(name => ({
    id: 'example/' + name, gatewayId: name, name, provider: 'example', tags: name === 'video' ? ['vision'] : [],
    type: name === 'video' || name === 'motion-control' ? 'video' : 'image',
    pricing: name === 'image' ? { image: '0.04' } : name === 'unpriced' ? {} :
      { video_duration_pricing: [{ cost_per_second: '0.2' }, { cost_per_second: '0.4' }] },
  })))
  mocks.dispatch.mockImplementation((path: string, parsedJson: unknown) => {
    const handler = path.endsWith('video') ? video : image
    return handler(new NextRequest('https://example.test', { method: 'POST' }), {
      auth: { userId: 'user' }, workspace: { workspace: { id: 'space' } }, parsedJson,
    } as never)
  })
  mocks.create.mockResolvedValue('saved')
  mocks.update.mockResolvedValue(undefined)
  mocks.budget.mockResolvedValue({ ok: true, entitlements: { overlayStorageBytesLimit: 10000 } })
  mocks.price.mockResolvedValue(0.04)
  mocks.image.mockResolvedValue({ image: { base64: 'YQ==', mediaType: 'image/webp' }, usage: { inputTokens: 5, outputTokens: 6 } })
  mocks.video.mockResolvedValue({ videos: [{ base64: 'YQ==' }], providerMetadata: { gateway: { cost: '1.7' } } })
})

function chat(kind: 'image' | 'video', imageUrl?: string) {
  return new Promise<{ status: string; error?: string; url?: string }>(resolve => {
    let state = { generationResults: new Map() }
    const run = kind === 'image' ? runImageGenerationBatch : runVideoGenerationBatch
    run({
      chatId: 'chat', turnId: 'turn', exchIdx: 0, modelId: 'example/' + kind,
      promptForModel: 'blue cube', userPromptText: 'blue cube', videoSubMode: imageUrl ? 'image-to-video' : 'text-to-video', imageUrl,
      targetRuntime: { askChats: [{ messages: [] }] }, isChatActive: () => true,
      updateRuntimeUiState: (_id: string, update: (prev: typeof state) => typeof state) => { state = update(state) },
      completeSession: () => resolve(state.generationResults.get(0)[0]), loadSubscription: vi.fn(),
    } as never)
  })
}

for (const kind of ['image', 'video'] as const) {
  for (const surface of ['chat', 'agent']) {
    test(surface + ' delivers ' + kind + ' and meters the actual model', async () => {
      if (surface === 'chat') expect((await chat(kind)).status).toBe('completed')
      else {
        const generate = kind === 'image' ? executeGenerateImage : executeGenerateVideo
        expect(await generate({} as never, { prompt: 'blue cube' })).toMatchObject({ success: true, outputId: 'saved' })
      }
      expect(mocks.charge).toHaveBeenCalledTimes(1)
      expect(mocks.charge).toHaveBeenCalledWith(expect.objectContaining({
        workspaceId: 'space', programmaticSubjectId: 'subject', providerCostUsd: kind === 'image' ? 0.04 : 1.7,
        usage: expect.objectContaining({ modelId: 'example/' + kind, ...(kind === 'video' ? { durationSeconds: 8 } : { inputTokens: 5 }) }),
      }))
      expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'completed' }))
    })
  }
  test(kind + ' handles nested rejection without charging or leaking provider details', async () => {
    mocks[kind].mockRejectedValue({ message: 'Failed to process successful response', cause: { responseBody: 'Failure to pass the risk control system secret' } })
    expect(await chat(kind)).toMatchObject({ status: 'failed', error: expect.stringMatching(/declined.*prompt/) })
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed' }))
    expect(mocks.charge).not.toHaveBeenCalled()
    expect(mocks[kind]).toHaveBeenCalledTimes(1)
  })
}
test('ledger retries use the original operation', async () => {
  mocks.charge.mockRejectedValueOnce(new Error('timeout'))
  await chat('image')
  expect(mocks.charge.mock.calls[1][0].operationId).toBe(mocks.charge.mock.calls[0][0].operationId)
})
test('early budget and interrupted streams clear the placeholder', async () => {
  mocks.budget.mockResolvedValue({ ok: false, code: 'low', payload: { message: 'Budget low' } })
  expect(await chat('video')).toMatchObject({ status: 'failed', error: 'Budget low' })
  mocks.dispatch.mockResolvedValue(new Response('data: {"type":"started"}\n\n'))
  expect((await chat('video')).status).toBe('failed')
  expect(mocks.charge).not.toHaveBeenCalled()
})
test('motion control separates the image and motion source', async () => {
  await executeGenerateVideo({} as never, { prompt: 'cube', videoSubMode: 'motion-control', imageUrl: 'https://example.org/still.png', referenceVideoUrl: 'clip' })
  expect(mocks.video.mock.calls[0][0]).toMatchObject({ prompt: { image: 'https://example.org/still.png' }, providerOptions: { klingai: { videoUrl: 'clip' } } })
})
test('price ranges do not imply the most expensive tier and missing prices stay visible', () => {
  expect(VIDEO_MODELS[0].priceRows).toContainEqual({ label: '8 seconds', value: '$1.6–$3.2' })
  expect(IMAGE_MODELS.find(m => m.id === 'example/unpriced')?.unavailableReason).toBeTruthy()
  expect(calculateGatewayVideoCostOrNull({ video_duration_pricing: [{ cost_per_second: '0.2' }, { cost_per_second: '0.4' }] }, 8)).toBeNull()
})
test('only offered tool names can be repaired', () => {
  const resolve = mediaToolResolver({ tools: [{ type: 'function', name: 'generate_image' }] } as never)
  expect(resolve({ type: 'tool-call', toolName: 'image_generation' }).toolName).toBe('generate_image')
  expect(resolve({ type: 'tool-call', toolName: 'video_generation' }).toolName).toBe('video_generation')
})

test('real SDK decodes gateway image JSON and video events before metering', async () => {
  const { createGateway, generateImage, experimental_generateVideo } = await import('ai')
  const gateway = createGateway({
    apiKey: 'test',
    fetch: async input => {
      const providerMetadata = { gateway: { cost: '0.12' } }
      if (String(input).includes('video')) {
        const event = { type: 'result', videos: [{ type: 'base64', data: 'YQ==', mediaType: 'video/mp4' }], providerMetadata }
        return new Response('data: ' + JSON.stringify(event) + '\n\n', { headers: { 'content-type': 'text/event-stream' } })
      }
      return Response.json({ images: ['iVBORw0KGgo='], providerMetadata })
    },
  })
  mocks.image.mockImplementation(options => generateImage({ ...options, model: gateway.image(options.model) }))
  mocks.video.mockImplementation(options => experimental_generateVideo({ ...options, model: gateway.video(options.model) }))
  expect(await chat('image')).toMatchObject({ status: 'completed' })
  expect(await chat('video')).toMatchObject({ status: 'completed' })
  expect(mocks.charge.mock.calls.map(([charge]) => charge.providerCostUsd)).toEqual([0.12, 0.12])
})

test('a delivered video without a receipt or a unique catalog rate is flagged, never guessed', async () => {
  mocks.video.mockResolvedValue({ videos: [{ base64: 'YQ==' }] })
  mocks.price.mockResolvedValue(null)
  expect((await chat('video')).status).toBe('completed')
  expect(mocks.charge).not.toHaveBeenCalled()
  expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({
    metadata: expect.objectContaining({ recorded: false, providerCostUsd: null }),
  }))
})

test('missing permissions and storage failures never charge', async () => {
  const denied = await executeGenerateVideo({} as never, { prompt: 'cube', modelId: 'outside/policy' })
  expect(denied.success).toBe(false)
  expect(mocks.video).not.toHaveBeenCalled()
  mocks.upload.mockRejectedValue(new Error('storage failure'))
  expect((await chat('image')).status).toBe('failed')
  expect(mocks.charge).not.toHaveBeenCalled()
})

test('a temporary delivery charges once and never creates a file', async () => {
  const response = await mocks.dispatch('image', { prompt: 'cube', temporaryChat: true })
  expect(await response.json()).toMatchObject({ temporary: true, outputId: null, url: 'data:image/webp;base64,YQ==' })
  expect(mocks.create).not.toHaveBeenCalled()
  expect(mocks.charge).toHaveBeenCalledTimes(1)
})

test('private chat and agent references use scoped video URLs and inline image bytes, including absolute links', async () => {
  const { default: sharp } = await import('sharp')
  const png = await sharp({ create: { width: 12, height: 10, channels: 3, background: 'green' } }).png().toBuffer()
  mocks.read.mockResolvedValue(png)
  const { experimental_generateVideo } = await import('ai')
  const received: unknown[] = []
  mocks.video.mockImplementation(options => experimental_generateVideo({
    ...options, model: {
      specificationVersion: 'v4', provider: 'test', modelId: 'example/video', maxVideosPerCall: 1,
      doGenerate: async ({ image }: { image: unknown }) => {
        received.push(image)
        return { videos: [{ type: 'base64', data: 'YQ==', mediaType: 'video/mp4' }], warnings: [], response: { timestamp: new Date(), modelId: 'example/video' } }
      },
    },
  }))
  expect(await chat('video', '/api/v1/files/a/content')).toMatchObject({ status: 'completed' })
  const response = await executeGenerateVideo({} as never, {
    prompt: 'turn', videoSubMode: 'image-to-video', imageUrl: 'https://canonical.test/api/v1/files/a/content?download=1',
  })
  expect(response).toMatchObject({ success: true })
  expect(mocks.read).toHaveBeenCalledWith({ fileId: 'a', userId: 'user', workspaceId: 'space', maximumBytes: 20 * 1024 * 1024 })
  expect(received).toHaveLength(2)
  for (const input of received) expect(input).toMatchObject({ type: 'url', url: 'https://storage.test/frame.png' })
  expect(mocks.upload).toHaveBeenCalledWith(expect.stringMatching(/^media-inputs\//), png, 'image/png')
  expect(mocks.remove.mock.calls).toEqual(mocks.sign.mock.calls)
  expect(mocks.remove).toHaveBeenCalledTimes(2)
  expect(mocks.charge).toHaveBeenCalledTimes(2)
  await executeGenerateImage({} as never, { prompt: 'edit', referenceImageUrl: '/api/v1/outputs/a/content' })
  expect(mocks.image.mock.calls[0][0].prompt.images).toEqual(['data:image/png;base64,' + png.toString('base64')])
})

test('unreadable and corrupt references stop before output creation, provider dispatch or billing', async () => {
  const run = () => executeGenerateVideo({} as never, {
    prompt: 'turn', videoSubMode: 'image-to-video', imageUrl: '/api/v1/files/a/content',
  })
  mocks.read.mockRejectedValueOnce(new Error('secret storage path'))
  expect(await run()).toMatchObject({ success: false, code: 'reference_unavailable', error: expect.stringMatching(/workspace/) })
  mocks.read.mockResolvedValue(Buffer.from('not an image'))
  expect(await run()).toMatchObject({ success: false, code: 'reference_invalid' })
  expect(await chat('video', 'data:image/png;base64,YQ==')).toMatchObject({ status: 'failed', error: expect.stringMatching(/valid PNG/) })
  expect(mocks.create).not.toHaveBeenCalled()
  expect(mocks.video).not.toHaveBeenCalled()
  expect(mocks.charge).not.toHaveBeenCalled()
})

test.each([
  ['No video generated.', 'missing_media'],
  ['Failed to process successful response', 'response_invalid'],
  ['unrecognized failure with secret', 'provider_error'],
  ['invalid image', 'provider_image_rejected'],
  ['The operation was aborted due to timeout', 'timeout'],
])('provider errors stay distinct for %s', async (message, code) => {
  mocks.video.mockRejectedValue(new Error(message))
  const result = await executeGenerateVideo({} as never, { prompt: 'turn' })
  expect(result).toMatchObject({ success: false, status: 'failed', code })
  expect(JSON.stringify(result)).not.toContain('secret')
  expect(mocks.charge).not.toHaveBeenCalled()
})

test('temporary images are removed on signing and provider failures without billing', async () => {
  const { default: sharp } = await import('sharp')
  mocks.read.mockResolvedValue(await sharp({ create: { width: 20, height: 20, channels: 3, background: 'blue' } }).png().toBuffer())
  const run = () => executeGenerateVideo({} as never, {
    prompt: 'turn', videoSubMode: 'image-to-video', imageUrl: '/api/v1/files/a/content',
  })
  mocks.sign.mockRejectedValueOnce(new Error('secret'))
  expect(await run()).toMatchObject({ success: false, code: 'reference_staging_failed' })
  expect(mocks.video).not.toHaveBeenCalled()
  mocks.video.mockRejectedValueOnce(new Error('Video generation failed. Invalid URL secret'))
  expect(await run()).toMatchObject({ success: false, code: 'provider_url_rejected' })
  expect(mocks.remove.mock.calls).toEqual(mocks.sign.mock.calls)
  expect(mocks.remove).toHaveBeenCalledTimes(2)
  expect(mocks.charge).not.toHaveBeenCalled()
})
