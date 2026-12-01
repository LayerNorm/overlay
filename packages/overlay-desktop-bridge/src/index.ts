import { z } from "zod";
import { localMcpEnvName, type LocalMcpServer } from "./local-mcp";

export { localMcpEnvName, parseEnvironmentLines, splitCommandLine, type LocalMcpServer } from "./local-mcp";

export const BRIDGE_VERSION = 1 as const;
export const BRIDGE_CHANNEL = "overlay-desktop:call";
export const BRIDGE_EVENT = "overlay-desktop:event";
export const capabilities = [
  "window",
  "auth",
  "hotkeys",
  "panels",
  "transcription",
  "capture",
  "notifications",
  "agentHost",
  "localComputer",
  "localThreads",
  "localSetup",
  "localMcp",
  /** Private threads can call Overlay's models and provider connections through Overlay's servers. */
  "modelRelay",
  /**
   * Private threads are read in pages and a send carries only what is new. `localThreads.get` takes `page`,
   * `localThreads.list` takes `page`, `localThreads.send` takes `input`, and `activity`, `edits`, `search`, `pieces` and
   * `part` exist.
   */
  "localThreadPages",
  "updates",
  "diagnostics",
] as const;
export type Capability = (typeof capabilities)[number];
const empty = z.undefined();
const panel = z.object({ kind: z.enum(["chat", "notes"]) }).strict();
const modelId = z.enum([
  "parakeet_v2",
  "parakeet_v3",
  "openai_whisper-base",
  "openai_whisper-small",
  "openai_whisper-large-v3_turbo",
]);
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
    })
    .strict(),
  approvalMode: z.enum(["ask", "auto"]),
};
/** About a million tokens, more than models can read at once. Longer text can go in a file in the thread's folder. */
export const MAX_LOCAL_MESSAGE_CHARACTERS = 4_000_000;
const localFolder = z.string().trim().min(1).max(4096).startsWith("/");
export const methodSchemas = {
  handshake: empty,
  "window.openDataFolder": empty,
  "window.openExternal": z
    .object({
      url: z
        .string()
        .max(4096)
        .url()
        .refine((value) =>
          ["https:", "http:", "mailto:"].includes(new URL(value).protocol),
        ),
    })
    .strict(),
  "window.setBadgeCount": z
    .object({ count: z.number().int().min(0).max(99999) })
    .strict(),
  "auth.signIn": z.object({ force: z.boolean().optional() }).strict(),
  "auth.signedOut": empty,
  "hotkeys.list": empty,
  "hotkeys.set": z
    .object({
      id: z.enum(["dictation", "chat", "notes"]),
      accelerator: z.string().min(1).max(100),
    })
    .strict(),
  "hotkeys.reset": z
    .object({ id: z.enum(["dictation", "chat", "notes"]) })
    .strict(),
  "panels.show": panel,
  "panels.hide": panel,
  "panels.toggle": panel,
  "panels.setDocked": panel.extend({ edge: z.enum(["left", "right", "none"]) }),
  "transcription.status": empty,
  "transcription.start": z
    .object({
      target: z.enum(["composer", "system"]),
      model: z.union([modelId, z.literal("cloud")]),
    })
    .strict(),
  "transcription.stop": empty,
  "transcription.transcribe": z
    .object({
      audio: z
        .instanceof(Uint8Array)
        .refine((v) => v.byteLength > 0 && v.byteLength <= 25 * 1024 * 1024),
      mime: z.enum(["audio/webm", "audio/mp4", "audio/wav"]),
      model: z.union([modelId, z.literal("cloud")]),
    })
    .strict(),
  "transcription.listModels": empty,
  "transcription.listDevices": empty,
  "transcription.downloadModel": z.object({ id: modelId }).strict(),
  "transcription.configure": z
    .object({
      model: z.union([modelId, z.literal("cloud")]),
      inputDeviceId: z.string().min(1).max(512).optional(),
    })
    .strict(),
  "capture.screenshot": z
    .object({ display: z.string().max(100).optional() })
    .strict(),
  "notifications.show": z
    .object({
      title: z.string().min(1).max(200),
      body: z.string().max(2000),
      route: z
        .string()
        .max(2048)
        .startsWith("/app")
        .refine((v) => !v.startsWith("//") && !v.includes("\\")),
    })
    .strict(),
  "agentHost.status": empty,
  /** Connects this computer as an Overlay Computer: the host serves Overlay's own tools, never a third-party harness. */
  "agentHost.start": z
    .object({
      enrollmentCode: z.string().regex(/^[A-Za-z0-9_-]{6,128}$/),
      localTools: z.literal(true),
    })
    .strict(),
  "agentHost.stop": empty,
  "agentHost.logs": empty,
  "localComputer.status": empty,
  "localComputer.requestPermission": z
    .object({ permission: z.enum(["accessibility", "screen_recording"]) })
    .strict(),
  "localComputer.setKeepAvailable": z
    .object({ enabled: z.boolean() })
    .strict(),
  /** Opens the system's folder dialog. Choosing a folder is the person's consent to let agents work in it. */
  "localComputer.chooseFolder": empty,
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
  /** Choosing "Not synced" before the first message creates the thread on this computer only. */
  "localThreads.create": z
    .object({ ...thread, agentId: id, folder: localFolder.nullable() })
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
                  text: z.string().min(1).max(MAX_LOCAL_MESSAGE_CHARACTERS),
                })
                .strict(),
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
                .min(1)
                .max(1_000),
            })
            .strict(),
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
  /** Renames a thread, or changes its folder before the first message. */
  "localThreads.update": z
    .object({
      ...thread,
      title: z.string().trim().min(1).max(200).optional(),
      folder: localFolder.nullable().optional(),
    })
    .strict(),
  "localThreads.delete": z.object(thread).strict(),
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
  /**
   * Names and counts of the AI tools' settings on this computer (Claude Code, Codex…); never contents or secrets.
   * With a workspace, items already imported into it are marked.
   */
  "localSetup.scan": z.object({ workspaceId: id }).strict().optional(),
  /** Reads the chosen items again and adds them to the workspace with the app's own session. */
  "localSetup.import": z
    .object({
      workspaceId: id,
      itemIds: z.array(id).min(1).max(200),
      /** The model and tools new agents start with, as the web app picks them for any new agent. */
      agentDefaults: z
        .object({ modelId: id, allowedToolIds: z.array(id).max(300) })
        .strict(),
    })
    .strict(),
  /** Checks a model key found in the login shell's environment, then keeps it in the system keychain. */
  "localSetup.useShellKey": z
    .object({ provider: z.enum(localModelProviders) })
    .strict(),
  /** MCP servers that run on this computer for private threads; environment values are never returned. */
  "localMcp.list": empty,
  /** Adds a server by hand. Environment values go to the system keychain. */
  "localMcp.add": z
    .object({
      name: z.string().trim().min(1).max(100),
      command: z.string().trim().min(1).max(4096),
      args: z.array(z.string().max(4096)).max(100),
      env: z
        .record(localMcpEnvName, z.string().max(32_768))
        .refine((value) => Object.keys(value).length <= 100),
    })
    .strict(),
  "localMcp.remove": z.object({ id }).strict(),
  /** Starts the server (or reuses it) and lists its tools. */
  "localMcp.check": z.object({ id }).strict(),
  "diagnostics.status": empty,
  "diagnostics.configure": z.object({ enabled: z.boolean() }).strict(),
  "updates.status": empty,
  "updates.check": empty,
  "updates.install": empty,
} as const;
export type Method = keyof typeof methodSchemas;
export type Input<M extends Method> = z.input<(typeof methodSchemas)[M]>;
export type Handshake = {
  bridgeVersion: 1;
  appVersion: string;
  platform: string;
  surface?: "main" | "panel";
  capabilities: Capability[];
};
export type HostStatus = {
  state: string;
  pid: number | null;
  logTail: string[];
};
/** This computer as an Overlay Computer: host state, the enrollment phrase it printed, and system permissions. */
export type LocalComputerStatus = {
  hostState: string;
  localTools: boolean;
  verificationPhrase: string | null;
  keepAvailable: boolean;
  homeDirectory: string;
  /** The computer's own name, as its owner sees it in system settings. */
  computerName: string;
  /** The environment this computer connected as, once it has connected. */
  environmentId: string | null;
  /** Where threads without a folder work and where Overlay Files folders are copied. Always approved first. */
  workFolder: string;
  permissions: { accessibility: boolean; screenRecording: boolean };
};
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
export type LocalThreadTurnState = "running" | "finished" | "stopped" | "error";
export type LocalModelKeys = Record<LocalModelProvider, boolean>;
/** What an AI tool keeps on this computer, and what it becomes in Overlay when imported. */
export type LocalSetupItemKind =
  | "instructions"
  | "skill"
  | "agent"
  | "mcp_remote"
  | "mcp_local";
