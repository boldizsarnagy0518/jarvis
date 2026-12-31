// Implementation: DES_RES_STORE
// Requirements: REQ_RES_WAKEUP

import { appendMessage, consumeMessages, readArchive, readQueue } from '../sessions/messageQueue';
import type { ResourceHold, ResourcePromotion } from './resourceStore';

export function createResourceWakeUps(resolveMessagesPath: () => string, changed: () => void) {
    return {
        onPromote: (promotion: ResourcePromotion) => {
            const messagesDir = resolveMessagesPath();
            const alreadyPublished = [...readQueue(messagesDir), ...readArchive(messagesDir)]
                .some(message => message.resourceWakeUpId === promotion.wakeUpId);
            if (alreadyPublished) { return; }
            appendMessage(
                messagesDir,
                promotion.actor,
                'Resource',
                `You were granted resource "${promotion.resource}"${promotion.reason ? ` for "${promotion.reason}"` : ''}. Check jarvis_listResources once. Ignore this message if you are no longer the holder. If you still hold it, release it with jarvis_releaseResource as soon as it is no longer needed. Ask the User if the current request is unclear.`,
                undefined,
                promotion.wakeUpId,
            );
            changed();
        },
        onRevoke: (resource: string, previous: ResourceHold, forced: boolean) => {
            const { actor, publishedWakeUpId, pendingWakeUpId } = previous;
            const wakeUpId = publishedWakeUpId ?? pendingWakeUpId;
            if (!forced && !wakeUpId) { return; }
            const messagesDir = resolveMessagesPath();
            if (!messagesDir) { throw new Error('No message store available'); }
            if (wakeUpId) {
                const matches = (m: { destination: string; resourceWakeUpId?: string }) =>
                    m.destination === actor && m.resourceWakeUpId === wakeUpId;
                const grants = readQueue(messagesDir).filter(matches);
                const unannounced = grants.filter(m => !m.notified && !m.batchId);
                const removed = consumeMessages(messagesDir, unannounced.map(m => m.id), false);
                if (removed.length) { changed(); }
                if (!forced) { return; }

                // A pending marker can survive a successful append. A second copy
                // may already have reached the host or archive before withdrawal.
                const handedOff = grants.length > unannounced.length;
                const possiblyUnseen = unannounced.length > 0 || !!pendingWakeUpId;
                if (!handedOff && possiblyUnseen && !readArchive(messagesDir).some(matches)) { return; }
            }
            // Direct acquisitions have no wake-up. A consumed promotion can also
            // leave no inbox or archive record when message logging is disabled.
            appendMessage(messagesDir, actor, 'Resource',
                `Force Release ended your hold on "${resource}" acquired at ${previous.acquiredAt}. ` +
                'Stop using it under that hold. Check jarvis_listResources once. Keep any newer grant. ' +
                'If you still need the resource and no longer hold it, call jarvis_acquireResource and wait for a grant before resuming.');
            changed();
        },
    };
}
