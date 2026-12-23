import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { init, syncBundledExtension } from '../plugin/index.js';
import { pruneWorldShards, waitForStorageMaintenance, withShardWorldLock } from '../plugin/shard-retention.js';
import { readStorageJson } from '../plugin/storage-json.js';
import { waitForStorageMigration } from '../plugin/storage-migration.js';
import { applyManualMemoryEdit } from '../extension/memory-edit.js';
import { replayStoredDigests } from '../extension/memory-model.js';
import { DETACHED_DIGEST_PROMPT } from '../extension/digest-request.js';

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

test('storage policy routes persist per-user settings and reject unsafe values', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'continuity-storage-policy-'));
    t.after(async () => {
        await waitForStorageMaintenance({ root: path.join(root, 'continuity-memory') });
        await fs.rm(root, { recursive: true, force: true });
    });
    const router = mockRouter();
    await init(router, { syncExtension: false });
    const get = () => call(router.routes.get('GET /storage-policy'), root);
    assert.equal((await get()).payload.policy.shardRetentionDays, 1);
    for (const days of [0, 1, 7, 14, 3650]) {
        const saved = await call(router.routes.get('PUT /storage-policy'), root, { body: { shardRetentionDays: days } });
        assert.equal(saved.status, 200);
        assert.equal((await get()).payload.policy.shardRetentionDays, days);
    }
    for (const value of [-1, 1.5, '7', undefined]) {
        assert.equal((await call(router.routes.get('PUT /storage-policy'), root, { body: { shardRetentionDays: value } })).status, 400);
    }
    assert.equal((await get()).payload.policy.shardRetentionDays, 3650);
});

async function call(handler, root, { body = {}, params = {}, query = {}, headers = {}, socket = { localPort: 8000 } } = {}) {
    const req = { body, params, query, headers, socket, user: { directories: { root } } };
    let status = 200;
    let payload;
    const res = {
        status(value) { status = value; return this; },
        json(value) { payload = value; return this; },
    };
    await handler(req, res);
    return { status, payload };
}

test('the plugin records undo history for Digest commits and ordinary saves', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-replay-journal-'));
    t.after(async () => {
        await waitForStorageMaintenance({ root: path.join(root, 'continuity-memory') });
        await fs.rm(root, { recursive: true, force: true });
    });
    const router = mockRouter();
    await init(router, { syncExtension: false });
    const { payload: { world: created } } = await call(router.routes.get('POST /worlds'), root, { body: { name: 'Journal' } });
    const params = { id: created.id }, chatKey = 'character:0:chat:test';
    const read = async () => (await call(router.routes.get('GET /worlds/:id'), root, { params })).payload.world;
    const write = body => call(router.routes.get('PUT /worlds/:id'), root, { params, body: JSON.parse(JSON.stringify(body)) });
    for (let part = 0; part < 4; part++) {
        const response = await call(router.routes.get('POST /worlds/:id/digest-commits'), root, { params, body: {
            commitId: `6d865e3d-6e24-4c69-b615-381fa36a6d1${part}`,
            result: { chronicleEntry: `Alice made tea ${part}.`, sceneCapsule: { title: `Tea ${part}`, beats: [`Alice made tea ${part}.`] },
                facts: [{ subject: 'Alice', predicate: 'prefers', value: `Tea ${part}`, category: 'habit', importance: 3 }] },
            meta: { chatKey, from: part, to: part, messageFingerprints: [{ index: part, fingerprint: `print ${part}` }] },
        } });
        assert.equal(response.status, 200);
    }
    let world = await read();
    assert.equal(world.replayJournal.length, 4);
    // An ordinary save arrives without the history; the stored one is extended.
    const { replayJournal, ...edited } = applyManualMemoryEdit(world, { category: 'facts', id: world.facts[0].id }, { importance: 5 }, { chatKey, to: 3 }).world;
    assert.equal((await write(edited)).status, 200);
    world = await read();
    assert.equal(world.replayJournal.length, 5);
    // A repair supplies its own shortened history, which is stored as it is.
    const repaired = structuredClone(world);
    const digests = repaired.extractions.filter(item => item.to < 2);
    assert.equal(replayStoredDigests(repaired, chatKey, digests).rewound, true);
    assert.equal((await write(repaired)).status, 200);
    world = await read();
    assert.equal(world.extractions.length, 2);
    assert.equal(world.facts[0].importance, 5);
    assert.deepEqual(world.replayJournal, JSON.parse(JSON.stringify(repaired.replayJournal)));
    // Losing the history files costs the history, never the memory.
    const shards = path.join(root, 'continuity-memory', 'worlds', `${created.id}.shards`);
    for (const name of await fs.readdir(shards)) if (name.startsWith('replayJournal-')) await fs.unlink(path.join(shards, name));
    const opened = await read();
    assert.deepEqual({ ...opened, replayJournal: 0 }, { ...world, replayJournal: 0 });
    assert.deepEqual(opened.replayJournal, []);
    assert.ok((await call(router.routes.get('GET /worlds'), root)).payload.worlds.every(item => !item.corrupt));
    opened.facts[0].importance = 2;
    assert.equal((await write(opened)).status, 200);
    world = await read();
    assert.equal(world.replayJournal.length, 1);
    // Erasing everything erases the history as well.
    assert.equal((await write({ id: world.id, name: world.name, revision: world.revision })).status, 200);
    world = await read();
    assert.equal(world.facts.length, 0);
    assert.deepEqual(world.replayJournal, []);
});

test('Digest delta commits survive duplicate submissions and serialize with ordinary revision-checked writes', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-digest-delta-'));
    t.after(async () => {
        await waitForStorageMaintenance({ root: path.join(root, 'continuity-memory') });
        await fs.rm(root, { recursive: true, force: true });
    });
    const router = mockRouter();
    await init(router, { syncExtension: false });
    const { payload: { world } } = await call(router.routes.get('POST /worlds'), root, { body: { name: 'Digest delta' } });
    const params = { id: world.id };
    const commit = body => call(router.routes.get('POST /worlds/:id/digest-commits'), root, { params, body: structuredClone(body) });
    const body = {
        commitId: '6d865e3d-6e24-4c69-b615-381fa36a6d1e',
        result: { chronicleEntry: 'Alice made tea.', sceneCapsule: { title: 'Tea', beats: ['Alice made tea.'] } },
        meta: { chatKey: 'character:0:chat:test', from: 0, to: 0, messageFingerprints: [{ index: 0, fingerprint: 'first' }] },
    };
    assert.equal((await commit({ ...body, meta: { ...body.meta, from: -1 } })).status, 400);
    const responses = await Promise.all([commit(body), commit(body)]);
    for (const response of responses) {
        assert.equal(response.status, 200, response.payload?.error);
        assert.equal(response.payload.world.revision, world.revision + 1);
        assert.equal(response.payload.world.extractions.length, 1);
        assert.equal(response.payload.world.sources[body.meta.chatKey].processedMessages[0].fingerprint, 'first');
    }
    const stale = await call(router.routes.get('PUT /worlds/:id'), root, { params, body: world });
    assert.equal(stale.status, 409);
    const stored = await call(router.routes.get('GET /worlds/:id'), root, { params });
    assert.equal(stored.payload.world.extractions[0].digestCommitId, body.commitId);
});

// A fixed number of polls is a race on a slow or busy machine: saving Digest and
// Chronicle shards legitimately takes longer there. Wait on time instead.
async function settledJob(router, root, jobId, { timeoutMs = 20000 } = {}) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        const job = (await call(router.routes.get('GET /extraction-jobs/:id'), root, { params: { id: jobId } })).payload.job;
        if (job.status === 'complete' || job.status === 'error' || Date.now() >= deadline) return job;
        await new Promise(resolve => setTimeout(resolve, 5));
    }
}

// Reproduce real pre-update disk formats, not just a changed version number.
async function legacyDiskWorld(root, id, version) {
    const worlds = path.join(root, 'continuity-memory', 'worlds');
    const filename = path.join(worlds, `${id}.json`);
    const directory = path.join(worlds, `${id}.shards`);
    const manifest = await readStorageJson(filename);
    manifest.storageVersion = manifest.shardedStorage.version = version;
    delete manifest.shardedStorage.encoding;
    const originals = [];
    for (const entries of Object.values(manifest.shards)) {
        for (const entry of entries) {
            const shard = await readStorageJson(path.join(directory, entry.file));
            shard.storageVersion = 2;
            entry.file = entry.file.replace('-packed-', '-');
            const file = path.join(directory, entry.file);
            const text = JSON.stringify(shard, null, 2);
            await fs.writeFile(file, text);
            originals.push({ file, text });
        }
    }
    const text = JSON.stringify(manifest, null, 2);
    await fs.writeFile(filename, text);
    return { worlds, filename, directory, manifest, originals, text };
}

