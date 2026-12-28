import { z } from "zod";
import { EXPORT_FILE_SOURCES, IMPORTED_MESSAGE_MAX_CHARACTERS, type ImportedChatSource } from "./imported-chats";

/**
 * Coding chats on this computer, from Codex and Claude Code (internal/develop/chat-import.md). The desktop app reads
 * them and keeps the imported copies in its own data folder. The page names chats by id, never by path, and nothing is
 * uploaded. It also keeps a chat from an export file that a thread here continues, so the thread has its start whatever
 * happens to the import.
 */
const id = z.string().trim().min(1).max(200);
const owner = z.object({ userId: id, workspaceId: id }).strict();
export const localChatSources = ["claude-code", "codex"] as const;
export type LocalChatSource = (typeof localChatSources)[number];
/** `<source>:<the chat's id in that app>` */
const chatId = z.string().max(180).regex(/^(?:claude-code|codex):[\w.-]+$/);
/** The same, or a kept chat from an export file: `<source>:<its id in Overlay>` */
const savedChatId = z.string().max(180).regex(/^(?:claude-code|codex|chatgpt|claude|gemini):[\w.-]+$/);
const lines = (most: number) => z.array(z.string().max(300)).max(most).optional();

export const MAX_LOCAL_CHATS_PER_IMPORT = 25;
/** A thread that continues one of these is created with `localThreads.create`, `continues` set to this and the id. */
export const LOCAL_IMPORT_PREFIX = "local-import:";

export const localChatSchemas = {
  "localChats.scan": z.object({ owner }).strict(),
  "localChats.import": z
    .object({ owner, ids: z.array(chatId).min(1).max(MAX_LOCAL_CHATS_PER_IMPORT) })
    .strict(),
  "localChats.list": z.object({ owner }).strict(),
  /** The chat's messages from `from` on, as many as fit in one answer. */
  "localChats.get": z
    .object({ owner, id: savedChatId, from: z.number().int().min(0).optional() })
    .strict(),
  /** Keeps a chat from an export file, a part at a time and in order, before a thread that continues it is created. */
  "localChats.keep": z
    .object({
      owner, id: savedChatId, source: z.enum(EXPORT_FILE_SOURCES), title: z.string().max(300),
      createdAt: z.number(), updatedAt: z.number(),
      /** How many the whole chat has. */
      messageCount: z.number().int().min(1), from: z.number().int().min(0),
      messages: z.array(z.object({
        role: z.enum(["user", "assistant"]), text: z.string().max(IMPORTED_MESSAGE_MAX_CHARACTERS), at: z.number().nullable(),
        actions: lines(200), files: lines(50),
      }).strict()).max(500),
    })
    .strict(),
  "localChats.search": z
    .object({ owner, words: z.string().trim().min(1).max(200) })
    .strict(),
  /** Deletes Overlay's copies. The other app's own files are never changed. */
  "localChats.remove": z
    .object({ owner, ids: z.array(chatId).min(1).max(5_000) })
    .strict(),
  /** Asks the person, in a system dialog, to let agents work in the chat's folder or another one. */
  "localChats.useFolder": z.object({ owner, id: chatId }).strict(),
} as const;

export type LocalChatFound = {
  id: string;
  source: LocalChatSource;
  title: string;
  /** With the home folder written as `~`. */
  folder: string | null;
  createdAt: number;
  updatedAt: number;
  /** Already imported; `changed` when it has grown since. */
  imported: boolean;
  changed: boolean;
};
export type LocalChatSummary = Omit<LocalChatFound, "imported" | "changed" | "source"> & {
  source: ImportedChatSource;
  messageCount: number;
  /** False once removed from Imported and kept only as the start of a thread that continued it. */
  listed: boolean;
};
export type LocalChatMessage = {
  role: "user" | "assistant";
  text: string;
  at: number | null;
  actions?: string[];
  files?: string[];
};
export type LocalChatResults = {
  "localChats.scan": { chats: LocalChatFound[] };
  "localChats.import": { imported: number; failed: number };
  "localChats.list": { chats: LocalChatSummary[] };
  "localChats.get": {
    chat: LocalChatSummary;
    messages: LocalChatMessage[];
    /** Where the next page starts, or null at the end. */
    next: number | null;
  } | null;
  "localChats.keep": void;
  "localChats.search": { ids: string[] };
  "localChats.remove": void;
  "localChats.useFolder": { path: string } | null;
};
export type LocalChatEvents = {
  /** What is imported changed. */
  "localChats.changed": { userId: string; workspaceId: string };
};
