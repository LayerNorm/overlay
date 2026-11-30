import 'server-only'

import type { HarnessChild } from '@overlay/agent-runtime/harness-state'
import { admitHarnessChildOnce } from './child-admission'
import type { HarnessDelegation, HarnessDelegationRejection } from './ports'
import type { NativeHarnessToolsInput } from './native-tools'
import { refreshNativeHarnessAccess } from './native-access'

export async function admitNativeHarnessChild(
  input: Pick<NativeHarnessToolsInput, 'access' | 'context'>,
  delegation: HarnessDelegation,
  toolCallId: string,
): Promise<HarnessChild | HarnessDelegationRejection> {
  'use step'
  return admitHarnessChildOnce({
    access: input.access, delegation, toolCallId,
    authorize: () => refreshNativeHarnessAccess(input.access, input.context),
    refusal: 'Invalid native delegation authority.',
  })
}
