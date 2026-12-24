import assert from 'node:assert/strict';
import { test } from 'node:test';
import { retainedUsage } from './ahp.mts';
import { summarizeUsage } from './usage.mts';

const row = { model: 'A', inputTokens: 140, outputTokens: 28, cachedTokens: 100 };
const turn = {
    id: 'one', state: 'complete',
    usage: {
        inputTokens: 30, outputTokens: 5,
        _meta: {
            turnTokenTotals: [row, { ...row, model: 'B', inputTokens: 50, outputTokens: 10, cachedTokens: 0 }],
            directTurnTokenTotals: [row],
        },
    },
};

async function snapshot(turns: unknown[]) {
    const [report] = await summarizeUsage([{
        actor: 'Alex@one', sessionId: 'session', measurements: retainedUsage(turns),
    }]);
    return report;
}

test('uses inclusive totals once across models, ignoring last call, cached and direct counts', async () => {
    const report = await snapshot([turn, turn]);
    assert.deepEqual(report.input, { measured: 190, partial: false });
    assert.deepEqual(report.output, { measured: 38, partial: false });
});

test('plain last-call fields and direct-only metadata cannot establish full usage', async () => {
    const missing = { ...turn, usage: { inputTokens: 7, outputTokens: 3, _meta: { directTurnTokenTotals: [row] } } };
    const report = await snapshot([missing]);
    assert.deepEqual(report.input, { measured: null, partial: false });
    assert.deepEqual(report.output, { measured: null, partial: false });
});

test('terminal turns with unknown totals make the subtotal partial, active turns are excluded', async () => {
    const active = { id: 'live', usage: turn.usage };
    const before = await snapshot([turn, active]);
    assert.deepEqual(before.input, { measured: 190, partial: false });
    const after = await snapshot([turn, { id: 'live', state: 'cancelled' }]);
    assert.deepEqual(after.input, { measured: 190, partial: true });
    const completed = await snapshot([turn, { ...active, state: 'complete' }]);
    assert.deepEqual(completed.input, { measured: 380, partial: false });
    assert.deepEqual(await snapshot([turn]), before);
});

test('a resumed turn replaces the earlier error snapshot, deferred turns keep usage', async () => {
    const previous = await snapshot([{ ...turn, state: 'error' }]);
    assert.equal(previous.output.measured, 38);
    const resumed = await snapshot([{ ...turn, isDeferred: true, usage: { _meta: { turnTokenTotals: [row] } } }]);
    assert.equal(resumed.output.measured, 28);
});

test('unknown or damaged metadata never produces plausible-looking totals', async () => {
    for (const rows of [[], [row, row], [row, null], [{ ...row, cachedTokens: -1 }],
        [{ ...row, outputTokens: '2' }], [row, { ...row, model: 'C', inputTokens: Number.MAX_SAFE_INTEGER }]]) {
        const report = await snapshot([{ ...turn, usage: { _meta: { turnTokenTotals: rows } } }]);
        assert.equal(report.input.measured, null);
        assert.equal(report.output.measured, null);
    }
    assert.throws(() => retainedUsage([{ id: '', state: 'complete' }]), /identity/);
    assert.throws(() => retainedUsage([{ ...turn, state: 'other' }]), /state/);
});

test('a measured zero remains zero without accessing messages or response parts', async () => {
    const zero = { ...row, cachedTokens: 0, inputTokens: 0, outputTokens: 0 };
    const report = await snapshot([{
        ...turn, usage: { _meta: { turnTokenTotals: [zero] } },
        get message() { throw new Error('message read'); },
        get responseParts() { throw new Error('response read'); },
    }]);
    assert.deepEqual(report.input, { measured: 0, partial: false });
    assert.deepEqual(report.output, { measured: 0, partial: false });
});
