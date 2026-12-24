import type { Measurement } from './usage.mts';

function object(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function tokens(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

// VS Code 1.150 Copilot reports the last call at the top level. Only the
// inclusive per-model totals describe a whole root turn. Never add child
// usage, directTurnTokenTotals, or cached tokens to those totals.
function rootTurn(id: string, usage: unknown): Measurement {
    const meta = object(usage) ? usage._meta : undefined;
    const rows = object(meta) ? meta.turnTokenTotals : undefined;
    if (!Array.isArray(rows) || !rows.length) { return { id }; }
    const models = new Set<string>();
    let inputTokens = 0;
    let outputTokens = 0;
    for (const row of rows) {
        if (!object(row) || typeof row.model !== 'string' || !row.model.trim()
            || models.has(row.model) || !tokens(row.inputTokens) || !tokens(row.outputTokens)
            || !tokens(row.cachedTokens)) {
            return { id };
        }
        models.add(row.model);
        inputTokens += row.inputTokens;
        outputTokens += row.outputTokens;
        if (!tokens(inputTokens) || !tokens(outputTokens)) { return { id }; }
    }
    return { id, inputTokens, outputTokens };
}

// One fresh readActorChatHistory snapshot of a single default chat.
// Jarvis appends the active turn (which has no terminal state) to the array.
export function retainedUsage(turns: readonly unknown[]): Measurement[] {
    const result: Measurement[] = [];
    for (const turn of turns) {
        if (!object(turn) || typeof turn.id !== 'string' || !turn.id.trim()) {
            throw new Error('Invalid turn identity');
        }
        if (turn.state === undefined) { continue; }
        if (turn.state !== 'complete' && turn.state !== 'cancelled' && turn.state !== 'error') {
            throw new Error('Unrecognized turn state');
        }
        result.push(rootTurn(turn.id, turn.usage));
    }
    return result;
}
