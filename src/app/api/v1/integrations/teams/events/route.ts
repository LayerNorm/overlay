import { after } from 'next/server'
import { getTeamsBot, teamsConfig } from '@/server/integrations/teams/bot'

export async function POST(request: Request) {
  if (!teamsConfig()) return Response.json({ error: 'Teams is not configured' }, { status: 503 })
  const bot = await getTeamsBot()
  return bot.webhooks.teams(request, { waitUntil: task => after(async () => { await task }) })
}
