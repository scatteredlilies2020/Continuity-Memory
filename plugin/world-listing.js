import path from 'node:path';

// A library listing needs only each memory's name, date, revision and record
// counts. A current-format manifest records the record count of every shard
// part, so the listing reads manifests and directory entries instead of
// decompressing and re-hashing every memory. Opening a memory still validates
// every shard. Anything that is not a complete current-format manifest is
// listed through the full loader, which also reports corruption and performs
// conflict-copy recovery.
const STORAGE_VERSION = 4;
const STORAGE_ENCODING = 'adaptive-gzip-json-v1';
const ARCHIVE = ['chronicle', 'capsules', 'extractions'];
const REQUIRED_BOOKS = ['entities', 'facts', 'events', 'capsules', 'scene', 'sources'];
// The same keys in the same order as counts() in index.js. Serialized
// summaries are compared to recognize one memory across storage backends.
const COUNTED = [
    ['entities', 'entities'], ['facts', 'facts'], ['states', 'states'], ['relationships', 'relationships'],
    ['events', 'events'], ['narrativeCapsules', 'capsules'], ['chronicleNodes', 'chronicle'],
    ['retryableDigest', 'extractions'], ['threads', 'threads'], ['backgrounds', 'backgrounds'], ['corrections', 'corrections'],
];

function partCount(parts) {
    if (!Array.isArray(parts)) return NaN;
    return parts.reduce((total, entry) => total + (Number.isSafeInteger(entry?.count) && entry.count >= 0 ? entry.count : NaN), 0);
}

// Memories without an archive simply have no archive shards.
function archiveCount(stored, category) {
    const parts = stored.shards[`archive-${category}`];
    return parts === undefined ? 0 : partCount(parts);
}

// Returns null whenever the full loader must decide (legacy or unsupported
// storage, incomplete archive, malformed references).
export function currentManifestListing(stored, id) {
    if (!stored || typeof stored !== 'object' || Array.isArray(stored) || stored.id !== id
        || stored.shardedStorage?.version !== STORAGE_VERSION || stored.shardedStorage.encoding !== STORAGE_ENCODING
        || !stored.shards || typeof stored.shards !== 'object' || Array.isArray(stored.shards)
        || REQUIRED_BOOKS.some(book => !Array.isArray(stored.shards[book]))
        || Object.hasOwn(stored.shards, 'beliefs')) return null;
    const counts = {};
    for (const [key, category] of COUNTED) {
        // Compaction moves covered records into immutable archive shards and
        // the loader restores them, so a memory's total is active plus archived.
        counts[key] = partCount(stored.shards[category]) + (ARCHIVE.includes(category) ? archiveCount(stored, category) : 0);
        if (!Number.isSafeInteger(counts[key])) return null;
    }
    if (stored.compaction || ARCHIVE.some(category => Object.hasOwn(stored.shards, `archive-${category}`))) {
        const compaction = stored.compaction;
        for (const category of ARCHIVE) {
            const archived = compaction?.categories?.[category];
            const active = partCount(stored.shards[category]);
            const archive = partCount(stored.shards[`archive-${category}`]);
            // The same three conditions restoreWorldStorage enforces on open.
            if (compaction?.version !== 1 || !Number.isSafeInteger(archived?.original)
                || !Number.isSafeInteger(archived?.active) || !Number.isSafeInteger(archived?.archived)
                || !Number.isSafeInteger(active) || !Number.isSafeInteger(archive)
                || archived.active !== active || archived.archived !== archive
                || archived.original !== active + archive) return null;
        }
    }
    const files = new Set();
    for (const parts of Object.values(stored.shards)) {
        if (!Array.isArray(parts)) return null;
        for (const entry of parts) {
            if (typeof entry?.file !== 'string' || !entry.file || path.basename(entry.file) !== entry.file || !entry.file.endsWith('.json')) return null;
            files.add(entry.file);
        }
    }
    return {
        files,
        sources: stored.shards.sources.map(entry => entry.file),
        // counts.chats is added from the single sources shard, which is read
        // separately because its keys are chat bindings rather than records.
        summary: { id: stored.id, name: stored.name, updatedAt: stored.updatedAt, revision: stored.revision || 0, counts },
    };
}

// Chat bindings are the keys of the sources shard. The full loader returns the
// same number after also verifying the shard's content hash.
export function sourcesChatCount(shard, id) {
    if (!shard || shard.worldId !== id || shard.category !== 'sources'
        || !shard.data || typeof shard.data !== 'object' || Array.isArray(shard.data)) return null;
    return Object.keys(shard.data).length;
}