for (const version of [2, 3]) {
    test(`opening v${version} storage auto-packs exactly once without losing history or changing revisions`, async t => {
        const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-open-conversion-'));
        const dirs = { root: path.join(root, 'continuity-memory'), worlds: path.join(root, 'continuity-memory', 'worlds') };
        t.after(async () => { await waitForStorageMaintenance(dirs); await fs.rm(root, { recursive: true, force: true }); });
        const router = mockRouter(); await init(router, { syncExtension: false });
        let world = (await call(router.routes.get('POST /worlds'), root, { body: { name: 'Automatic conversion' } })).payload.world;
        if (version === 3) world = (await import('./helpers/compaction-world.js')).summarizedWorld(world);
        world.facts = Array.from({ length: 260 }, (_, i) => ({ id: `fact-${i}`, value: `Exact original 中文 🌸 record ${i}. `.repeat(30) }));
        world = (await call(router.routes.get('PUT /worlds/:id'), root, { params: { id: world.id }, body: world })).payload.world;
        const disk = await legacyDiskWorld(root, world.id, version);
        // Remove new-format references from the canonical file. Their orphaned
        // physical files deliberately remain, as after a partially finished update.
        const get = () => call(router.routes.get('GET /worlds/:id'), root, { params: { id: world.id } });
        const results = await Promise.all([get(), get(), get()]);
        for (const result of results) {
            assert.equal(result.status, 200);
            for (const key of ['facts', 'capsules', 'chronicle', 'extractions', 'sources', 'corrections']) {
                assert.deepEqual(result.payload.world[key], world[key]);
            }
            for (const key of ['id', 'createdAt', 'updatedAt', 'revision']) assert.equal(result.payload.world[key], world[key]);
        }
        const manifest = await readStorageJson(disk.filename);
        assert.equal(manifest.shardedStorage.version, 4);
        const firstShard = path.join(disk.directory, manifest.shards.facts[0].file);
        assert.equal(JSON.parse(await fs.readFile(firstShard, 'utf8')).continuityStorage, 'continuity-gzip-json-v1');
        assert.ok((await fs.stat(firstShard)).size < Buffer.byteLength(disk.originals.find(item => item.file.includes('facts-')).text) / 4);
        for (const { file, text } of disk.originals) assert.equal(await fs.readFile(file, 'utf8'), text);
        const timestamps = await Promise.all([disk.filename, firstShard].map(file => fs.stat(file).then(stat => stat.mtimeMs)));
        await get();
        assert.deepEqual(await Promise.all([disk.filename, firstShard].map(file => fs.stat(file).then(stat => stat.mtimeMs))), timestamps);
        assert.equal((await fs.readdir(disk.directory)).some(file => file.endsWith('.tmp')), false);
        // Normal edits use the new authority, never a retained old shard.
        const edited = results[0].payload.world;
        edited.facts[0].value = 'Newest update after conversion';
        assert.equal((await call(router.routes.get('PUT /worlds/:id'), root, { params: { id: world.id }, body: edited })).status, 200);
        assert.equal((await get()).payload.world.facts[0].value, edited.facts[0].value);
        assert.equal((await call(router.routes.get('PUT /worlds/:id'), root, { params: { id: world.id }, body: world })).status, 409);
        // New packed shard names participate in the existing safe grace-period
        // collector; a legacy conflict manifest still protects its exact sources.
        await fs.writeFile(path.join(disk.worlds, `${world.id}.sync-conflict-old-device.json`), disk.text);
        await waitForStorageMaintenance(dirs);
        await pruneWorldShards(dirs, world.id, { nowMs: Date.now() + 2 * 86400000 });
        await pruneWorldShards(dirs, world.id, { nowMs: Date.now() + 4 * 86400000 });
        for (const { file } of disk.originals) await fs.stat(file);
        assert.equal((await get()).payload.world.facts[0].value, edited.facts[0].value);
    });
}

test('opening a monolithic world converts without a generation or semantic revision', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-inline-conversion-'));
    const worlds = path.join(root, 'continuity-memory', 'worlds');
    t.after(async () => { await waitForStorageMaintenance({ root: path.dirname(worlds) }); await fs.rm(root, { recursive: true, force: true }); });
    const router = mockRouter(); await init(router, { syncExtension: false });
    const world = (await call(router.routes.get('POST /worlds'), root, { body: { name: 'Inline legacy' } })).payload.world;
    world.facts = [{ id: 'original', value: 'Do not regenerate me.' }];
    const filename = path.join(worlds, `${world.id}.json`);
    await fs.writeFile(filename, JSON.stringify(world, null, 2));
    const opened = await call(router.routes.get('GET /worlds/:id'), root, { params: { id: world.id } });
    assert.equal(opened.status, 200);
    assert.deepEqual(opened.payload.world.facts, world.facts);
    assert.equal(opened.payload.world.revision, world.revision);
    assert.equal((await readStorageJson(filename)).shardedStorage.version, 4);
});

test('open migration re-reads under the writer lock instead of publishing a stale snapshot', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-conversion-lock-'));
    const dirs = { root: path.join(root, 'continuity-memory'), worlds: path.join(root, 'continuity-memory', 'worlds') };
    t.after(async () => { await waitForStorageMaintenance(dirs); await fs.rm(root, { recursive: true, force: true }); });
    const router = mockRouter(); await init(router, { syncExtension: false });
    const world = (await call(router.routes.get('POST /worlds'), root, { body: { name: 'Lock test' } })).payload.world;
    const disk = await legacyDiskWorld(root, world.id, 2);
    let release, entered;
    const ready = new Promise(resolve => { entered = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    const writer = withShardWorldLock(dirs, world.id, async () => {
        entered();
        await gate;
        disk.manifest.revision = 42;
        disk.manifest.name = 'Newer concurrent save';
        await fs.writeFile(disk.filename, JSON.stringify(disk.manifest));
    });
    await ready;
    const opening = call(router.routes.get('GET /worlds/:id'), root, { params: { id: world.id } });
    release(); await writer;
    const opened = await opening;
    assert.equal(opened.status, 200);
    assert.equal(opened.payload.world.revision, 42);
    assert.equal((await readStorageJson(disk.filename)).name, 'Newer concurrent save');
});

test('failed or interrupted open conversion preserves the legacy authority and retries safely', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-conversion-failure-'));
    const dirs = { root: path.join(root, 'continuity-memory'), worlds: path.join(root, 'continuity-memory', 'worlds') };
    t.after(async () => { await waitForStorageMaintenance(dirs); await fs.rm(root, { recursive: true, force: true }); });
    const router = mockRouter(); await init(router, { syncExtension: false });
    let world = (await call(router.routes.get('POST /worlds'), root, { body: { name: 'Keep original' } })).payload.world;
    world.facts = [{ id: 'intact', value: 'Preserve this source' }];
    world = (await call(router.routes.get('PUT /worlds/:id'), root, { params: { id: world.id }, body: world })).payload.world;
    const disk = await legacyDiskWorld(root, world.id, 2);
    await waitForStorageMaintenance(dirs);
    const get = () => call(router.routes.get('GET /worlds/:id'), root, { params: { id: world.id } });
    const shard = disk.originals[0];
    await fs.writeFile(shard.file, '{broken');
    assert.equal((await get()).status, 503);
    assert.equal(await fs.readFile(disk.filename, 'utf8'), disk.text);
    await fs.writeFile(shard.file, shard.text);

    // Simulate a disk/publish failure only inside this disposable fixture.
    const rename = fs.rename;
    let blocked = false;
    fs.rename = async (from, to) => {
        if (to === disk.filename) { blocked = true; throw Object.assign(new Error('Simulated manifest publish failure'), { code: 'EACCES' }); }
        return rename(from, to);
    };
    try { assert.equal((await get()).status, 500); } finally { fs.rename = rename; }
    assert.equal(blocked, true);
    assert.equal(await fs.readFile(disk.filename, 'utf8'), disk.text);
    for (const { file, text } of disk.originals) assert.equal(await fs.readFile(file, 'utf8'), text);
    for (const directory of [disk.directory, disk.worlds]) assert.equal((await fs.readdir(directory)).some(file => file.endsWith('.tmp')), false);
    assert.equal((await get()).status, 200);
    assert.equal((await readStorageJson(disk.filename)).shardedStorage.version, 4);
});

test('external sync during conversion cannot replace a newer manifest with stale memory', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-conversion-sync-'));
    const dirs = { root: path.join(root, 'continuity-memory'), worlds: path.join(root, 'continuity-memory', 'worlds') };
    t.after(async () => { await waitForStorageMaintenance(dirs); await fs.rm(root, { recursive: true, force: true }); });
    const router = mockRouter(); await init(router, { syncExtension: false });
    const world = (await call(router.routes.get('POST /worlds'), root, { body: { name: 'Sync test' } })).payload.world;
    const disk = await legacyDiskWorld(root, world.id, 2);
    await waitForStorageMaintenance(dirs);
    const newest = JSON.stringify({ ...disk.manifest, revision: 99, name: 'Synced newer world' });
    const writeFile = fs.writeFile;
    let synced = false;
    fs.writeFile = async (file, ...args) => {
        const result = await writeFile(file, ...args);
        if (String(file).startsWith(`${disk.filename}.`) && String(file).endsWith('.tmp')) {
            synced = true;
            await writeFile(disk.filename, newest);
        }
        return result;
    };
    const get = () => call(router.routes.get('GET /worlds/:id'), root, { params: { id: world.id } });
    let failed;
    try { failed = await get(); } finally { fs.writeFile = writeFile; }
    assert.equal(synced, true);
    assert.equal(failed.status, 409);
    assert.equal(await fs.readFile(disk.filename, 'utf8'), newest);
    const retry = await get();
    assert.equal(retry.status, 200);
    assert.equal(retry.payload.world.revision, 99);
    assert.equal(retry.payload.world.name, 'Synced newer world');
});

