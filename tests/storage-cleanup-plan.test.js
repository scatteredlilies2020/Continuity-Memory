import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanupRequest, describeCleanup, describePlan, formatBytes, inUseFolder, planIsEmpty, planStorageCleanup,
    recordCount, selectionBytes, selectionCount } from '../extension/storage-cleanup.js';
import { bindStorageCleanupControls, classificationOptions } from '../extension/storage-cleanup-ui.js';

const folder = (source, model, bytes, modifiedAt) => ({ source, model, bytes, modifiedAt });
const none = { native: [], detachedBytes: 0, descriptor: null };

function usage() {
    return {
        policy: { shardRetentionDays: 1 },
        worlds: [
            { id: 'pinned', name: 'Pinned', updatedAt: '2026-12-07T00:00:00Z', revision: 9, counts: { facts: 4, chats: 1 }, memoryBytes: 100, inUse: false,
                vectors: { native: [folder('vllm', 'model-a', 1000, 2), folder('vllm', 'model-old', 500, 1)], detachedBytes: 100,
                    descriptor: { provider: { source: 'vllm', model: 'model-a' }, hashes: [1] } } },
            { id: 'unpinned', name: 'Unpinned', updatedAt: '2026-12-06T00:00:00Z', revision: 3, counts: { facts: 1, chats: 1 }, memoryBytes: 50, inUse: false,
                vectors: { native: [folder('vllm', 'model-a', 1000, 2), folder('vllm', 'model-older', 800, 1)], detachedBytes: 0, descriptor: null } },
            { id: 'empty-import', name: 'Lily imported', updatedAt: '2026-09-22T00:13:00Z', revision: 1, counts: { chats: 0 }, memoryBytes: 300, inUse: false, vectors: none },
            { id: 'old-story', name: 'Toska', updatedAt: '2026-08-20T12:39:00Z', revision: 515, counts: { facts: 300, chats: 2 }, memoryBytes: 900, inUse: false, vectors: none },
            { id: 'busy', name: 'Busy', updatedAt: '2026-12-08T00:00:00Z', revision: 0, counts: {}, memoryBytes: 10, inUse: true, vectors: none },
            { id: 'broken', name: 'broken.json', corrupt: true, error: 'Stored memory is incomplete or corrupt', memoryBytes: 20, inUse: false, vectors: none },
        ],
        orphans: [
            { kind: 'native', collection: 'continuity_gone', worldId: 'gone', folders: [folder('vllm', 'model-a', 2000, 1)] },
            { kind: 'detached', collection: 'continuity_gone', worldId: 'gone', bytes: 300 },
            { kind: 'descriptor', collection: 'continuity_gone', worldId: 'gone' },
            { kind: 'detached', collection: 'continuity_only-copy', worldId: 'only-copy', bytes: 50 },
        ],
    };
}
const options = { chatWorlds: { 'character:1:chat:a': 'pinned', 'group:2:chat:b': 'unpinned' }, embeddingModels: { vllm: 'model-a', openrouter: undefined } };
const byId = (items, key) => Object.fromEntries(items.map(item => [item[key], item]));

test('sizes are shown in the unit that keeps them readable', () => {
    assert.equal(formatBytes(0), '0 B');
    assert.equal(formatBytes(512), '512 B');
    assert.equal(formatBytes(4096), '4.0 KB');
    assert.equal(formatBytes(51200), '50 KB');
    assert.equal(formatBytes(5 * 1048576), '5.0 MB');
    assert.equal(formatBytes(64 * 1048576 + 300000), '64 MB');
    assert.equal(formatBytes(1.5 * 1073741824), '1.50 GB');
    assert.equal(formatBytes(null), '0 B');
});

test('record totals leave out chat bindings', () => {
    assert.equal(recordCount({ counts: { facts: 4, events: 2, chats: 3 } }), 6);
    assert.equal(recordCount({}), 0);
    assert.equal(recordCount(undefined), 0);
});

