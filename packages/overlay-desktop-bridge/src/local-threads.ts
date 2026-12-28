import { isLocalPath } from "./local-paths";
import { z } from "zod";

/** Private threads: what the page may ask for, and what it gets back. */
const empty = z.undefined();
const id = z.string().trim().min(1).max(200);
/** Private threads belong to one person in one workspace on this computer. */
const owner = z.object({ userId: id, workspaceId: id }).strict();
const thread = { owner, threadId: id };
export const localModelProviders = [
  "anthropic",
  "openai",
  "google",
  "openrouter",
] as const;
export type LocalModelProvider = (typeof localModelProviders)[number];
/** How a private turn calls its model: a key, or Overlay's relay (its models or the agent's connection; paid). */
export const localModelSources = [
  ...localModelProviders,
  "overlay",
] as const;
export type LocalModelSource = (typeof localModelSources)[number];
/** A page's `older`, `newer` or `next` value, sent back unchanged. */
const cursor = z.string().min(1).max(250);
const count = z.number().int().min(0);
const localTurn = {
  ...thread,
  turnId: id,
  /** The desktop adds the key or a token for Overlay's model relay; the page never holds them. */
  model: z
    .object({
      provider: z.enum(localModelSources),
      modelId: z.string().trim().min(1).max(200),
    })
    .strict(),
  agent: z
    .object({
      name: z.string().trim().min(1).max(200),
      instructions: z.string().max(50_000).optional(),
      /** The agent's grant includes MCP servers: this computer's local MCP servers join the turn. */
      localMcp: z.boolean().optional(),
      chromeBrowser: z.boolean().optional(),
    })
    .strict(),
  approvalMode: z.enum(["ask", "auto"]),
  /** The page can show questions. Send it only to a desktop app with `threadQuestions`. */
  questions: z.boolean().optional(),
  /** Needs `threadComposer`. False turns the agent's memory off for this turn, as the + menu's Memory switch does. */
  memory: z.boolean().optional(),
};
/** About a million tokens, more than models can read at once. Longer text can go in a file in the thread's folder. */
export const MAX_LOCAL_MESSAGE_CHARACTERS = 4_000_000;
/** Images the page scaled down before sending, as data URLs. The same limits as a cloud thread's message box. */
export const MAX_LOCAL_MESSAGE_FILES = 8;
export const MAX_LOCAL_FILE_CHARACTERS = 1_600_000;
export const MAX_LOCAL_FILES_CHARACTERS = 4_500_000;
export const localMessageFile = z
  .object({
    name: z.string().trim().min(1).max(255),
    mediaType: z.enum(["image/png", "image/jpeg", "image/gif", "image/webp"]),
    url: z.string().startsWith("data:image/").max(MAX_LOCAL_FILE_CHARACTERS),
  })
  .strict();
const localFolder = z.string().trim().min(1).max(4096).refine(isLocalPath);

