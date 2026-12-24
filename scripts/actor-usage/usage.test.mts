import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readUsage } from './report.mts';
import { summarizeUsage } from './usage.mts';

const call = { id: 'a', inputTokens: 10, outputTokens: 0 };
const session = { actor: 'Alex@one', sessionId: 's1', measurements: [call] };
const unknown = { measured: null, partial: false };

test('keeps arbitrary Actor addresses separate and rolls up only their own sessions', async () => {
    const report = await summarizeUsage([
        session,
        { ...session, actor: 'Alex@two', sessionId: 's2' },
        { ...session, actor: 'Alex', sessionId: 's3' },
        { ...session, sessionId: 's4' },
    ]);
    assert.deepEqual(report.map(a => [a.actor, a.input.measured, a.sessions.map(s => s.sessionId)]), [
        ['Alex@one', 20, ['s1', 's4']], ['Alex@two', 10, ['s2']], ['Alex', 10, ['s3']],
    ]);
});

test('separates zero, missing fields and partial sums across calls and sessions', async () => {
    const [actor] = await summarizeUsage([
        { ...session, measurements: [call, { id: 'b', inputTokens: 5 }] },
        { ...session, sessionId: 'empty', measurements: [] },
    ]);
    assert.deepEqual(actor.sessions[0].input, { measured: 15, partial: false });
    assert.deepEqual(actor.sessions[0].output, { measured: 0, partial: true });
    assert.deepEqual(actor.sessions[1].input, unknown);
    assert.deepEqual(actor.input, { measured: 15, partial: true });
    assert.deepEqual(actor.output, { measured: 0, partial: true });
});

test('invalid quantities never appear as measurements', async () => {
    for (const n of [-1, 0.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
        const [actor] = await summarizeUsage([{ ...session, measurements: [{ id: 'a', inputTokens: n }] }]);
        assert.deepEqual(actor.input, unknown);
    }
});

test('replays and refreshes do not increment counts', async () => {
    const repeated = { ...session, measurements: [call, call] };
    const report = await summarizeUsage([repeated]);
    assert.deepEqual(report[0].input, { measured: 10, partial: false });
    assert.deepEqual(report[0].output, { measured: 0, partial: false });
    assert.deepEqual(await summarizeUsage([repeated]), report);
});

test('rejects ambiguous ownership, conflicting measurements and unsafe totals', async () => {
    await assert.rejects(summarizeUsage([session, { ...session, actor: 'Alex' }]), /Duplicate session/);
    await assert.rejects(summarizeUsage([{ ...session, measurements: [call, { ...call, inputTokens: 20 }] }]), /Conflicting/);
    await assert.rejects(summarizeUsage([session, {
        ...session, sessionId: 's2', measurements: [{ id: 'b', inputTokens: Number.MAX_SAFE_INTEGER }],
    }]), /safe integer/);
});

function temporaryFolder(t: TestContext) {
    const dir = mkdtempSync(join(tmpdir(), 'usage-test-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

function log(t: TestContext, lines: string[]) {
    const file = join(temporaryFolder(t), 'events.jsonl');
    writeFileSync(file, lines.join('\r\n'));
    return file;
}

function event(id: string, usage: object) {
    return JSON.stringify({ type: 'session.usage_record', id, data: { usage } });
}

test('counts a mirrored accounting record once in its source session only', async t => {
    const uuid = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const usage = { inputTokens: 12, accounting: { sourceSessionId: uuid.toUpperCase(), usageId: 'shared' } };
    const file = log(t, [event('1', usage), event('2', usage)]);
    const [source, other] = await summarizeUsage([
        { ...session, sessionId: uuid, measurements: readUsage(file, uuid) },
        { actor: 'Alex@two', sessionId: 's2', measurements: readUsage(file, 's2') },
    ]);
    assert.equal(source.input.measured, 12);
    assert.deepEqual(other.input, unknown);
});

const cli = fileURLToPath(new URL('./report.mts', import.meta.url));

test('CLI rejects a second binding of the same UUID with different casing', t => {
    const dir = temporaryFolder(t);
    const id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const first = join(dir, id, 'events.jsonl');
    const second = join(dir, id.toUpperCase(), 'events.jsonl');
    mkdirSync(dirname(first));
    writeFileSync(first, event('a', call));
    const result = spawnSync(process.execPath, [cli, 'X', first, 'Y', second], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Duplicate session/);
    assert.equal(result.stdout, '');
});

test('CLI reports counts from an explicit file without printing chat text', t => {
    const file = log(t, [
        JSON.stringify({ type: 'user.message', data: { message: 'private text' } }),
        event('a', { inputTokens: 12345, outputTokens: 'unknown' }),
    ]);
    const result = spawnSync(process.execPath, [cli, session.actor, file], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Alex@one/);
    assert.match(result.stdout, /12345/);
    assert.match(result.stdout, /unknown/);
    assert.doesNotMatch(result.stdout + result.stderr, /private text/);
});

test('a truncated log fails without exposing its contents or presenting a complete sum', t => {
    const file = log(t, [event('a', call), '{"text":"private text']);
    const result = spawnSync(process.execPath, [cli, session.actor, file], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Invalid JSONL/);
    assert.doesNotMatch(result.stderr, /private text/);
    assert.equal(result.stdout, '');
});
