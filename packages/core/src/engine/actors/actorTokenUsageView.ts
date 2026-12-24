// SPEC_ACTOR_TOKENUSAGE, REQ_ACTOR_TOKENUSAGE
import * as vscode from 'vscode';
import type { ActorUsage } from '../ahp/tokenUsage';

export function usageItem(row: ActorUsage): vscode.TreeItem {
    const item = new vscode.TreeItem(row.actor, vscode.TreeItemCollapsibleState.None);
    if (row.status !== 'ok') {
        item.description = row.status === 'no-chat' ? 'No current chat'
            : row.status === 'ambiguous' ? 'No unique address' : 'Chat unavailable';
        return item;
    }

    const { tokens, measured, finished, hasOlderTurns } = row.usage;
    const coverage = `${measured}/${finished} turns`;
    const partial = hasOlderTurns || measured < finished;
    if (tokens) {
        const counts = `${tokens.input.toLocaleString()} in · ${tokens.output.toLocaleString()} out`;
        item.description = `${partial ? 'Partial · ' : ''}${counts} · ${coverage}`;
    } else {
        item.description = finished ? `Unavailable · ${coverage}` : 'No finished turns';
    }
    item.tooltip = [
        row.actor, 'Current default chat',
        ...(tokens ? [`Input tokens: ${tokens.input.toLocaleString()}`, `Output tokens: ${tokens.output.toLocaleString()}`] : []),
        `Usage reported for ${measured} of ${finished} retained finished turns.`,
        ...(hasOlderTurns ? ['Older turns are outside this snapshot.'] : []),
    ].join('\n');
    return item;
}

export function registerActorTokenUsage(read: () => Promise<ActorUsage[] | undefined>): vscode.Disposable {
    const changed = new vscode.EventEmitter<void>();
    let rows: ActorUsage[] = [];
    const view = vscode.window.createTreeView<ActorUsage>('jarvisActorTokenUsage', {
        treeDataProvider: {
            onDidChangeTreeData: changed.event,
            getTreeItem: usageItem,
            getChildren: parent => parent ? [] : rows,
        },
    });

    let refreshing = false;
    async function refresh() {
        if (refreshing) { return; }
        refreshing = true;
        rows = [];
        view.description = undefined;
        view.message = 'Reading current chats…';
        changed.fire();
        try {
            const result = await read();
            rows = result ?? [];
            view.message = !result ? 'Agent Host offline. Connect and refresh.'
                : rows.length ? undefined : 'No Actors found in this workspace.';
            if (rows.length) { view.description = `Updated ${new Date().toLocaleTimeString()}`; }
        } catch {
            view.message = 'Could not load Actor sessions. Check the Agent Host and refresh.';
        } finally {
            refreshing = false;
            changed.fire();
        }
    }

    return vscode.Disposable.from(view, changed,
        vscode.commands.registerCommand('jarvis.showActorTokenUsage', async () => {
            await vscode.commands.executeCommand('setContext', 'jarvis.actorTokenUsage.visible', true);
            await vscode.commands.executeCommand('jarvisActorTokenUsage.focus');
            await refresh();
        }),
        vscode.commands.registerCommand('jarvis.refreshActorTokenUsage', refresh),
    );
}