export const localThreadSchemas = {
  /** Without `page`, the newest 500 threads. With it (`localThreadPages`), one page. */
  "localThreads.list": z
    .object({ owner, page: z.object({ after: cursor.optional() }).strict().optional() })
    .strict(),
  /**
   * Without `page`, every message. With it (`localThreadPages`), the latest page or the one it names. A page `around`
   * a message that isn't in the thread is empty.
   */
  "localThreads.get": z
    .object({
      ...thread,
      page: z
        .union([
          z.object({ before: id }).strict(),
          z.object({ after: id }).strict(),
          z.object({ around: id }).strict(),
          z.object({}).strict(),
        ])
        .optional(),
    })
    .strict(),
  /** Needs `localThreadPages`: more of a message listed in a page's `shortened`. */
  "localThreads.pieces": z
    .object({
      ...thread,
      messageId: id,
      revision: count,
      from: z.union([
        z.object({ before: cursor }).strict(),
        z.object({ after: cursor }).strict(),
      ]),
    })
    .strict(),
  /** Needs `localThreadPages`: some of the JSON of one `large` piece. */
  "localThreads.part": z
    .object({
      ...thread,
      messageId: id,
      revision: count,
      part: count,
      from: count,
    })
    .strict(),
  /** Needs `localThreadPages`: totals for the whole thread, with its newest tool calls or the ones before a cursor. */
  "localThreads.activity": z
    .object({ ...thread, before: cursor.optional() })
    .strict(),
  /** Needs `localThreadPages`: a page of the files the thread changed. */
  "localThreads.edits": z
    .object({ ...thread, after: cursor.optional() })
    .strict(),
  /** Needs `localThreadPages`: what was said in one thread that contains every word, newest first. */
  "localThreads.search": z
    .object({
      ...thread,
      words: z.string().trim().min(1).max(500),
      after: cursor.optional(),
    })
    .strict(),
  /** Needs `threadUndo`: the latest turn whose file changes can be undone. */
  "localThreads.checkpoint": z.object({ ...thread }).strict(),
  /** Needs `threadUndo`: puts back the files that turn wrote or edited, unless they changed since. */
  "localThreads.undo": z.object({ ...thread, turnId: id }).strict(),
  /** Choosing "This computer" before the first message creates the thread on this computer. */
  "localThreads.create": z
    .object({
      ...thread,
      agentId: id,
      folder: localFolder.nullable(),
      /**
       * Needs `threadMoves`: the person's cloud thread this one continues. The desktop app reads its words from Overlay
       * with its own session for the agent here; the page never sends them.
       */
      continues: z.string().trim().min(1).max(200).optional(),
    })
    .strict(),
  "localThreads.send": z.union([
    /**
     * Needs `localThreadPages`: one new message, or an answer to every action the latest reply is waiting for. The
     * rest of the thread comes from this computer, which checks the answers against it.
     */
    z
      .object({
        ...localTurn,
        input: z.union([
          z
            .object({
              message: z
                .object({
                  id,
                  text: z.string().max(MAX_LOCAL_MESSAGE_CHARACTERS),
                  /** Needs `threadComposer`. */
                  files: z.array(localMessageFile).max(MAX_LOCAL_MESSAGE_FILES).optional(),
                })
                .strict()
                .refine(
                  (message) => message.text.length > 0 || (message.files?.length ?? 0) > 0,
                  "Write a message first.",
                )
                .refine(
                  (message) =>
                    (message.files ?? []).reduce((total, file) => total + file.url.length, 0) <= MAX_LOCAL_FILES_CHARACTERS,
                  "Too much image data attached. Remove an image or use smaller ones.",
                ),
            })
            .strict(),
          z
            .object({
              approvals: z
                .array(
                  z
                    .object({
                      id,
                      approved: z.boolean(),
                      reason: z.string().max(10_000).optional(),
                    })
                    .strict(),
                )
                .max(1_000),
              /** Needs `threadQuestions`: answers to the reply's questions, which the host checks again. */
              answers: z
                .array(
                  z
                    .object({
                      toolCallId: z.string().min(1).max(500),
                      answer: z.string().max(32_000),
                    })
                    .strict(),
                )
                .max(1_000)
                .optional(),
            })
            .strict()
            .refine(
              (value) =>
                value.approvals.length > 0 || (value.answers?.length ?? 0) > 0,
              "There is nothing to answer.",
            ),
        ]),
      })
      .strict(),
    /**
     * Apps before `localThreadPages` (0.8.0 and earlier): the whole transcript as the page holds it. Delete this once
     * the minimum supported desktop app has `localThreadPages`.
     */
    z
      .object({
        ...localTurn,
        messages: z.array(z.record(z.string(), z.unknown())).min(1).max(2000),
      })
      .strict(),
  ]),
  "localThreads.stop": z.object(thread).strict(),
  /** Renames a thread or changes its folder. After the first message, changing the folder needs `threadTurnActions`. */
  "localThreads.update": z
    .object({
      ...thread,
      title: z.string().trim().min(1).max(200).optional(),
      folder: localFolder.nullable().optional(),
    })
    .strict(),
  "localThreads.delete": z.object(thread).strict(),
  /**
   * Needs `threadTurnActions`: deletes the exchange a message belongs to. `keepRequest` keeps the person's message, and
   * the page then sends it again.
   */
  "localThreads.deleteTurn": z
    .object({ ...thread, messageId: id, keepRequest: z.literal(true).optional() })
    .strict(),
  /** Needs `threadTurnActions`: a new thread on this computer with a copy of this one up to and including a message. */
  "localThreads.branch": z
    .object({ ...thread, messageId: id, branchId: id })
    .strict(),
  /** Which providers have a key on this computer. Keys never leave the desktop app. */
  "localThreads.keys": empty,
  /** Checks the key with the provider, then stores it in the system keychain; null removes it. */
  "localThreads.setKey": z
    .object({
      provider: z.enum(localModelProviders),
      apiKey: z.string().trim().min(8).max(4096).nullable(),
    })
    .strict(),
  "localThreads.models": z
    .object({ provider: z.enum(localModelProviders) })
    .strict(),
} as const;

