import { createReadStream } from 'node:fs';
import { basename, dirname } from 'node:path';
import { createInterface } from 'node:readline';
import { summarizeUsage, type Measurement, type Session } from './usage.mts';

function nonempty(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0;
}

// UUIDs can occur with different casing in folder names and accounting records.
function sdkId(value: string) {
    return /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value) ? value.toLowerCase() : value;
}

// Experimental adapter for the session.usage_record format seen in the original prototype.
export async function* readUsage(file: string, sessionId: string): AsyncGenerator<Measurement> {
    const stream = createReadStream(file, { encoding: 'utf8' });
    const lines = createInterface({ input: stream, crlfDelay: Infinity });
    try {
        for await (const line of lines) {
            if (!line.trim()) { continue; }
            let event;
            try { event = JSON.parse(line); }
            catch { throw new Error('Invalid JSONL. Retry with a complete log.'); }
            if (event?.type !== 'session.usage_record') { continue; }
            const usage = event.data?.usage;
            const accounting = usage?.accounting;
            // A copy in another session does not establish ownership of that call.
            if (nonempty(accounting?.sourceSessionId) && sdkId(accounting.sourceSessionId) !== sdkId(sessionId)) { continue; }
            const id = nonempty(accounting?.sourceSessionId) && nonempty(accounting?.usageId)
                ? 'usage:' + accounting.usageId
                : nonempty(event.id) ? 'event:' + event.id : undefined;
            if (!id) { throw new Error('Cannot deduplicate a usage record without an ID'); }
            yield { id, inputTokens: usage?.inputTokens, outputTokens: usage?.outputTokens };
        }
    } finally {
        lines.close();
        stream.destroy();
    }
}

function sources(args: string[]): Session[] {
    if (args.length === 1 && args[0] === '--demo') {
        return [
            { actor: 'Alex@one', sessionId: 's1', measurements: [{ id: 'a', inputTokens: 120, outputTokens: 30 }] },
            { actor: 'Alex@one', sessionId: 's2', measurements: [{ id: 'b', inputTokens: 80, outputTokens: 0 }] },
            { actor: 'Alex@two', sessionId: 's3', measurements: [{ id: 'c', inputTokens: 45 }] },
            { actor: 'Alex@two', sessionId: 's4', measurements: [] },
        ];
    }
    if (!args.length || args.length % 2 !== 0) {
        throw new Error('Pass --demo or one or more pairs of Actor and <session-id>/events.jsonl');
    }
    const sessions: Session[] = [];
    for (let i = 0; i < args.length; i += 2) {
        const file = args[i + 1];
        const sessionId = sdkId(basename(dirname(file)));
        if (basename(file) !== 'events.jsonl' || !sessionId || sessionId === '.' || sessionId === '..') {
            throw new Error('Expected <session-id>/events.jsonl');
        }
        sessions.push({ actor: args[i], sessionId, measurements: readUsage(file, sessionId) });
    }
    return sessions;
}

function display({ measured, partial }: { measured: number | null; partial: boolean }) {
    if (measured === null) { return 'unknown'; }
    return partial ? `${measured} (partial)` : measured;
}

if (import.meta.main) {
    try {
        const report = await summarizeUsage(sources(process.argv.slice(2)));
        console.table(report.flatMap(actor => [actor, ...actor.sessions].map(row => ({
            Actor: actor.actor,
            Session: 'sessionId' in row ? row.sessionId : '(total)',
            Input: display(row.input),
            Output: display(row.output),
        }))));
    } catch (error) {
        console.error(error instanceof Error ? error.message : 'Unable to read usage');
        process.exitCode = 1;
    }
}
