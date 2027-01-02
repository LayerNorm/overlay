'use client'

import dynamic from 'next/dynamic'
import { closeConnectAi, useConnectAiRequest } from '@/components/desktop/connect-ai'

const ConnectAiDialog = dynamic(
  () => import('./ConnectAiDialog').then((module) => ({ default: module.ConnectAiDialog })),
  { loading: () => null },
)

/** Shows "Connect your AI" over whatever page is open. */
export function ConnectAiHost() {
  const request = useConnectAiRequest()
  return request ? <ConnectAiDialog request={request} onClose={closeConnectAi} /> : null
}