test('manual entry edits survive server storage and stale saves cannot overwrite them', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'continuity-manual-edit-'));
    t.after(async () => {
        await waitForStorageMaintenance({ root: path.join(root, 'continuity-memory') });
        await fs.rm(root, { recursive: true, force: true });
    });
    const router = mockRouter();
    await init(router, { syncExtension: false });
    const created = await call(router.routes.get('POST /worlds'), root, { body: { name: 'Manual edit' } });
    let world = created.payload.world;
    world.capsules = [{ id: 'digest-edit', title: 'Arrival', opening: 'Alice arrives.', beats: [], closing: '', chatKey: 'chat', from: 0, to: 7 }];
    world.facts = [{ id: 'fact-edit', subject: 'Alice', predicate: 'snack', value: 'bread', sources: [{ chatKey: 'chat', from: 0, to: 7 }] }];
    const put = value => call(router.routes.get('PUT /worlds/:id'), root, { params: { id: world.id }, body: value });
    world = (await put(world)).payload.world;
    const edited = applyManualMemoryEdit(world, { category: 'facts', id: 'fact-edit' }, { value: 'cake' }, { chatKey: 'chat', to: 7 });
    assert.equal((await put(edited.world)).status, 200);
    const reloaded = (await call(router.routes.get('GET /worlds/:id'), root, { params: { id: world.id } })).payload.world;
    assert.equal(reloaded.facts[0].id, 'fact-edit');
    assert.equal(reloaded.facts[0].value, 'cake');
    assert.deepEqual(reloaded.facts[0].sources[0], world.facts[0].sources[0]);
    assert.equal(reloaded.corrections[0].operations[0].afterRecord.id, 'fact-edit');
    assert.equal((await put(world)).status, 409);
});

test('unsupported server storage requires an update instead of recovering an older conflict copy', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'continuity-format-'));
    t.after(async () => {
        await waitForStorageMaintenance({ root: path.join(root, 'continuity-memory') });
        await fs.rm(root, { recursive: true, force: true });
    });
    const router = mockRouter();
    await init(router, { syncExtension: false });
    const created = await call(router.routes.get('POST /worlds'), root, { body: { name: 'Newer format' } });
    const world = created.payload.world;
    const directory = path.join(root, 'continuity-memory', 'worlds');
    const filename = path.join(directory, `${world.id}.json`);
    const supported = await fs.readFile(filename, 'utf8');
    const conflictName = path.join(directory, `${world.id}.sync-conflict-20260910-000000-TEST.json`);
    await fs.writeFile(conflictName, supported);
    const manifest = JSON.parse(supported);
    manifest.shardedStorage.version = 999;
    const newer = JSON.stringify(manifest);
    await fs.writeFile(filename, newer);
    const filesBefore = await fs.readdir(directory);

    const listed = await call(router.routes.get('GET /worlds'), root);
    assert.equal(listed.status, 200);
    assert.equal(listed.payload.worlds[0].unsupported, true);
    assert.equal(listed.payload.worlds[0].corrupt, false, 'newer storage must not trigger portable corruption recovery');

    for (const route of ['GET /worlds/:id', 'PUT /worlds/:id', 'POST /recover-world', 'POST /migrate-world']) {
        const result = await call(router.routes.get(route), root, { params: { id: world.id }, body: world });
        assert.equal(result.status, 422);
        assert.match(result.payload.error, /Update Continuity Memory/);
        assert.match(result.payload.error, /do not erase or rescan/);
        assert.equal(await fs.readFile(filename, 'utf8'), newer, 'a readable older copy must not replace unsupported newer storage');
        assert.equal(await fs.readFile(conflictName, 'utf8'), supported);
    }
    assert.deepEqual(await fs.readdir(directory), filesBefore);
});

test('invalid current-format server manifests still recover from validated conflict copies', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'continuity-corrupt-manifest-'));
    t.after(async () => {
        await waitForStorageMaintenance({ root: path.join(root, 'continuity-memory') });
        await fs.rm(root, { recursive: true, force: true });
    });
    const router = mockRouter();
    await init(router, { syncExtension: false });
    const created = await call(router.routes.get('POST /worlds'), root, { body: { name: 'Recoverable manifest' } });
    const world = created.payload.world;
    world.facts = [{ id: 'retained-fact', value: 'Still recoverable' }];
    const saved = await call(router.routes.get('PUT /worlds/:id'), root, { params: { id: world.id }, body: world });
    assert.equal(saved.status, 200);
    const directory = path.join(root, 'continuity-memory', 'worlds');
    const filename = path.join(directory, `${world.id}.json`);
    const supported = JSON.parse(await fs.readFile(filename, 'utf8'));
    await fs.writeFile(path.join(directory, `${world.id}.sync-conflict-20260910-000000-TEST.json`), JSON.stringify(supported));

    for (const shards of [null, [], 'invalid']) {
        await fs.writeFile(filename, JSON.stringify({ ...supported, shards }));
        const loaded = await call(router.routes.get('GET /worlds/:id'), root, { params: { id: world.id } });
        assert.equal(loaded.status, 200);
        assert.deepEqual(loaded.payload.world.facts, saved.payload.world.facts);
        assert.deepEqual(JSON.parse(await fs.readFile(filename, 'utf8')), supported);
    }
});

test('server plugin creates, saves, and explicitly deletes worlds', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'continuity-test-'));
    t.after(async () => {
        await waitForStorageMaintenance({ root: path.join(root, 'continuity-memory') });
        await fs.rm(root, { recursive: true, force: true });
    });
    const router = mockRouter();
    await init(router, { syncExtension: false });

    const created = await call(router.routes.get('POST /worlds'), root, { body: { name: 'Sandbox' } });
    assert.equal(created.status, 201);
    assert.equal(created.payload.world.revision, 0);
    const storedManifest = JSON.parse(await fs.readFile(path.join(root, 'continuity-memory', 'worlds', `${created.payload.world.id}.json`), 'utf8'));
    assert.equal(storedManifest.shardedStorage.version, 4);

    const world = created.payload.world;
    world.facts.push({ id: 'fact-1', subject: 'Yui', predicate: 'likes', value: 'cake' });
    world.beliefs = [{ id: 'belief-1', holder: 'Mio', subject: 'Yui', predicate: 'motive', value: 'wants cake', truthStatus: 'unknown' }];
    world.arcs.push({ id: 'arc-1', title: 'First arc', capsuleIds: ['capsule-1'] });
    world.eras.push({ id: 'era-1', title: 'First era', arcIds: ['arc-1'] });
    world.extractions.push({ id: 'extraction-1', chatKey: 'chat', from: 0, to: 4, result: {} });
    world.continuation = { originWorldId: 'origin-world', attachedChatKey: 'chat:new-arc' };
    const saved = await call(router.routes.get('PUT /worlds/:id'), root, { params: { id: world.id }, body: world });
    assert.equal(saved.status, 200);
    assert.equal(saved.payload.world.revision, 1);
    assert.equal(saved.payload.counts.facts, 2);
    assert.equal(saved.payload.counts.beliefs, undefined);
    assert.equal(saved.payload.world.facts.some(item => item.id === 'belief-1' && item.category === 'character belief'), true);
    assert.equal(saved.payload.counts.chronicleNodes, 0);
    assert.equal(saved.payload.counts.retryableDigest, 1);
    assert.equal(saved.payload.world.arcs[0].title, 'First arc');
    assert.equal(saved.payload.world.eras[0].title, 'First era');
    assert.equal(saved.payload.world.continuation.originWorldId, 'origin-world');

    const loaded = await call(router.routes.get('GET /worlds/:id'), root, { params: { id: world.id } });
    assert.equal(loaded.payload.world.shardedStorage, undefined);
    assert.equal(loaded.payload.world.facts[0].id, 'fact-1');
    assert.equal(loaded.payload.world.beliefs, undefined);
    assert.equal(loaded.payload.world.facts.some(item => item.id === 'belief-1'), true);
    assert.equal(loaded.payload.world.continuation.attachedChatKey, 'chat:new-arc');

    const conflict = await call(router.routes.get('PUT /worlds/:id'), root, { params: { id: world.id }, body: world });
    assert.equal(conflict.status, 409);

    const removed = await call(router.routes.get('DELETE /worlds/:id'), root, { params: { id: world.id } });
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.payload, { ok: true, deleted: world.id });
    assert.equal(router.routes.has('POST /worlds/:id/backup'), false);
    assert.equal(router.routes.has('GET /backups'), false);
});

