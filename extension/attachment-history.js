import { canSafelySaveChatMetadata } from './chat-metadata-save-guard.js';
import { createPortableSnapshot } from './portable-state.js?v=0.15.0-testing.30';
import { alignWorldToChat } from './message-digest.js?v=0.15.0-testing.30';

export const ATTACHMENT_HISTORY_KEY = 'continuityAttachmentHistory';
const PORTABLE_KEY = 'continuityMemory';
const validId = id => typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,79}$/.test(id);
const identity = context => String(context?.chatId ?? '');
const ownerKind = context => context?.groupId ? 'group' : 'character';
const describe = world => ({
    id: world.id,
    name: String(world.name || world.id),
    revision: Math.max(0, Number(world.revision) || 0),
});

export function readAttachmentHistory(context) {
    const history = context?.chatMetadata?.[ATTACHMENT_HISTORY_KEY];
    if (!history || history.version !== 1 || !identity(context) || history.chatId !== identity(context)
        || history.ownerKind !== ownerKind(context) || !validId(history.activeId)
        || !validId(history.previous?.id) || history.activeId === history.previous.id) return null;
    // A later import may already have selected a different world.
    const portableId = context.chatMetadata[PORTABLE_KEY]?.world?.id;
    return portableId && portableId !== history.activeId ? null : history;
}

export function attachmentSelection(history, boundId) {
    return history && (!boundId || boundId === history.activeId || boundId === history.previous.id)
        ? history.activeId : '';
}

export async function loadPreviousAttachment(history, getWorld) {
    let world;
    try {
        ({ world } = await getWorld(history.previous.id));
    } catch (error) {
        if (![404, 503].includes(Number(error.status))) throw error;
    }
    if (!world || world.id !== history.previous.id
        || (Number(world.revision) || 0) < (Number(history.previous.revision) || 0)) {
        throw new Error('Previous memory is not available yet. Wait for the Continuity memory files to finish syncing, then try Restore again.');
    }
    return world;
}

export function verifyAttachmentRestore(world, messages, chatKey) {
    let alignment = alignWorldToChat(world, messages, chatKey);
    const original = world?.continuation?.attachedChatKey;
    // Before the first destination extraction there are no fingerprints to
    // remap. Only this exact retained world, selected by the chat's saved
    // history, may treat a different device's character index as an alias.
    const characterChat = key => /^character:\d+:chat:(.+)$/u.exec(key || '')?.[1];
    if (!alignment.ok && !Object.keys(world?.sources || {}).length
        && characterChat(original) && characterChat(original) === characterChat(chatKey)) {
        const remapped = structuredClone(world);
        remapped.continuation.attachedChatKey = chatKey;
        if (remapped.storySoFar?.[original] && !remapped.storySoFar[chatKey]) {
            remapped.storySoFar[chatKey] = remapped.storySoFar[original];
            delete remapped.storySoFar[original];
        }
        alignment = alignWorldToChat(remapped, messages, chatKey);
        if (alignment.ok) alignment.changed = true;
    }
    if (!alignment.ok) throw new Error(`Cannot restore the previous attachment: ${alignment.message}`);
    return alignment;
}

export function assertAttachmentMetadataWritable(context, current) {
    if (!canSafelySaveChatMetadata(context, current) || !current.chatMetadata || typeof current.saveMetadata !== 'function') {
        throw new Error('Continuity cannot safely save the attachment link. Wait for the chat to load and make sure it has a saved message.');
    }
}

export async function saveAttachmentSwitch(context, getCurrent, active, previous, embed, readSavedMetadata) {
    const current = getCurrent();
    assertAttachmentMetadataWritable(context, current);
    if (!validId(active?.id) || !validId(previous?.id) || active.id === previous.id) {
        throw new Error('Continuity could not verify both stored memories for this attachment switch.');
    }
    const metadata = current.chatMetadata;
    const history = { version: 1, chatId: identity(current), ownerKind: ownerKind(current), activeId: active.id, previous: describe(previous) };
    const oldHistory = metadata[ATTACHMENT_HISTORY_KEY];
    const oldPortable = metadata[PORTABLE_KEY];
    const portable = embed ? createPortableSnapshot(active) : undefined;
    const set = (key, value) => { if (value === undefined) delete metadata[key]; else metadata[key] = value; };
    set(ATTACHMENT_HISTORY_KEY, history);
    set(PORTABLE_KEY, portable);
    try {
        await current.saveMetadata();
        if (readSavedMetadata) {
            const saved = await readSavedMetadata(current);
            if (JSON.stringify(saved?.[ATTACHMENT_HISTORY_KEY]) !== JSON.stringify(history)
                || saved?.[PORTABLE_KEY]?.world?.id !== portable?.world.id) {
                throw new Error('SillyTavern did not confirm the saved attachment link. The current memory was not switched.');
            }
        }
    } catch (error) {
        if (metadata[ATTACHMENT_HISTORY_KEY] === history) {
            set(ATTACHMENT_HISTORY_KEY, oldHistory);
            if (metadata[PORTABLE_KEY] === portable) set(PORTABLE_KEY, oldPortable);
        }
        throw error;
    }
    return history;
}
