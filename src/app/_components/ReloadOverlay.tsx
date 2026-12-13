'use client'

import { RotateCw } from 'lucide-react'
import { Button } from '@overlay/ui/primitives'
import { OverlayMark } from '@/components/brand/OverlayMark'

// Desktop hosts this same document. Reloading it also replaces stale scripts and subscriptions.
export function ReloadButton() {
  return (
    <Button
      variant="primary"
      onClick={() => window.location.reload()}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 8, padding: '0 16px', height: 38,
        border: 0, borderRadius: 10, font: 'inherit', fontWeight: 500, cursor: 'pointer',
        color: '#fafafa', background: 'light-dark(#202022, #404044)',
      }}
    >
      <RotateCw size={15} strokeWidth={1.8} aria-hidden />
      Reload
    </Button>
  )
}

// The global boundary replaces the root layout and may have no app stylesheet or providers.
export function ReloadOverlay() {
  return (
    <main style={{
      display: 'grid', placeItems: 'center', minHeight: '100dvh', padding: 24, boxSizing: 'border-box',
      background: 'var(--background, light-dark(#fafafa, #19191b))',
      color: 'var(--foreground, light-dark(#18181b, #f4f4f5))',
      font: '14px/1.5 system-ui, sans-serif', textAlign: 'center',
    }}>
      <div role="alert">
        <OverlayMark size={38} label="" />
        <h1 style={{ margin: '16px 0 6px', fontSize: 22, fontWeight: 600, letterSpacing: '-0.03em' }}>
          Overlay couldn’t load this page
        </h1>
        <p style={{ margin: '0 0 22px', color: 'var(--muted, light-dark(#62626b, #bcbcc5))' }}>
          Please reload to pick up where you left off.
        </p>
        <ReloadButton />
      </div>
    </main>
  )
}