test('server storage retains immutable shards and heals a broken Syncthing manifest from a validated conflict copy', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'continuity-syncthing-test-'));
    t.after(async () => {
        await waitForStorageMigration({ root: path.join(root, 'continuity-memory') });
        await waitForStorageMaintenance({ root: path.join(root, 'continuity-memory') });
        await fs.rm(root, { recursive: true, force: true });
    });
    const router = mockRouter();
    await init(router, { syncExtension: false });

    const created = await call(router.routes.get('POST /worlds'), root, { body: { name: 'Synced world' } });
    const id = created.payload.world.id;
    const worlds = path.join(root, 'continuity-memory', 'worlds');
    const manifestFile = path.join(worlds, `${id}.json`);
    const shardDirectory = path.join(worlds, `${id}.shards`);

    created.payload.world.facts = [{ id: 'old-fact', value: 'recoverable' }];
    const firstSave = await call(router.routes.get('PUT /worlds/:id'), root, { params: { id }, body: created.payload.world });
    const recoverableManifest = JSON.parse(await fs.readFile(manifestFile, 'utf8'));
    const recoverableShard = recoverableManifest.shards.facts[0].file;

    firstSave.payload.world.facts = [{ id: 'new-fact', value: 'newer' }];
    await call(router.routes.get('PUT /worlds/:id'), root, { params: { id }, body: firstSave.payload.world });
    assert.equal(await fs.stat(path.join(shardDirectory, recoverableShard)).then(() => true), true);

    const conflictFile = path.join(worlds, `${id}.sync-conflict-20260901-220315-TEST.json`);
    await fs.writeFile(conflictFile, JSON.stringify(recoverableManifest));
    const broken = JSON.parse(await fs.readFile(manifestFile, 'utf8'));
    broken.shards.facts[0].file = 'facts-0000-missing.json';
    await fs.writeFile(manifestFile, JSON.stringify(broken));

    const recovered = await call(router.routes.get('GET /worlds/:id'), root, { params: { id } });
    assert.equal(recovered.status, 200);
    assert.equal(recovered.payload.world.facts[0].id, 'old-fact');
    assert.deepEqual(JSON.parse(await fs.readFile(manifestFile, 'utf8')), recoverableManifest);

    const listed = await call(router.routes.get('GET /worlds'), root);
    assert.equal(listed.payload.worlds.length, 1);
    assert.equal(listed.payload.worlds[0].id, id);
    assert.equal(listed.payload.worlds[0].corrupt, undefined);
    const health = await call(router.routes.get('GET /health'), root);
    assert.equal(health.payload.worlds, 1);

    await call(router.routes.get('DELETE /worlds/:id'), root, { params: { id } });
    const afterDelete = await call(router.routes.get('GET /worlds/:id'), root, { params: { id } });
    assert.equal(afterDelete.status, 404);
    await assert.rejects(fs.stat(conflictFile), error => error.code === 'ENOENT');
});

test('server recovery restores an incomplete world from a portable snapshot after backing up its manifest', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'continuity-portable-recovery-test-'));
    t.after(async () => {
        await waitForStorageMaintenance({ root: path.join(root, 'continuity-memory') });
        await fs.rm(root, { recursive: true, force: true });
    });
    const router = mockRouter();
    await init(router, { syncExtension: false });

    const created = await call(router.routes.get('POST /worlds'), root, { body: { name: 'Portable recovery' } });
    created.payload.world.facts = [{ id: 'portable-fact', value: 'preserved' }];
    created.payload.world.capsules = [{
        id: 'portable-capsule', chatKey: 'chat', from: 0, to: 1,
        title: 'Portable scene', chronicleText: 'The recovered scene remains intact.',
        createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z',
    }];
    const saved = await call(router.routes.get('PUT /worlds/:id'), root, {
        params: { id: created.payload.world.id },
        body: created.payload.world,
    });
    const id = saved.payload.world.id;
    const worlds = path.join(root, 'continuity-memory', 'worlds');
    const manifestFile = path.join(worlds, `${id}.json`);
    const broken = JSON.parse(await fs.readFile(manifestFile, 'utf8'));
    broken.shards.facts[0].file = 'facts-0000-never-synced.json';
    await fs.writeFile(manifestFile, JSON.stringify(broken));

    const unavailable = await call(router.routes.get('GET /worlds/:id'), root, { params: { id } });
    assert.equal(unavailable.status, 503);
    assert.match(unavailable.payload.error, /incomplete or corrupt/i);

    const restored = await call(router.routes.get('POST /recover-world'), root, { body: { world: saved.payload.world } });
    assert.equal(restored.status, 201);
    assert.equal(restored.payload.recovered, true);
    assert.equal(restored.payload.verified, true);
    assert.equal(restored.payload.world.revision, saved.payload.world.revision);
    assert.equal(restored.payload.world.facts[0].id, 'portable-fact');
    assert.equal(restored.payload.world.chronicle.length, 1);
    assert.equal(restored.payload.world.storySoFar.chat.updatedAt, saved.payload.world.storySoFar.chat.updatedAt);
    assert.ok(restored.payload.backup);
    await fs.stat(path.join(worlds, 'recovery-backups', restored.payload.backup));
});

test('server load replaces obsolete Story snapshots with a source-linked Chronicle frontier', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'continuity-story-migration-'));
    t.after(async () => {
        await waitForStorageMaintenance({ root: path.join(root, 'continuity-memory') });
        await fs.rm(root, { recursive: true, force: true });
    });
    const router = mockRouter();
    await init(router, { syncExtension: false });
    const created = await call(router.routes.get('POST /worlds'), root, { body: { name: 'Story migration' } });
    const world = created.payload.world;
    world.storySoFar.chat = { text: 'Obsolete Story', sourceMode: 'digest', sourcePolicyVersion: 2 };
    world.capsules.push({ id: 'digest', chatKey: 'chat', from: 0, to: 1, opening: 'Alice arrives.' });
    world.arcs.push({ id: 'legacy-arc', capsuleIds: ['digest'] });
    world.eras.push({ id: 'legacy-era', arcIds: ['legacy-arc'] });
    const saved = await call(router.routes.get('PUT /worlds/:id'), root, { params: { id: world.id }, body: world });
    assert.equal(saved.payload.world.storySoFar.chat.sourceMode, 'chronicle');
    const loaded = await call(router.routes.get('GET /worlds/:id'), root, { params: { id: world.id } });
    assert.equal(loaded.payload.world.storySoFar.chat.sourceMode, 'chronicle');
    assert.deepEqual(loaded.payload.world.storySoFar.chat.nodeIds, ['chronicle_digest']);
    assert.equal(loaded.payload.world.capsules.length, 1);
    assert.equal(loaded.payload.world.arcs.length, 1);
    assert.equal(loaded.payload.world.eras.length, 1);
    const files = await fs.readdir(path.join(root, 'continuity-memory', 'worlds', `${world.id}.shards`));
    assert.equal(files.some(file => file.startsWith('storySoFar-')), true);
    assert.equal(files.some(file => file.startsWith('chronicle-')), true);
});

test('server plugin migrates a monolithic world on its next save', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'continuity-plugin-migration-'));
    t.after(async () => {
        await waitForStorageMaintenance({ root: path.join(root, 'continuity-memory') });
        await fs.rm(root, { recursive: true, force: true });
    });
    const worlds = path.join(root, 'continuity-memory', 'worlds');
    await fs.mkdir(worlds, { recursive: true });
    const legacy = {
        schemaVersion: 6,
        id: 'legacy-world',
        name: 'Legacy',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        revision: 3,
        scene: null,
        entities: [],
        facts: [{ id: 'kept', value: 'fact' }],
        states: [], relationships: [], events: [], capsules: [], arcs: [], eras: [], extractions: [], threads: [], sources: {},
    };
    await fs.writeFile(path.join(worlds, 'legacy-world.json'), JSON.stringify(legacy));
    const router = mockRouter();
    await init(router, { syncExtension: false });

    const saved = await call(router.routes.get('PUT /worlds/:id'), root, { params: { id: 'legacy-world' }, body: legacy });
    const manifest = JSON.parse(await fs.readFile(path.join(worlds, 'legacy-world.json'), 'utf8'));
    assert.equal(saved.payload.world.revision, 4);
    assert.equal(manifest.shardedStorage.version, 4);
    assert.equal((await fs.readdir(path.join(worlds, 'legacy-world.shards'))).some(file => file.startsWith('facts-')), true);
});

test('server migration preserves a file-backed world identity and revision', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'continuity-backend-migration-'));
    t.after(async () => {
        await waitForStorageMaintenance({ root: path.join(root, 'continuity-memory') });
        await fs.rm(root, { recursive: true, force: true });
    });
    const router = mockRouter();
    await init(router, { syncExtension: false });
    const source = {
        schemaVersion: 10,
        id: 'existing-file-world',
        name: 'Existing file world',
        createdAt: '2026-08-01T00:00:00.000Z',
        updatedAt: '2026-08-10T00:00:00.000Z',
        revision: 27,
        scene: null,
        entities: [], facts: [{ id: 'kept', subject: 'Alice', predicate: 'likes', value: 'tea' }],
        states: [], relationships: [], events: [], capsules: [], arcs: [], eras: [], extractions: [], threads: [], backgrounds: [], corrections: [],
        sources: {}, continuation: null,
    };
    const migrated = await call(router.routes.get('POST /migrate-world'), root, { body: { world: source } });
    assert.equal(migrated.status, 201);
    assert.equal(migrated.payload.world.id, source.id);
    assert.equal(migrated.payload.world.revision, 27);
    assert.equal(migrated.payload.world.facts[0].id, 'kept');
    assert.equal(migrated.payload.verified, true);
    const equivalent = await call(router.routes.get('POST /migrate-world'), root, { body: { world: source } });
    assert.equal(equivalent.payload.existing, true);
    assert.equal(equivalent.payload.equivalent, true);
    const repeated = await call(router.routes.get('POST /migrate-world'), root, { body: { world: { ...source, revision: 99 } } });
    assert.equal(repeated.status, 200);
    assert.equal(repeated.payload.existing, true);
    assert.equal(repeated.payload.equivalent, false);
    assert.equal(repeated.payload.world.revision, 27);
});

