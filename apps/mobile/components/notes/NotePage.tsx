import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, TextInput, View } from 'react-native'
import { Stack } from 'expo-router'
import { useHeaderHeight } from '@react-navigation/elements'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import * as ImagePicker from 'expo-image-picker'
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { ColorBridge, LinkBridge, PlaceholderBridge, RichText, TenTapStartKit, useEditorBridge } from '@10play/tentap-editor'
import type { KnowledgeFile } from '@overlay/app-core'
import { toCanonicalNoteMarkdown } from '@overlay/app-core/note-markdown'
import { useTheme } from '../../hooks/useTheme'
import { hapticSelect } from '../../lib/haptics'
import { openLink } from '../../lib/openLink'
import { shrinkPhoto } from '../../lib/shrinkPhoto'
import { SaveProblem, SaveState } from '../files/SaveStatus'
import { ZoomDismissal } from '../files/ZoomDismissal'
import { DocumentMarkdown } from '../knowledge/DocumentMarkdown'
import { T } from '../shell/primitives'
import { WordsSheet } from '../work/WorkSheets'
import DocumentMaker from '../chat/DocumentMaker.dom'
import { useChatExport } from '../../hooks/useChatExport'
import type { ExportFormat } from '../../../../src/shared/export/text'
import { editorCommand, editorCss, insertBlock, insertPhoto, lockEditor, markChanges, replaceNote, REVEAL_CURSOR, startEditorPage, swapBlock, type EditorEvent, type EditorState } from './editorPage'
import { BlockSheet, type OpenBlock } from './BlockSheet'
import { ChangesBar } from './ChangesBar'
import { NoteBar, type NoteInsert } from './NoteBar'
import { noteFonts } from './noteFonts'
import { editorKept, keepBlock, keptBlock, openInEditor, readBlock, readEditor, writeBlock, type EditorNote, type NoteBlock } from './noteText'
import { useNoteChanges, type NoteChanges } from './useNoteChanges'
import { useTextDraft, type SaveText, type TextDraft } from '../files/useTextDraft'

/** A note is saved as one record of at most 850 KB, photos included. */
const NOTE_LIMIT = 800_000
const PHOTO_LIMIT = 260_000

/** What a note offers besides what every file does. */
export type NoteMenu = { onAsk?: () => void; onCopy: () => void; onExport: (format: ExportFormat) => void }

const REQUESTS = ['Make it shorter', 'Fix the spelling', 'Add what’s missing'] as const

/** A note is one page to read and to write: tap anywhere to put the cursor there. */
export default function NotePage({ file, onSave, menu }: {
  file: KnowledgeFile
  onSave: SaveText
  /** The page's "…" menu, given what the note itself can do. */
  menu: (note: NoteMenu) => React.ReactNode
}) {
  const { theme, isDark } = useTheme()
  const text = file.textContent ?? file.content ?? ''
  const markdown = useMemo(() => toCanonicalNoteMarkdown(text), [text])
  const draft = useTextDraft({ title: file.name, saved: markdown, updatedAt: file.updatedAt }, onSave)
  const [writing, setWriting] = useState(false)
  const header = useHeaderHeight()
  const colors = {
    background: theme.background as string, foreground: theme.foreground as string, muted: theme.muted as string, faint: theme.mutedLight as string,
    border: theme.border as string, surface: theme.surfaceSubtle as string, link: isDark ? '#7ab0ff' : '#2563eb', check: isDark ? '#7fae8c' : '#4f8a5f',
  }
  // Keeps its own name for the blocks it only shows, so a picture pasted from another note is never taken for one.
  const [token] = useState(() => `kept${Math.random().toString(36).slice(2, 10)}`)
  const open = (note: string) => openInEditor(note, colors, token)
  const [editor, setEditor] = useState(() => open(markdown))
  const work = useNoteChanges(file._id, markdown, draft)
  const [asking, setAsking] = useState(false)
  // An agent can only open a note that has been made.
  const onAsk = file.updatedAt && !work.step ? () => setAsking(true) : undefined
  const { bottom } = useSafeAreaInsets()
  const { job, onDone, onFail, copy, save } = useChatExport(draft.title, () => (draft.body.toText ? draft.body.toText() : draft.body.text), 'note')
  return (
    <>
      <Stack.Screen
        options={{
          title: '', fullScreenGestureEnabled: writing ? false : undefined,
          headerTitle: () => <SaveState draft={draft} />,
        }}
      />
      {/* Dragging down must select or scroll, not close the page, while there is a cursor in it. */}
      <ZoomDismissal blocked={writing} />
      {menu({ onAsk, onCopy: () => void copy(), onExport: (format) => void save(format) })}
      {/* The page leaves room for the bar itself: under a solid bar it would only move down once the zoom has ended. */}
      <View style={{ flex: 1, paddingTop: header, backgroundColor: theme.background }}>
        <SaveProblem draft={draft} thing="note" />
        {editor
          ? <RichNote draft={draft} editor={editor} reopen={open} onEditor={setEditor} colors={colors} dark={isDark} work={work} onAsk={onAsk} onWriting={setWriting} />
          : <PlainNote draft={draft} locked={Boolean(work.step) && work.step !== 'review'} onWriting={setWriting} />}
        <ChangesBar work={work} bottom={Math.max(12, bottom)} />
      </View>
      <WordsSheet
        visible={asking} title="Ask for changes" hint="You can take back anything it does." choices={REQUESTS} placeholder="Or say what to change" action="Ask" maxLength={2_000}
        onSend={work.ask} onClose={() => setAsking(false)}
      />
      {job ? (
        <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }}>
          <DocumentMaker job={job} onDone={onDone} dom={{ onError: onFail, onHttpError: onFail, scrollEnabled: false, style: { flex: 1 } }} />
        </View>
      ) : null}
    </>
  )
}

