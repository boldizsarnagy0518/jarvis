// REQ_ACTOR_TOKENUSAGE, SPEC_ACTOR_TOKENUSAGE
import { describe, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';
import { summarizeChatUsage, type ActorUsage } from '../../packages/core/src/engine/ahp/tokenUsage';
import { MessagePath } from '../../packages/core/src/engine/ahp/messagePath';
import { registerActorTokenUsage, usageItem } from '../../packages/core/src/engine/actors/actorTokenUsageView';

const model = { model: 'A', inputTokens: 12, outputTokens: 0, cachedTokens: 4 };
const turn = (id: string, rows: unknown = [model]) => ({
    id, state: 'complete',
    usage: { inputTokens: 5, outputTokens: 1, _meta: { turnTokenTotals: rows, directTurnTokenTotals: [model] } },
});

describe('Actor token usage', () => {
    it('counts inclusive per-model totals only once and never accesses message content', () => {
        const t = { ...turn('a', [model, { ...model, model: 'B', outputTokens: 8 }]),
            get message() { throw new Error('read prompt'); },
            get responseParts() { throw new Error('read reply'); } };
        expect(summarizeChatUsage([t, t])).toEqual({
            measured: 1, finished: 1, tokens: { input: 24, output: 8 }, hasOlderTurns: false,
        });
    });

    it('distinguishes measured zero from missing totals and includes cancelled and errored turns', () => {
        const usage = summarizeChatUsage([{ ...turn('a'), state: 'cancelled' }, { ...turn('b', null), state: 'error' }])!;
        expect(usage).toMatchObject({ measured: 1, finished: 2, tokens: { input: 12, output: 0 } });
        expect(usageItem({ actor: 'A', status: 'ok', usage }).description).toBe('Partial · 12 in · 0 out · 1/2 turns');
        expect(summarizeChatUsage([turn('a', [])])?.tokens).toBeUndefined();
        expect(summarizeChatUsage([])?.tokens).toBeUndefined();
    });

    it('rejects invalid counts, conflicts, incomplete rows and duplicate models', () => {
        for (const bad of [NaN, -1, 0.1, '1', Number.MAX_SAFE_INTEGER + 1, undefined]) {
            expect(summarizeChatUsage([turn('a', [{ ...model, inputTokens: bad }])])?.tokens).toBeUndefined();
        }
        for (const rows of [[model, model], [model, null], [{ model: 'a', inputTokens: 42 }]]) {
            expect(summarizeChatUsage([turn('a', rows)])?.tokens).toBeUndefined();
        }
        expect(summarizeChatUsage([turn('a'), turn('a', [{ ...model, inputTokens: 7 }])])?.tokens).toBeUndefined();
        expect(summarizeChatUsage([turn('a'), turn('b', [{ ...model, inputTokens: Number.MAX_SAFE_INTEGER }])])).toBeUndefined();
        expect(summarizeChatUsage([{ state: 'complete' }])).toBeUndefined();
    });

    it('lists once per refresh, keeps worktrees apart and isolates a failing chat', async () => {
        const names = ['Alex@one', 'Alex@two', 'Alex', 'Sam', 'Sam'];
        const path = new MessagePath({
            actors: () => names.map(name => ({ name, address: name, workingFolder: '/' + (name.split('@')[1] ?? 'root') })),
            tools: [],
        }, () => {});
        const request = vi.fn(async (method: string, { channel }: { channel: string }) => {
            if (method === 'listSessions') {
                return { items: names.map(title => ({
                    title, resource: 's/' + title, workingDirectories: ['/' + (title.split('@')[1] ?? 'root')],
                })) };
            }
            if (channel.startsWith('s/')) { return { defaultChat: channel.slice(2) }; }
            if (channel === 'Alex@two') { throw new Error('chat removed'); }
            return { turns: channel === 'Alex' ? [] : [turn('a')], turnsNextCursor: 'older' };
        });
        const dispatch = vi.fn();
        path.attach({
            clientId: 'test', dispatch,
            request: async <T>(method: string, params: unknown) => await request(method, params as { channel: string }) as T,
        });
        const rows = await path.readActorTokenUsage();
        expect(rows.map(r => r.status)).toEqual(['ok', 'unavailable', 'ok', 'ambiguous', 'ambiguous']);
        expect(usageItem(rows[0]).description).toContain('Partial');
        expect(usageItem(rows[2]).description).toBe('No finished turns');
        expect(request.mock.calls.filter(([method]) => method === 'listSessions')).toHaveLength(1);
        expect(dispatch).not.toHaveBeenCalled();
    });

    it('loads on demand, coalesces overlapping refreshes and clears stale data on disconnect', async () => {
        const commands = new Map<string, () => Promise<void>>();
        const register = vi.spyOn(vscode.commands, 'registerCommand').mockImplementation((name, callback) => {
            commands.set(name, callback);
            return new vscode.Disposable(() => commands.delete(name));
        });
        const create = vi.spyOn(vscode.window, 'createTreeView');
        const read = vi.fn<() => Promise<ActorUsage[] | undefined>>()
            .mockResolvedValueOnce([{ actor: 'X', status: 'no-chat' }])
            .mockResolvedValueOnce(undefined)
            .mockRejectedValueOnce(new Error('offline'));
        const registration = registerActorTokenUsage(read);
        try {
            const provider = create.mock.calls[0][1].treeDataProvider;
            const view = create.mock.results[0].value;
            const refresh = commands.get('jarvis.refreshActorTokenUsage')!;
            expect(read).not.toHaveBeenCalled();
            await commands.get('jarvis.showActorTokenUsage')!();
            expect(await provider.getChildren()).toHaveLength(1);
            await Promise.all([refresh(), refresh()]);
            expect(read).toHaveBeenCalledTimes(2);
            expect(await provider.getChildren()).toEqual([]);
            expect(view.message).toMatch(/offline/);
            await refresh();
            expect(view.message).toMatch(/Could not load/);
        } finally {
            registration.dispose();
            create.mockRestore();
            register.mockRestore();
        }
    });
});
