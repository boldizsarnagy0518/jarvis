// One non-overlapping unit (call or turn). Never mix both sources for a session.
export interface Measurement {
    id: string;
    inputTokens?: number;
    outputTokens?: number;
}

export interface Session {
    actor: string;
    sessionId: string;
    measurements: Iterable<Measurement> | AsyncIterable<Measurement>;
}

interface Count {
    measured: number | null;
    partial: boolean;
}

interface Totals {
    input: Count;
    output: Count;
}

function sum(values: (number | null)[]): Count {
    let measured: number | null = null;
    for (const value of values) {
        if (value === null) { continue; }
        measured = (measured ?? 0) + value;
        if (!Number.isSafeInteger(measured)) { throw new RangeError('Token total exceeds safe integer range'); }
    }
    return { measured, partial: measured !== null && values.includes(null) };
}

function count(value?: number): number | null {
    return value !== undefined && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function combine(values: Count[]): Count {
    const total = sum(values.map(v => v.measured));
    total.partial ||= values.some(v => v.partial);
    return total;
}

// Each refresh reads a fresh snapshot. Never infer ownership from a role or time window.
export async function summarizeUsage(sessions: Session[]) {
    const actors = new Map<string, (Totals & { sessionId: string })[]>();
    const seen = new Set<string>();
    for (const { actor, sessionId, measurements } of sessions) {
        if (!actor.trim() || !sessionId.trim()) { throw new Error('Actor and session ID are required'); }
        if (seen.has(sessionId)) { throw new Error('Duplicate session binding'); }
        seen.add(sessionId);
        const calls = new Map<string, Measurement>();
        for await (const call of measurements) {
            if (!call.id.trim()) { throw new Error('Missing measurement ID'); }
            const previous = calls.get(call.id);
            if (previous && (previous.inputTokens !== call.inputTokens || previous.outputTokens !== call.outputTokens)) {
                throw new Error('Conflicting counts for the same measurement');
            }
            calls.set(call.id, call);
        }
        const records = [...calls.values()];
        const rows = actors.get(actor) ?? [];
        rows.push({
            sessionId,
            input: sum(records.map(r => count(r.inputTokens))),
            output: sum(records.map(r => count(r.outputTokens))),
        });
        actors.set(actor, rows);
    }
    return [...actors].map(([actor, rows]) => ({
        actor,
        input: combine(rows.map(r => r.input)),
        output: combine(rows.map(r => r.output)),
        sessions: rows,
    }));
}