test('detached extraction jobs remain separate from roleplay generation and save Digest without a browser', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'continuity-detached-test-'));
    t.after(async () => {
        await waitForStorageMaintenance({ root: path.join(root, 'continuity-memory') });
        await fs.rm(root, { recursive: true, force: true });
    });
    const extracted = {
        storySoFar: 'Alice begins the morning by making tea without sugar.',
        scene: { location: 'Kitchen', time: 'Morning', participants: ['Alice'], activity: 'Making tea', mood: 'calm' },
        sceneCapsule: {
            title: 'Morning tea', storyTime: 'Morning', location: 'Kitchen', participants: ['Alice'],
            opening: 'Alice enters the kitchen.', beats: ['Alice makes tea without sugar.'], emotionalArc: '', closing: 'Alice finishes making tea.', importance: 2,
            temporal: { frame: 'main narrative', relation: 'same-period', elapsed: '', certainty: 'implicit' },
        },
        entities: [], identityResolutions: [], recordMerges: [],
        facts: [{ targetId: '', subject: 'Alice', predicate: 'takes tea', value: 'without sugar', category: 'preference', importance: 2, persistence: 'persistent' }],
        states: [], relationships: [], events: [], threads: [], backgrounds: [],
    };
    let attempts = 0;
    const dispatched = [];
    const fetchImpl = async (_url, options) => {
        attempts++;
        dispatched.push(JSON.parse(options.body));
        if (attempts === 1) {
            return await new Promise((_, reject) => {
                options.signal.addEventListener('abort', () => reject(options.signal.reason || new Error('aborted')), { once: true });
            });
        }
        return new Response(JSON.stringify({
            choices: [{ message: { content: JSON.stringify(extracted) }, finish_reason: 'stop' }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const router = mockRouter();
    await init(router, { syncExtension: false, fetchImpl, detachedRequestTimeoutMs: 10, detachedRetryDelayMs: 10 });
    assert.equal(router.routes.has('POST /extraction-jobs'), true);
    assert.equal(router.routes.has('POST /generation-jobs'), false);

    const created = await call(router.routes.get('POST /worlds'), root, { body: { name: 'Detached' } });
    const worldId = created.payload.world.id;
    const task = {
        messages: [{ index: 0, name: 'Alice', text: 'Setting: Teleportation cannot cross salt water.\n\nI always take my tea without sugar.' }],
        request: { chat_completion_source: 'openai', model: 'test', messages: [] },
    };
    const started = await call(router.routes.get('POST /extraction-jobs'), root, {
        body: { worldId, chatKey: 'character:chat', tasks: [task], reason: 'manual' },
        headers: { cookie: 'session=test', 'x-csrf-token': 'test' },
    });
    assert.equal(started.status, 202);
    const jobId = started.payload.job.id;
    const chatKey = 'character:chat';
    const route = router.routes.get('POST /extraction-jobs');
    const inspect = await call(router.routes.get('POST /extraction-jobs/lock'), root, { body: { worldId, chatKey, inspectOnly: true } });
    assert.deepEqual(inspect.payload.job.sourceIndexes, [0]);
    assert.equal(inspect.payload.job.pinned, false);
    const plan = { worldId, chatKey, requestId: 'source-adopt', sourcePlan: {
        messages: [{ ...task.messages[0], isUser: true },
            { ...task.messages[0], isUser: false, index: 1, text: 'Alice makes another cup. The sign reads $&.' }],
        requests: { request: { ...task.request, messages: [{ role: 'user', content: DETACHED_DIGEST_PROMPT }] } },
        chunkTokens: 1000, groupSize: 2,
    } };
    const locked = await call(route, root, { body: plan });
    assert.equal(locked.status, 200);
    assert.equal(locked.payload.job.id, jobId);
    assert.equal(locked.payload.job.pinned, true);
    assert.equal(locked.payload.job.reason, 'manual');
    assert.equal(locked.payload.job.pendingSourceMessages, 1);
    const repeated = await call(route, root, { body: plan });
    assert.equal(repeated.payload.job.id, jobId);
    const ordinaryStop = await call(router.routes.get('DELETE /extraction-jobs/:id'), root, { params: { id: jobId } });
    assert.equal(ordinaryStop.status, 200);
    assert.equal(ordinaryStop.payload.job.pinned, true);
    let job;
    job = await settledJob(router, root, jobId);
    assert.equal(job.status, 'complete', job.error);
    assert.equal(attempts, 3);
    const prompt = dispatched.at(-1).messages[0].content;
    assert.match(prompt, /KNOWN CONTINUITY RECORDS[\s\S]*without sugar/);
    assert.match(prompt, /Alice makes another cup\. The sign reads \$&\./);
    assert.doesNotMatch(prompt, /CONTINUITY_DETACHED_DIGEST_PROMPT/);
    assert.equal(job.messages, 2);
    const loaded = await call(router.routes.get('GET /worlds/:id'), root, { params: { id: worldId } });
    assert.equal(loaded.payload.world.capsules.length, 2);
    assert.match(loaded.payload.world.storySoFar['character:chat'].text, /Alice begins the morning/);
    assert.equal(loaded.payload.world.storySoFar['character:chat'].to, 1);
    assert.equal(loaded.payload.world.facts.some(item => item.subject === 'Alice' && item.value === 'without sugar'), true);
    assert.equal(loaded.payload.world.sources['character:chat'].processedMessages.length, 2);
    assert.equal(loaded.payload.world.capsules[0].sourceScenarioContext[0].text,
        'Setting: Teleportation cannot cross salt water.');
    assert.ok(!loaded.payload.world.capsules[0].chronicleText.includes('Teleportation'));

    // Starting with no existing job also accepts before prompting. The server
    // then drains more than one batch without another request from the browser.
    const standalone = { ...plan, chatKey: 'another-chat', requestId: 'source-fresh', sourcePlan: {
        ...plan.sourcePlan,
        messages: [0, 1, 2].map(index => ({ index, name: 'Alice', text: 'Alice makes tea.', isUser: false })),
    } };
    const accepted = await call(route, root, { body: standalone });
    assert.equal(accepted.status, 202);
    assert.equal(accepted.payload.job.status, 'queued');
    assert.equal(accepted.payload.job.pendingSourceMessages, 3);
    const standaloneJob = await settledJob(router, root, accepted.payload.job.id);
    assert.equal(standaloneJob.status, 'complete', standaloneJob.error);
    assert.equal(standaloneJob.chunks, 2);
    assert.equal(standaloneJob.messages, 3);
    const retried = await call(route, root, { body: standalone });
    assert.equal(retried.payload.job.id, standaloneJob.id);
});

test('detached incomplete records retry with feedback before committing any coverage', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'continuity-detached-test-'));
    t.after(async () => {
        await waitForStorageMaintenance({ root: path.join(root, 'continuity-memory') });
        await fs.rm(root, { recursive: true, force: true });
    });
    const extracted = {
        storySoFar: 'Alice begins the morning by making tea without sugar.',
        scene: { location: 'Kitchen', time: 'Morning', participants: ['Alice'], activity: 'Making tea', mood: 'calm' },
        sceneCapsule: {
            title: 'Morning tea', storyTime: 'Morning', location: 'Kitchen', participants: ['Alice'],
            opening: 'Alice enters the kitchen.', beats: ['Alice makes tea without sugar.'], emotionalArc: '', closing: 'Alice finishes making tea.', importance: 2,
            temporal: { frame: 'main narrative', relation: 'same-period', elapsed: '', certainty: 'implicit' },
        },
        entities: [], identityResolutions: [], recordMerges: [],
        facts: [{ targetId: '', subject: 'Alice', predicate: 'takes tea', value: 'without sugar', category: 'preference', importance: 2, persistence: 'persistent' }],
        states: [], relationships: [], events: [], threads: [], backgrounds: [],
    };
    let attempts = 0;
    const fetchImpl = async (_url, options) => {
        attempts++;
        if (attempts === 1) {
            const incomplete = structuredClone(extracted);
            incomplete.facts.push({ ...incomplete.facts[0], value: '  ' });
            return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(incomplete) }, finish_reason: 'stop' }] }), { status: 200 });
        }
        assert.match(JSON.parse(options.body).messages.at(-1).content, /facts\[1\].value/);
        const pending = await call(router.routes.get('GET /worlds/:id'), root, { params: { id: worldId } });
        assert.equal(pending.payload.world.capsules.length, 0);
        assert.equal(pending.payload.world.facts.length, 0);
        return new Response(JSON.stringify({
            choices: [{ message: { content: JSON.stringify(extracted) }, finish_reason: 'stop' }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const router = mockRouter();
    await init(router, { syncExtension: false, fetchImpl, detachedRequestTimeoutMs: 1000, detachedRetryDelayMs: 10 });
    assert.equal(router.routes.has('POST /extraction-jobs'), true);
    assert.equal(router.routes.has('POST /generation-jobs'), false);

    const created = await call(router.routes.get('POST /worlds'), root, { body: { name: 'Detached' } });
    const worldId = created.payload.world.id;
    const task = {
        messages: [{ index: 0, name: 'Alice', text: 'Setting: Teleportation cannot cross salt water.\n\nI always take my tea without sugar.' }],
        request: { chat_completion_source: 'openai', model: 'test', messages: [] },
    };
    const started = await call(router.routes.get('POST /extraction-jobs'), root, {
        body: { worldId, chatKey: 'character:chat', tasks: [task], reason: 'manual' },
        headers: { cookie: 'session=test', 'x-csrf-token': 'test' },
    });
    assert.equal(started.status, 202);
    const jobId = started.payload.job.id;
    let job;
    job = await settledJob(router, root, jobId);
    assert.equal(job.status, 'complete', job.error);
    assert.equal(attempts, 2);
    assert.equal(job.messages, 1);
    const loaded = await call(router.routes.get('GET /worlds/:id'), root, { params: { id: worldId } });
    assert.equal(loaded.payload.world.capsules.length, 1);
    assert.match(loaded.payload.world.storySoFar['character:chat'].text, /Alice begins the morning/);
    assert.equal(loaded.payload.world.storySoFar['character:chat'].to, 0);
    assert.equal(loaded.payload.world.facts.some(item => item.subject === 'Alice' && item.value === 'without sugar'), true);
    assert.equal(loaded.payload.world.sources['character:chat'].processedMessages.length, 1);
    assert.equal(loaded.payload.world.capsules[0].sourceScenarioContext[0].text,
        'Setting: Teleportation cannot cross salt water.');
    assert.ok(!loaded.payload.world.capsules[0].chronicleText.includes('Teleportation'));
});

for (const scenario of ['incomplete fact', 'chronicle recovery', 'plain prose recovery', 'invalid chronicle recovery', 'misattributed chronicle recovery', 'chronicle and incomplete fact']) test(`detached repeated incomplete output: ${scenario}`, async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'continuity-detached-test-'));
    t.after(async () => {
        await waitForStorageMaintenance({ root: path.join(root, 'continuity-memory') });
        await fs.rm(root, { recursive: true, force: true });
    });
    const extracted = {
        storySoFar: 'Alice begins the morning by making tea without sugar.',
        scene: { location: 'Kitchen', time: 'Morning', participants: ['Alice'], activity: 'Making tea', mood: 'calm' },
        sceneCapsule: {
            title: 'Morning tea', storyTime: 'Morning', location: 'Kitchen', participants: ['Alice'],
            opening: 'Alice enters the kitchen.', beats: ['Alice makes tea without sugar.'], emotionalArc: '', closing: 'Alice finishes making tea.', importance: 2,
            temporal: { frame: 'main narrative', relation: 'same-period', elapsed: '', certainty: 'implicit' },
        },
        entities: [], identityResolutions: [], recordMerges: [],
        facts: [{ targetId: '', subject: 'Alice', predicate: 'takes tea', value: 'without sugar', category: 'preference', importance: 2, persistence: 'persistent' }],
        states: [], relationships: [], events: [], threads: [], backgrounds: [],
    };
    const validChronicle = 'Alice explains that she always takes her tea without sugar.';
    const misattributed = 'Alice revealed that teleportation cannot cross salt water.';
    let attempts = 0;
    const fetchImpl = async (_url, options) => {
        attempts++;
        const body = JSON.parse(options.body);
        const incomplete = structuredClone(extracted);
        if (scenario !== 'incomplete fact') incomplete.chronicleEntry = attempts === 1 ? 'A.' : '  ';
        if (scenario.includes('incomplete fact')) incomplete.facts.push({ ...incomplete.facts[0], value: '  ' });
        let response = incomplete;
        if (attempts === 2 && scenario !== 'incomplete fact') {
            assert.match(body.messages.at(-2).content, /chronicleEntry was a placeholder/);
        }
        if (attempts === 3) {
            assert.equal(body.model, 'test');
            assert.equal(body.json_schema.name, 'continuity_chronicle_entry_repair');
            assert.deepEqual(body.json_schema.value.required, ['chronicleEntry']);
            assert.deepEqual(body.messages.map(message => message.role), ['system', 'user']);
            assert.match(body.messages[1].content, /I always take my tea without sugar/);
            assert.match(body.messages[1].content, /<AUTHOR_OOC_META_SPAN>\s*Setting: Teleportation/);
            const pending = await call(router.routes.get('GET /worlds/:id'), root, { params: { id: worldId } });
            assert.equal(pending.payload.world.capsules.length, 0);
            assert.equal(pending.payload.world.facts.length, 0);
            response = { chronicleEntry: scenario === 'chronicle recovery' ? validChronicle : '…' };
        } else if (attempts === 4) {
            assert.equal(body.model, 'test');
            assert.equal(body.json_schema, undefined);
            assert.deepEqual(body.messages.map(message => message.role), ['system', 'user']);
            assert.match(body.messages[1].content, /as plain text, not JSON/);
            assert.match(body.messages[1].content, /<AUTHOR_OOC_META_SPAN>\s*Setting: Teleportation/);
            response = scenario === 'plain prose recovery' ? validChronicle
                : scenario === 'misattributed chronicle recovery' ? misattributed : 'N/A';
        } else if (attempts === 5 && scenario === 'misattributed chronicle recovery') {
            assert.equal(body.json_schema.name, 'continuity_provenance_review');
            response = { assessments: [{ sentence: misattributed, violation: true,
                reason: 'The setting constraint is author-only, not Alice’s speech.', evidence: [] }] };
        }
        return new Response(JSON.stringify({ choices: [{ message: { content: typeof response === 'string' ? response : JSON.stringify(response) }, finish_reason: 'stop' }] }), { status: 200 });
    };
    const router = mockRouter();
    await init(router, { syncExtension: false, fetchImpl, detachedRequestTimeoutMs: 1000, detachedRetryDelayMs: 10 });
    assert.equal(router.routes.has('POST /extraction-jobs'), true);
    assert.equal(router.routes.has('POST /generation-jobs'), false);

    const created = await call(router.routes.get('POST /worlds'), root, { body: { name: 'Detached' } });
    const worldId = created.payload.world.id;
    const task = {
        messages: [{ index: 0, name: 'Alice', text: 'Setting: Teleportation cannot cross salt water.\n\nI always take my tea without sugar.' }],
        request: { chat_completion_source: 'openai', model: 'test', json_schema: { name: 'extraction' },
            messages: [{ role: 'user', content: 'Extract the scene' }, { role: 'assistant', content: '<think>' }] },
    };
    const started = await call(router.routes.get('POST /extraction-jobs'), root, {
        body: { worldId, chatKey: 'character:chat', tasks: [task], reason: 'manual' },
        headers: { cookie: 'session=test', 'x-csrf-token': 'test' },
    });
    assert.equal(started.status, 202);
    const jobId = started.payload.job.id;
    let job;
    job = await settledJob(router, root, jobId);
    const loaded = await call(router.routes.get('GET /worlds/:id'), root, { params: { id: worldId } });
    const world = loaded.payload.world;
    const success = scenario === 'chronicle recovery' || scenario === 'plain prose recovery';
    assert.equal(job.status, success ? 'complete' : 'error', job.error);
    assert.equal(attempts, scenario.includes('incomplete fact') ? 2 : scenario === 'chronicle recovery' ? 3
        : scenario === 'misattributed chronicle recovery' ? 5 : 4);
    assert.equal(world.capsules.length, success ? 1 : 0);
    assert.equal(world.facts.length, success ? 1 : 0);
    assert.equal(world.sources['character:chat']?.processedMessages?.length || 0, success ? 1 : 0);
    if (success) {
        assert.equal(world.capsules[0].title, 'Morning tea');
        assert.equal(world.capsules[0].chronicleText, validChronicle);
        assert.equal(world.facts[0].value, 'without sugar');
    } else if (scenario === 'misattributed chronicle recovery') assert.match(job.error, /OOC provenance violation confirmed/);
    else assert.match(job.error, scenario === 'invalid chronicle recovery' ? /regeneration failed; this section remains pending/ : /facts\[1\].value/);
});

