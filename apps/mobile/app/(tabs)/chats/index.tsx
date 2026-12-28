import React from 'react'
import { ChatsScreen } from '../../../components/chat/ChatsScreen'
import { PickFromSidebar } from '../../../components/shell/PickFromSidebar'
import { useIsSidebarPermanent } from '../../../contexts/DrawerContext'

export default function ChatsRoute(): React.ReactElement {
  if (useIsSidebarPermanent()) return <PickFromSidebar />
  return <ChatsScreen />
}
