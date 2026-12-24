# Compare token usage across Actors in the Actors view

Following up on #66, I often have several Actors working in parallel. I’d like to see which chats are using the most tokens without opening each one.

[VS Code](https://code.visualstudio.com/docs/agents/guides/optimize-usage) already shows usage inside a chat, and [Syspilot](https://github.com/enthali/syspilot/blob/main/docs/contract-statistics.md) reports usage per Contract. What I’m missing is a side-by-side comparison in Jarvis while the work is still in progress.

Could we add a **Show Token Usage** action to the Actors view? For a first version, I’d show one row per Actor’s current default chat, with a manual refresh. Here’s an example with sample numbers.

| Actor | Input tokens | Output tokens | Turns with usage |
|---|---:|---:|---:|
| Alex@one | 12,400 | 850 | 6 of 6 |
| Alex@two | 3,100 | 0 | 2 of 4 (partial) |
| Sam | — | — | 0 of 3 |

I’d count only finished turns still available in each chat. A dash means no measurements were available. Chats can cover different tasks and time periods, so I’d leave out a workspace total and keep Contract reporting in the process layer.

I think we could build on [readActorChatHistory](https://github.com/enthali/jarvis/blob/593e365ad2d044e35d0c1156d34fb84b8e2e5065/packages/core/src/engine/ahp/messagePath.ts#L220-L236) and use [VS Code’s optional `turnTokenTotals`](https://github.com/microsoft/vscode/blob/c1c08d4bc39acf595a956a93846b9cd257d466af/src/vs/platform/agentHost/common/meta/vscode/agentUsageMeta.ts#L165-L176) when available. I’ve tested the calculation with sample data, but I still need to verify it in a live Copilot chat.

Would this be a useful first step, or would you prefer to see usage for one Actor at a time?
