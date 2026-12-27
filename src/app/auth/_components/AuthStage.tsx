'use client'

import type { ReactNode } from 'react'
import { Input } from '@overlay/ui/primitives'
import { Stage } from '@/components/stage/Stage'
import styles from '@/components/stage/stage.module.css'

/** Signing in, on the same page design as setting up a new account. Keep it mounted between screens, so the mark stays. */
export function AuthStage({ onBack, children }: { onBack?: () => void; children?: ReactNode }) {
  return <main className={styles.page}><Stage onBack={onBack}>{children}</Stage></main>
}

export function AuthDivider() {
  return <div className={styles.divider}>or</div>
}

const LENGTH = 6

/** The emailed six-digit code. */
export function CodeField({ code, busy, onChange }: { code: string; busy: boolean; onChange(code: string): void }) {
  return (
    <div className={styles.code} data-busy={busy}>
      <div className={styles.boxes} aria-hidden>
        {Array.from({ length: LENGTH }, (_, index) => <span key={index} data-next={index === Math.min(code.length, LENGTH - 1)}>{code[index] ?? ''}</span>)}
      </div>
      <Input type="text" inputMode="numeric" autoComplete="one-time-code" autoFocus aria-label="Six-digit code" value={code} readOnly={busy}
        onChange={(event) => onChange(event.target.value.replace(/\D/g, '').slice(0, LENGTH))} />
    </div>
  )
}
