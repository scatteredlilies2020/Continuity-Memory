import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { init } from '../plugin/index.js';
import { cleanupStorage, storageUsage } from '../plugin/storage-cleanup.js';
import { waitForStorageMaintenance } from '../plugin/shard-retention.js';
import { embeddingCollectionId } from '../extension/embedding-portability.js';

function mockRouter() {
    const routes = new Map();
    return {
        routes,
        get(route, handler) { routes.set(`GET ${route}`, handler); },
        post(route, handler) { routes.set(`POST ${route}`, handler); },
        put(route, handler) { routes.set(`PUT ${route}`, handler); },
        delete(route, handler) { routes.set(`DELETE ${route}`, handler); },
    };
}

async function call(handler, root, { body = {}, params = {} } = {}) {
    const req = { body, params, query: {}, headers: {}, socket: { localPort: 8000 }, user: { directories: { root } } };
    let status = 200;
    let payload;
    const res = {
        status(value) { status = value; return this; },
        json(value) { payload = value; return this; },
    };
    await handler(req, res);
    return { status, payload };
}

async function fixture(t) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-storage-cleanup-'));
    t.after(async () => {
        await waitForStorageMaintenance({ root: path.join(root, 'continuity-memory') });
        await fs.rm(root, { recursive: true, force: true });
    });
    const router = mockRouter();
    await init(router, { syncExtension: false });
    const place = {
        root,
        worlds: path.join(root, 'continuity-memory', 'worlds'),
        vectors: path.join(root, 'vectors'),
        detached: path.join(root, 'continuity-memory', 'vectors'),
        files: path.join(root, 'user', 'files'),
    };
    const create = async name => (await call(router.routes.get('POST /worlds'), root, { body: { name } })).payload.world;
    const save = async world => (await call(router.routes.get('PUT /worlds/:id'), root, { params: { id: world.id }, body: world })).payload.world;
    const write = async (file, text) => {
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, text);
        return file;
    };
    const nativeIndex = (collection, model, text, source = 'vllm') => write(path.join(place.vectors, source, collection, model, 'index.json'), text);
    const descriptor = (collection, model, hashes = [1]) => write(path.join(place.files, `continuity-embedding-${collection}.json`),
        JSON.stringify({ version: 1, collectionId: collection, provider: { source: 'vllm', model }, hashes }));
    const exists = async target => Boolean(await fs.stat(target).catch(() => null));
    // Byte total of the files and directories that a test expects to vanish.
    const sizes = async (...targets) => {
        let total = 0;
        const walk = async item => {
            const stat = await fs.stat(item);
            if (stat.isDirectory()) for (const name of await fs.readdir(item)) await walk(path.join(item, name));
            else total += stat.size;
        };
        for (const target of targets) await walk(target);
        return total;
    };
    const usage = () => call(router.routes.get('GET /storage-usage'), root);
    const cleanup = (body, options) => call(router.routes.get('POST /storage-cleanup'), root, { body }, options);
    return { root, router, place, create, save, write, nativeIndex, descriptor, exists, sizes, usage, cleanup };
}