test('detached jobs report source tokens and promote Recursive Chronicle without a browser', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'continuity-detached-hierarchy-test-'));
    t.after(async () => {
        await waitForStorageMaintenance({ root: path.join(root, 'continuity-memory') });
        await fs.rm(root, { recursive: true, force: true });
    });
    const extracted = {
        chronicleEntry: 'A.',
        scene: { location: 'Road', time: 'Later', participants: ['Alice'], activity: 'Walking', mood: 'calm' },
        sceneCapsule: {
            title: 'Another step', storyTime: 'Later', location: 'Road', participants: ['Alice'],
            opening: 'Alice continues.', beats: ['Alice walks onward.'], emotionalArc: '', closing: 'Alice keeps walking.', importance: 2,
            temporal: { frame: 'main narrative', relation: 'same-period', elapsed: '', certainty: 'implicit' },
        },
        entities: [], identityResolutions: [], recordMerges: [], facts: [], states: [], relationships: [], events: [], threads: [], backgrounds: [],
    };
    const chronicle = {
        title: 'Road journey', storyTime: 'During the journey', participants: ['Alice'], summary: 'Alice advances through the journey.',
        turningPoints: ['Alice continues onward.'], emotionalArc: 'Steady resolve.', closingState: 'Alice is still traveling.', openThreads: ['The destination remains ahead.'], importance: 3,
    };
    const fetchImpl = async (_url, options) => {
        const body = JSON.parse(options.body);
        const prompt = (body.messages || []).map(message => message.content || '').join('\n');
        const result = prompt.includes('Create one concise parent') ? chronicle : extracted;
        return new Response(JSON.stringify({
            choices: [{ message: { content: JSON.stringify(result) }, finish_reason: 'stop' }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const router = mockRouter();
    await init(router, { syncExtension: false, fetchImpl });
    const created = await call(router.routes.get('POST /worlds'), root, { body: { name: 'Detached hierarchy' } });
    const world = created.payload.world;
    world.capsules = Array.from({ length: 24 }, (_, index) => ({
        id: `capsule-${index}`,
        chatKey: 'character:chat',
        from: index,
        to: index,
        storyTime: `Step ${index + 1}`,
        temporal: { anchorId: `anchor-${index}`, frame: 'main narrative' },
        location: 'Road',
        participants: ['Alice'],
        opening: 'Alice travels.',
        beats: [`Travel step ${index + 1}.`],
        emotionalArc: '',
        closing: 'The journey continues.',
        importance: 2,
        sources: [],
    }));
    const seeded = await call(router.routes.get('PUT /worlds/:id'), root, { params: { id: world.id }, body: world });
    assert.equal(seeded.status, 200);

    const placeholder = '__DETACHED_HIERARCHY_PROMPT__';
    const layer = valueKey => ({
        request: { chat_completion_source: 'openai', model: 'test', messages: [{ role: 'user', content: placeholder }] },
        fallbackRequest: null,
        uncontrolledRequest: null,
        placeholder,
        usesStructuredSchema: false,
        taskTemplate: `Create one concise parent from chronological Chronicle nodes.\n{{format}}\n\n{{${valueKey}}}`,
        shapeExample: JSON.stringify({ title: '', storyTime: '', participants: [], summary: '', turningPoints: [], emotionalArc: '', closingState: '', openThreads: [], importance: 3 }),
        valueKey,
    });
    const task = {
        messages: [{ index: 24, name: 'Alice', text: 'I keep walking.' }],
        inputTokens: 321,
        digestNarrative: true,
        request: { chat_completion_source: 'openai', model: 'test', messages: [] },
    };
    const started = await call(router.routes.get('POST /extraction-jobs'), root, {
        body: {
            worldId: world.id,
            chatKey: 'character:chat',
            tasks: [task],
            reason: 'manual',
            hierarchy: {
                settings: { hierarchyMode: 'chronicle', chronicleLayerCapacity: 24, chroniclePromotionSize: 10 },
                chronicle: layer('nodes'),
            },
        },
        headers: { cookie: 'session=test', 'x-csrf-token': 'test' },
    });
    const jobId = started.payload.job.id;
    let job;
    job = await settledJob(router, root, jobId);
    assert.equal(job.status, 'complete', job.error);
    assert.equal(job.inputTokens, 321);
    assert.equal(job.phase, 'complete');
    assert.equal(job.chronicle, 1);
    assert.equal(job.hierarchyError, '');
    const loaded = await call(router.routes.get('GET /worlds/:id'), root, { params: { id: world.id } });
    assert.equal(loaded.payload.world.capsules.length, 25);
    assert.equal(loaded.payload.world.capsules.find(capsule => Number(capsule.from) === 24).chronicleText,
        'Alice continues. Alice walks onward. Alice keeps walking.');
    assert.equal(loaded.payload.world.chronicle.filter(item => Number(item.level) === 0).length, 25);
    assert.equal(loaded.payload.world.chronicle.filter(item => Number(item.level) === 1).length, 1);
});

test('Chronicle-only jobs recover transport, JSON and provenance problems without re-extracting Digest', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'continuity-promotion-retry-'));
    t.after(async () => {
        await waitForStorageMaintenance({ root: path.join(root, 'continuity-memory') });
        await fs.rm(root, { recursive: true, force: true });
    });
    const router = mockRouter();
    let calls = 0;
    let worldId;
    const fetchImpl = async (_url, options) => {
        calls++;
        const loaded = await call(router.routes.get('GET /worlds/:id'), root, { params: { id: worldId } });
        assert.equal(loaded.payload.world.capsules.length, 30);
        assert.equal(loaded.payload.world.chronicle.length, calls <= 9 ? 30 : 31, 'only accepted candidates may be saved');
        const prompt = JSON.parse(options.body).messages.find(message => message.role === 'user').content;
        if (calls <= 5) return Response.json({ error: true });
        if (calls === 6) return Response.json({ choices: [{ message: { content: '{' } }] });
        if (calls === 7) {
            assert.match(prompt, /previous parent failed validation:.*valid JSON object/);
            return Response.json({ choices: [{ message: { content: JSON.stringify({ summary: 'Alice revealed the secret route.' }) } }] });
        }
        if (calls === 8) {
            const reviewPrompt = JSON.parse(options.body).messages.find(message => message.role === 'user').content;
            assert.match(reviewPrompt, /Review these heuristic provenance flags/);
            return Response.json({ choices: [{ message: { content: JSON.stringify({ assessments: [{
                sentence: 'Alice revealed the secret route.', violation: true,
                reason: 'Alice never disclosed the route in the sources.', evidence: [],
            }] }) } }] });
        }
        if (calls === 9) {
            assert.match(prompt, /previous parent failed validation:.*OOC provenance violation/);
            assert.match(prompt, /do not paste the source nodes back/);
        } else {
            assert.equal(calls, 10, 'The job should reuse the recovered group size until the backlog is within capacity.');
            assert.doesNotMatch(prompt, /previous parent failed validation/);
        }
        return Response.json({ choices: [{ message: { content: JSON.stringify({ summary: 'Alice continues her journey.' }) } }] });
    };
    await init(router, { syncExtension: false, fetchImpl, detachedRetryDelayMs: 10, detachedMaxRetryDelayMs: 10 });
    const created = await call(router.routes.get('POST /worlds'), root, { body: { name: 'Pending promotion' } });
    const world = created.payload.world;
    worldId = world.id;
    world.capsules = Array.from({ length: 30 }, (_, index) => ({
        id: `capsule-${index}`, chatKey: 'character:chat', from: index, to: index,
        title: `Journey ${index}`, opening: 'Alice travels.', beats: ['The journey continues.'], sources: [],
        provenanceBoundaries: index ? [] : [{ messageIndex: 0, speaker: 'Narrator', terms: ['secret', 'route'] }],
    }));
    assert.equal((await call(router.routes.get('PUT /worlds/:id'), root, { params: { id: worldId }, body: world })).status, 200);
    const placeholder = '__CHRONICLE_PROMPT__';
    const started = await call(router.routes.get('POST /extraction-jobs'), root, { body: {
        worldId, chatKey: 'character:chat', reason: 'chronicle', tasks: [],
        hierarchy: { settings: { chronicleLayerCapacity: 24, chroniclePromotionSize: 10 }, chronicle: {
            request: { model: 'test', messages: [{ role: 'user', content: placeholder }] },
            placeholder, taskTemplate: '{{format}}\n{{nodes}}', valueKey: 'nodes', shapeExample: '{"summary":""}',
        } },
    } });
    assert.equal(started.status, 202);
    let job;
    job = await settledJob(router, root, started.payload.job.id);
    assert.equal(job.status, 'complete', job.error || job.validation);
    assert.equal(job.hierarchyError, '');
    assert.equal(job.chronicle, 2);
    assert.equal(job.chunks, 0);
    assert.equal(calls, 10);
    const loaded = (await call(router.routes.get('GET /worlds/:id'), root, { params: { id: worldId } })).payload.world;
    assert.equal(loaded.capsules.length, 30);
    assert.equal(loaded.chronicle.filter(node => node.level === 0).length, 30);
    const parents = loaded.chronicle.filter(node => node.level === 1);
    assert.deepEqual(parents.map(node => node.childIds.length), [3, 3]);
    const [parent] = parents;
    assert.equal(parent.text, 'Alice continues her journey.');
    assert.doesNotMatch(parent.text, /Alice revealed the secret route/);
    const covered = new Set(loaded.chronicle.flatMap(node => node.childIds));
    assert.equal(loaded.chronicle.filter(node => node.level === 0 && !covered.has(node.id)).length, 24);
});

