import { z } from "zod";
import { localMcpEnvName, type LocalMcpServer } from "./local-mcp";
import {
  localModelProviders,
  localThreadSchemas,
  type LocalModelKeys,
  type LocalModelProvider,
  type LocalThreadEvents,
  type LocalThreadResults,
} from "./local-threads";

export * from "./local-threads";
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
  "chromeLocal",
  "localSetup",
  "localMcp",
  /** Private threads can call Overlay's models and provider connections through Overlay's servers. */
  "modelRelay",
  /** Private threads can ask the person questions and continue with the answers. */
  "threadQuestions",
  /**
   * Private threads are read in pages and a send carries only what is new. `localThreads.get` takes `page`,
   * `localThreads.list` takes `page`, `localThreads.send` takes `input`, and `activity`, `edits`, `search`, `pieces` and
   * `part` exist.
   */
  "localThreadPages",
  /**
   * Private threads keep a copy of the files each turn writes or edits: `localThreads.checkpoint` names the latest turn
   * that changed files and `localThreads.undo` puts them back.
   */
  "threadUndo",
  /**
   * Private threads have the whole message box: `localThreads.send` takes images with a message (`files`) and the
   * agent's Memory switch (`memory`).
   */
  "threadComposer",
  /**
   * A thread can move between the cloud and this computer at any point: `localThreads.create` takes `continues`, and a
   * thread says which cloud thread it `continues`.
   */
  "threadMoves",
  /**
   * `localFiles.open` opens a file or folder on this computer that a reply links to (`file://`). Folders and media or
   * document files open in their app; anything else is shown in Finder, so a link can never run a program.
   */
  "localFiles",
  "updates",
  "diagnostics",
  /** `auth.signIn` takes `signUp`, which opens the browser on the sign-up page instead of sign-in. */
  "authSignUp",
  /**
   * The question card floats over every app: `attention.show` opens it without taking focus, `attention.fit` sizes it
   * to its content, `attention.hide` puts it away and `attention.setCount` shows what still needs the person in the
   * menu bar. Clicking the count opens the card again and sends `attention.reopen`. `attention.open` opens a thread
   * or task in the main window, leaving the card where it is.
   */
  "attention",
] as const;
export type Capability = (typeof capabilities)[number];
const empty = z.undefined();
const id = z.string().trim().min(1).max(200);
const panel = z.object({ kind: z.enum(["chat", "notes"]) }).strict();
const modelId = z.enum([
  "parakeet_v2",
  "parakeet_v3",
  "openai_whisper-base",
  "openai_whisper-small",
  "openai_whisper-large-v3_turbo",
]);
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
  "localFiles.open": z
    .object({ path: z.string().min(1).max(4096).refine((value) => value.startsWith("/")) })
    .strict(),
  "window.setBadgeCount": z
    .object({ count: z.number().int().min(0).max(99999) })
    .strict(),
  "auth.signIn": z.object({ force: z.boolean().optional(), signUp: z.boolean().optional() }).strict(),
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
  "attention.show": empty,
  "attention.hide": empty,
  "attention.fit": z.object({ height: z.number().int().min(80).max(900) }).strict(),
  "attention.setCount": z.object({ count: z.number().int().min(0).max(999) }).strict(),
  "attention.open": z
    .object({ route: z.string().min(4).max(2048).refine((value) => value.startsWith("/app") && !value.includes("\\")) })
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
  ...localThreadSchemas,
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
export type Results = LocalThreadResults & {
  handshake: Handshake;
  "window.openDataFolder": void;
  "window.openExternal": void;
  "localFiles.open": { shown: "opened" | "revealed" };
  "window.setBadgeCount": void;
  "attention.show": void;
  "attention.hide": void;
  "attention.fit": void;
  "attention.setCount": void;
  "attention.open": void;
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
export type Events = LocalThreadEvents & {
  "window.focus": boolean;
  "notifications.click": string;
  /** The person opened the question card from the menu bar: show everything again, closed cards included. */
  "attention.reopen": undefined;
  "agentHost.status": HostStatus;
  "updates.status": UpdateStatus;
  "transcription.start": { target: "composer" | "system"; model: string };
  "transcription.stop": undefined;
  "transcription.cancel": undefined;
  "transcription.final": { text: string };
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
