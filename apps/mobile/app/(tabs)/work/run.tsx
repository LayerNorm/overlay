import React from 'react'
import { useLocalSearchParams } from 'expo-router'
import { AssignmentScreen } from '../../../components/work/Assignments'

export default function AssignmentRoute() {
  const { id, scope } = useLocalSearchParams<{ id: string; scope?: string }>()
  return <AssignmentScreen id={id} view={scope === 'personal' ? 'personal' : 'workspace'} />
}
