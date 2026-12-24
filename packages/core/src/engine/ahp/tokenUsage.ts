// SPEC_ACTOR_TOKENUSAGE, REQ_ACTOR_TOKENUSAGE
// A snapshot covers retained terminal turns in one default chat.
export interface TokenCounts { input: number; output: number }
export interface ChatUsage {
    measured: number;
    finished: number;
    tokens?: TokenCounts;
    hasOlderTurns: boolean;
}
export type ActorUsage = { actor: string } & (
    { status: 'ok'; usage: ChatUsage } | { status: 'no-chat' | 'unavailable' | 'ambiguous' }
);

function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function count(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

// VS Code can put just the last model call in usage.inputTokens. The inclusive
// per-model rows already cover subagents. Never add cache or direct counts again.
function turnCounts(usage: unknown): TokenCounts | undefined {
    const meta = record(usage) ? usage._meta : undefined;
    const rows = record(meta) ? meta.turnTokenTotals : undefined;
    if (!Array.isArray(rows) || !rows.length) { return; }
    const models = new Set<string>();
    let input = 0;
    let output = 0;
    for (const row of rows) {
        if (!record(row) || typeof row.model !== 'string' || !row.model.trim() || models.has(row.model)
            || !count(row.inputTokens) || !count(row.outputTokens)) { return; }
        models.add(row.model);
        input += row.inputTokens;
        output += row.outputTokens;
    }
    if (count(input) && count(output)) { return { input, output }; }
}

export function summarizeChatUsage(turns: readonly unknown[], hasOlderTurns = false): ChatUsage | undefined {
    const seen = new Map<string, TokenCounts | undefined>();
    for (const turn of turns) {
        if (!record(turn) || typeof turn.id !== 'string' || !turn.id.trim()
            || (turn.state !== 'complete' && turn.state !== 'cancelled' && turn.state !== 'error')) { return; }
        const tokens = turnCounts(turn.usage);
        if (seen.has(turn.id)) {
            const previous = seen.get(turn.id);
            if (previous?.input !== tokens?.input || previous?.output !== tokens?.output) {
                seen.set(turn.id, undefined);
            }
        } else {
            seen.set(turn.id, tokens);
        }
    }
    let input = 0;
    let output = 0;
    let measured = 0;
    for (const tokens of seen.values()) {
        if (!tokens) { continue; }
        input += tokens.input;
        output += tokens.output;
        measured++;
    }
    if (!count(input) || !count(output)) { return; }
    return { finished: seen.size, measured, tokens: measured ? { input, output } : undefined, hasOlderTurns };
}
