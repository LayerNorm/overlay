/**
 * Shared controls read alias tokens (`--primary`) through Tailwind's (`--color-primary`). Both are declared on `:root`,
 * where the browser resolves them once with the app's palette, so a scoped palette has to declare them again or its
 * buttons keep the root's colors. Keep in step with `@overlay/ui/styles.css` and the `@theme` block in `globals.css`.
 */
const ALIASES: Record<string, string> = {
  '--primary': 'var(--button-primary-bg)',
  '--primary-foreground': 'var(--button-primary-text)',
  '--secondary': 'var(--button-secondary-bg)',
  '--secondary-foreground': 'var(--button-secondary-text)',
  '--muted-foreground': 'var(--muted)',
  '--accent-foreground': 'var(--foreground)',
  '--destructive': 'var(--danger)',
  '--card': 'var(--surface-elevated)',
  '--card-foreground': 'var(--foreground)',
  '--popover': 'var(--surface-elevated)',
  '--popover-foreground': 'var(--foreground)',
  '--input': 'var(--input-border)',
  '--ring': 'var(--muted-light)',
}

const TAILWIND_COLORS = [
  'background', 'foreground', 'primary', 'primary-foreground', 'secondary', 'secondary-foreground', 'muted-foreground',
  'destructive', 'card', 'card-foreground', 'popover', 'popover-foreground', 'input', 'ring',
]

export const LANDING_TOKEN_ALIASES: Record<string, string> = {
  ...ALIASES,
  ...Object.fromEntries(TAILWIND_COLORS.map((name) => [`--color-${name}`, `var(--${name})`])),
}