/** A new note is called Untitled until it gets a name, so that word is a hint and not something to erase. */
const nameOf = (title: string) => (title === 'Untitled' ? '' : title)

const START = 'Start writing…'

const title = (color: string) => ({ fontFamily: 'GeistSemibold', fontSize: 30, lineHeight: 35, letterSpacing: -0.8, color })

/** The native text gives a picture inside a list one line of room, so there it gets a paragraph of its own. */
const withPicturesApart = (markdown: string) => markdown.replace(/^[ \t]+(!\[[^\]\n]*\]\([^)\n]*\))[ \t]*$/gm, '\n$1\n')

/** The note as it will look in the editor, so there is something to read while that starts. */
function NoteReader({ draft, markdown, onPress }: { draft: TextDraft; markdown: string; onPress?: () => void }) {
  const { theme } = useTheme()
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 24, paddingTop: 7.5, paddingBottom: 80 }}>
      <Pressable accessible={false} disabled={!onPress} onPress={onPress} style={{ flexGrow: 1 }}>
        <T accessibilityRole="header" style={[title((nameOf(draft.title) ? theme.foreground : theme.mutedLight) as string), { marginBottom: 9.7 }]}>{nameOf(draft.title) || 'Untitled'}</T>
        {markdown.trim() ? <DocumentMarkdown theme={theme} text={withPicturesApart(markdown)} /> : <T style={{ marginTop: 2.8, color: theme.mutedLight, fontSize: 17, lineHeight: 26 }}>{START}</T>}
      </Pressable>
    </ScrollView>
  )
}

/** Notes with something the rich editor would lose are written as the Markdown they are. */
function PlainNote({ draft, locked, onWriting }: { draft: TextDraft; locked: boolean; onWriting: (writing: boolean) => void }) {
  const { theme } = useTheme()
  const [editing, setEditing] = useState(false)
  useEffect(() => {
    onWriting(editing)
    return () => onWriting(false)
  }, [editing, onWriting])
  // Putting the keyboard away goes back to reading.
  useEffect(() => {
    if (!editing) return
    const event = Keyboard.addListener('keyboardDidHide', () => setEditing(false))
    return () => event.remove()
  }, [editing])
  if (!editing || locked) return <NoteReader draft={draft} markdown={draft.body.text} onPress={locked ? undefined : () => setEditing(true)} />
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 6, paddingBottom: 60 }}>
        <TextInput
          accessibilityLabel="Note title" value={nameOf(draft.title)} onChangeText={draft.setTitle} maxLength={100} multiline submitBehavior="blurAndSubmit"
          selectionColor={theme.foreground as string} placeholder="Untitled" placeholderTextColor={theme.mutedLight as string}
          style={[title(theme.foreground as string), { marginBottom: 14, padding: 0 }]}
        />
        <TextInput
          accessibilityLabel="Note content" value={draft.body.text} onChangeText={(text) => draft.setBody({ text })} multiline autoFocus scrollEnabled={false}
          selectionColor={theme.foreground as string} placeholder={START} placeholderTextColor={theme.mutedLight as string} textAlignVertical="top"
          style={{ minHeight: 300, padding: 0, fontFamily: 'Geist', fontSize: 17, lineHeight: 26, color: theme.foreground }}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

