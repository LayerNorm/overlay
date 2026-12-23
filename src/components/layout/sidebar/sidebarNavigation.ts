import type { LucideIcon } from 'lucide-react'
import {
  ArrowUp,
  BookOpen,
  Chrome,
  Import,
  Monitor,
  Package,
  Palette,
  PanelsLeftRight,
  Play,
  Plug,
  Server,
  Settings,
  ShieldCheck,
  Smartphone,
  Sparkles,
} from 'lucide-react'
import { Bot, FileText, FolderOpen, Laptop, ListChecks, Mail, MessageSquare, Puzzle, User, Workflow } from '@overlay/ui/icons'
import type { OverlayIconName, OverlaySidebarSearchCategory } from '@overlay/app-core'
import type { MentionType } from '@/shared/knowledge/mention-types'

export const ICON_COMPONENTS: Partial<Record<OverlayIconName, LucideIcon>> = {
  'arrow-up': ArrowUp,
  'book-open': BookOpen,
  bot: Bot,
  chrome: Chrome,
  'file-text': FileText,
  'folder-open': FolderOpen,
  import: Import,
  'list-checks': ListChecks,
  mail: Mail,
  'message-square': MessageSquare,
  laptop: Laptop,
  monitor: Monitor,
  package: Package,
  palette: Palette,
  'panels-left-right': PanelsLeftRight,
  play: Play,
  plug: Plug,
  puzzle: Puzzle,
  server: Server,
  settings: Settings,
  'shield-check': ShieldCheck,
  smartphone: Smartphone,
  sparkles: Sparkles,
  user: User,
  workflow: Workflow,
}

export function toMentionCategory(category: OverlaySidebarSearchCategory | undefined): MentionType | null {
  switch (category) {
    case 'file':
      return 'file'
    case 'connector':
      return 'connector'
    case 'automation':
      return 'automation'
    case 'skill':
      return 'skill'
    case 'mcp':
      return 'mcp'
    case 'chat':
      return 'chat'
    default:
      return null
  }
}
