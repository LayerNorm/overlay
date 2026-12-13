// The source files, not the package: its entry point is build output that exists only when it is published.
export {
  canonicalEnrollmentProof,
  canonicalHostRequestProof,
  enrollmentResponseSchema,
} from '../../../packages/overlay-agent-bridge-protocol/src/index'
export { localToolCallSchema, MAX_LOCAL_TOOL_RESULT_BYTES } from '../../../packages/overlay-agent-bridge-protocol/src/local-tools'
export type { LocalToolCall, LocalToolOutcome } from '../../../packages/overlay-agent-bridge-protocol/src/local-tools'
export { MAX_BROWSER_UPLOAD_BYTES } from '../../../packages/overlay-agent-bridge-protocol/src/browser-tools'
export type {
  BrowserCapabilities,
  BrowserToolRequest,
  BrowserUploadFile,
  ChromeBrowserAction,
} from '../../../packages/overlay-agent-bridge-protocol/src/browser-tools'
export { browserToolRequestSchema, chromeBrowserText, chromeBrowserErrorText } from '../../../packages/overlay-agent-bridge-protocol/src/browser-tools'