test('storage usage describes each memory with its sizes, saved embedding model and leftover embedding data', async t => {
    const h = await fixture(t);
    let kept = await h.create('Kept');
    kept.facts = [{ id: 'fact-1', value: 'One fact.' }];
    kept.sources = { 'character:1:chat:a': {} };
    kept = await h.save(kept);
    const collection = embeddingCollectionId(kept.id);
    await h.nativeIndex(collection, 'model-a', 'x'.repeat(4096));
    await h.nativeIndex(collection, 'model-b', 'y'.repeat(2048), 'openrouter');
    await h.write(path.join(h.place.detached, collection, 'abc.json'), 'z'.repeat(1000));
    await h.descriptor(collection, 'model-a', [1, 2, 2]);
    const gone = embeddingCollectionId('deleted-long-ago');
    await h.nativeIndex(gone, 'model-a', 'x'.repeat(3000));
    await h.write(path.join(h.place.detached, gone, 'abc.json'), 'z'.repeat(500));
    await h.descriptor(gone, 'model-a', []);

    const response = await h.usage();
    assert.equal(response.status, 200);
    assert.deepEqual(response.payload.policy, { shardRetentionDays: 1 });
    assert.equal(response.payload.worlds.length, 1);
    const [world] = response.payload.worlds;
    assert.equal(world.id, kept.id);
    assert.equal(world.name, 'Kept');
    assert.equal(world.counts.facts, 1);
    assert.equal(world.counts.chats, 1);
    assert.equal(world.inUse, false);
    assert.ok(world.memoryBytes > 0);
    assert.deepEqual(world.vectors.native, [
        { source: 'openrouter', model: 'model-b', bytes: 2048, modifiedAt: world.vectors.native[0].modifiedAt },
        { source: 'vllm', model: 'model-a', bytes: 4096, modifiedAt: world.vectors.native[1].modifiedAt },
    ]);
    assert.equal(world.vectors.detachedBytes, 1000);
    assert.deepEqual(world.vectors.descriptor, { version: 1, collectionId: collection, provider: { source: 'vllm', model: 'model-a' }, hashes: [1, 2] });
    assert.deepEqual(response.payload.orphans.map(orphan => [orphan.kind, orphan.collection, orphan.bytes]).sort(), [
        ['descriptor', gone, undefined], ['detached', gone, 500], ['native', gone, undefined],
    ]);
    assert.equal(response.payload.orphans.find(orphan => orphan.kind === 'native').folders[0].bytes, 3000);
});

test('deleting a memory removes its files together with its embedding indexes, old copies and descriptor', async t => {
    const h = await fixture(t);
    const world = await h.create('Unused');
    // The retention sweep owns the ledger file; let it finish before measuring.
    await waitForStorageMaintenance({ root: path.join(h.root, 'continuity-memory') });
    const collection = embeddingCollectionId(world.id);
    await h.nativeIndex(collection, 'model-a', 'x'.repeat(4096));
    await h.nativeIndex(collection, 'model-b', 'y'.repeat(2048), 'openrouter');
    await h.write(path.join(h.place.detached, collection, 'abc.json'), 'z'.repeat(1000));
    await h.descriptor(collection, 'model-a');
    const conflict = await h.write(path.join(h.place.worlds, `${world.id}.sync-conflict-20260101-000000-abc123.json`), '{}');
    const recovery = await h.write(path.join(h.place.worlds, 'recovery-backups', `2026-01-01T00-00-00-000-${world.id}-abcdef.json`), '{}');
    const ledger = path.join(h.place.worlds, '..', 'shard-retention', `${world.id}.json`);
    assert.equal(await h.exists(ledger), true, 'the sweep keeps a ledger for a saved memory');
    const unrelated = await h.write(path.join(h.place.worlds, 'other-world.json'), '{}');
    const manifest = path.join(h.place.worlds, `${world.id}.json`);
    const shards = path.join(h.place.worlds, `${world.id}.shards`);
    const descriptor = path.join(h.place.files, `continuity-embedding-${collection}.json`);
    const native = source => path.join(h.place.vectors, source, collection);
    const detached = path.join(h.place.detached, collection);
    const memoryBytes = await h.sizes(manifest, shards, conflict, recovery, ledger);
    const vectorBytes = await h.sizes(native('vllm'), native('openrouter'), detached, descriptor);

    const response = await h.cleanup({ worlds: [world.id] });
    assert.equal(response.status, 200);
    assert.deepEqual(response.payload.skipped, []);
    assert.deepEqual(response.payload.removed, [{ kind: 'memory', id: world.id, memoryBytes, vectorBytes }]);
    assert.equal(response.payload.bytes, memoryBytes + vectorBytes);
    for (const target of [manifest, shards, conflict, recovery, ledger, native('vllm'), native('openrouter'), detached, descriptor]) {
        assert.equal(await h.exists(target), false, target);
    }
    assert.equal(await h.exists(path.join(h.place.vectors, 'vllm')), true, 'SillyTavern\'s source folders stay');
    assert.equal(await h.exists(path.join(h.place.vectors, 'openrouter')), true);
    assert.equal((await fs.readFile(unrelated, 'utf8')), '{}');
    assert.deepEqual((await call(h.router.routes.get('GET /worlds'), h.root)).payload.worlds.map(item => item.id === world.id), [false]);
    assert.equal((await h.usage()).payload.orphans.length, 0);
    assert.equal((await h.cleanup({ worlds: [world.id] })).payload.removed.length, 0, 'nothing is left to remove');
});

