import { MIN, ROOMS, agentRoom, message } from '../../fixtures/rooms'
import { VIEWER_PRINCIPAL } from '../../fixtures/agents'

/** A thread in which Atlas already knows the tab beside the side panel. */
export function installCurrentTabFixtures() {
  ROOMS.unshift(agentRoom('k17convatlascurrenttab0000000000', 'agent_atlas', 'Which tab am I on?', 1 * MIN, undefined, (room, agent) => [
    message(room, VIEWER_PRINCIPAL, 2 * MIN, 'What tab am I on?'),
    message(room, agent, 1 * MIN, 'You’re on **Inbox (3)** at `mail.northwind.example`. I can see its title and address, but not your emails. To let me read what’s on the page, choose **Add this page** in the + menu.'),
  ]))
}
