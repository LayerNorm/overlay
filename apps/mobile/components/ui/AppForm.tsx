import React from 'react'
import { Form, Image, Section as NativeSection, Text } from '@expo/ui/swift-ui'
import { background, font, foregroundStyle, listRowBackground, scrollContentBackground, tint } from '@expo/ui/swift-ui/modifiers'
import { useTheme } from '../../hooks/useTheme'

type Modifiers = NonNullable<React.ComponentProps<typeof Form>['modifiers']>

/** A native form on the app's own background, in the app's font. Use it with `Section` below, inside a `Host`. */
export function AppForm({ modifiers = [], children }: { modifiers?: Modifiers; children: React.ReactNode }) {
  const { theme } = useTheme()
  return (
    <Form
      modifiers={[
        font({ family: 'Geist-Regular', size: 16.5 }),
        tint(theme.foreground as string),
        scrollContentBackground('hidden'),
        background(theme.background as string),
        ...modifiers,
      ]}
    >
      {children}
    </Form>
  )
}

/** One gray card of an `AppForm`, matching `Group`. */
export function Section({ title, footer, modifiers = [], ...props }: Omit<React.ComponentProps<typeof NativeSection>, 'header'>) {
  const { theme } = useTheme()
  const quiet = foregroundStyle(theme.muted as string)
  return (
    <NativeSection
      {...props}
      header={title ? <Text modifiers={[font({ family: 'Geist-Medium', size: 14 }), quiet]}>{title}</Text> : undefined}
      footer={footer ? <Quiet modifiers={[font({ family: 'Geist-Regular', size: 14 }), quiet]}>{footer}</Quiet> : undefined}
      modifiers={[listRowBackground(theme.surfaceSubtle as string), ...modifiers]}
    />
  )
}

/** Styles whatever words a footer holds. */
function Quiet({ modifiers, children }: { modifiers: Modifiers; children: React.ReactNode }) {
  return <>{React.Children.map(children, child => React.isValidElement<{ modifiers?: Modifiers }>(child)
    ? React.cloneElement(child, { modifiers: [...modifiers, ...(child.props.modifiers ?? [])] })
    : child)}</>
}

/** The arrow at the end of a row that opens something. */
export function RowArrow() {
  const { theme } = useTheme()
  return <Image systemName="chevron.right" size={13} color={theme.mutedLight as string} />
}