test('the embedding folder in use is the saved model, else the configured one, else the newest', () => {
    const folders = [folder('vllm', 'older', 1, 10), folder('vllm', 'newer', 1, 20), folder('openrouter', 'other', 1, 30)];
    assert.equal(inUseFolder(folders, { provider: { source: 'vllm', model: 'older' } }, {}).model, 'older');
    assert.equal(inUseFolder(folders, { provider: { source: 'openrouter', model: 'other' } }, {}).source, 'openrouter');
    assert.equal(inUseFolder(folders, null, { vllm: 'newer' }).model, 'newer');
    assert.equal(inUseFolder(folders, { provider: { source: 'vllm', model: 'not-synced' } }, {}).model, 'newer');
    assert.equal(inUseFolder([], null, {}), null);
});

test('the plan separates unattached memories, leftover embedding data and folders of other models', () => {
    const plan = planStorageCleanup(usage(), options);
    const memories = byId(plan.memories, 'id');
    assert.deepEqual(Object.keys(memories), ['empty-import', 'old-story', 'busy', 'broken']);
    assert.deepEqual(memories['empty-import'], { id: 'empty-import', name: 'Lily imported', updatedAt: '2026-09-22T00:13:00Z', revision: 1, records: 0,
        broken: false, memoryBytes: 300, vectorBytes: 0, bytes: 300, inUse: false, suggested: true });
    assert.equal(memories['old-story'].suggested, false, 'a memory with records is the user\'s decision');
    assert.equal(memories['old-story'].records, 300);
    assert.equal(memories.busy.suggested, false, 'a memory job is still running');
    assert.equal(memories.broken.suggested, false, 'a damaged memory may still be recoverable');
    assert.equal(memories.broken.broken, true);

    assert.deepEqual(plan.superseded, [
        { source: 'vllm', collection: 'continuity_pinned', worldName: 'Pinned', model: 'model-old', bytes: 500, keptModel: 'model-a', suggested: true },
        { source: 'vllm', collection: 'continuity_unpinned', worldName: 'Unpinned', model: 'model-older', bytes: 800, keptModel: 'model-a', suggested: false },
    ]);
    assert.deepEqual(plan.orphaned, [
        { collection: 'continuity_gone', bytes: 2300, models: 1, kinds: ['native', 'detached', 'descriptor'], suggested: true },
        { collection: 'continuity_only-copy', bytes: 50, models: 0, kinds: ['detached'], suggested: true },
    ]);
    assert.equal(plan.attachedBytes, 3550);
    assert.equal(plan.unattachedBytes, 1230);
    assert.equal(plan.orphanedBytes, 2350);
    assert.equal(plan.supersededBytes, 1300);
    assert.equal(plan.retentionDays, 1);
    assert.equal(planIsEmpty(plan), false);
    assert.equal(planIsEmpty(planStorageCleanup({ worlds: [], orphans: [] }, options)), true);
    assert.equal(planIsEmpty(planStorageCleanup(undefined, options)), true);
});

test('only memories that no chat uses are offered, whichever chat key points at them', () => {
    const plan = planStorageCleanup(usage(), { chatWorlds: { a: 'pinned', b: 'pinned', c: 'old-story', d: 'empty-import', e: 'unpinned' }, embeddingModels: {} });
    assert.deepEqual(plan.memories.map(memory => memory.id), ['busy', 'broken']);
    assert.equal(plan.attachedBytes, 100 + 1600 + 900 + 300 + 50 + 1800);
});