test('cleanup keeps a memory with a running job, an existing memory\'s whole index and its saved model folder', async t => {
    const h = await fixture(t);
    const busy = await h.create('Busy');
    const other = await h.create('Other');
    for (const id of [busy.id, other.id]) {
        await h.nativeIndex(embeddingCollectionId(id), 'model-a', 'x'.repeat(100));
        await h.nativeIndex(embeddingCollectionId(id), 'model-old', 'y'.repeat(200));
    }
    const collection = embeddingCollectionId(other.id);
    await h.descriptor(collection, 'model-a');
    const req = { user: { directories: { root: h.root } }, body: { worlds: [busy.id], vectors: [{ collection }] } };
    const guarded = await cleanupStorage(req, req.body, { runningWorldIds: new Set([busy.id]) });
    assert.deepEqual(guarded.skipped.map(item => [item.kind, item.id || item.collection, item.reason]), [
        ['memory', busy.id, 'A memory job is still running for it.'],
        ['vectors', collection, 'Its memory still exists. Delete the memory, or one embedding model folder.'],
    ]);
    assert.deepEqual(guarded.removed, []);
    assert.equal(await h.exists(path.join(h.place.worlds, `${busy.id}.json`)), true);
    assert.equal(await h.exists(path.join(h.place.vectors, 'vllm', embeddingCollectionId(busy.id), 'model-a')), true);

    const response = await h.cleanup({ vectors: [{ source: 'vllm', collection, model: 'model-a' }, { source: 'vllm', collection, model: 'model-old' }] });
    assert.equal(response.status, 200);
    assert.deepEqual(response.payload.skipped, [{ kind: 'vectors', source: 'vllm', collection, model: 'model-a', reason: 'This is the saved embedding model of its memory.' }]);
    assert.deepEqual(response.payload.removed, [{ kind: 'vectors', source: 'vllm', collection, model: 'model-old', bytes: 200 }]);
    assert.equal(response.payload.bytes, 200);
    assert.equal(await h.exists(path.join(h.place.vectors, 'vllm', collection, 'model-a')), true);
    assert.equal(await h.exists(path.join(h.place.vectors, 'vllm', collection, 'model-old')), false);
    assert.equal(await h.exists(path.join(h.place.worlds, `${other.id}.json`)), true);
});

test('cleanup removes an orphaned embedding collection and an emptied collection folder, nothing beside them', async t => {
    const h = await fixture(t);
    const orphan = embeddingCollectionId('vanished');
    await h.nativeIndex(orphan, 'model-a', 'x'.repeat(100));
    await h.write(path.join(h.place.detached, orphan, 'abc.json'), 'z'.repeat(50));
    await h.descriptor(orphan, 'model-a', []);
    const beside = await h.nativeIndex(embeddingCollectionId('still-here'), 'model-a', 'kept'.repeat(10));
    const orphanBytes = await h.sizes(path.join(h.place.vectors, 'vllm', orphan), path.join(h.place.detached, orphan),
        path.join(h.place.files, `continuity-embedding-${orphan}.json`));
    const response = await h.cleanup({ vectors: [{ collection: orphan }] });
    assert.equal(response.status, 200);
    assert.deepEqual(response.payload.removed, [{ kind: 'vectors', collection: orphan, bytes: orphanBytes }]);
    assert.equal(response.payload.bytes, orphanBytes);
    assert.equal(await h.exists(path.join(h.place.files, `continuity-embedding-${orphan}.json`)), false);
    assert.equal(await fs.readFile(beside, 'utf8'), 'kept'.repeat(10));

    // The last model folder takes its emptied collection folder with it.
    const lone = embeddingCollectionId('also-vanished');
    await h.nativeIndex(lone, 'model-a', 'x'.repeat(50));
    const single = await h.cleanup({ vectors: [{ source: 'vllm', collection: lone, model: 'model-a' }] });
    assert.equal(single.payload.bytes, 50);
    assert.equal(await h.exists(path.join(h.place.vectors, 'vllm', lone)), false);
    assert.equal(await h.exists(path.join(h.place.vectors, 'vllm')), true);
});

