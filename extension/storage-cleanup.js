import { embeddingCollectionId } from './embedding-portability.js?voyage=1';

// Turns the server's read-only storage report into something a person can
// review. The browser knows which memory each chat uses and which embedding
// model is configured, so it decides what counts as unused. Nothing is
// deleted unless the selected items are sent back and confirmed there.

export function formatBytes(bytes) {
    const value = Math.max(0, Number(bytes) || 0);
    if (value < 1024) return `${Math.round(value)} B`;
    if (value < 1048576) return `${(value / 1024).toFixed(value < 10240 ? 1 : 0)} KB`;
    if (value < 1073741824) return `${(value / 1048576).toFixed(value < 10485760 ? 1 : 0)} MB`;
    return `${(value / 1073741824).toFixed(2)} GB`;
}

// Stored records of every kind; chat bindings are not records.
export function recordCount(world) {
    return Object.entries(world?.counts || {}).filter(([key]) => key !== 'chats')
        .reduce((total, [, count]) => total + (Number(count) || 0), 0);
}

// The folder CM reads for a collection. A model saved with the index decides
// (its source, then its model); otherwise the model configured for a folder's
// source; otherwise the newest folder.
export function inUseFolder(folders, descriptor, configured = {}) {
    if (!folders?.length) return null;
    const saved = descriptor?.provider;
    const newest = candidates => [...candidates].sort((left, right) => (right.modifiedAt || 0) - (left.modifiedAt || 0))[0];
    const savedSource = saved && folders.filter(folder => folder.source === saved.source);
    return (saved && folders.find(folder => folder.source === saved.source && folder.model === saved.model))
        || (savedSource?.length && newest(savedSource))
        || folders.find(folder => configured[folder.source] === folder.model)
        || newest(folders);
}

const plural = (count, singular, many = `${singular}s`) => `${count} ${count === 1 ? singular : many}`;

export function planStorageCleanup(usage, { chatWorlds = {}, embeddingModels = {} } = {}) {
    const attachedToChat = new Set(Object.values(chatWorlds || {}).filter(Boolean));
    const memories = [];
    const superseded = [];
    const leftover = new Map();
    let attachedBytes = 0;
    for (const world of usage?.worlds || []) {
        const folders = world.vectors?.native || [];
        const vectorBytes = folders.reduce((total, folder) => total + (folder.bytes || 0), 0) + (world.vectors?.detachedBytes || 0);
        const memoryBytes = world.memoryBytes || 0;
        if (attachedToChat.has(world.id)) attachedBytes += memoryBytes + vectorBytes;
        else {
            const records = recordCount(world);
            const broken = Boolean(world.corrupt || world.unsupported);
            memories.push({
                id: world.id, name: world.name, updatedAt: world.updatedAt, revision: Number(world.revision) || 0, records, broken,
                memoryBytes, vectorBytes, bytes: memoryBytes + vectorBytes, inUse: Boolean(world.inUse),
                // A memory without any stored record holds nothing to keep, whatever
                // its revision. One with records is the user's decision.
                suggested: !broken && !world.inUse && !records,
            });
        }
        const saved = world.vectors?.descriptor?.provider;
        const keep = inUseFolder(folders, world.vectors?.descriptor, embeddingModels);
        // Only a model saved with the index itself makes another folder unreachable. Without one, an older folder is
        // used again if that model is configured later, so it is offered but not selected.
        const pinned = Boolean(saved && keep && keep.source === saved.source && keep.model === saved.model);
        for (const folder of folders) {
            if (folder === keep) continue;
            superseded.push({ source: folder.source, collection: embeddingCollectionId(world.id), worldName: world.name,
                model: folder.model, bytes: folder.bytes || 0, keptModel: keep?.model, suggested: pinned });
        }
    }
    for (const orphan of usage?.orphans || []) {
        const entry = leftover.get(orphan.collection) || { collection: orphan.collection, bytes: 0, models: 0, kinds: [] };
        entry.bytes += (orphan.bytes || 0) + (orphan.folders || []).reduce((total, folder) => total + (folder.bytes || 0), 0);
        entry.models += (orphan.folders || []).length;
        if (!entry.kinds.includes(orphan.kind)) entry.kinds.push(orphan.kind);
        leftover.set(orphan.collection, entry);
    }
    const orphaned = [...leftover.values()].map(entry => ({ ...entry, suggested: true }));
    const total = items => items.reduce((sum, item) => sum + (item.bytes || 0), 0);
    return {
        memories, orphaned, superseded, attachedBytes,
        unattachedBytes: total(memories), orphanedBytes: total(orphaned), supersededBytes: total(superseded),
        retentionDays: usage?.policy?.shardRetentionDays ?? 1,
    };
}

export function planIsEmpty(plan) {
    return !plan?.memories?.length && !plan?.orphaned?.length && !plan?.superseded?.length;
}

export function describePlan(plan) {
    return `${plural(plan.memories.length, 'memory', 'memories')} not attached to a chat (${formatBytes(plan.unattachedBytes)}), `
        + `${plural(plan.orphaned.length, 'group')} of embedding data without a memory (${formatBytes(plan.orphanedBytes)}), `
        + `${plural(plan.superseded.length, 'folder')} from other embedding models (${formatBytes(plan.supersededBytes)}). `
        + `Memories in use by chats take ${formatBytes(plan.attachedBytes)}.`;
}

// A memory takes its embedding indexes with it, so a folder inside a selected
// memory is not requested again.
const withMemory = selection => new Set((selection?.memories || []).map(memory => embeddingCollectionId(memory.id)));

export function cleanupRequest(selection = {}) {
    const owned = withMemory(selection);
    const vectors = [];
    for (const orphan of selection.orphaned || []) if (!owned.has(orphan.collection)) vectors.push({ collection: orphan.collection });
    for (const folder of selection.superseded || []) {
        if (owned.has(folder.collection)) continue;
        vectors.push({ source: folder.source, collection: folder.collection, model: folder.model });
    }
    return { worlds: [...(selection.memories || [])].map(memory => memory.id), vectors };
}

export function selectionBytes(selection = {}) {
    const owned = withMemory(selection);
    return [...(selection.memories || []), ...(selection.orphaned || []), ...(selection.superseded || []).filter(folder => !owned.has(folder.collection))]
        .reduce((total, item) => total + (item.bytes || 0), 0);
}

export function selectionCount(selection = {}) {
    const request = cleanupRequest(selection);
    return request.worlds.length + request.vectors.length;
}

export function describeCleanup(result) {
    const removed = result?.removed || [];
    const memories = removed.filter(item => item.kind === 'memory').length;
    const indexes = removed.length - memories;
    let text = `Deleted ${plural(memories, 'memory', 'memories')} and ${plural(indexes, 'embedding index item')} (${formatBytes(result?.bytes)}).`;
    const reasons = [...new Set((result?.skipped || []).map(item => item.reason).filter(Boolean))];
    if (reasons.length) text += ` Kept ${result.skipped.length}: ${reasons.join(' ')}`;
    return text;
}
