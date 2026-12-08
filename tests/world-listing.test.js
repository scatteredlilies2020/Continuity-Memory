import assert from 'node:assert/strict';
import test from 'node:test';
import { currentManifestListing, sourcesChatCount } from '../plugin/world-listing.js';

const parts = (count, file = 'facts-packed-0000-0123456789abcdef.json') => [{ file, hash: file, count }];

function manifest(id = 'world', overrides = {}) {
    return {
        schemaVersion: 12, storageVersion: 4,
        shardedStorage: { version: 4, chunkSize: 128, encoding: 'adaptive-gzip-json-v1' },
        id, name: 'Harbor', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T03:04:05.000Z', revision: 7,
        shards: {
            entities: parts(3, 'entities-packed-0000-0000000000000001.json'),
            facts: parts(120, 'facts-packed-0000-0000000000000002.json').concat(parts(40, 'facts-packed-0001-0000000000000003.json')),
            states: [], events: parts(5, 'events-packed-0000-0000000000000004.json'),
            relationships: [], capsules: [], chronicle: [], extractions: [], threads: [], backgrounds: [], corrections: [],
            arcs: [], eras: [], scene: [], sources: parts(1, 'sources-packed-0000-0000000000000005.json'),
            continuation: [], storySoFar: [],
        },
        ...overrides,
    };
}

test('listing summary comes from the manifest with the full loader\'s counts and key order', () => {
    const listing = currentManifestListing(manifest(), 'world');
    assert.deepEqual(listing.summary, {
        id: 'world', name: 'Harbor', updatedAt: '2026-01-02T03:04:05.000Z', revision: 7,
        counts: {
            entities: 3, facts: 160, states: 0, relationships: 0, events: 5, narrativeCapsules: 0,
            chronicleNodes: 0, retryableDigest: 0, threads: 0, backgrounds: 0, corrections: 0,
        },
    });
    assert.equal('chats' in listing.summary.counts, false, 'chat bindings are read from the sources shard');
    assert.deepEqual([...listing.sources], ['sources-packed-0000-0000000000000005.json']);
    assert.equal(listing.files.size, 5, 'every referenced shard file, once');
    assert.equal(currentManifestListing({ ...manifest(), revision: undefined }, 'world').summary.revision, 0);
});

test('listing summary counts archived records together with the active ones', () => {
    const shards = {
        ...manifest().shards,
        capsules: parts(2, 'capsules-packed-0000-0000000000000011.json'),
        'archive-capsules': parts(8, 'archive-capsules-packed-0000-0000000000000012.json'),
        chronicle: parts(1, 'chronicle-packed-0000-0000000000000013.json'),
        'archive-chronicle': parts(10, 'archive-chronicle-packed-0000-0000000000000014.json'),
        extractions: parts(4, 'extractions-packed-0000-0000000000000015.json'),
        'archive-extractions': parts(6, 'archive-extractions-packed-0000-0000000000000016.json'),
    };
    const compaction = { version: 1, categories: { capsules: { original: 10, active: 2, archived: 8 },
        chronicle: { original: 11, active: 1, archived: 10 }, extractions: { original: 10, active: 4, archived: 6 } } };
    const counts = currentManifestListing({ ...manifest(), shards, compaction }, 'world').summary.counts;
    assert.equal(counts.narrativeCapsules, 10);
    assert.equal(counts.chronicleNodes, 11);
    assert.equal(counts.retryableDigest, 10);
    // restoreWorldStorage refuses each of these on open, so the listing defers too.
    for (const broken of [{ ...compaction, version: 2 }, { ...compaction, categories: { ...compaction.categories, capsules: { original: 9, active: 2, archived: 8 } } },
        { ...compaction, categories: { ...compaction.categories, chronicle: { original: 11, active: 2, archived: 10 } } }]) {
        assert.equal(currentManifestListing({ ...manifest(), shards, compaction: broken }, 'world'), null);
    }
    assert.equal(currentManifestListing({ ...manifest(), shards }, 'world'), null, 'archive shards without a compaction record');
});

test('listing defers to the full loader for anything that is not a complete current manifest', () => {
    const stored = manifest();
    const deferred = [
        null, [], 'world',
        { ...stored, id: 'other' },
        { ...stored, revision: 3, shardedStorage: { ...stored.shardedStorage, version: 3 } },
        { ...stored, shardedStorage: { ...stored.shardedStorage, version: 2 } },
        { ...stored, shardedStorage: { ...stored.shardedStorage, encoding: 'future-encoding' } },
        { ...stored, shards: null }, { ...stored, shards: [] },
        { ...stored, shards: { ...stored.shards, sources: undefined } },
        { ...stored, shards: { ...stored.shards, events: {} } },
        { ...stored, shards: { ...stored.shards, beliefs: [] }, legacy: true },
        { ...stored, shards: { ...stored.shards, facts: [{ file: 'facts-packed-0000-0123456789abcdef.json', hash: 'x' }] } },
        { ...stored, shards: { ...stored.shards, facts: [{ file: 'facts-packed-0000-0123456789abcdef.json', hash: 'x', count: -1 }] } },
        { ...stored, shards: { ...stored.shards, facts: [{ file: 'facts-packed-0000-0123456789abcdef.json', hash: 'x', count: 1.5 }] } },
        { ...stored, shards: { ...stored.shards, facts: [{ file: '../facts.json', hash: 'x', count: 1 }] } },
        { ...stored, shards: { ...stored.shards, facts: [{ file: 'facts.txt', hash: 'x', count: 1 }] } },
        { ...stored, shards: { ...stored.shards, facts: [{ hash: 'x', count: 1 }] } },
        { ...stored, shards: { ...stored.shards, arcs: 'none' } },
        { ...stored, shards: { ...stored.shards, 'archive-capsules': {} } },
        { ...stored, shards: { ...stored.shards, 'archive-capsules': null } },
    ];
    for (const value of deferred) assert.equal(currentManifestListing(value, 'world'), null);
});

test('sources chat count accepts only this memory\'s sources shard', () => {
    const shard = { worldId: 'world', category: 'sources', data: { 'character:1:chat:a': {}, 'group:2:chat:b': {} } };
    assert.equal(sourcesChatCount(shard, 'world'), 2);
    assert.equal(sourcesChatCount({ ...shard, data: {} }, 'world'), 0);
    for (const value of [null, {}, { ...shard, worldId: 'other' }, { ...shard, category: 'facts' }, { ...shard, data: null },
        { ...shard, data: [] }, { ...shard, data: 'chat' }]) assert.equal(sourcesChatCount(value, 'world'), null);
});
