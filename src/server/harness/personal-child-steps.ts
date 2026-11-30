import 'server-only'

import type { HarnessChild } from '@overlay/agent-runtime/harness-state'
import { admitHarnessChildOnce } from './child-admission'
import type { HarnessDelegation, HarnessDelegationRejection } from './ports'
import type { PersonalHarnessToolsInput } from './personal-tools'
import { refreshPersonalHarnessAccess } from './personal-access'

export async function admitPersonalHarnessChild(
  input: Pick<PersonalHarnessToolsInput, 'access' | 'context'>,
  delegation: HarnessDelegation,
  toolCallId: string,
): Promise<HarnessChild | HarnessDelegationRejection> {
  'use step'
  return admitHarnessChildOnce({
    access: input.access, delegation, toolCallId,
    authorize: () => refreshPersonalHarnessAccess(input.access, input.context),
    refusal: 'Invalid delegation authority.',
  })
}
