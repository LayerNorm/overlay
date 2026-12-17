# Event automations starting with Gmail drafts

Status: Implemented for paid personal workspaces with local integration coverage and live catalog discovery. Management and thread reporting have simulated coverage. Production rollout and acceptance with an isolated real mailbox are separate checks.

## First release

Use [agent tools](../develop/tool-catalog.md#gmail-event-automations) for discovery, one exact approval, pause, replacement and status. Query Composio by toolkit and cursor. Only new Gmail inbox messages can activate reply drafting. Each account has one rule and owner. Event receipts are independent of schedules and use the signed automation callback. The server reads Gmail twice, serializes each thread, reserves a write and saves an unsent reply. The model has no action tools. Personal Automations combines rules and schedules. Event settings support rename, editing reply preferences, pause, resume and deletion. Every completed delivery posts one receipt in the bound private agent conversation. For older rules without a source ID, allocate one private thread on first delivery.

## Acceptance

Run the Gmail harness integration test and draft worker tests. Verify a natural-language request in an isolated paid personal workspace with [V3 delivery configured](../develop/convex-workflow.md#composio-inbox-events). Check that old mail is untouched, a new message produces exactly one editable reply in the correct conversation and Gmail Sent is unchanged. Verify billing, replay, existing drafts, pause, revocation and re-enabling. If a write is uncertain inspect the mailbox before any manual retry.

## Later

Validate a second provider's trigger payload and narrow action before enabling it. Consider automatic draft reconciliation and more detailed review reasons after live acceptance. Keep arbitrary webhooks, general agent execution and automatic sending out of this flow.
