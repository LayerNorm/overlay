// Android implementation of the subset of Expo UI used by shared screens.
import React, {
  Children,
  createContext,
  isValidElement,
  useContext,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  Switch,
  Text as Label,
  TextInput,
  View,
  type ViewStyle,
} from 'react-native'
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker'
import { useTheme } from '../../hooks/useTheme'
import { SymbolIcon } from '../PlatformImage.android'
import type { Modifier } from './modifiers'

type Props = {
  children?: ReactNode
  modifiers?: Modifier[]
  label?: ReactNode
  title?: string
  style?: ViewStyle
  spacing?: number
  disabled?: boolean
  accessibilityLabel?: string
  icon?: string
  systemImage?: string
  role?: string
  onPress?: () => void
  inline?: boolean
  isOn?: boolean
  destructive?: boolean
  subtitle?: string
}
function config(p: Props) {
  return Object.assign({}, ...(p.modifiers ?? []))
}
const Close = createContext<(() => void) | undefined>(undefined)
const Disabled = createContext(false)
function useDisabled(p: Props) {
  const parent = useContext(Disabled)
  return !!(parent || p.disabled || config(p).disabled)
}
export function Group(p: Props) {
  return <Disabled.Provider value={useDisabled(p)}>{p.children}</Disabled.Provider>
}
export const RNHostView = Group
export function Host(p: Props) {
  return <View style={p.style}>{p.children}</View>
}
export function Text(p: Props) {
  const { theme } = useTheme()
  const m = config(p)
  return (
    <Label
      numberOfLines={typeof m.lineLimit === 'number' ? m.lineLimit : undefined}
      style={{
        flexShrink: 1,
        fontSize: m.font?.size ?? 16,
        fontWeight: m.font?.weight === 'semibold' ? '600' : '400',
        color:
          typeof m.foregroundStyle === 'string' && m.foregroundStyle.startsWith('#')
            ? m.foregroundStyle
            : m.foregroundStyle
              ? theme.muted
              : theme.foreground,
      }}
    >
      {p.children}
    </Label>
  )
}
export function Image(p: Props & { systemName: string; size?: number; color?: string }) {
  const { theme } = useTheme()
  return (
    <SymbolIcon name={p.systemName} color={p.color ?? (theme.foreground as string)} size={p.size ?? 18} />
  )
}
export function HStack(p: Props) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: p.spacing ?? 8,
        flexShrink: 1,
      }}
    >
      <Group {...p} />
    </View>
  )
}
export function VStack(p: Props) {
  return (
    <View style={{ gap: p.spacing ?? 4, flexShrink: 1 }}>
      <Group {...p} />
    </View>
  )
}
export function Spacer() {
  return <View style={{ flex: 1 }} />
}
export function Divider() {
  const { theme } = useTheme()
  return <View style={{ height: 1, backgroundColor: theme.surfaceMuted }} />
}
export function Capsule(p: Props) {
  const { theme } = useTheme()
  return (
    <View
      style={{
        ...config(p).frame,
        borderRadius: 20,
        backgroundColor: theme.muted,
        opacity: 0.2,
      }}
    />
  )
}
export function ProgressView() {
  return <ActivityIndicator />
}
export function Form(p: Props) {
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 72 }}
    >
      <Group {...p} />
    </ScrollView>
  )
}
export const List = Object.assign(Form, {
  ForEach: ({ children, onDelete }: Props & { onDelete?: (indices: number[]) => void }) => (
    <>
      {Children.map(children, (child, i) => (
        <HStack>
          <View style={{ flex: 1 }}>{child}</View>
          {onDelete && <Button icon="trash" accessibilityLabel="Delete" onPress={() => onDelete([i])} />}
        </HStack>
      ))}
    </>
  ),
})
export function Section(p: Props & { footer?: ReactNode; header?: ReactNode }) {
  const { theme } = useTheme()
  return (
    <View style={{ gap: 8 }}>
      {p.header}
      {p.title ? <Label style={{ color: theme.muted, fontWeight: '600' }}>{p.title}</Label> : null}
      <View
        style={{
          gap: 8,
          padding: 12,
          backgroundColor: theme.surfaceMuted,
          borderRadius: 14,
        }}
      >
        <Group {...p} />
      </View>
      {p.footer}
    </View>
  )
}
export function LabeledContent(p: Props) {
  return (
    <HStack>
      <Text>{p.label}</Text>
      <Spacer />
      {p.children}
    </HStack>
  )
}
export function ContentUnavailableView(p: Props & { description?: string }) {
  return (
    <VStack>
      <Text>{p.title}</Text>
      <Text>{p.description}</Text>
    </VStack>
  )
}
export function Button(p: Props & { selected?: boolean; centered?: boolean }) {
  const close = useContext(Close),
    disabled = useDisabled(p) || !p.onPress,
    m = config(p),
    { theme } = useTheme()
  const icon = p.icon ?? p.systemImage,
    content = p.children ?? p.label ?? p.title
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={p.accessibilityLabel ?? m.accessibilityLabel}
      accessibilityState={{ disabled, checked: p.isOn, selected: p.selected }}
      disabled={disabled}
      onPress={() => {
        if (m.menuActionDismissBehavior !== 'disabled') close?.()
        p.onPress?.()
      }}
      style={({ pressed }) => ({
        opacity: disabled ? 0.4 : pressed ? 0.6 : 1,
        minHeight: 48,
        minWidth: 48,
        justifyContent: content && !p.centered ? 'flex-start' : 'center',
        alignItems: 'center',
        flexDirection: 'row',
        gap: 10,
        flexShrink: 1,
      })}
    >
      {icon && <Image systemName={icon} />}
      {typeof content === 'string' ? (
        <Label
          style={{
            flexShrink: 1,
            fontSize: 16,
            color: p.destructive || p.role === 'destructive' ? '#dc4545' : theme.foreground,
          }}
        >
          {content}
        </Label>
      ) : (
        content
      )}
      {p.isOn && <Image systemName="checkmark" />}
      {p.subtitle && <Text>{p.subtitle}</Text>}
    </Pressable>
  )
}
export function Toggle(p: Props & { isOn: boolean; onIsOnChange: (v: boolean) => void }) {
  return (
    <HStack>
      {p.label ? (
        <>
          <Text>{p.label}</Text>
          <Spacer />
        </>
      ) : null}
      <Switch
        accessibilityLabel={typeof p.label === 'string' ? p.label : undefined}
        disabled={useDisabled(p)}
        value={p.isOn}
        onValueChange={p.onIsOnChange}
      />
    </HStack>
  )
}
type Field = Props & {
  placeholder?: string
  defaultValue?: string
  autoFocus?: boolean
  axis?: string
  secure?: boolean
  onValueChange?: (v: string) => void
  onFocusChange?: (v: boolean) => void
  ref?: React.Ref<{
    focus: () => void
    blur: () => void
    setText: (v: string) => void
  }>
}
export function TextField({ ref, ...p }: Field) {
  const input = useRef<TextInput>(null),
    { theme } = useTheme(),
    m = config(p)
  useImperativeHandle(ref, () => ({
    focus: () => input.current?.focus(),
    blur: () => input.current?.blur(),
    setText: (text) => input.current?.setNativeProps({ text }),
  }))
  return (
    <TextInput
      ref={input}
      style={{
        color: theme.foreground,
        minHeight: 48,
        flexGrow: 1,
        flexShrink: 1,
        fontSize: 16,
      }}
      placeholderTextColor={theme.muted}
      editable={!useDisabled(p)}
      placeholder={p.placeholder}
      accessibilityLabel={p.placeholder}
      secureTextEntry={p.secure}
      autoCorrect={p.secure || m.autocorrectionDisabled ? false : undefined}
      autoCapitalize={
        p.secure || m.textInputAutocapitalization === 'never' ? 'none' : m.textInputAutocapitalization
      }
      keyboardType={m.keyboardType === 'emailAddress' ? 'email-address' : m.keyboardType}
      multiline={p.axis === 'vertical'}
      autoFocus={p.autoFocus}
      defaultValue={p.defaultValue}
      onChangeText={p.onValueChange}
      onBlur={() => p.onFocusChange?.(false)}
      onFocus={() => p.onFocusChange?.(true)}
    />
  )
}
export function SecureField(p: Field) {
  return <TextField {...p} secure />
}
export function DatePicker(
  p: Props & {
    selection: Date
    displayedComponents: string[]
    onDateChange: (date: Date) => void
  },
) {
  const time = p.displayedComponents.includes('hourAndMinute')
  return (
    <Button
      {...p}
      label={`${p.title}: ${time ? p.selection.toLocaleTimeString() : p.selection.toLocaleDateString()}`}
      onPress={() =>
        DateTimePickerAndroid.open({
          value: p.selection,
          mode: time ? 'time' : 'date',
          onChange: (event, date) => {
            if (event.type === 'set' && date) p.onDateChange(date)
          },
        })
      }
    />
  )
}
type Presentation = Props & {
  isPresented: boolean
  onIsPresentedChange: (open: boolean) => void
}
function Sheet(p: Presentation & { content?: boolean }) {
  const { theme } = useTheme(),
    parent = useContext(Close)
  const dismiss = () => p.onIsPresentedChange(false)
  if (!p.isPresented) return null
  return (
    <Modal transparent animationType="slide" onRequestClose={dismiss}>
      <View
        style={{
          flex: 1,
          justifyContent: 'flex-end',
          backgroundColor: '#0007',
        }}
      >
        <Pressable style={{ flex: 1 }} accessibilityLabel="Dismiss" onPress={dismiss} />
        <View
          style={{
            maxHeight: '85%',
            height: p.content ? '80%' : undefined,
            padding: 16,
            paddingBottom: 36,
            borderTopLeftRadius: 22,
            borderTopRightRadius: 22,
            backgroundColor: theme.background,
          }}
        >
          {p.title ? <Text>{p.title}</Text> : null}
          <Close.Provider
            value={
              p.content
                ? undefined
                : () => {
                    dismiss()
                    parent?.()
                  }
            }
          >
            {p.content ? (
              p.children
            ) : (
              <ScrollView keyboardShouldPersistTaps="handled">{p.children}</ScrollView>
            )}
          </Close.Provider>
        </View>
      </View>
    </Modal>
  )
}
export function BottomSheet(p: Presentation) {
  return <Sheet {...p} content />
}
export function Menu(p: Props) {
  const [open, set] = useState(false)
  if (p.inline)
    return (
      <VStack>
        {p.title ? <Text>{p.title}</Text> : null}
        {p.children}
      </VStack>
    )
  return (
    <>
      <Close.Provider value={undefined}>
        <Button {...p} onPress={() => set(true)}>
          {p.label ?? p.title ?? null}
        </Button>
      </Close.Provider>
      <Sheet title={p.title} isPresented={open} onIsPresentedChange={set}>
        {p.children}
      </Sheet>
    </>
  )
}
function Trigger(p: Props) {
  return <>{p.children}</>
}
function slots(children: ReactNode) {
  const parts = Children.toArray(children)
  const trigger = parts.find((c) => isValidElement(c) && c.type === Trigger)
  return { trigger, items: parts.filter((c) => c !== trigger) }
}
export const ContextMenu = Object.assign(
  function ContextMenu(p: Props) {
    const { trigger, items } = slots(p.children)
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ flex: 1, overflow: 'hidden' }}>{trigger}</View>
        <Menu icon="ellipsis" accessibilityLabel="More options">
          {items}
        </Menu>
      </View>
    )
  },
  { Trigger, Items: Group },
)
export const ConfirmationDialog = Object.assign(
  function ConfirmationDialog(p: Presentation) {
    const { trigger, items } = slots(p.children)
    return (
      <>
        {trigger}
        <Sheet {...p}>{items}</Sheet>
      </>
    )
  },
  { Trigger, Actions: Group, Message: Group },
)
export function Picker(p: Props & { selection: unknown; onSelectionChange: (v: unknown) => void }) {
  const m = config(p),
    { theme } = useTheme(),
    disabled = useDisabled(p)
  const options = Children.toArray(p.children)
    .filter(isValidElement<Props>)
    .map((child) => ({ element: child, value: config(child.props).tag }))
  const segmented = m.pickerStyle === 'segmented'
  const rows = options.map(({ element, value }, i) => {
    const selected = p.selection === value
    return (
      <View
        key={i}
        style={{
          flexGrow: segmented ? 1 : undefined,
          flexBasis: segmented ? 72 : undefined,
          backgroundColor: selected ? theme.surfaceMuted : 'transparent',
          borderRadius: 10,
          borderWidth: segmented ? 1 : 0,
          borderColor: selected ? theme.foreground : 'transparent',
        }}
      >
        <Button
          disabled={disabled}
          centered={segmented}
          selected={selected}
          icon={selected && !segmented ? 'checkmark' : undefined}
          onPress={() => p.onSelectionChange(value)}
        >
          {element}
        </Button>
      </View>
    )
  })
  if (segmented) return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>{rows}</View>
  if (m.pickerStyle === 'inline') return <VStack>{rows}</VStack>
  return (
    <Menu
      disabled={disabled}
      label={
        <HStack>
          {p.label ? <Text>{p.label}</Text> : null}
          <Spacer />
          {options.find((o) => o.value === p.selection)?.element}
          <Image systemName="chevron.down" />
        </HStack>
      }
    >
      {rows}
    </Menu>
  )
}
