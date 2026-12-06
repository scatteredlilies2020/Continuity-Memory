import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { init } from '../plugin/index.js';
import { waitForStorageMigration } from '../plugin/storage-migration.js';
import { waitForStorageMaintenance } from '../plugin/shard-retention.js';

// A memory's embedding collection is keyed by its world ID. Importing a memory
// that keeps an ID the server already stores must attach to that memory, never
// replace it with a duplicate that would start an empty, paid collection.
async function fixture(t) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-import-existing-'));
    const dirs = { root: path.join(root, 'continuity-memory'), worlds: path.join(root, 'continuity-memory', 'worlds') };
    await fs.mkdir(dirs.worlds, { recursive: true });
    const routes = new Map();
    const router = Object.fromEntries(['get', 'post', 'put', 'delete'].map(method => [method, (route, handler) => routes.set(`${method} ${route}`, handler)]));
    await init(router, { syncExtension: false, embedTexts: async () => { throw new Error('Import must never request embeddings'); } });
    t.after(async () => {
        await waitForStorageMigration(dirs);
        await waitForStorageMaintenance(dirs);
        await fs.rm(root, { recursive: true, force: true });
    });
    const call = async (route, { body = {}, params = {} } = {}) => {
        let status = 200;
        let payload;
        const res = { status(value) { status = value; return this; }, json(value) { payload = value; return this; } };
        await routes.get(route)({ body, params, user: { directories: { root } } }, res);
        return { status, payload };
    };
    return { root, dirs, call };
}

async function storedWorld(f) {
    const created = (await f.call('post /worlds', { body: { name: 'Person · Chat' } })).payload.world;
    return (await f.call('put /worlds/:id', {
        params: { id: created.id },
        body: { ...created, facts: [{ id: 'fact-1', subject: 'Yui', predicate: 'likes', value: 'cake' }] },
    })).payload.world;
}

const storedIds = async f => (await f.call('get /worlds')).payload.worlds.map(world => world.id).sort();

test('importing a memory that keeps a stored ID returns that memory instead of duplicating it', async t => {
    const f = await fixture(t);
    const saved = await storedWorld(f);
    const before = (await f.call('get /worlds/:id', { params: { id: saved.id } })).payload.world;
    const imported = await f.call('post /import', { body: { world: { ...saved, revision: 0 } } });
    assert.equal(imported.status, 200);
    assert.equal(imported.payload.existing, true);
    assert.deepEqual(imported.payload.world, before, 'the stored memory is returned untouched');
    assert.deepEqual(await storedIds(f), [saved.id], 'no duplicate was created');
    assert.equal((await f.call('get /worlds/:id', { params: { id: saved.id } })).payload.world.revision, saved.revision);
});

test('a copy is still made when it is requested with an empty ID', async t => {
    const f = await fixture(t);
    const saved = await storedWorld(f);
    const copy = await f.call('post /import', { body: { world: { ...saved, id: '' } } });
    assert.equal(copy.status, 201);
    assert.equal(copy.payload.existing, undefined);
    assert.notEqual(copy.payload.world.id, saved.id);
    assert.equal(copy.payload.world.revision, 0);
    assert.deepEqual(await storedIds(f), [saved.id, copy.payload.world.id].sort());
    assert.equal((await f.call('get /worlds/:id', { params: { id: saved.id } })).payload.world.revision, saved.revision);
});

test('a memory that is not stored yet is imported under the ID it keeps', async t => {
    const f = await fixture(t);
    const imported = await f.call('post /import', {
        body: { world: { id: 'synced-world', name: 'Person · Chat', revision: 7, facts: [{ id: 'fact-1', value: 'kept' }] } },
    });
    assert.equal(imported.status, 201);
    assert.equal(imported.payload.existing, undefined);
    assert.equal(imported.payload.world.id, 'synced-world');
    assert.equal(imported.payload.world.revision, 0);
    const opened = (await f.call('get /worlds/:id', { params: { id: 'synced-world' } })).payload;
    assert.deepEqual(opened.world.facts, imported.payload.world.facts);
});

test('an import payload that is not a memory is refused', async t => {
    const f = await fixture(t);
    assert.equal((await f.call('post /import', { body: { world: 'not-a-memory' } })).status, 400);
    assert.deepEqual(await storedIds(f), []);
});
