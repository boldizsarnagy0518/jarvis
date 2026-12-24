# Actor usage feasibility

## Recommendation

Offer a manual comparison of the current default chat of each Actor in the Actors
view. Report separate input and output counts for retained terminal turns, including
failed or cancelled turns with usage. Show how many distinct terminal turns have
valid totals out of all terminal turns returned. Keep an unavailable chat distinct
from a chat with known turns but missing usage. This coverage column is proposed
UI work. The experiment currently returns counts and a partial flag.

Omit a workspace total. Chats can span different time periods, cover several tasks
or share inherited history. Their counts cannot establish contract membership,
billable credits or lifetime consumption. A refresh should list sessions once,
reuse the existing matching rules per Actor and bound concurrent snapshot reads.
Calling the current helper for each Actor separately would repeat session discovery.

## Integration boundary

The local checkout is Jarvis 0.35.0. The proposed integration targets
[development, inspected at 0.44.0](https://github.com/enthali/jarvis/blob/593e365ad2d044e35d0c1156d34fb84b8e2e5065/packages/core/package.json).
The experiment under `scripts` does not change Core.

1. Use the existing Actor name and working folder, retaining the qualified worktree
   address for display. [readActorChatHistory](https://github.com/enthali/jarvis/blob/593e365ad2d044e35d0c1156d34fb84b8e2e5065/packages/core/src/engine/ahp/messagePath.ts#L207-L236)
   selects the most recently modified matching unarchived session, reads its default
   chat, and appends the active turn. It returns a chat URI and turns. A future
   session picker would also need the owning session URI. Do not infer this from
   the chat URI. Avoid [findActorChat](https://github.com/enthali/jarvis/blob/593e365ad2d044e35d0c1156d34fb84b8e2e5065/packages/core/src/engine/ahp/messagePath.ts#L248-L265)
   for reporting because it can unarchive a session.
2. Handle missing history as unavailable. For a selected root chat, take one
   snapshot per refresh. The [AHP state model](https://microsoft.github.io/agent-host-protocol/guide/state-model.html#usage-info)
   makes usage fields optional. The [chat channel](https://microsoft.github.io/agent-host-protocol/specification/chat-channel)
   supports multiple chats, history windows and resumed turns. Never append
   repeated [chat/usage](https://microsoft.github.io/agent-host-protocol/guide/actions.html)
   notifications as individual calls. Skip the active turn. Count retained terminal
   turns once by ID within this chat. Refresh replaces the old result.
3. In [VS Code 1.150.0](https://github.com/microsoft/vscode/blob/c1c08d4bc39acf595a956a93846b9cd257d466af/src/vs/platform/agentHost/common/meta/vscode/agentUsageMeta.ts#L165-L176),
   top-level usage can reflect only the last model call. The Copilot provider
   [accumulates per-model turn totals](https://github.com/microsoft/vscode/blob/c1c08d4bc39acf595a956a93846b9cd257d466af/src/vs/platform/agentHost/node/copilot/copilotAgentSession.ts#L13616-L13718).
   Sum the inclusive `usage._meta.turnTokenTotals` rows once. Adding direct totals,
   child chats or cached tokens again would risk double counting. This field is
   optional VS Code metadata, outside the portable AHP guarantee. Missing or
   malformed rows make the turn unknown. The prototype preserves measured zero
   and flags partial coverage. It reads no message or response content.
4. The Jarvis helper does not expose a history cursor, distinguish an unavailable
   host from a missing chat, or flag a fork with inherited history. Keep the scope
   to returned history. Check cursor, fork and session-list cutoff handling before
   promising complete session totals. Never roll up multiple forks without an
   ownership rule.

## Comparison with Syspilot

[Contract Statistics](https://github.com/enthali/syspilot/blob/main/docs/contract-statistics.md)
selects sessions by repository, optional crew and time window. Its
[collector](https://github.com/enthali/syspilot/blob/main/.github/skills/syspilot.contract-statistics/scripts/contract_stats.py)
reads `assistant_usage_events` from the Copilot store. It can include other work
from the same checkout during that window. The proposed view answers a different
question about one chat and may include earlier contracts. Keep contract filters
and AIU calculations in the process layer. Never add the two data sources together.

## Evidence and limits

- Source inspection of the [VS Code snapshot path](https://github.com/microsoft/vscode/blob/c1c08d4bc39acf595a956a93846b9cd257d466af/src/vs/platform/agentHost/node/protocolServerHandler.ts#L3879-L3896)
  shows that [the Copilot turn projection](https://github.com/microsoft/vscode/blob/c1c08d4bc39acf595a956a93846b9cd257d466af/src/vs/platform/agentHost/node/protocolServerHandler.ts#L479-L481)
  preserves the usage object when present. [Jarvis parses the RPC response](https://github.com/enthali/jarvis/blob/593e365ad2d044e35d0c1156d34fb84b8e2e5065/packages/core/src/engine/ahp/connection.ts#L133-L145)
  and returns the turns without projecting their fields. This supports an experiment
  using the existing API. It does not establish that every provider or restored
  chat supplies the metadata.
- Local VS Code 1.150.0, Node 24.13.0. No Code process was running. Read-only
  inspection found one Copilot CLI session with a live catalog entry for its
  default chat. The Agent Host resource suffix differed from the SDK session ID.
  The matching SDK event file was absent. The expected Copilot CLI store was
  absent. The separate extension store lacked `assistant_usage_events`.
- All six local Agent Host session databases had zero rows in both `turns` and
  `turn_usage`. The [host persistence interface](https://github.com/microsoft/vscode/blob/c1c08d4bc39acf595a956a93846b9cd257d466af/src/vs/platform/agentHost/common/sessionDataService.ts#L254-L270)
  documents last-write-wins storage. An empty snapshot produced unknown counts.
  No live token total, Jarvis Actor binding, or reload behavior was verified.
  No private session content, paths or IDs are included in these files.
- The two local test files cover 15 cases using synthetic data, including
  multiple models, replays, error recovery, partial coverage and worktree isolation.
  They exercise the experiment only. No upstream build or extension smoke test ran.

## Live validation before a feature PR

1. Use a disposable trusted project with the target Jarvis build, a signed-in
   Agent Host and an Actor. Record the VS Code, provider and protocol versions.
   Capture only terminal state and numeric usage for comparison. Keep IDs local.
2. Observe one simple turn and one multi-call turn with an independently
   recorded per-call breakdown. Compare input and output separately with the
   inclusive root totals. Check that the last call alone differs for the latter.
   If a reliable baseline is unavailable, mark the comparison unverified.
3. Refresh twice, then reload VS Code. Counts should stay fixed for unchanged
   retained turns. While a turn runs, exclude it until terminal. Check cancellation
   and a turn without metadata. Missing data must never silently become zero.
4. Repeat with matching names in two worktrees. Confirm no cross-attribution and
   that reading usage never creates, restores or sends to a chat.
5. Once scope is agreed, follow [Jarvis contributing requirements](https://github.com/enthali/jarvis/blob/development/CONTRIBUTING.md)
   for the specification, automated tests, package build, lint and Sphinx checks.