test('a request names each selected item once and leaves out folders inside a selected memory', () => {
    const plan = planStorageCleanup(usage(), options);
    const selection = {
        memories: [plan.memories[1], plan.memories[0]],
        orphaned: [plan.orphaned[0]],
        superseded: [plan.superseded[0], plan.superseded[1]],
    };
    assert.deepEqual(cleanupRequest(selection), { worlds: ['old-story', 'empty-import'], vectors: [
        { collection: 'continuity_gone' },
        { source: 'vllm', collection: 'continuity_pinned', model: 'model-old' },
        { source: 'vllm', collection: 'continuity_unpinned', model: 'model-older' },
    ] });
    assert.equal(selectionBytes(selection), 900 + 300 + 2300 + 500 + 800);
    assert.equal(selectionCount(selection), 5);
    // The pinned memory takes both of its folders with it.
    const whole = { memories: [plan.memories[0]], superseded: plan.superseded };
    assert.deepEqual(cleanupRequest(whole), { worlds: ['empty-import'], vectors: plan.superseded.map(({ source, collection, model }) => ({ source, collection, model })) });
    assert.deepEqual(cleanupRequest({}), { worlds: [], vectors: [] });
    assert.equal(selectionBytes({}), 0);
    const withMemory = { memories: [{ id: 'pinned', bytes: 1700 }], superseded: [plan.superseded[0]] };
    assert.equal(selectionBytes(withMemory), 1700, 'a folder is not counted twice');
    assert.equal(selectionCount(withMemory), 1);
});

test('plan and result summaries name what will happen in plain words', () => {
    const plan = planStorageCleanup(usage(), options);
    assert.equal(describePlan(plan), '4 memories not attached to a chat (1.2 KB), 2 groups of embedding data without a memory (2.3 KB), '
        + '2 folders from other embedding models (1.3 KB). Memories in use by chats take 3.5 KB.');
    assert.equal(describeCleanup({ bytes: 5000, removed: [{ kind: 'memory' }, { kind: 'vectors' }, { kind: 'vectors' }], skipped: [] }),
        'Deleted 1 memory and 2 embedding index items (4.9 KB).');
    assert.equal(describeCleanup({ bytes: 500, removed: [{ kind: 'vectors' }], skipped: [{ reason: 'A memory job is still running for it.' }, { reason: 'A memory job is still running for it.' }] }),
        'Deleted 0 memories and 1 embedding index item (500 B). Kept 2: A memory job is still running for it.');
});

test('chat bindings and configured embedding models are read from the settings', () => {
    assert.deepEqual(classificationOptions({ chatWorlds: { a: 'b' }, embeddingProxyModel: 'm', embeddingOpenRouterModel: 'o', embeddingVoyageModel: 'v' }),
        { chatWorlds: { a: 'b' }, embeddingModels: { vllm: 'm', openrouter: 'o', voyage: 'v' } });
    assert.deepEqual(classificationOptions(undefined), {
        chatWorlds: {}, embeddingModels: { vllm: undefined, openrouter: undefined, voyage: undefined },
    });
});

async function settle() { await new Promise(resolve => setImmediate(resolve)); await new Promise(resolve => setImmediate(resolve)); }

function controlFixture({ api, settings = { chatWorlds: { ...options.chatWorlds }, deletedWorldIds: ['earlier'] }, review } = {}) {
    const button = Object.assign(new EventTarget(), { disabled: false });
    const status = { textContent: '' };
    const calls = { usage: 0, cleanup: [], saved: 0, refreshed: 0, reviews: [] };
    const handlers = {};
    const api_ = api || {
        getStorageUsage: async () => { calls.usage++; return usage(); },
        cleanupStorage: async request => { calls.cleanup.push(request); return { removed: request.worlds.map(id => ({ kind: 'memory', id })), skipped: [], bytes: 42 }; },
    };
    bindStorageCleanupControls({ api: api_, button, status, getSettings: () => settings, saveSettings: () => { calls.saved++; },
        refreshWorlds: async () => { calls.refreshed++; },
        review: review || (async (received, tools) => { calls.reviews.push(received); handlers.tools = tools; }) });
    return { button, status, calls, settings, click: () => button.dispatchEvent(new Event('click')), handlers };
}