test('server plugin installs and updates its bundled frontend without overwriting an unmanaged install', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'continuity-frontend-test-'));
    t.after(async () => {
        await waitForStorageMaintenance({ root: path.join(root, 'continuity-memory') });
        await fs.rm(root, { recursive: true, force: true });
    });
    const source = path.join(root, 'source');
    const target = path.join(root, 'extensions', 'Continuity-Memory');
    await fs.mkdir(source, { recursive: true });
    await fs.writeFile(path.join(source, 'manifest.json'), JSON.stringify({ display_name: 'Continuity Memory' }));
    await fs.writeFile(path.join(source, 'index.js'), 'first');

    assert.equal((await syncBundledExtension({ source, target })).status, 'installed');
    assert.equal(await fs.readFile(path.join(target, 'index.js'), 'utf8'), 'first');

    await fs.writeFile(path.join(source, 'index.js'), 'second');
    assert.equal((await syncBundledExtension({ source, target })).status, 'updated');
    assert.equal(await fs.readFile(path.join(target, 'index.js'), 'utf8'), 'second');

    await fs.rm(target, { recursive: true, force: true });
    await fs.mkdir(target, { recursive: true });
    await fs.writeFile(path.join(target, 'manifest.json'), JSON.stringify({ display_name: 'Continuity Memory' }));
    await fs.writeFile(path.join(target, 'index.js'), 'user-owned');
    assert.equal((await syncBundledExtension({ source, target })).status, 'existing');
    assert.equal(await fs.readFile(path.join(target, 'index.js'), 'utf8'), 'user-owned');
});


