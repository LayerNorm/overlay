import type { ModelItem } from './chatModels'

/** Shown only for models Overlay offers: a model on someone's own plan or key has no known speed or price. */
const known = (model: ModelItem) => !model.connectionName && !model.subscription

const SPEED = { 1: 'Slow', 2: 'Steady', 3: 'Fast' } as const
const PRICE = { 0: 'Free', 1: 'Low', 2: 'Medium', 3: 'High' } as const

export const modelSpeed = (model: ModelItem) => known(model) && model.speedTier !== undefined ? SPEED[model.speedTier] : undefined
export const modelPrice = (model: ModelItem) => known(model) && model.cost !== undefined ? PRICE[model.cost] : undefined

/** One line under a model's name: "Fast · Low price". */
export function modelLine(model: ModelItem): string | undefined {
  const price = modelPrice(model)
  return model.connectionName ?? ([modelSpeed(model), price && (price === 'Free' ? 'Free' : `${price} price`)].filter(Boolean).join(' · ') || undefined)
}

/** Everything worth knowing about a model before choosing it. */
export function modelFacts(model: ModelItem): { label: string; value: string }[] {
  const speed = modelSpeed(model)
  const price = modelPrice(model)
  return [
    ...(model.connectionName ? [{ label: 'Uses', value: model.connectionName }] : []),
    // Zero means nobody has measured it.
    ...(known(model) && model.intelligence ? [{ label: 'Skill score', value: String(Math.round(model.intelligence)) }] : []),
    ...(speed ? [{ label: 'Speed', value: speed }] : []),
    ...(price ? [{ label: 'Price', value: price }] : []),
    { label: 'Can see pictures', value: model.supportsVision ? 'Yes' : 'No' },
    { label: 'Can think longer', value: model.supportsReasoning ? 'Yes' : 'No' },
    ...(known(model) ? [{ label: 'Keeps nothing you send', value: model.supportsZeroDataRetention ? 'Yes' : 'No' }] : []),
  ]
}