test('reviewing storage scans, classifies with the chat bindings and deletes only the confirmed selection', async () => {
    const h = controlFixture();
    h.click();
    await settle();
    assert.equal(h.button.disabled, false);
    assert.equal(h.calls.usage, 1);
    assert.equal(h.status.textContent.startsWith('4 memories not attached to a chat'), true);
    assert.equal(h.calls.reviews.length, 1);
    assert.equal(h.calls.cleanup.length, 0, 'opening the review deletes nothing');

    const selection = { memories: h.calls.reviews[0].memories, orphaned: h.calls.reviews[0].orphaned };
    const result = await h.handlers.tools.remove(selection);
    assert.deepEqual(h.calls.cleanup, [cleanupRequest(selection)]);
    assert.equal(result.bytes, 42);
    assert.equal(h.calls.saved, 1);
    assert.equal(h.calls.refreshed, 1);
    // Keys are ids from the fixture; the remembered list is bounded and unique.
    assert.deepEqual(h.settings.deletedWorldIds.slice(-4), ['empty-import', 'old-story', 'busy', 'broken']);
});

test('deleting inside the review reports it, releases the button and lets a chat bound in the meantime let go', async () => {
    // A dialog that was opened before another tab attached "old-story" to a chat can still send that memory.
    const settings = { chatWorlds: { ...options.chatWorlds, 'character:9:chat:late': 'old-story' }, deletedWorldIds: [] };
    assert.equal(planStorageCleanup(usage(), classificationOptions(settings)).memories.some(memory => memory.id === 'old-story'), false);
    const h = controlFixture({ settings, review: async (plan, tools) => {
        await tools.remove({ memories: [{ id: 'old-story' }] });
    } });
    h.click();
    await settle();
    assert.equal(h.calls.cleanup.length, 1);
    assert.equal(h.status.textContent, 'Selected items were deleted. Open the review again to rescan.');
    assert.equal('character:9:chat:late' in h.settings.chatWorlds, false, 'the chat that was bound to the deleted memory lets go');
    assert.equal(h.settings.chatWorlds['character:1:chat:a'], 'pinned', 'other bindings stay');
    assert.deepEqual(h.settings.deletedWorldIds, ['old-story']);
    assert.equal(h.calls.refreshed, 1);
    assert.equal(h.button.disabled, false);
});

test('a selection without memories changes no remembered deletion and a repeated click is ignored while scanning', async () => {
    const h = controlFixture();
    h.click(); h.click();
    await settle();
    assert.equal(h.calls.usage, 1);
    const before = [...h.settings.deletedWorldIds];
    await h.handlers.tools.remove({ orphaned: h.calls.reviews[0].orphaned });
    assert.equal(h.calls.saved, 0);
    assert.deepEqual(h.settings.deletedWorldIds, before);
    assert.equal(h.calls.refreshed, 1);
});

test('nothing to review, a missing server plugin and a failed scan are reported without opening a dialog', async () => {
    const idle = controlFixture({ plan: null, api: { getStorageUsage: async () => ({ worlds: [{ id: 'used', name: 'Used', counts: { facts: 1 }, memoryBytes: 5, vectors: none }], orphans: [] }),
        cleanupStorage: async () => { throw new Error('must not be called'); } },
        settings: { chatWorlds: { a: 'used' } } });
    idle.click();
    await settle();
    assert.equal(idle.calls.reviews.length, 0);
    assert.match(idle.status.textContent, /^Nothing unused/);
    assert.equal(idle.button.disabled, false);

    for (const [error, expected] of [[Object.assign(new Error('Not found'), { status: 404 }), /Restart SillyTavern/], [new Error('Failed to fetch'), /^Failed to fetch$/]]) {
        const failed = controlFixture({ api: { getStorageUsage: async () => { throw error; }, cleanupStorage: async () => { throw new Error('must not be called'); } } });
        failed.click();
        await new Promise(resolve => setImmediate(resolve));
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(failed.calls.reviews.length, 0);
        assert.match(failed.status.textContent, expected);
        assert.equal(failed.button.disabled, false);
    }
});