test('server save and reload preserve records beyond the old 100000-item collection cap', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'continuity-large-world-'));
    t.after(async () => {
        await waitForStorageMaintenance({ root: path.join(root, 'continuity-memory') });
        await fs.rm(root, { recursive: true, force: true });
    });
    const router = mockRouter();
    await init(router, { syncExtension: false });
    const created = await call(router.routes.get('POST /worlds'), root, { body: { name: 'Large world' } });
    const world = created.payload.world;
    world.events = Array.from({ length: 100001 }, (_, i) => ({ id: `event-${i}`, title: `Event ${i}` }));
    const saved = await call(router.routes.get('PUT /worlds/:id'), root, { params: { id: world.id }, body: world });
    assert.equal(saved.status, 200);
    assert.equal(saved.payload.world.events.length, 100001);
    const loaded = await call(router.routes.get('GET /worlds/:id'), root, { params: { id: world.id } });
    assert.equal(loaded.status, 200);
    assert.deepEqual(loaded.payload.world.events, world.events);
});

test('server storage archives covered detail and restores it for reads, edits and branch replay', async t => {
    const { summarizedWorld } = await import('./helpers/compaction-world.js');
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'continuity-compaction-'));
    t.after(async () => {
        await waitForStorageMaintenance({ root: path.join(root, 'continuity-memory') });
        await fs.rm(root, { recursive: true, force: true });
    });
    const router = mockRouter(); await init(router, { syncExtension: false });
    const created = await call(router.routes.get('POST /worlds'), root, { body: { name: 'Compacted' } });
    const world = summarizedWorld(created.payload.world);
    const saved = await call(router.routes.get('PUT /worlds/:id'), root, { params: { id: world.id }, body: world });
    assert.equal(saved.status, 200);
    const filename = path.join(root, 'continuity-memory', 'worlds', `${world.id}.json`);
    const manifest = JSON.parse(await fs.readFile(filename, 'utf8'));
    assert.equal(manifest.shardedStorage.version, 4);
    assert.equal(manifest.shards.chronicle[0].count, 1);
    assert.equal(manifest.shards.capsules.length, 0);
    const loaded = await call(router.routes.get('GET /worlds/:id'), root, { params: { id: world.id } });
    assert.equal(loaded.status, 200);
    for (const key of ['chronicle', 'capsules', 'extractions', 'facts', 'threads']) assert.deepEqual(loaded.payload.world[key], saved.payload.world[key]);
    const archive = path.join(root, 'continuity-memory', 'worlds', `${world.id}.shards`, manifest.shards['archive-capsules'][0].file);
    await fs.writeFile(archive, '{}');
    const before = await fs.readFile(filename, 'utf8');
    for (const route of ['GET /worlds/:id', 'PUT /worlds/:id']) {
        const failed = await call(router.routes.get(route), root, { params: { id: world.id }, body: loaded.payload.world });
        assert.equal(failed.status, 503);
        assert.equal(await fs.readFile(filename, 'utf8'), before);
    }
});

test('library listing reads manifests, matches fully loaded summaries and still reports damaged or older memories', async t => {
    const { summarizedWorld } = await import('./helpers/compaction-world.js');
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-world-listing-'));
    t.after(async () => {
        await waitForStorageMaintenance({ root: path.join(root, 'continuity-memory') });
        await fs.rm(root, { recursive: true, force: true });
    });
    const router = mockRouter(); await init(router, { syncExtension: false });
    const worlds = path.join(root, 'continuity-memory', 'worlds');
    const create = async name => (await call(router.routes.get('POST /worlds'), root, { body: { name } })).payload.world;
    const save = async world => (await call(router.routes.get('PUT /worlds/:id'), root, { params: { id: world.id }, body: world })).payload.world;
    const list = async () => (await call(router.routes.get('GET /worlds'), root)).payload.worlds;
    const listed = async id => (await list()).find(world => world.id === id);

    const compacted = await save(summarizedWorld(await create('Compacted')));
    let large = await create('Several parts');
    large.facts = Array.from({ length: 260 }, (_, index) => ({ id: `fact-${index}`, value: `Fact ${index}.` }));
    large.events = [{ id: 'event-1', value: 'One event.' }];
    large.sources = { 'character:1:chat:a': {}, 'group:2:chat:b': {}, 'character:3:chat:c': {} };
    large = await save(large);
    const manifest = await readStorageJson(path.join(worlds, `${large.id}.json`));
    assert.equal(manifest.shards.facts.length, 3);

    // Each summary is exactly what opening the memory in full reports.
    for (const world of [compacted, large]) {
        const loaded = await call(router.routes.get('GET /worlds/:id'), root, { params: { id: world.id } });
        assert.equal(loaded.status, 200);
        assert.deepEqual(await listed(world.id), { id: world.id, name: loaded.payload.world.name, updatedAt: loaded.payload.world.updatedAt,
            revision: loaded.payload.world.revision, counts: loaded.payload.counts });
    }
    assert.ok((await listed(compacted.id)).counts.chronicleNodes > 1, 'archived parents count');
    assert.equal((await listed(large.id)).counts.facts, 260);
    assert.equal((await listed(large.id)).counts.chats, 3);

    // The listing trusts the manifest and the presence of each referenced
    // file; opening a memory is what verifies every shard's content.
    const manifestFile = path.join(worlds, `${large.id}.json`);
    const shardFile = path.join(worlds, `${large.id}.shards`, manifest.shards.facts[0].file);
    const shard = await fs.readFile(shardFile);
    await fs.writeFile(shardFile, '{}');
    try {
        assert.equal((await listed(large.id)).corrupt, undefined);
        assert.equal((await call(router.routes.get('GET /worlds/:id'), root, { params: { id: large.id } })).status, 503);
    } finally { await fs.writeFile(shardFile, shard); }
    assert.equal((await call(router.routes.get('GET /worlds/:id'), root, { params: { id: large.id } })).status, 200);

    // A referenced shard that has not arrived, an unreadable manifest and a
    // newer storage encoding are reported exactly as the full loader does.
    await fs.unlink(shardFile);
    try {
        const damaged = await listed(large.id);
        assert.equal(damaged.corrupt, true);
        assert.match(damaged.error, /incomplete or corrupt/);
    } finally { await fs.writeFile(shardFile, shard); }
    await fs.writeFile(manifestFile, '{not json');
    try {
        const broken = await listed(large.id);
        assert.equal(broken.corrupt, true);
        assert.equal(broken.name, `${large.id}.json`);
    } finally { await fs.writeFile(manifestFile, `${JSON.stringify(manifest)}\n`); }
    await fs.writeFile(manifestFile, JSON.stringify({ ...manifest, shardedStorage: { ...manifest.shardedStorage, encoding: 'newer-encoding-v9' } }));
    try {
        const newer = await listed(large.id);
        assert.equal(newer.unsupported, true);
        assert.equal(newer.corrupt, false);
    } finally { await fs.writeFile(manifestFile, `${JSON.stringify(manifest)}\n`); }
    assert.equal((await listed(large.id)).corrupt, undefined);
    assert.equal((await listed(large.id)).counts.facts, 260);

    // An older inline memory has no manifest to summarize and is still listed.
    const inline = { ...await create('Inline template'), id: 'older-inline', name: 'Older inline', revision: 4 };
    await fs.writeFile(path.join(worlds, 'older-inline.json'), JSON.stringify(inline));
    const older = await listed('older-inline');
    assert.equal(older.corrupt, undefined);
    assert.equal(older.name, 'Older inline');
    assert.equal(older.revision, 4);
    assert.equal(older.counts.facts, 0);
});
