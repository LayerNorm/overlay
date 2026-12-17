import { logger } from '@/server/observability/logger'
import { NextRequest, NextResponse } from 'next/server'
import { getBillingProgrammaticSubjectId, getTrustedAutomationBillingSubjectId, type AppApiRouteContext } from '@/server/app-api/bff-context'
import { handleRouteError } from '@/server/app-api/route-errors'
import { readValidatedJson } from '@/server/app-api/validated-input'
import { generateImage } from '@/server/ai/sdk'
import { getOverlayServerContext } from '@/server/bootstrap'
import { resolveAuthorizedModelIds } from '@/server/ai/model-policy-authority'
import { outputService } from '@/server/outputs/http'
import { getGatewayImageModel } from '@/server/ai/model-runtime'
import { IMAGE_MODELS } from '@/shared/ai/gateway/model-data'
import { calculateImageModelCostOrNull } from '@/server/ai/gateway/live-model-pricing'
import { uploadBuffer, keyForOutput } from '@/server/storage/object-store'
import { checkGlobalR2Budget, R2GlobalBudgetError } from '@/server/storage/r2-budget'
import { deleteObject } from '@/server/storage/object-store'
import { GenerateImageRequest } from '@/shared/schemas/chat'
import { isPaidPlan } from '@/server/billing/billing-runtime'
import { resolveMediaImage } from '@/server/app-api/v1/media-reference'
import { mediaFailure, recordMediaUsage } from '@/server/outputs/media-generation'
import { DEFAULT_IMAGE_MODEL_ID } from '@/shared/ai/gateway/model-types'

export const maxDuration = 300

