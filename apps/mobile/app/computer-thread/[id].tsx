import React from 'react'
import { ComputerThreadScreen } from '../../components/agents/ComputerThreadScreen'
import { DeferredScreen } from '../../components/navigation/DeferredScreen'

export default function ComputerThreadRoute(): React.ReactElement {
  return <DeferredScreen><ComputerThreadScreen /></DeferredScreen>
}
