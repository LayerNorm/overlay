import { logger } from '@/server/observability/logger'
import { NextRequest } from 'next/server'
import { getBillingProgrammaticSubjectId, getTrustedAutomationBillingSubjectId, type AppApiRouteContext } from '@/server/app-api/bff-context'
import { readValidatedJson } from '@/server/app-api/validated-input'
import { experimental_generateVideo as generateVideo } from '@/server/ai/sdk'
import { getOverlayServerContext } from '@/server/bootstrap'
import { resolveAuthorizedModelIds } from '@/server/ai/model-policy-authority'
import { outputService } from '@/server/outputs/http'
import { getGatewayVideoModel } from '@/server/ai/model-runtime'
import type { VideoSubMode } from '@/shared/ai/gateway/model-types'
import { getVideoModelsBySubMode } from '@/shared/ai/gateway/model-data'
import { calculateVideoModelCostOrNull } from '@/server/ai/gateway/live-model-pricing'
import { uploadBuffer, keyForOutput, deleteObject } from '@/server/storage/object-store'
import { checkGlobalR2Budget, R2GlobalBudgetError } from '@/server/storage/r2-budget'
import { GenerateVideoRequest } from '@/shared/schemas/chat'
import { isPaidPlan } from '@/server/billing/billing-runtime'
import { resolveMediaImage, stageVideoImage } from '@/server/app-api/v1/media-reference'
import { mediaFailure, recordMediaUsage } from '@/server/outputs/media-generation'
import { DEFAULT_VIDEO_MODEL_ID } from '@/shared/ai/gateway/model-types'

export const maxDuration = 800

function sseChunk(data: Record<string, unknown>): string {
  return `data: ${JSON.stringify(data)}\n\n`
}