export async function POST(request: NextRequest, context: AppApiRouteContext) {
  try {
    const bodyResult = await readValidatedJson(request, context, GenerateImageRequest)
    if (!bodyResult.ok) return bodyResult.response
    const { prompt, modelId, aspectRatio, conversationId, turnId, imageUrl, temporaryChat, scope } = bodyResult.data

    const { auth } = context
    const workspaceId = context.workspace.workspace.id
    const programmaticSubjectId = getBillingProgrammaticSubjectId(context, getTrustedAutomationBillingSubjectId(context))


    if (!prompt?.trim()) {
      return NextResponse.json({ error: 'Prompt is required' }, { status: 400 })
    }

    const { generationUsagePolicy } = getOverlayServerContext()

    // ── Subscription enforcement ──────────────────────────────────────────────
    const entitlements = await generationUsagePolicy.getEntitlements({ programmaticSubjectId, userId: auth.userId, workspaceId })

    if (!entitlements) {
      return NextResponse.json(
        { error: 'Unauthorized', message: 'Could not verify subscription. Try signing out and back in.' },
        { status: 401 },
      )
    }

    let currentEntitlements = entitlements
    if (!isPaidPlan(currentEntitlements)) {
      return NextResponse.json(
        { error: 'generation_not_allowed', message: 'Image generation requires a paid plan.' },
        { status: 403 }
      )
    }
    const authorizedModelIds = await resolveAuthorizedModelIds({ entitlements: currentEntitlements })
    if ((currentEntitlements.overlayStorageBytesUsed ?? 0) >= (currentEntitlements.overlayStorageBytesLimit ?? 0)) {
      return NextResponse.json(
        { error: 'storage_limit_exceeded', message: 'Overlay storage limit reached. Delete files or outputs, or upgrade your plan.' },
        { status: 403 },
      )
    }

    if (modelId && !authorizedModelIds.image.has(modelId)) {
      return NextResponse.json(
        {
          error: 'model_not_allowed',
          message: `Image model ${modelId} is not allowed by the server model policy.`,
        },
        { status: 403 },
      )
    }
    const eligible = IMAGE_MODELS.filter(m => !m.unavailableReason && authorizedModelIds.image.has(m.id)
      && (generationUsagePolicy.mode === 'unlimited' || m.priceRows?.length))
    const finalModelId = modelId ?? eligible.find(m => m.id === DEFAULT_IMAGE_MODEL_ID)?.id ?? eligible[0]?.id
    if (!finalModelId || !eligible.some(m => m.id === finalModelId)) {
      return NextResponse.json({ error: 'pricing_missing', message: 'Choose an available image model with published pricing.' }, { status: 400 })
    }

    const check = await generationUsagePolicy.ensureBudgetNotLow({
      userId: auth.userId,
      entitlements: currentEntitlements,
      kind: 'generation',
      modelId: finalModelId,
      operationId: 'media.generate-image',
      programmaticSubjectId,
      workspaceId,
    })
    if (!check.ok) {
      return NextResponse.json({ ...check.payload, error: check.code }, { status: check.status })
    }
    currentEntitlements = check.entitlements

    const reference = imageUrl ? await resolveMediaImage(imageUrl, request.nextUrl.origin, auth.userId, workspaceId) : null
    if (reference && 'error' in reference) return NextResponse.json(reference, { status: 400 })
    const referenceImage = reference?.image
    const userId = auth.userId
    const outputId = temporaryChat ? null : await outputService.create({
      userId, workspaceId, type: 'image', source: 'image_generation', status: 'pending',
      prompt: prompt.trim(), modelId: finalModelId, fileName: 'overlay-image-' + Date.now() + '.png',
      mimeType: 'image/png', ...(conversationId ? { conversationId } : {}),
      ...(turnId ? { turnId } : {}), ...(scope ? { scope } : {}),
    })
    if (!temporaryChat && !outputId) throw new Error('Output record was not created.')
    let result
    try {
      result = await generateImage({
        model: await getGatewayImageModel(finalModelId, auth.accessToken || undefined),
        maxRetries: 0, abortSignal: AbortSignal.timeout(260_000),
        prompt: referenceImage ? { text: prompt.trim(), images: [referenceImage] } : prompt.trim(),
        aspectRatio: (aspectRatio as `${number}:${number}` | undefined) ?? '1:1',
      })
      if (!result.image?.base64) throw new Error('Empty response')
    } catch (error) {
      const failure = mediaFailure(error)
      logger.warn('[media] Image provider failed', { modelId: finalModelId, outputId, ...failure })
      if (outputId) await outputService.update({ userId, outputId, status: 'failed', errorMessage: failure.message })
        .catch((_error) => logger.error('[media] Could not mark failed image', { outputId }))
      return NextResponse.json({ error: failure.code, message: failure.message }, { status: failure.status })
    }
    const imageBase64 = result.image.base64
    const mimeType = /^image\/(png|jpeg|webp|avif|gif)$/.test(result.image.mediaType) ? result.image.mediaType : 'image/png'
    const chargeDeliveredImage = () => recordMediaUsage(generationUsagePolicy, {
      userId, workspaceId, programmaticSubjectId, accessToken: auth.accessToken || undefined,
      outputId, kind: 'image', modelId: finalModelId, result,
      inputTokens: result.usage?.inputTokens, outputTokens: result.usage?.outputTokens,
      fallback: () => calculateImageModelCostOrNull(finalModelId, result.usage),
    })
    const dataUrl = `data:${mimeType};base64,${imageBase64}`
    if (!outputId) {
      await chargeDeliveredImage()
      return NextResponse.json({ outputId: null, url: dataUrl, modelUsed: finalModelId, temporary: true })
    }
    let uploadedR2Key: string | null = null
    try {
      const imageBuffer = Buffer.from(imageBase64, 'base64')
      if ((currentEntitlements.overlayStorageBytesUsed ?? 0) + imageBuffer.length > (currentEntitlements.overlayStorageBytesLimit ?? 0)) {
        throw new Error('storage_limit_exceeded')
      }
      const fileName = `overlay-image-${Date.now()}.${mimeType.slice(6)}`
      const persistedOutputId = outputId
      const r2Key = keyForOutput(auth.userId, persistedOutputId, fileName)
      await checkGlobalR2Budget(imageBuffer.length)
      await uploadBuffer(r2Key, imageBuffer, mimeType)
      uploadedR2Key = r2Key
      await outputService.update({
          outputId: persistedOutputId,
          userId: auth.userId,
          status: 'completed',
          modelId: finalModelId,
          r2Key,
          fileName,
          mimeType,
          sizeBytes: imageBuffer.length,
      })
    } catch (err) {
      logger.error('[GenerateImage] Failed to save output:', err)
      if (uploadedR2Key) {
        await deleteObject(uploadedR2Key).catch((_error) => undefined)
      }
      if (outputId) {
        const errorMessage = 'Failed to save generated image'
        await outputService.update({
            outputId,
            userId: auth.userId,
            status: 'failed',
            errorMessage,
        }).catch((_error) => undefined)
      }
      if (err instanceof R2GlobalBudgetError) {
        return NextResponse.json(
          { error: 'storage_limit_exceeded', message: 'Global R2 storage cap reached. Contact support.' },
          { status: 403 },
        )
      }
      if (err instanceof Error && err.message.includes('storage_limit_exceeded')) {
        return NextResponse.json(
          { error: 'storage_limit_exceeded', message: 'Not enough Overlay storage remaining for this image.' },
          { status: 403 },
        )
      }
      return NextResponse.json(
        { error: 'save_failed', message: 'Failed to save generated image.' },
        { status: 500 },
      )
    }

    await chargeDeliveredImage()
    // Avoid exceeding the response size limit for large images.
    const url = dataUrl.length > 4_000_000 ? `/api/v1/files/${encodeURIComponent(outputId)}/content` : dataUrl
    return NextResponse.json({ outputId, url, modelUsed: finalModelId })
  } catch (error) {
    return handleRouteError(error, {
      route: 'generate-image',
      operation: 'POST',
      clientMessage: 'Failed to generate image',
    })
  }
}