const BRIDGES = [
  // Text color has no place in Markdown, so pasted words arrive without it.
  ...TenTapStartKit.filter((bridge) => bridge !== ColorBridge && bridge !== PlaceholderBridge && bridge !== LinkBridge),
  PlaceholderBridge.configureExtension({ placeholder: START }),
  LinkBridge.configureExtension({ openOnClick: false }),
]
const NOTHING: EditorState = { focused: false, bold: false, italic: false, heading: 0, bullets: false, numbers: false, checks: false, highlight: false, quote: false, undo: false }

function RichNote({ draft, editor, reopen, onEditor, colors, dark, work, onAsk, onWriting }: {
  draft: TextDraft
  editor: EditorNote
  reopen: (markdown: string) => EditorNote | null
  onEditor: (editor: EditorNote | null) => void
  colors: Parameters<typeof editorCss>[0]
  dark: boolean
  work: NoteChanges
  onAsk?: () => void
  onWriting: (writing: boolean) => void
}) {
  const [state, setState] = useState(NOTHING)
  const [ready, setReady] = useState(false)
  const [keyboard, setKeyboard] = useState(false)
  const loads = useRef(0)
  const bridge = useEditorBridge({
    bridgeExtensions: BRIDGES, initialContent: editor.html, avoidIosKeyboard: false,
    theme: { webview: { backgroundColor: colors.background }, webviewContainer: { backgroundColor: colors.background } },
  })
  const run = (script: string) => bridge.webviewRef.current?.injectJavaScript(script)
  const start = useRef(run)
  useEffect(() => { start.current = run })

  /** What the editor shows now: the note's Markdown it was given, or its own HTML. */
  const shown = useRef({ text: draft.body.text, title: draft.title })
  useEffect(() => {
    if (!ready) return
    const body = draft.body.text === shown.current.text ? null : draft.body
    if (!body && draft.title === shown.current.title) return
    shown.current = { text: draft.body.text, title: draft.title }
    const next = body ? reopen(body.text) : editor
    if (next !== editor) onEditor(next)
    if (next) start.current(replaceNote(body ? next.html : null, nameOf(draft.title)))
  }, [ready, draft.body, draft.title, editor, reopen, onEditor])

  // While an agent changes the note, nothing else does. What it changed is tinted until it is kept or taken back.
  const { step } = work
  const locked = Boolean(step) && step !== 'review'
  useEffect(() => { if (ready) start.current(lockEditor(locked)) }, [ready, locked])
  useEffect(() => {
    if (!ready) return
    if (step === 'working') start.current(markChanges('start'))
    else if (step === null) start.current(markChanges('clear'))
  }, [ready, step])
  useEffect(() => {
    if (!ready || step !== 'review') return
    // After the new text has gone in.
    const timer = setTimeout(() => start.current(markChanges('show')), 60)
    return () => clearTimeout(timer)
  }, [ready, step, draft.body])

  const [open, setOpen] = useState<OpenBlock | null>(null)
  const fits = (more: number) => {
    if (draft.body.text.length + more <= NOTE_LIMIT) return true
    Alert.alert('This note is full', 'Put this in a new note, or remove something first.')
    return false
  }
  /** Once the sheet is down, so the editor can have the cursor back. */
  const afterSheet = (script: string) => {
    setOpen(null)
    setTimeout(() => start.current(script), 300)
  }
  function insert(what: NoteInsert) {
    if (what === 'photo') void addPhoto()
    else if (what === 'divider') run(insertBlock(keepBlock(editor, '---', colors)))
    else setOpen({ block: what === 'table' ? { kind: 'table', rows: [['', ''], ['', ''], ['', '']] } : what === 'math' ? { kind: 'math', text: '' } : { kind: 'code', text: '', language: '' } })
  }
  function saveBlock(block: NoteBlock) {
    const markdown = writeBlock(block, open?.markdown)
    if (!fits(markdown.length)) return
    const picture = keepBlock(editor, markdown, colors)
    afterSheet(open?.alt ? swapBlock(open.alt, picture) : insertBlock(picture))
  }

  // The page's colors follow the app's.
  const css = editorCss(colors, dark)
  useEffect(() => {
    if (ready) void noteFonts().then((fonts) => start.current(styleScript(fonts + css)))
  }, [ready, css])

  useEffect(() => {
    const events = [
      Keyboard.addListener('keyboardWillShow', () => setKeyboard(true)),
      Keyboard.addListener('keyboardWillHide', () => setKeyboard(false)),
      // The page has just become shorter, so the cursor may be behind the bar.
      Keyboard.addListener('keyboardDidShow', () => start.current(REVEAL_CURSOR)),
    ]
    return () => events.forEach((event) => event.remove())
  }, [])
  const { bottom } = useSafeAreaInsets()
  // A keyboard of its own brings up none on the screen, so the cursor says it too.
  const writing = keyboard || state.focused
  useEffect(() => {
    onWriting(writing)
    return () => onWriting(false)
  }, [writing, onWriting])

  function receive(event: EditorEvent | { type: 'editor-ready' }) {
    switch (event.type) {
      case 'editor-ready':
        void noteFonts().then((fonts) => start.current(styleScript(fonts + css) + startEditorPage(nameOf(draft.title))))
        break
      case 'note-ready':
        // The system can end a web page to save memory. What was written since it opened goes back in.
        if (draft.body.toText) {
          run(replaceNote(draft.body.text, nameOf(draft.title)))
          setReady(true)
        }
        // The editor may not keep everything it was given. Such a note is written as plain text instead.
        else if (!editorKept(event.payload, editor)) onEditor(null)
        // On an iPhone the first page is replaced as soon as it has loaded.
        else if (loads.current || Platform.OS !== 'ios') setReady(true)
        break
      case 'note-replaced':
        if (!draft.body.toText && !editorKept(event.payload, editor)) onEditor(null)
        break
      case 'note-html': {
        const html = event.payload
        shown.current.text = html
        draft.setBody({ text: html, toText: () => readEditor(html, editor) })
        break
      }
      case 'note-title':
        shown.current.title = event.payload
        draft.setTitle(event.payload)
        break
      case 'note-state': setState(event.payload); break
      case 'note-check': hapticSelect(); break
      case 'note-block': {
        const markdown = keptBlock(editor, event.payload)
        if (markdown === undefined) break
        hapticSelect()
        setOpen({ alt: event.payload, markdown, block: readBlock(markdown) })
        break
      }
      case 'note-link':
        if (/^(https?|mailto|tel):/i.test(event.payload)) void openLink(event.payload).catch(() => undefined)
    }
  }

  async function addPhoto() {
    const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 })
    if (picked.canceled || !picked.assets[0]) return
    try {
      const { dataUrl } = await shrinkPhoto(picked.assets[0], PHOTO_LIMIT)
      if (fits(dataUrl.length)) run(insertPhoto(dataUrl))
    } catch {
      Alert.alert('Could not add this photo', 'Try another one.')
    }
  }

  // A new note is ready for its name. In any other, a tap from before the editor was there still counts.
  const wanted = useRef(!nameOf(draft.title) && !draft.body.text.trim())
  const opacity = useSharedValue(0)
  const [covered, setCovered] = useState(false)
  useEffect(() => {
    if (!ready) return
    opacity.set(withTiming(1, { duration: 140 }))
    if (wanted.current) start.current(editorCommand('write'))
    // The native text stays underneath until the editor has fully come in over it.
    const timer = setTimeout(() => setCovered(true), 220)
    return () => clearTimeout(timer)
  }, [ready, opacity])
  const appear = useAnimatedStyle(() => ({ opacity: opacity.get() }))
  const [first] = useState(draft.body.text)
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <View style={{ flex: 1 }}>
      {covered ? null : <View style={{ position: 'absolute', inset: 0 }}><NoteReader draft={draft} markdown={first} onPress={() => { wanted.current = true }} /></View>}
      <Animated.View pointerEvents={ready ? 'auto' : 'none'} style={[{ flex: 1 }, appear]}>
        <RichText
          editor={bridge}
          exclusivelyUseCustomOnMessage={false}
          scrollEnabled
          contentInsetAdjustmentBehavior="never"
          // The page never goes anywhere: links open in the browser.
          onShouldStartLoadWithRequest={(request) => request.url.startsWith('about:')}
          onLoad={() => { loads.current++ }}
          onContentProcessDidTerminate={() => bridge.webviewRef.current?.reload()}
          onMessage={(event) => {
            try {
              receive(JSON.parse(event.nativeEvent.data) as EditorEvent)
            } catch {
              // Not one of ours.
            }
          }}
        />
      </Animated.View>
      {state.focused && !step ? <NoteBar state={state} bottom={keyboard ? 8 : Math.max(8, bottom)} onCommand={(command) => run(editorCommand(command))} onInsert={insert} onAsk={onAsk} /> : null}
      <BlockSheet open={open} onSave={saveBlock} onRemove={() => { if (open?.alt) afterSheet(swapBlock(open.alt, null)) }} onClose={() => setOpen(null)} />
      </View>
    </KeyboardAvoidingView>
  )
}

/** Puts the page's styles in, or replaces them. */
const styleScript = (css: string) => `(() => {
  const style = document.getElementById('note-style') || document.head.appendChild(Object.assign(document.createElement('style'), { id: 'note-style' }));
  style.textContent = ${JSON.stringify(css)};
})();`