export async function POST(request: NextRequest, context: AppApiRouteContext) {
  const bodyResult = await readValidatedJson(request, context, GenerateVideoRequest)
  if (!bodyResult.ok) return bodyResult.response
  const { prompt, modelId, aspectRatio, duration, conversationId, turnId, videoSubMode, imageUrl, referenceVideoUrl, temporaryChat, scope } = bodyResult.data

  const { auth } = context
  const workspaceId = context.workspace.workspace.id
  const programmaticSubjectId = getBillingProgrammaticSubjectId(context, getTrustedAutomationBillingSubjectId(context))


  if (!prompt?.trim()) {
    return new Response('Prompt is required', { status: 400 })
  }
  const effectiveSubMode: VideoSubMode = videoSubMode ?? 'text-to-video'
  const videoUrl = referenceVideoUrl ?? (effectiveSubMode === 'video-editing' ? imageUrl : undefined)
  if (['image-to-video', 'reference-to-video', 'motion-control'].includes(effectiveSubMode) && !imageUrl) {
    return Response.json({ message: 'Attach a reference image for this mode.' }, { status: 400 })
  }
  if (['motion-control', 'video-editing'].includes(effectiveSubMode) && !videoUrl) {
    return Response.json({ message: 'Include a reference video URL for this mode.' }, { status: 400 })
  }

  const { generationUsagePolicy } = getOverlayServerContext()

  let disconnected = false
  const stream = new ReadableStream({
    cancel() { disconnected = true },
    async start(sink) {
      // A closed reader must never turn a saved and metered video into a failed output.
      const controller = {
        enqueue(chunk: Uint8Array) { if (!disconnected) sink.enqueue(chunk) },
        close() { if (!disconnected) sink.close() },
      }
      const encode = (s: string) => new TextEncoder().encode(s)
      let outputId: string | null = null
      let uploadedR2Key: string | null = null

      const markOutputFailed = async (errorMessage: string) => {
        if (!outputId) return
        await outputService.update({
            outputId,
            userId: auth.userId,
            status: 'failed',
            errorMessage,
        }).catch((_error) => undefined)
      }
      try {
        // ── Subscription enforcement ────────────────────────────────────────
        const entitlements = await generationUsagePolicy.getEntitlements({ programmaticSubjectId, userId: auth.userId, workspaceId })

        if (!entitlements) {
          controller.enqueue(
            encode(
              sseChunk({
                type: 'error',
                error: 'unauthorized',
                message: 'Could not verify subscription. Try signing out and back in.',
              }),
            ),
          )
          controller.close()
          return
        }

        const rawDuration = duration ?? 8
        // Clamp duration to model-supported ranges before any cost calculation or API call.
        // Veo models only accept 4, 6, or 8 seconds for text-to-video.
        // Seedance v1.5 Pro accepts 4–12 seconds.
        // Other models: cap at 10 seconds to stay within reasonable API limits.
        function clampDurationForModel(modelId: string, d: number): number {
          if (modelId.startsWith('google/veo')) {
            const veoOptions = [4, 6, 8]
            return veoOptions.reduce((prev, curr) => Math.abs(curr - d) < Math.abs(prev - d) ? curr : prev)
          }
          if (modelId.startsWith('bytedance/seedance')) {
            return Math.min(12, Math.max(4, d))
          }
          return Math.min(10, Math.max(3, d))
        }
        let currentEntitlements = entitlements
        if (!isPaidPlan(currentEntitlements)) {
          controller.enqueue(encode(sseChunk({ type: 'error', error: 'generation_not_allowed', message: 'Video generation requires a paid plan.' })))
          controller.close()
          return
        }
        const authorizedModelIds = await resolveAuthorizedModelIds({ entitlements: currentEntitlements })
        const allowed = getVideoModelsBySubMode(effectiveSubMode).filter(m => authorizedModelIds.video.has(m.id)
          && (generationUsagePolicy.mode === 'unlimited' || m.priceRows?.length))
        const selectedModelId = modelId ?? allowed.find(m => m.id === DEFAULT_VIDEO_MODEL_ID)?.id ?? allowed[0]?.id
        if (!selectedModelId || !allowed.some(m => m.id === selectedModelId)) {
          controller.enqueue(encode(sseChunk({ type: 'error', error: 'model_not_allowed', message: 'Choose an available video model for this mode.' })))
          controller.close()
          return
        }
        const effectiveDuration = clampDurationForModel(selectedModelId, rawDuration)
        if ((currentEntitlements.overlayStorageBytesUsed ?? 0) >= (currentEntitlements.overlayStorageBytesLimit ?? 0)) {
          controller.enqueue(encode(sseChunk({ type: 'error', error: 'storage_limit_exceeded', message: 'Overlay storage limit reached. Delete files or outputs, or upgrade your plan.' })))
          controller.close()
          return
        }

        const check = await generationUsagePolicy.ensureBudgetNotLow({
          userId: auth.userId,
          entitlements: currentEntitlements,
          kind: 'generation',
          modelId: selectedModelId,
          operationId: 'media.generate-video',
          programmaticSubjectId,
          workspaceId,
        })
        if (!check.ok) {
          controller.enqueue(encode(sseChunk({ type: 'error', ...check.payload, error: check.code })))
          controller.close()
          return
        }
        currentEntitlements = check.entitlements
        const reference = imageUrl && ['image-to-video', 'reference-to-video', 'motion-control'].includes(effectiveSubMode)
          ? await resolveMediaImage(imageUrl, request.nextUrl.origin, auth.userId, workspaceId) : null
        if (reference && 'error' in reference) {
          controller.enqueue(encode(sseChunk({ type: 'error', ...reference })))
          controller.close()
          return
        }

        if (temporaryChat === true) {
          controller.enqueue(encode(sseChunk({ type: 'started', outputId: null, temporary: true })))
        } else {
          // ── Create pending output record ────────────────────────────────────
          try {
            outputId = await outputService.create({
                userId: auth.userId,
                workspaceId: context.workspace.workspace.id,
                type: 'video',
                source: 'video_generation',
                status: 'pending',
                prompt: prompt.trim(),
                modelId: selectedModelId,
                fileName: `overlay-video-${Date.now()}.mp4`,
                mimeType: 'video/mp4',
                ...(conversationId ? { conversationId } : {}),
                ...(turnId ? { turnId } : {}),
                ...(scope ? { scope } : {}),
            })
          } catch (err) {
            logger.error('[GenerateVideo] Failed to create output record:', err)
            controller.enqueue(encode(sseChunk({ type: 'error', error: 'save_failed', message: 'Could not create the output record.' })))
            controller.close()
            return
          }
          if (!outputId) {
            controller.enqueue(encode(sseChunk({ type: 'error', error: 'save_failed', message: 'Could not create the output record.' })))
            controller.close()
            return
          }

          // ── Signal to client that we started ─────────────────────────────────
          controller.enqueue(encode(sseChunk({ type: 'started', outputId })))
        }

        let result
        let cleanup: (() => Promise<void>) | undefined
        let videoBuffer: Buffer
        try {
          const staged = await stageVideoImage(reference?.image)
          cleanup = staged.cleanup
          const referenceImage = staged.url
          const model = await getGatewayVideoModel(selectedModelId, auth.accessToken || undefined)
          const text = prompt.trim()
          const withImage = effectiveSubMode === 'image-to-video' || effectiveSubMode === 'motion-control'
          const timed = effectiveSubMode === 'image-to-video' || effectiveSubMode === 'text-to-video'
          result = await generateVideo({
            model, maxRetries: 0, abortSignal: AbortSignal.timeout(720_000),
            prompt: withImage && referenceImage ? { text, image: referenceImage } : text,
            ...(timed ? { duration: effectiveDuration, aspectRatio: (aspectRatio as `${number}:${number}` | undefined) ?? '16:9' } : {}),
            ...(effectiveSubMode === 'reference-to-video' && referenceImage ? { providerOptions: { alibaba: { referenceUrls: [referenceImage] } } } : {}),
            ...(effectiveSubMode === 'motion-control' && videoUrl ? { providerOptions: { klingai: { videoUrl, characterOrientation: 'video', mode: 'std' } } } : {}),
            ...(effectiveSubMode === 'video-editing' && videoUrl ? { providerOptions: { xai: { videoUrl } } } : {}),
          })
          videoBuffer = Buffer.from(result.videos[0]?.base64 ?? '', 'base64')
          if (!videoBuffer.length) throw new Error('Empty response')
        } catch (error) {
          const failure = mediaFailure(error)
          logger.warn('[media] Video provider failed', { modelId: selectedModelId, outputId, ...failure })
          await markOutputFailed(failure.message)
          controller.enqueue(encode(sseChunk({ type: 'failed', outputId, code: failure.code, error: failure.message })))
          controller.close()
          return
        } finally {
          await cleanup?.()
        }
        const videoBase64 = result.videos[0].base64
        const dataUrl = outputId ? `/api/v1/files/${encodeURIComponent(outputId)}/content` : `data:video/mp4;base64,${videoBase64}`

        if (temporaryChat !== true) {
          const persistedOutputId = outputId

          // ── Check per-user storage quota ────────────────────────────────────────
          if ((currentEntitlements.overlayStorageBytesUsed ?? 0) + videoBuffer.length > (currentEntitlements.overlayStorageBytesLimit ?? 0)) {
            await markOutputFailed('Not enough Overlay storage remaining for this video.')
            controller.enqueue(encode(sseChunk({ type: 'error', error: 'storage_limit_exceeded', message: 'Not enough Overlay storage remaining for this video.' })))
            controller.close()
            return
          }

          // ── Upload to R2 ─────────────────────────────────────────────────────────
          let r2Key: string | null = null
          try {
            const fileName = `overlay-video-${Date.now()}.mp4`
            const key = keyForOutput(auth.userId, persistedOutputId!, fileName)
            await checkGlobalR2Budget(videoBuffer.length)
            await uploadBuffer(key, videoBuffer, 'video/mp4')
            r2Key = key
            uploadedR2Key = key
          } catch (err) {
            logger.error('[GenerateVideo] Failed to upload to R2:', err)
            await markOutputFailed('Failed to upload video')
            if (err instanceof R2GlobalBudgetError) {
              controller.enqueue(encode(sseChunk({ type: 'error', error: 'storage_limit_exceeded', message: 'Global R2 storage cap reached. Contact support.' })))
              controller.close()
              return
            }
            controller.enqueue(encode(sseChunk({ type: 'failed', outputId, error: 'Failed to save generated video.' })))
            controller.close()
            return
          }

          // ── Update Convex record to completed ───────────────────────────────────────
          try {
            await outputService.update({
                outputId: persistedOutputId!,
                userId: auth.userId,
                status: 'completed',
                modelId: selectedModelId,
                sizeBytes: videoBuffer.length,
                ...(r2Key ? { r2Key } : {}),
            })
          } catch (err) {
            logger.error('[GenerateVideo] Failed to update output:', err)
            if (uploadedR2Key) {
              await deleteObject(uploadedR2Key).catch((_error) => undefined)
            }
            await markOutputFailed('Failed to finalize output record')
            if (err instanceof Error && err.message.includes('storage_limit_exceeded')) {
              controller.enqueue(encode(sseChunk({ type: 'error', error: 'storage_limit_exceeded', message: 'Not enough Overlay storage remaining for this video.' })))
              controller.close()
              return
            }
            controller.enqueue(encode(sseChunk({ type: 'failed', outputId, error: 'Failed to save generated video.' })))
            controller.close()
            return
          }
        }

        const timed = effectiveSubMode === 'image-to-video' || effectiveSubMode === 'text-to-video'
        await recordMediaUsage(generationUsagePolicy, {
          userId: auth.userId, workspaceId, programmaticSubjectId, outputId, kind: 'video',
          accessToken: auth.accessToken || undefined, modelId: selectedModelId, result,
          durationSeconds: timed ? effectiveDuration : undefined,
          fallback: async () => timed ? calculateVideoModelCostOrNull(selectedModelId, effectiveDuration) : null,
        })

        controller.enqueue(encode(sseChunk({ type: 'completed', outputId, url: dataUrl, modelUsed: selectedModelId, temporary: temporaryChat === true })))
        controller.close()
      } catch (error) {
        logger.error('[GenerateVideo] Unexpected error:', error)
        await markOutputFailed('Unexpected error during video generation.')
        controller.enqueue(encode(sseChunk({ type: 'failed', error: 'Unexpected error during video generation.' })))
        controller.close()
      }
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  })
}
