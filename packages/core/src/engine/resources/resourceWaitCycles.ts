// Implementation: SPEC_RES_VIEW
// Requirements: REQ_RES_VIEW
import type { ResourceListEntry } from './resourceStore';

export interface WaitEdge {
    waiter: string;
    resource: string;
    holder: string;
}

/**
 * One closed wait chain per affected resource. An Actor queued for several resources can go on with
 * any of them (resource pools), so it counts as blocked only while all their holders are blocked.
 */
export function resourceWaitCycles(resources: readonly ResourceListEntry[]): Map<string, WaitEdge[]> {
    const waits = new Map<string, WaitEdge[]>();
    for (const { name, holder, queue } of resources) {
        if (!holder) { continue; }
        for (const { actor } of queue) {
            const edges = waits.get(actor) ?? [];
            edges.push({ waiter: actor, resource: name, holder: holder.actor });
            waits.set(actor, edges);
        }
    }
    for (let size = -1; size !== waits.size;) {
        size = waits.size;
        for (const [actor, edges] of waits) {
            if (edges.some(edge => !waits.has(edge.holder))) { waits.delete(actor); }
        }
    }

    const cycles = new Map<string, WaitEdge[]>();
    for (const { name, holder, queue } of resources) {
        if (!holder || !queue.length) { continue; }
        // This resource participates iff its holder can reach one of its own waiters.
        const targets = new Set(queue.map(waiter => waiter.actor));
        const pending = [holder.actor];
        const via = new Map<string, WaitEdge>();
        for (const actor of pending) {
            if (targets.has(actor)) {
                const path: WaitEdge[] = [];
                for (let edge = via.get(actor); edge; edge = via.get(edge.waiter)) {
                    path.push(edge);
                }
                path.push({ waiter: actor, resource: name, holder: holder.actor });
                cycles.set(name, path.reverse());
                break;
            }
            for (const edge of waits.get(actor) ?? []) {
                if (edge.holder === holder.actor || via.has(edge.holder)) { continue; }
                via.set(edge.holder, edge);
                pending.push(edge.holder);
            }
        }
    }
    return cycles;
}
