import type { ChatModel, ImageModel, ModelReasoningOption, VideoModel, VideoSubMode } from '@/shared/ai/gateway/model-types'

export interface GatewayCatalogModel {
  id: string
  gatewayId: string
  name: string
  type: 'language' | 'image' | 'video' | 'embedding' | 'reranking'
  provider: string
  description?: string
  contextWindow?: number
  maxTokens?: number
  tags: string[]
  /** The effort names the gateway accepts for this model, lowest first. */
  efforts?: string[]
  usageMarkupBps?: number
  pricing: Record<string, unknown>
  inputPricePerMillion?: number
  outputPricePerMillion?: number
}

/**
 * Whether a language model can answer in a chat. Batch models only take bulk jobs, and Overlay always
 * sends tools, so both kinds return an error. Grok Multi-Agent is tagged for tools but rejects ours. A row without tags says nothing either way, so it stays.
 */
export function gatewayCatalogModelCanChat(model: Pick<GatewayCatalogModel, 'type' | 'gatewayId' | 'tags'>): boolean {
  return model.type === 'language'
    && !/-batch$|multi-agent/.test(model.gatewayId)
    && (model.tags.length === 0 || model.tags.includes('tool-use'))
}

const EFFORT_LABELS = { none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Max' } as const

/** A model's own effort levels. "xhigh" is the most we can ask for, so a published "max" is offered as that one. */
function gatewayReasoningLevels(efforts: readonly string[] = []): ModelReasoningOption[] | undefined {
  const known = new Set(efforts.map((effort) => effort === 'max' ? 'xhigh' : effort))
  const levels = (Object.keys(EFFORT_LABELS) as Array<keyof typeof EFFORT_LABELS>).filter((value) => known.has(value))
  return levels.length > 1
    ? [{ value: 'provider-default', label: 'Default' }, ...levels.map((value) => ({ value, label: EFFORT_LABELS[value] }))]
    : undefined
}

export function gatewayCatalogModelToChatModel(model: GatewayCatalogModel): ChatModel {
  const blendedPrice = ((model.inputPricePerMillion ?? 0) + (model.outputPricePerMillion ?? 0)) / 2
  const cost: ChatModel['cost'] =
    blendedPrice === 0 ? 0 : blendedPrice < 1 ? 1 : blendedPrice < 5 ? 2 : 3
  return {
    id: model.id,
    name: model.name,
    provider: model.provider,
    description: model.description,
    intelligence: 0,
    cost,
    speedTier: 2,
    supportsVision: model.tags.includes('vision'),
    supportsReasoning: model.tags.includes('reasoning'),
    reasoningLevels: gatewayReasoningLevels(model.efforts),
    supportsSearch: model.tags.includes('web-search'),
    supportsZeroDataRetention: false,
    pricePer1mTokens: gatewayCatalogModelHasSupportedPricing(model) ? blendedPrice : undefined,
    priceRows: gatewayPriceRows(model),
  }
}

function validPrice(value: unknown): boolean {
  if (typeof value === 'string' && !value.trim()) return false
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  return Number.isFinite(parsed) && parsed >= 0
}

function rows(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(item => item && typeof item === 'object') : []
}

function videoTokenRates(pricing: Record<string, unknown>, withVideo = false): number[] {
  const token = pricing.video_token_pricing as { tiers?: unknown } | undefined
  return rows(token?.tiers).flatMap(tier => {
    const input = (withVideo ? tier.with_video_input : tier.no_video_input) as { cost_per_million_tokens?: unknown } | undefined
    return validPrice(input?.cost_per_million_tokens) ? [Number(input?.cost_per_million_tokens)] : []
  })
}

export function gatewayPriceRows(model: GatewayCatalogModel): Array<{ label: string; value: string }> {
  const { pricing } = model
  const usd = (value: number) => '$' + Number(value.toFixed(8))
  const range = (rates: number[], multiplier = 1) => {
    const low = Math.min(...rates) * multiplier
    const high = Math.max(...rates) * multiplier
    return low === high ? usd(low) : usd(low) + '–' + usd(high)
  }
  const prices = []
  if (model.type === 'video') {
    const rates = rows(pricing.video_duration_pricing).map(row => row.cost_per_second).filter(validPrice).map(Number)
    if (rates.length) {
      prices.push({ label: 'Per second', value: range(rates) }, { label: '8 seconds', value: range(rates, 8) })
    } else if (validPrice(pricing.video)) prices.push({ label: 'Per video', value: usd(Number(pricing.video)) })
    else {
      const tokens = videoTokenRates(pricing)
      if (tokens.length) prices.push({ label: '1M video tokens', value: range(tokens) })
      const withVideo = videoTokenRates(pricing, true)
      if (withVideo.length) prices.push({ label: 'With video / 1M', value: range(withVideo) })
    }
  }
  if (model.type === 'image') {
    const rates = [pricing.image, ...rows(pricing.image_dimension_quality_pricing).filter(row => !row.operation).map(row => row.cost)].filter(validPrice).map(Number)
    if (rates.length) prices.push({ label: 'Per image', value: range(rates) })
  }
  if (model.inputPricePerMillion !== undefined && model.outputPricePerMillion !== undefined) {
    prices.push({ label: 'Input / 1M tokens', value: usd(model.inputPricePerMillion) },
      { label: 'Output / 1M tokens', value: usd(model.outputPricePerMillion) })
  }
  if (model.type === 'image' && validPrice(pricing.input_cache_read)) {
    prices.push({ label: 'Cached / 1M tokens', value: usd(Number(pricing.input_cache_read) * 1_000_000) })
  }
  if (prices.length && model.usageMarkupBps !== undefined) {
    prices.push({ label: 'Usage markup', value: '+' + model.usageMarkupBps / 100 + '%' })
  }
  return prices
}

export function gatewayCatalogModelHasSupportedPricing(model: GatewayCatalogModel): boolean {
  if (model.type === 'language') {
    return model.inputPricePerMillion !== undefined && model.outputPricePerMillion !== undefined
  }
  if (model.type === 'image') {
    return validPrice(model.pricing.image) || rows(model.pricing.image_dimension_quality_pricing).some(row => !row.operation && validPrice(row.cost)) || (
      model.inputPricePerMillion !== undefined && model.outputPricePerMillion !== undefined
    )
  }
  if (model.type === 'video') {
    return validPrice(model.pricing.video) || videoTokenRates(model.pricing).length > 0
      || Array.isArray(model.pricing.video_duration_pricing)
      && model.pricing.video_duration_pricing.some((row) => (
        !!row && typeof row === 'object' && validPrice((row as Record<string, unknown>).cost_per_second)
      ))
  }
  return false
}

export function gatewayCatalogModelToImageModel(model: GatewayCatalogModel): ImageModel {
  return {
    id: model.id,
    name: model.name,
    provider: model.provider,
    description: model.description,
    priceRows: gatewayPriceRows(model),
    unavailableReason: gatewayCatalogModelHasSupportedPricing(model) ? undefined : 'No published price',
    defaultAspectRatio: '1:1',
  }
}

function inferVideoSubModes(model: GatewayCatalogModel): VideoSubMode[] {
  const haystack = `${model.id} ${model.name}`.toLowerCase()
  if (haystack.includes('motion-control')) return ['motion-control']
  if (haystack.includes('r2v') || haystack.includes('reference-to-video')) return ['reference-to-video']
  if (haystack.includes('i2v') || haystack.includes('image-to-video')) return ['image-to-video']
  if (haystack.includes('t2v') || haystack.includes('text-to-video')) return ['text-to-video']
  if (haystack.includes('grok-imagine-video')) return ['text-to-video', 'image-to-video', 'video-editing']
  if (haystack.includes('seedance') || haystack.includes('kling-4') || haystack.includes('veo')) return ['text-to-video', 'image-to-video']
  return model.tags.includes('vision')
    ? ['text-to-video', 'image-to-video']
    : ['text-to-video']
}

export function gatewayCatalogModelToVideoModel(model: GatewayCatalogModel): VideoModel {
  return {
    id: model.id,
    name: model.name,
    provider: model.provider,
    description: model.description,
    billingUnit: Array.isArray(model.pricing.video_duration_pricing) ? 'per_second' : 'per_video',
    defaultDuration: 8,
    priceRows: gatewayPriceRows(model),
    unavailableReason: gatewayCatalogModelHasSupportedPricing(model) ? undefined : 'No published price',
    defaultAspectRatio: '16:9',
    subModes: inferVideoSubModes(model),
  }
}