/** A thread that runs and is stored only on this computer. */
export type LocalThread = {
  id: string;
  userId: string;
  workspaceId: string;
  agentId: string;
  title: string;
  folder: string | null;
  /** `provider/model` of the last run. */
  model: string | null;
  /** The cloud thread this one continues, after the person moved it here. Needs `threadMoves`. */
  continues?: string | null;
  createdAt: number;
  updatedAt: number;
};
/** AI SDK UI message, as stored on this computer. */
export type LocalThreadMessage = {
  id: string;
  role: "system" | "user" | "assistant";
  parts: Array<{ type: string } & Record<string, unknown>>;
  metadata?: unknown;
};
/** A whole part, a slice of a long text part (`slice` counts them), or a placeholder for another large part (`large`). */
export type LocalThreadMessagePiece = {
  /** The part's place in the message. */
  part: number;
  slice?: number;
  large?: true;
  /** The size of what this piece stands for. */
  bytes: number;
  value: LocalThreadMessage["parts"][number];
};
/** `older` and `newer` are the places to continue from, or null at that end of the message. */
export type LocalThreadMessagePieces = {
  pieces: LocalThreadMessagePiece[];
  older: string | null;
  newer: string | null;
};
/** A message too large to send whole. Its `parts` are only these pieces, in order. */
export type LocalThreadShortened = {
  messageId: string;
  /** Send back with every request for more. It changes when the message does. */
  revision: number;
  /** The size of the whole message. */
  bytes: number;
  pieces: Omit<LocalThreadMessagePiece, "value">[];
  older: string | null;
  newer: string | null;
};
export type LocalThreadToolCall = {
  messageId: string;
  toolCallId: string;
  name: string;
  /** The AI SDK's tool part state. */
  state: string;
  input?: unknown;
  /** Without the images tools return. */
  output?: unknown;
};
export type LocalThreadActivity = {
  plan: {
    steps: { id: string; title: string; status: string }[];
    phase: "active" | "waiting" | "ended";
  } | null;
  /** For the whole thread, not just this page. */
  totals: { calls: number; files: number; added: number; removed: number };
  /** Oldest first; `older` continues before them. */
  calls: LocalThreadToolCall[];
  older: string | null;
};
export type LocalThreadEdits = {
  edits: { path: string; added: number; removed: number }[];
  next: string | null;
};
export type LocalThreadSearch = {
  /** One for each message, newest first. `number` counts messages from 1. */
  results: {
    messageId: string;
    number: number;
    from: "person" | "agent";
    excerpt: string;
  }[];
  /** Send back as `after` for older results. */
  next: string | null;
  /**
   * False while older messages are still being indexed, so these are not all the results. `next` then continues with
   * them, even after a page without results: ask again in a moment.
   */
  complete: boolean;
};
export type LocalThreadCheckpoint = { turnId: string; createdAt: number; files: number };
export type LocalThreadUndo = {
  restored: string[];
  /** Files the turn created, removed again. */
  removed: string[];
  /** Left as they are: changed since the turn, too large to have been copied, or unreadable. */
  skipped: { path: string; reason: "changed" | "too_large" | "failed" }[];
};
export type LocalThreadTurnState = "running" | "finished" | "stopped" | "error";
export type LocalModelKeys = Record<LocalModelProvider, boolean>;

export type LocalThreadResults = {
  "localThreads.list": {
    threads: LocalThread[];
    running: string[];
    /** Continues after the last thread. Only for a page. */
    next?: string | null;
  };
  /** Oldest message first. */
  "localThreads.get": {
    thread: LocalThread;
    messages: LocalThreadMessage[];
    running: boolean;
    /** The message ids to ask for pages `before` and `after`, or null at that end. Only for a page. */
    older?: string | null;
    newer?: string | null;
    /** Only for a page. A reply that is running or waiting for approval is never shortened. */
    shortened?: LocalThreadShortened[];
  };
  /** Null when the message changed or is gone: read its page again. */
  "localThreads.pieces": LocalThreadMessagePieces | null;
  /** `next` is where to continue, or null at the end. */
  "localThreads.part": { json: string; next: number | null } | null;
  "localThreads.activity": LocalThreadActivity;
  "localThreads.edits": LocalThreadEdits;
  "localThreads.search": LocalThreadSearch;
  "localThreads.checkpoint": { checkpoint: LocalThreadCheckpoint | null };
  /** Null when those changes were already undone, or a later turn changed files. */
  "localThreads.undo": { undone: LocalThreadUndo | null };
  "localThreads.create": { thread: LocalThread };
  "localThreads.send": { turnId: string };
  "localThreads.stop": { stopped: boolean };
  "localThreads.update": { thread: LocalThread };
  "localThreads.delete": { deleted: boolean };
  "localThreads.deleteTurn": { deletedMessageIds: string[] };
  "localThreads.branch": { thread: LocalThread };
  "localThreads.keys": LocalModelKeys;
  "localThreads.setKey": LocalModelKeys;
  "localThreads.models": { models: { id: string; name: string }[] };
};

export type LocalThreadEvents = {
  /** One AI SDK UI message stream chunk of a running private turn. */
  "localThreads.chunk": {
    threadId: string;
    turnId: string;
    chunk: { type: string } & Record<string, unknown>;
  };
  "localThreads.turn": {
    threadId: string;
    turnId: string;
    state: LocalThreadTurnState;
    error?: string;
  };
  /** The thread list of this person in this workspace changed. */
  "localThreads.threads": {
    userId: string;
    workspaceId: string;
    /** Set when the change is a deleted thread (`localThreadPages`). */
    deletedThreadId?: string;
  };
};
