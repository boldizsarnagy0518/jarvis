import { describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ThemeIcon } from 'vscode';
import { ResourceStore } from '../../packages/core/src/engine/resources/resourceStore';
import { ResourceTreeProvider, type ResourceTreeNode } from '../../packages/core/src/apps/session/resourceTreeProvider';

describe('SPEC_RES_VIEW: Resources sidebar tree', () => {
    it('renders empty, free, held, holder and ordered waiter nodes', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-res-tree-'));
        try {
            const store = new ResourceStore({
                statePath: path.join(root, '.jarvis', 'resources.yaml'),
                logsDir: path.join(root, '.jarvis', 'resourcelogs'),
                now: () => new Date('2026-12-05T22:00:00.000Z'),
            });
            const provider = new ResourceTreeProvider(store);
            expect(provider.getTreeItem(provider.getChildren()[0]).label).toBe('No resources declared');

            store.create('Admin', 'z-free', 'Free resource');
            store.create('Admin', 'a-held', 'Held resource');
            store.acquire('Developer', 'a-held', 'implementation');
            store.acquire('Quality', 'a-held', 'review');
            store.acquire('Tester', 'a-held', 'validation');

            const roots = provider.getChildren().filter(node => node.kind === 'resource');
            expect(roots.map(node => node.kind === 'resource' && node.name)).toEqual(['a-held', 'z-free']);
            const held = roots[0] as Extract<ResourceTreeNode, { kind: 'resource' }>;
            expect(provider.getTreeItem(held).description).toBe('Developer (2 waiting)');
            expect(provider.getTreeItem(held).contextValue).toBe('jarvisResourceHeld');
            expect((provider.getTreeItem(held).iconPath as ThemeIcon).id).toBe('lock');
            const free = roots[1] as Extract<ResourceTreeNode, { kind: 'resource' }>;
            expect(provider.getTreeItem(free).description).toBe('free');

            const children = provider.getChildren(held);
            expect(children.map(node => provider.getTreeItem(node).label)).toEqual([
                'Holder: Developer', '#1 Quality', '#2 Tester',
            ]);
            expect(children[0].kind).toBe('holder');
            expect(children[1]).toMatchObject({ kind: 'waiter', position: 1 });
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    it('contributes the Resources view and User actions with specified visibility', () => {
        const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../packages/core/package.json'), 'utf8'));
        expect(manifest.activationEvents).toContain('onView:jarvisResources');
        expect(manifest.contributes.views['jarvis-explorer']).toContainEqual({
            id: 'jarvisResources',
            name: 'Resources',
            when: 'config.jarvis.resources.enabled == true',
        });
        expect(manifest.contributes.menus.commandPalette).toEqual(expect.arrayContaining([
            { command: 'jarvis.forceReleaseResource', when: 'false' },
            { command: 'jarvis.removeResourceWaiter', when: 'false' },
        ]));
        expect(manifest.contributes.menus['view/item/context']).toEqual(expect.arrayContaining([
            { command: 'jarvis.forceReleaseResource', when: 'viewItem == jarvisResourceHeld', group: 'inline@1' },
            { command: 'jarvis.removeResourceWaiter', when: 'viewItem == jarvisResourceWaiter', group: 'inline@1' },
        ]));
        const extension = fs.readFileSync(path.resolve(__dirname, '../../packages/core/src/extension.ts'), 'utf8');
        expect(extension).toMatch(/registerCommand\(\s*'jarvis\.forceReleaseResource'/);
        expect(extension).toContain("resourceStore!.forceRelease");
        expect(extension).toMatch(/registerCommand\(\s*'jarvis\.removeResourceWaiter'/);
        expect(extension).toContain("resourceStore!.removeFromQueue");
        expect(extension).toContain("const resourcesEnabled = cfg.get<boolean>('resources.enabled', true)");
        expect(extension).toMatch(/\.\.\.\(resourceStore \? createResourceTools/);
        expect(extension).toContain("key === 'resources' && !resourcesEnabled");
        expect(extension).toContain('resourceStoreCleanup?.removeResourceCatalog');
        expect(extension).toMatch(/const resourceStore = resourcesEnabled \? new ResourceStore/);
        expect(extension).toMatch(/const resourcesView = resourceProvider\s+\? vscode\.window\.createTreeView/);
        expect(extension).toMatch(/const forceReleaseResourceCommand = resourcesEnabled \? vscode\.commands\.registerCommand/);
        expect(extension).toMatch(/const removeResourceWaiterCommand = resourcesEnabled \? vscode\.commands\.registerCommand/);
        expect(extension).toContain('resourceProvider && resourcesPath');
        const staticRules = fs.readFileSync(
            path.resolve(__dirname, '../../packages/core/assets/instructions/jarvis-actor.resources.instructions.md'),
            'utf8',
        );
        expect(staticRules).toContain('applyTo: "**"');
        expect(staticRules).toContain('never poll');
        expect(staticRules).toContain('direct Resource wake-up in the chat');
        expect(staticRules).toContain('jarvis_releaseResource');
        expect(staticRules).toContain('request members one by one and stop as soon as one is acquired');
        expect(staticRules).toContain('if a member returns `queued`, keep trying the remaining unrequested members before going idle');
        expect(staticRules).toContain('Go idle only when none remain and every requested member is `queued`');
        expect(staticRules).toContain('retain one held member and call `jarvis_releaseResource` on every other requested member');
        expect(staticRules).toContain('leftover queues and extra holds');
    });

    it('contributes the Resources setting as default-on between Reminders and Gitignore', () => {
        const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../packages/core/package.json'), 'utf8'));
        const groups = manifest.contributes.configuration.map((group: { title: string }) => group.title);
        expect(groups).toEqual(['Actors', 'Messages', 'Prompt Templates', 'Heartbeat', 'Reminders', 'Resources', 'Gitignore', 'Updates']);
        const resources = manifest.contributes.configuration.find((group: { title: string }) => group.title === 'Resources');
        expect(resources.properties['jarvis.resources.enabled']).toMatchObject({ type: 'boolean', default: true });
    });
});

describe('SPEC_RES_VIEW: potential deadlocks', () => {
    it('marks only resources on a closed wait chain and clears warnings when a waiter leaves', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-cycle-'));
        try {
            const statePath = path.join(root, 'resources.yaml');
            const store = new ResourceStore({ statePath, logsDir: path.join(root, 'logs') });
            const provider = new ResourceTreeProvider(store);
            const items = () => provider.getChildren().map(node => provider.getTreeItem(node));
            const warnings = () => items().filter(item => (item.iconPath as ThemeIcon).id === 'warning');
            for (const [name, actor] of [['one', 'A'], ['two', 'B'], ['three', 'A@lab'], ['extra', 'A']]) {
                store.create('User', name, name + ' description');
                store.acquire(actor, name);
            }
            store.acquire('C', 'extra');
            store.acquire('A', 'two');
            store.acquire('B', 'three');
            store.acquire('D', 'one');
            expect(warnings()).toHaveLength(0);
            store.acquire('A@lab', 'one');
            const snapshot = fs.readFileSync(statePath, 'utf8');
            const marked = warnings();
            expect(marked.map(item => item.label)).toEqual(['one', 'three', 'two']);
            expect(marked[0].contextValue).toBe('jarvisResourceHeld');
            expect(marked[0].description).toContain('A (2 waiting)');
            expect(marked[0].description).toContain('Potential deadlock');
            expect(marked[0].tooltip).toContain('one description');
            expect(marked[0].tooltip).toContain('A@lab → [one] → A → [two] → B → [three] → A@lab');
            expect(fs.readFileSync(statePath, 'utf8')).toBe(snapshot);
            expect(store.removeFromQueue('User', 'one', 'A@lab').status).toBe('dequeued');
            expect(warnings()).toHaveLength(0);
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    it('finds overlapping two-Actor cycles and ignores a tail waiting on a participant', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-cycle-'));
        try {
            const store = new ResourceStore({ statePath: path.join(root, 'resources.yaml'), logsDir: path.join(root, 'logs') });
            const provider = new ResourceTreeProvider(store);
            for (const actor of ['A', 'B', 'C']) {
                store.create('User', actor, actor);
                store.acquire(actor, actor);
            }
            store.acquire('A', 'B');
            store.acquire('B', 'A');
            store.acquire('B', 'C');
            store.acquire('C', 'B');
            const warnings = () => provider.getChildren().map(node => provider.getTreeItem(node))
                .filter(item => (item.iconPath as ThemeIcon).id === 'warning').map(item => item.label);
            expect(warnings()).toEqual(['A', 'B', 'C']);
            store.release('A', 'A');
            expect(warnings()).toEqual(['B', 'C']);
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    it('does not warn while an Actor queued for several resources can still get one from an unblocked holder', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-cycle-'));
        try {
            const store = new ResourceStore({ statePath: path.join(root, 'resources.yaml'), logsDir: path.join(root, 'logs') });
            const provider = new ResourceTreeProvider(store);
            for (const [name, actor] of [['repo', 'A'], ['host-1', 'B'], ['host-2', 'C']]) {
                store.create('User', name, name);
                store.acquire(actor, name);
            }
            const warnings = () => provider.getChildren().map(node => provider.getTreeItem(node))
                .filter(item => (item.iconPath as ThemeIcon).id === 'warning').map(item => item.label);
            // Pool protocol: A queues for every host and goes on with the first one it gets.
            store.acquire('A', 'host-1');
            store.acquire('A', 'host-2');
            store.acquire('B', 'repo');
            expect(warnings()).toEqual([]);
            store.acquire('C', 'repo');
            expect(warnings()).toEqual(['host-1', 'host-2', 'repo']);
            store.removeFromQueue('User', 'repo', 'C');
            expect(warnings()).toEqual([]);
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });
});
