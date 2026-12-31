import * as Linking from 'expo-linking'
import { router, type Href } from 'expo-router'
import { inAppRoute } from './incomingLinks'

/** Opens a tapped link: something in Overlay in this app, anything else in the browser. */
export async function openLink(url: string): Promise<void> {
  const route = inAppRoute(url)
  if (route) router.push(route as Href)
  else await Linking.openURL(url)
}
