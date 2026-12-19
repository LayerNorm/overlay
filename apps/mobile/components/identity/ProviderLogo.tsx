/* eslint-disable @typescript-eslint/no-require-imports */
import React from 'react'
import { Image, Text, View } from 'react-native'
import Svg, { Path } from 'react-native-svg'
import { useTheme } from '../../hooks/useTheme'

const LOGOS = {
  openai: require('../../assets/model-logos/openai.png'),
  anthropic: require('../../assets/model-logos/anthropic.png'),
  google: require('../../assets/model-logos/google.png'),
  xai: require('../../assets/model-logos/xai.png'),
  deepseek: require('../../assets/model-logos/deepseek.png'),
  groq: require('../../assets/model-logos/groq.png'),
  nvidia: require('../../assets/model-logos/nvidia.png'),
  meta: require('../../assets/model-logos/meta.png'),
  mistral: require('../../assets/model-logos/mistral.png'),
  minimax: require('../../assets/model-logos/minimax-color.png'),
  moonshotai: require('../../assets/model-logos/moonshot.png'),
  zai: require('../../assets/model-logos/zai-actual.png'),
  alibaba: require('../../assets/model-logos/qwen.png'),
  openrouter: require('../../assets/model-logos/openrouter.png'),
} as const

/** Single-colour marks drawn in the text colour, as web `ProviderLogo` uses currentColor. */
const MONOCHROME = new Set(['openai', 'anthropic', 'xai', 'moonshotai', 'openrouter'])

/** Provider ids and subscription ids that share another provider's mark (web `subscriptionLogo`). */
const ALIASES: Record<string, string> = {
  codex: 'openai',
  claude: 'anthropic',
  kimi: 'moonshotai',
  'meta-llama': 'meta',
  'z-ai': 'zai',
  qwen: 'alibaba',
  gemini: 'google',
  grok: 'xai',
}

/** Devin's mark, from public/assets/svg/devin.svg (also in @overlay/ui's provider marks). */
const DEVIN_PATH =
  'M70 159.333V91.3471C70 88.3592 71.594 85.5983 74.1816 84.1044L133.043 50.1205C135.631 48.6265 138.819 48.6265 141.407 50.1205L200.269 84.1044C202.856 85.5983 204.45 88.3592 204.45 91.3471V126.068C204.708 137.606 210.806 148.734 221.531 154.926C232.256 161.117 244.942 160.834 255.063 155.289L285.132 137.929C287.719 136.435 290.907 136.435 293.495 137.929L352.357 171.913C354.944 173.406 356.538 176.167 356.538 179.155V247.123C356.538 250.111 354.944 252.872 352.357 254.366L293.495 288.35C290.907 289.844 287.719 289.844 285.132 288.35L255.306 271.13C245.146 265.456 232.344 265.117 221.534 271.358C210.809 277.55 204.711 288.678 204.453 300.215V334.926C204.453 337.914 202.859 340.675 200.271 342.169L141.41 376.153C138.822 377.647 135.634 377.647 133.046 376.153L74.1845 342.169C71.5969 340.675 70.0028 337.914 70.0028 334.926V266.959C70.0029 263.971 71.5969 261.21 74.1845 259.716L133.046 225.732C135.634 224.238 138.822 224.238 141.41 225.732L171.547 243.132C181.656 248.638 194.306 248.906 205.005 242.729C215.815 236.488 221.922 225.231 222.088 213.595C221.83 202.057 215.732 189.737 205.008 183.545C194.283 177.353 181.597 177.636 171.476 183.181L141.269 200.72C138.67 202.229 135.461 202.228 132.864 200.716L74.1576 166.562C71.5835 165.065 70 162.311 70 159.333Z'

/** The logo key for a provider named in a connection's label ("NVIDIA NIM", "My OpenAI key"), if Overlay has its mark. */
export function providerLogoFromLabel(label: string): string | undefined {
  const words = label.toLowerCase().split(/[^a-z0-9]+/)
  const key = words.map((word) => ALIASES[word] ?? word).find((word) => word in LOGOS || word === 'devin')
  return key
}

export function providerLogoKey(provider: string): string {
  const id = provider.replace(/^subscription:/, '').toLowerCase()
  return ALIASES[id] ?? id
}

/**
 * A model provider's mark (OpenAI, Anthropic, Devin…), matching web
 * `ProviderLogo`; an initial in a rounded square when Overlay has no mark.
 */
export function ProviderLogo({ provider, label, size = 22 }: { provider: string; label?: string; size?: number }) {
  const { theme } = useTheme()
  const key = providerLogoKey(provider)
  const box = { width: size, height: size, alignItems: 'center' as const, justifyContent: 'center' as const }
  if (key === 'devin') {
    return (
      <View style={box} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Svg width={size} height={size} viewBox="0 0 425 425">
          <Path d={DEVIN_PATH} fill={theme.foreground as string} />
        </Svg>
      </View>
    )
  }
  const logo = LOGOS[key as keyof typeof LOGOS]
  if (logo) {
    return (
      <View style={box} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Image
          source={logo}
          alt=""
          resizeMode="contain"
          style={{
            width: Math.round(size * 0.86),
            height: Math.round(size * 0.86),
            tintColor: MONOCHROME.has(key) ? (theme.foreground as string) : undefined,
          }}
        />
      </View>
    )
  }
  const initial = (label || key).trim().charAt(0).toUpperCase() || '?'
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ ...box, borderRadius: Math.round(size * 0.22), backgroundColor: theme.surfaceSubtle }}
    >
      <Text style={{ fontFamily: 'GeistSemibold', fontSize: Math.round(size * 0.55), color: theme.foreground }}>{initial}</Text>
    </View>
  )
}