export type LocalSetupItem = {
  /** Stable for this computer: the app, kind and name. */
  id: string;
  kind: LocalSetupItemKind;
  name: string;
  detail: string;
  /** False when this app can't bring it over (a local MCP server on an app without local MCP support, an http URL). */
  importable: boolean;
  /** Already brought into this workspace with the same contents (or onto this computer, for a local server). */
  imported?: boolean;
};
export type LocalSetupApp = {
  id: "claude_code" | "codex" | "claude_desktop" | "cursor" | "gemini_cli";
  name: string;
  /** Where its settings live, with the home folder written as `~`. */
  location: string;
  items: LocalSetupItem[];
};
export type LocalSetupScan = {
  apps: LocalSetupApp[];
  /** Model keys set in the login shell's environment; only the variable name and the key's last four characters. */
  shellKeys: { provider: LocalModelProvider; variable: string; hint: string }[];
};
export type LocalSetupImportResult = {
  imported: { id: string; kind: LocalSetupItemKind; name: string }[];
  failed: { id: string; name: string; error: string }[];
};
export type UpdateStatus = {
  state: string;
  version?: string;
  percent?: number;
  message?: string;
};
export type TranscriptionStatus = {
  phase?: string;
  firstAudioMs?: number;
  inputDeviceId?: string;
  recording: boolean;
  model: string;
  microphone: string;
  accessibility: boolean;
};
export type Model = { id: string; name: string; downloaded: boolean };
export type Results = {
  handshake: Handshake;
  "window.openDataFolder": void;
  "window.openExternal": void;
  "window.setBadgeCount": void;
  "auth.signIn": void;
  "auth.signedOut": void;
  "hotkeys.list": Record<"dictation" | "chat" | "notes", string>;
  "hotkeys.set": void;
  "hotkeys.reset": void;
  "panels.show": void;
  "panels.hide": void;
  "panels.toggle": void;
  "panels.setDocked": void;
  "transcription.status": TranscriptionStatus;
  "transcription.start": void;
  "transcription.stop": void;
  "transcription.transcribe": { text: string };
  "transcription.listModels": Model[];
  "transcription.listDevices": { id: string; label: string }[];
  "transcription.downloadModel": void;
  "transcription.configure": void;
  "capture.screenshot": { dataUrl: string; name: string };
  "notifications.show": void;
  "agentHost.status": HostStatus;
  "agentHost.start": HostStatus;
  "agentHost.stop": HostStatus;
  "agentHost.logs": string[];
  "localComputer.status": LocalComputerStatus;
  "localComputer.requestPermission": LocalComputerStatus;
  "localComputer.setKeepAvailable": LocalComputerStatus;
  "localComputer.chooseFolder": { path: string } | null;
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
  "localThreads.create": { thread: LocalThread };
  "localThreads.send": { turnId: string };
  "localThreads.stop": { stopped: boolean };
  "localThreads.update": { thread: LocalThread };
  "localThreads.delete": { deleted: boolean };
  "localThreads.keys": LocalModelKeys;
  "localThreads.setKey": LocalModelKeys;
  "localThreads.models": { models: { id: string; name: string }[] };
  "localSetup.scan": LocalSetupScan;
  "localSetup.import": LocalSetupImportResult;
  "localSetup.useShellKey": LocalModelKeys;
  "localMcp.list": { servers: LocalMcpServer[] };
  "localMcp.add": { servers: LocalMcpServer[] };
  "localMcp.remove": { servers: LocalMcpServer[] };
  "localMcp.check": { tools: { name: string; description: string }[] };
  "diagnostics.status": { enabled: boolean };
  "diagnostics.configure": void;
  "updates.status": UpdateStatus;
  "updates.check": UpdateStatus;
  "updates.install": void;
};
export type Events = {
  "window.focus": boolean;
  "notifications.click": string;
  "agentHost.status": HostStatus;
  "updates.status": UpdateStatus;
  "transcription.start": { target: "composer" | "system"; model: string };
  "transcription.stop": undefined;
  "transcription.cancel": undefined;
  "transcription.final": { text: string };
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
export interface DesktopBridge {
  handshake(): Promise<Handshake>;
  call<M extends Method>(method: M, input: Input<M>): Promise<Results[M]>;
  on<E extends keyof Events>(
    event: E,
    callback: (value: Events[E]) => void,
  ): () => void;
}
export function getDesktopBridge(): DesktopBridge | null {
  if (typeof window === "undefined") return null;
  const bridge = (window as unknown as { overlayDesktop?: DesktopBridge })
    .overlayDesktop;
  return bridge &&
    typeof bridge.handshake === "function" &&
    typeof bridge.call === "function" &&
    typeof bridge.on === "function"
    ? bridge
    : null;
}

export function capabilityForMethod(method: Method): Capability | null {
  return method === "handshake" ? null : (method.split(".")[0] as Capability);
}
export function isTrustedFrame(
  frameUrl: string,
  isMainFrame: boolean,
  origin: string,
): boolean {
  try {
    return isMainFrame && new URL(frameUrl).origin === origin;
  } catch {
    return false;
  }
}
export async function openExternal(url: string): Promise<void> {
  const parsed = new URL(
    url,
    typeof location === "undefined" ? undefined : location.href,
  );
  if (!["http:", "https:", "mailto:"].includes(parsed.protocol))
    throw new Error("Unsupported external URL");
  const bridge = getDesktopBridge();
  if (bridge && (await bridge.handshake()).capabilities.includes("window")) {
    await bridge.call("window.openExternal", { url: parsed.href });
  } else if (typeof window !== "undefined") {
    window.open(parsed.href, "_blank", "noopener,noreferrer");
  }
}

/** Stop native work even when sign-out happens outside the workspace shell. */
export async function notifyDesktopSignedOut(): Promise<void> {
  const bridge = getDesktopBridge();
  if (!bridge) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      (async () => {
        if ((await bridge.handshake()).capabilities.includes("auth"))
          await bridge.call("auth.signedOut", undefined);
      })(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, 1500);
      }),
    ]);
  } catch {
    /* Native cleanup must never prevent the normal web sign-out. */
  } finally {
    if (timer) clearTimeout(timer);
  }
}
