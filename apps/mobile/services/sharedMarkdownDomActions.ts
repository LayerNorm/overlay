import * as Clipboard from 'expo-clipboard'
import { openLink } from '../lib/openLink'
import { copyNativeMarkdownText, openValidatedMarkdownLink } from '../lib/sharedMarkdownBridge'

export async function onNativeMarkdownLink(href: string): Promise<boolean> {
  return openValidatedMarkdownLink(href, openLink)
}

export async function onNativeMarkdownCopy(text: string): Promise<boolean> {
  return copyNativeMarkdownText(text, Clipboard.setStringAsync)
}
