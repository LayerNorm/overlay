// Keep the shared declarative call sites; layout-only Apple attributes are ignored.
export type Modifier = Record<string, unknown>
const attribute =
  (name: string) =>
  (value: unknown = true) => ({ [name]: value })
const nativeOnly = () => ({})
export const shapes = { circle: nativeOnly, rectangle: nativeOnly }
export const tag = attribute('tag')
export const pickerStyle = attribute('pickerStyle')
export const disabled = attribute('disabled')
export const accessibilityLabel = attribute('accessibilityLabel')
export const lineLimit = attribute('lineLimit')
export const font = attribute('font')
export const foregroundStyle = attribute('foregroundStyle')
export const frame = attribute('frame')
export const textInputAutocapitalization = attribute('textInputAutocapitalization')
export const autocorrectionDisabled = attribute('autocorrectionDisabled')
export const keyboardType = attribute('keyboardType')
export const menuActionDismissBehavior = attribute('menuActionDismissBehavior')
export const labelsHidden = nativeOnly
export const multilineTextAlignment = nativeOnly
export const scrollDismissesKeyboard = nativeOnly
export const datePickerStyle = nativeOnly
export const contentShape = nativeOnly
export const submitLabel = nativeOnly
export const presentationDetents = nativeOnly
export const presentationDragIndicator = nativeOnly
export const listStyle = nativeOnly
export const buttonStyle = nativeOnly
export const listSectionSpacing = nativeOnly
export const tint = nativeOnly
export const padding = nativeOnly
