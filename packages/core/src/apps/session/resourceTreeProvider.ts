// Implementation: SPEC_RES_VIEW
// Requirements: REQ_RES_VIEW

import * as vscode from 'vscode';
import { resourceWaitCycles, type WaitEdge } from '../../engine/resources/resourceWaitCycles';
import { ResourceStore, type ResourceHold, type ResourceWaiter } from '../../engine/resources/resourceStore';

export type ResourceTreeNode =
    | { kind: 'empty'; label: string }
    | { kind: 'resource'; name: string; description: string; holder: ResourceHold | null; queue: ResourceWaiter[]; cycle?: WaitEdge[] }
    | { kind: 'holder'; resource: string; actor: string; reason?: string; acquiredAt: string }
    | { kind: 'waiter'; resource: string; actor: string; reason?: string; queuedAt: string; position: number };

export class ResourceTreeProvider implements vscode.TreeDataProvider<ResourceTreeNode> {
    private readonly changed = new vscode.EventEmitter<ResourceTreeNode | undefined>();
    readonly onDidChangeTreeData = this.changed.event;

    constructor(private readonly store: ResourceStore) {}

    reload(): void {
        this.changed.fire(undefined);
    }

    getChildren(element?: ResourceTreeNode): ResourceTreeNode[] {
        if (!element) {
            const snapshot = this.store.list('User');
            const cycles = resourceWaitCycles(snapshot);
            const resources = snapshot.map(resource => ({
                cycle: cycles.get(resource.name),
                kind: 'resource' as const,
                name: resource.name,
                description: resource.description,
                holder: resource.holder,
                queue: resource.queue.map(waiter => ({
                    actor: waiter.actor,
                    ...(waiter.reason ? { reason: waiter.reason } : {}),
                    queuedAt: waiter.queuedAt,
                })),
            }));
            return resources.length ? resources : [{ kind: 'empty', label: 'No resources declared' }];
        }
        if (element.kind !== 'resource' || !element.holder) { return []; }
        return [
            { kind: 'holder', resource: element.name, ...element.holder },
            ...element.queue.map((waiter, index) => ({
                kind: 'waiter' as const,
                resource: element.name,
                ...waiter,
                position: index + 1,
            })),
        ];
    }

    getTreeItem(element: ResourceTreeNode): vscode.TreeItem {
        if (element.kind === 'empty') {
            return new vscode.TreeItem(element.label, vscode.TreeItemCollapsibleState.None);
        }
        if (element.kind === 'resource') {
            const held = element.holder !== null;
            const state = held ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None;
            const item = new vscode.TreeItem(element.name, state);
            item.description = held
                ? `${element.holder!.actor}${element.queue.length > 0 ? ` (${element.queue.length} waiting)` : ''}`
                : 'free';
            item.tooltip = element.description;
            item.contextValue = held ? 'jarvisResourceHeld' : 'jarvisResourceFree';
            item.iconPath = held
                ? new vscode.ThemeIcon('lock', new vscode.ThemeColor('charts.orange'))
                : new vscode.ThemeIcon('unlock');
            if (element.cycle) {
                const path = element.cycle.map(edge => `[${edge.resource}] → ${edge.holder}`).join(' → ');
                item.description = `Potential deadlock · ${item.description}`;
                item.tooltip = `${element.description}\nPotential deadlock: ${element.cycle[0].waiter} → ${path}`;
                item.iconPath = new vscode.ThemeIcon('warning', new vscode.ThemeColor('list.warningForeground'));
            }
            return item;
        }
        const item = new vscode.TreeItem(
            element.kind === 'holder' ? `Holder: ${element.actor}` : `#${element.position} ${element.actor}`,
            vscode.TreeItemCollapsibleState.None,
        );
        const timestamp = element.kind === 'holder' ? element.acquiredAt : element.queuedAt;
        item.description = [element.reason, timestamp].filter(Boolean).join(' · ');
        item.contextValue = element.kind === 'holder' ? 'jarvisResourceHolder' : 'jarvisResourceWaiter';
        return item;
    }

    dispose(): void {
        this.changed.dispose();
    }
}