test('cleanup rejects malformed, empty and oversized requests before deleting anything', async t => {
    const h = await fixture(t);
    const world = await h.create('Intact');
    const collection = embeddingCollectionId(world.id);
    await h.nativeIndex(collection, 'model-a', 'x'.repeat(100));
    const rejected = [null, 'worlds', [], {}, { worlds: [], vectors: [] }, { worlds: ['../escape'] }, { worlds: ['UPPER CASE'] },
        { vectors: [{ source: 'vllm', collection: 'nope' }] }, { vectors: [{ source: 'vllm' }] }, { vectors: [{ source: '../vllm', collection, model: 'model-a' }] },
        { vectors: [{ source: 'vllm', collection, model: '../model' }] }, { vectors: [{ source: 'vllm', collection, model: 'a/b' }] },
        { vectors: [{ source: 'vllm', collection, model: '' }] }, { worlds: Array.from({ length: 501 }, (_, index) => `world-${index}`) }];
    for (const body of rejected) {
        assert.equal((await h.cleanup(body)).status, 400, JSON.stringify(body).slice(0, 80));
    }
    assert.equal(await h.exists(path.join(h.place.worlds, `${world.id}.json`)), true);
    assert.equal(await h.exists(path.join(h.place.vectors, 'vllm', collection, 'model-a')), true);
});

test('cleanup refuses to delete through a link and leaves the link target untouched', async t => {
    const h = await fixture(t);
    const world = await h.create('Linked');
    const outside = await h.write(path.join(h.root, 'outside', 'precious.json'), 'keep');
    const shards = path.join(h.place.worlds, `${world.id}.shards`);
    try { await fs.symlink(path.dirname(outside), path.join(shards, 'linked')); }
    catch (error) { if (['EPERM', 'EACCES', 'ENOSYS'].includes(error.code)) return; throw error; }
    const response = await h.cleanup({ worlds: [world.id] });
    assert.equal(response.status, 409);
    assert.match(response.payload.error, /refused/);
    assert.equal(await fs.readFile(outside, 'utf8'), 'keep');
});

test('a memory whose manifest is gone but whose files remain can still be cleaned up as a whole', async t => {
    const h = await fixture(t);
    let world = await h.create('Leftover');
    world.facts = [{ id: 'fact-1', value: 'A fact.' }];
    world = await h.save(world);
    await waitForStorageMaintenance({ root: path.join(h.root, 'continuity-memory') });
    const collection = embeddingCollectionId(world.id);
    await h.nativeIndex(collection, 'model-a', 'x'.repeat(100));
    await fs.unlink(path.join(h.place.worlds, `${world.id}.json`));
    // Its embedding data is now reported as leftover; nothing lists the memory itself.
    const usage = await h.usage();
    assert.equal(usage.payload.worlds.some(item => item.id === world.id), false);
    assert.deepEqual(usage.payload.orphans.map(orphan => [orphan.kind, orphan.collection]), [['native', collection]]);
    const leftoverBytes = await h.sizes(path.join(h.place.worlds, `${world.id}.shards`), path.join(h.place.worlds, '..', 'shard-retention', `${world.id}.json`));
    assert.ok(leftoverBytes > 0);
    // Naming the memory removes what is left under its ID, indexes included.
    const response = await h.cleanup({ worlds: [world.id] });
    assert.equal(response.status, 200);
    assert.deepEqual(response.payload.skipped, []);
    assert.deepEqual(response.payload.removed, [{ kind: 'memory', id: world.id, memoryBytes: leftoverBytes, vectorBytes: 100 }]);
    assert.equal(await h.exists(path.join(h.place.vectors, 'vllm', collection)), false);
    assert.equal(await h.exists(path.join(h.place.worlds, `${world.id}.shards`)), false);
    assert.equal((await h.usage()).payload.orphans.length, 0);
    // Nothing is stored under an unknown ID.
    assert.deepEqual((await h.cleanup({ worlds: [world.id] })).payload.skipped, [{ kind: 'memory', id: world.id, reason: 'Not stored.' }]);
});
