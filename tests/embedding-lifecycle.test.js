import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { buildEmbeddingDocuments, buildEmbeddingQuery, semanticRanksFromResponse } from '../extension/embedding-index.js';
import { resolveIndexedEmbeddingProvider } from '../extension/embedding-provider.js';
import { createVectorStorageRequester, vectorStorageError } from '../extension/vector-storage-client.js';
import { embeddingRetryDelay, isRetryableEmbeddingError } from '../extension/embedding-retry.js';
import { checkRetrievalDeadline } from '../extension/retrieval-assist.js';
import { embeddingCatchUpEligible, embeddingCoverageReady } from '../extension/embedding-policy.js';
import { embeddingCollectionId } from '../extension/embedding-portability.js';
import { asRoleplayBlockingError, isRoleplayBlockingError } from '../extension/generation-policy.js';

const source = (await readFile(new URL('../extension/embedding-retrieval.js', import.meta.url), 'utf8'))
    .replace(/\r\n?/gu, '\n').replace(/^import .*;\n/gmu, '').replace(/^export /gmu, '');

function deferred() {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return { promise, resolve };
}

function harness(fetchFn, overrides = {}) {
    const runtime = { world: world() };
    const listeners = new Set();
    const settings = { retrievalMode: 'embedding-hybrid', embeddingAutoSync: true,
        embeddingProxyUrl: 'http://localhost:9999', embeddingProxyModel: 'test-model' };
    const api = runInNewContext(`${source}\n({ rebuildEmbeddingIndex, ensureEmbeddingIndex, ensureGenerationEmbeddingIndex, queryEmbeddingMemory, inspectEmbeddingIndex, scheduleEmbeddingIndexSync, pauseEmbeddingIndexing, stopEmbeddingIndexing, resumeEmbeddingIndexing, holdEmbeddingIndexingForMemoryBuild })`, {
        buildEmbeddingDocuments, buildEmbeddingQuery, semanticRanksFromResponse, resolveIndexedEmbeddingProvider,
        collectionId: embeddingCollectionId,
        createVectorStorageRequester: () => createVectorStorageRequester(fetchFn, { portable: false }), vectorStorageError,
        embeddingRetryDelay, isRetryableEmbeddingError, checkRetrievalDeadline, embeddingCatchUpEligible, embeddingCoverageReady, asRoleplayBlockingError,
        getSettings: () => settings, getRequestHeaders: () => ({}), isGenerating: () => false, runtime,
        getProcessingCoverage: () => ({ processed: 80, total: 120, buffered: 20 }),
        onRuntimeChange: listener => { listeners.add(listener); return () => listeners.delete(listener); },
        updateRuntime: patch => { Object.assign(runtime, patch); for (const listener of listeners) listener(runtime); },
        AbortController, DOMException, setTimeout, clearTimeout, console, ...overrides,
    });
    return { api, runtime, settings };
}

function world() {
    return { id: 'active-world', revision: 1,
        facts: Array.from({ length: 85 }, (_, i) => ({ id: `fact-${i}`, subject: `Actor ${i}`, predicate: 'owns', value: `Object ${i}` })) };
}

function json(value) { return new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } }); }

test('unavailable embeddings identify only the affected chat without asserting sync is the cause', async () => {
    const { api, runtime } = harness(async () => new Response(JSON.stringify({
        code: 'CONTINUITY_EMBEDDINGS_UNAVAILABLE', collectionId: 'continuity_active-world',
        missing: 3, expected: 79, error: 'legacy server detail',
    }), { status: 409, headers: { 'content-type': 'application/json' } }));
    runtime.world.name = 'Harry Potter';
    await assert.rejects(api.inspectEmbeddingIndex(runtime.world), error =>
        error.status === 409 && /Embeddings for “Harry Potter”/.test(error.message)
        && /3 of 79/.test(error.message) && /may still be syncing/.test(error.message)
        && !/legacy server detail|Vector Storage list failed|Waiting for/.test(error.message));
    assert.equal(runtime.embeddingIndex.worldId, 'active-world');
    assert.equal(runtime.embeddingIndex.status, 'error');
    assert.equal(runtime.lastError, undefined, 'embedding access must not become a memory restore failure');
});

test('a late inspection from an unrelated chat cannot replace active chat status', async () => {
    const started = deferred(), release = deferred();
    const { api, runtime } = harness(async () => { started.resolve(); await release.promise; return json([]); });
    const inspection = api.inspectEmbeddingIndex(runtime.world);
    await started.promise;
    runtime.world = { ...world(), id: 'harry-potter', name: 'Harry Potter' };
    const current = runtime.embeddingIndex = { worldId: 'harry-potter', status: 'ready', indexed: 79 };
    release.resolve();
    await inspection;
    assert.equal(runtime.embeddingIndex, current);
});

test('a failed unrelated build neither publishes its error nor blocks active chat inspection', async () => {
    const started = deferred(), release = deferred();
    const { api, runtime } = harness(async (url, options) => {
        if (url.endsWith('/insert')) {
            started.resolve(); await release.promise;
            return new Response(JSON.stringify({ error: 'old chat failure' }), { status: 409, headers: { 'content-type': 'application/json' } });
        }
        return json([]);
    });
    const building = api.ensureEmbeddingIndex(runtime.world);
    const failed = assert.rejects(building, /old chat failure/);
    await started.promise;
    runtime.world = { ...world(), id: 'harry-potter', name: 'Harry Potter' };
    const current = runtime.embeddingIndex = { worldId: 'harry-potter', status: 'ready' };
    release.resolve();
    await failed;
    assert.equal(runtime.embeddingIndex, current);
    const result = await api.inspectEmbeddingIndex(runtime.world);
    assert.equal(result.worldId, 'harry-potter');
    assert.equal(result.status, 'empty');
});

test('a scheduled embedding check is discarded after switching to an unrelated chat', async () => {
    const calls = [];
    const { api, runtime } = harness(async url => { calls.push(url); return json([]); });
    api.scheduleEmbeddingIndexSync(runtime.world, 0);
    runtime.world = { ...world(), id: 'harry-potter' };
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(calls, []);
});

async function within(promise) {
    let timer;
    try {
        return await Promise.race([promise, new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('Partial index did not resume')), 1500);
        })]);
    } finally { clearTimeout(timer); }
}

test('generation lookup leaves an active embedding build running through every batch', async () => {
    const started = deferred(), release = deferred();
    const saved = new Set();
    const calls = [];
    let insertSignal;
    const { api, runtime } = harness(async (url, options) => {
        const route = url.split('/').pop();
        calls.push(route);
        if (route === 'list') return json([...saved]);
        if (route === 'insert') {
            insertSignal = options.signal;
            started.resolve();
            await release.promise;
            for (const item of JSON.parse(options.body).items) saved.add(item.hash);
            return json({ ok: true });
        }
        assert.fail(`Unexpected ${route}`);
    });
    const memory = world();
    const building = api.ensureEmbeddingIndex(memory);
    await started.promise;
    const progress = runtime.embeddingIndex;
    try {
        const lookup = new AbortController();
        await assert.rejects(api.queryEmbeddingMemory(memory, [{ mes: 'What do I own?' }], { signal: lookup.signal }), /index is syncing/);
        lookup.abort();
        assert.equal(runtime.embeddingIndex, progress, 'reply lookup must not overwrite build progress');
        assert.equal(insertSignal.aborted, false);
        assert.deepEqual(calls, ['list', 'insert'], 'reply lookup must not queue a list behind the active insert');
    } finally { release.resolve(); await building; }
    assert.equal(saved.size, 85);
    assert.equal(calls.filter(route => route === 'insert').length, 3);
    assert.equal(runtime.embeddingIndex.status, 'ready');
});

test('generation adopts an existing index build and waits for complete coverage', async () => {
    const started = deferred(), release = deferred();
    let inserts = 0;
    const { api } = harness(async url => {
        if (url.endsWith('/list')) return json([]);
        inserts++;
        started.resolve();
        await release.promise;
        return json({ ok: true });
    });
    const memory = world();
    const building = api.ensureEmbeddingIndex(memory);
    await started.promise;
    let ready = false;
    const gate = api.ensureGenerationEmbeddingIndex(memory).then(() => { ready = true; });
    await Promise.resolve();
    assert.equal(ready, false);
    release.resolve();
    await Promise.all([building, gate]);
    assert.equal(inserts, 3, 'catch-up must not create a duplicate build');
    await api.ensureGenerationEmbeddingIndex(memory);
    assert.equal(inserts, 3, 'ready index must be reused immediately');
});

test('RP Stop releases embedding catch-up while the existing build keeps running', async () => {
    const started = deferred(), release = deferred();
    let insertSignal;
    const { api, runtime } = harness(async (url, options) => {
        if (url.endsWith('/list')) return json([]);
        insertSignal = options.signal;
        started.resolve();
        await release.promise;
        return json({ ok: true });
    });
    const memory = world();
    const building = api.ensureEmbeddingIndex(memory);
    await started.promise;
    const controller = new AbortController();
    const gate = api.ensureGenerationEmbeddingIndex(memory, { signal: controller.signal });
    const rejected = assert.rejects(gate, { name: 'AbortError' });
    controller.abort();
    await rejected;
    assert.equal(insertSignal.aborted, false);
    release.resolve();
    await building;
    assert.equal(runtime.embeddingIndex.status, 'ready');
});

test('generation catch-up respects paused, stopped, and manually managed indexes', async () => {
    for (const action of ['pauseEmbeddingIndexing', 'stopEmbeddingIndexing', 'manual']) {
        let requests = 0;
        const h = harness(async () => { requests++; return json([]); });
        if (action === 'manual') h.settings.embeddingAutoSync = false;
        else h.api[action]();
        await assert.rejects(h.api.ensureGenerationEmbeddingIndex(world()), isRoleplayBlockingError);
        assert.equal(requests, 0);
    }
});

test('an empty memory corpus needs no embedding catch-up', async () => {
    const { api } = harness(async url => {
        assert.ok(url.endsWith('/list'), 'empty memory must not request embeddings');
        return json([]);
    });
    const ranks = await api.queryEmbeddingMemory({ id: 'empty', revision: 1 }, [{ mes: 'Continue' }]);
    assert.equal(ranks.size, 0);
});

test('generation waits below 90%, queries at 90%, and leaves the build running to 100%', async () => {
    const ninthStarted = deferred(), releaseNinth = deferred(), lastStarted = deferred(), releaseLast = deferred();
    let inserts = 0, queries = 0, dispatches = 0;
    const memory = { ...world(), facts: Array.from({ length: 400 }, (_, i) => ({ id: `fact-${i}`, subject: `Actor ${i}`, predicate: 'owns', value: `Object ${i}` })) };
    const { api, runtime } = harness(async url => {
        if (url.endsWith('/list')) return json([]);
        if (url.endsWith('/query')) { queries++; return json({ metadata: [] }); }
        inserts++;
        if (inserts === 9) { ninthStarted.resolve(); await releaseNinth.promise; }
        if (inserts === 10) { lastStarted.resolve(); await releaseLast.promise; }
        return json({ ok: true });
    });
    const building = api.ensureEmbeddingIndex(memory);
    let ready = false;
    const gate = api.ensureGenerationEmbeddingIndex(memory).then(() => { ready = true; });
    await ninthStarted.promise;
    assert.equal(runtime.embeddingIndex.indexed, 320);
    assert.equal(ready, false, '80% must keep the reply pending');
    releaseNinth.resolve();
    await lastStarted.promise;
    try {
        await within(gate);
        assert.equal(runtime.embeddingIndex.indexed, 360);
        assert.equal(runtime.embeddingIndex.status, 'syncing');
        for (let i = 0; i < 2; i++) await api.queryEmbeddingMemory(memory, [{ mes: 'Current question' }], { onDispatch: () => { dispatches++; } });
        assert.equal(queries, 2, 'partial-index queries must not cache results while coverage grows');
        assert.equal(dispatches, 2);
        // An unchanged record keeps its hash, so the same partial index serves a newer revision.
        await api.queryEmbeddingMemory({ ...memory, revision: 2 }, [{ mes: 'New revision' }]);
        assert.equal(queries, 3, 'a newer revision with unchanged records must not wait for the build to restart');
    } finally { releaseLast.resolve(); await building; }
    assert.equal(runtime.embeddingIndex.indexed, 400);
    assert.equal(runtime.embeddingIndex.status, 'ready');
});

test('a reply is released during a superseded build once 90% of the current records are stored', async () => {
    const ninthStarted = deferred(), releaseNinth = deferred(), lastStarted = deferred(), releaseLast = deferred();
    const saved = new Set();
    let inserts = 0, queries = 0;
    // Memory gains 40 records while the index for the earlier revision is still building.
    const memory = { ...world(), revision: 1, facts: Array.from({ length: 800 }, (_, i) => ({ id: `fact-${i}`, subject: `Actor ${i}`, predicate: 'owns', value: `Object ${i}` })) };
    const current = { ...memory, revision: 2, facts: [...memory.facts,
        ...Array.from({ length: 40 }, (_, i) => ({ id: `relic-${i}`, subject: `Actor ${i}`, predicate: 'holds', value: `Relic ${i}` }))] };
    const { api, runtime } = harness(async (url, options) => {
        if (url.endsWith('/list')) return json([...saved]);
        if (url.endsWith('/query')) { queries++; return json({ metadata: [] }); }
        inserts++;
        if (inserts === 19) { ninthStarted.resolve(); await releaseNinth.promise; }
        if (inserts === 20) { lastStarted.resolve(); await releaseLast.promise; }
        for (const item of JSON.parse(options.body).items) saved.add(item.hash);
        return json({ ok: true });
    });
    const building = api.ensureEmbeddingIndex(memory);
    let ready = false;
    let gate = null;
    try {
        await ninthStarted.promise;
        gate = api.ensureGenerationEmbeddingIndex(current).then(() => { ready = true; });
        await new Promise(resolve => setTimeout(resolve, 20));
        assert.equal(runtime.embeddingIndex.indexed, 720);
        assert.equal(ready, false, '86% of the current records must keep the reply pending');
        await assert.rejects(api.queryEmbeddingMemory(current, [{ mes: 'Current question' }]),
            error => error.code === 'CONTINUITY_EMBEDDING_INDEX_NOT_READY');
        releaseNinth.resolve();
        await lastStarted.promise;
        await within(gate);
        assert.equal(runtime.embeddingIndex.status, 'syncing', 'the superseded build keeps running after the reply is released');
        assert.equal(runtime.embeddingIndex.indexed, 760);
        await api.queryEmbeddingMemory(current, [{ mes: 'Current question' }]);
        assert.equal(queries, 1, 'the current revision is queried without waiting for the build to restart');
        assert.equal(inserts, 20, 'catch-up must not start a duplicate build');
    } finally { releaseNinth.resolve(); releaseLast.resolve(); await building; if (gate) await within(gate); }
    assert.equal(runtime.embeddingIndex.status, 'ready');
    // The build for the current revision then stores only the records it added.
    const index = await api.ensureEmbeddingIndex(current);
    assert.equal(index.status, 'ready');
    assert.equal(index.total, 840);
    assert.equal(index.added, 40);
    assert.equal(index.removed, 0);
    assert.equal(saved.size, 840);
});

test('records stored through another provider do not release a reply during a superseded build', async () => {
    const started = deferred(), release = deferred();
    const saved = new Set();
    let inserts = 0;
    const memory = { ...world(), revision: 1, facts: Array.from({ length: 400 }, (_, i) => ({ id: `fact-${i}`, subject: `Actor ${i}`, predicate: 'owns', value: `Object ${i}` })) };
    const { api, settings } = harness(async (url, options) => {
        if (url.endsWith('/list')) return json([...saved]);
        inserts++;
        if (inserts === 10) { started.resolve(); await release.promise; }
        for (const item of JSON.parse(options.body).items) saved.add(item.hash);
        return json({ ok: true });
    });
    const building = api.ensureEmbeddingIndex(memory);
    const current = { ...memory, revision: 2 };
    let gate = null;
    try {
        await started.promise;
        await within(api.ensureGenerationEmbeddingIndex(current));
        // The selected embedding model changed after the build began.
        settings.embeddingProxyModel = 'other-model';
        let ready = false;
        gate = api.ensureGenerationEmbeddingIndex(current).then(() => { ready = true; });
        await new Promise(resolve => setTimeout(resolve, 20));
        assert.equal(ready, false, 'vectors stored through the previous provider must not serve the newly selected one');
        await assert.rejects(api.queryEmbeddingMemory(current, [{ mes: 'Current question' }]),
            error => error.code === 'CONTINUITY_EMBEDDING_INDEX_NOT_READY');
    } finally { release.resolve(); await building; if (gate) await within(gate); }
});

test('an inspection that finishes after a build starts cannot overwrite its progress', async () => {
    const firstList = deferred(), listStarted = deferred(), insertStarted = deferred(), finishInsert = deferred();
    let lists = 0;
    const { api, runtime } = harness(async url => {
        if (url.endsWith('/list')) {
            if (++lists === 1) { listStarted.resolve(); await firstList.promise; }
            return json([]);
        }
        insertStarted.resolve();
        await finishInsert.promise;
        return json({ ok: true });
    });
    const memory = world();
    const inspecting = api.inspectEmbeddingIndex(memory);
    await listStarted.promise;
    const building = api.ensureEmbeddingIndex(memory);
    await insertStarted.promise;
    const progress = runtime.embeddingIndex;
    try {
        firstList.resolve();
        await inspecting;
        assert.equal(runtime.embeddingIndex, progress);
        assert.equal(runtime.embeddingIndex.status, 'syncing');
    } finally { firstList.resolve(); finishInsert.resolve(); await building; }
});

test('inspection cannot replace an explicit stop or pause', async () => {
    for (const action of ['pauseEmbeddingIndexing', 'stopEmbeddingIndexing']) {
        const release = deferred(), started = deferred();
        const { api, runtime } = harness(async () => { started.resolve(); await release.promise; return json([]); });
        const inspecting = api.inspectEmbeddingIndex(world());
        await started.promise;
        api[action]();
        const status = runtime.embeddingIndex;
        release.resolve();
        await inspecting;
        assert.equal(runtime.embeddingIndex, status);
    }
});

test('an authorized automatic build resumes a partial index without waiting for another memory revision', async () => {
    const memory = world();
    const saved = new Set(buildEmbeddingDocuments(memory).slice(0, 40).map(item => item.hash));
    const complete = deferred();
    const { api, runtime } = harness(async (url, options) => {
        if (url.endsWith('/list')) return json([...saved]);
        for (const item of JSON.parse(options.body).items) saved.add(item.hash);
        if (saved.size === 85) complete.resolve();
        return json({ ok: true });
    });
    api.scheduleEmbeddingIndexSync(memory, 0, true);
    await within(complete.promise);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(saved.size, 85);
    assert.equal(runtime.embeddingIndex.status, 'ready');
});

test('automatic checks respect an explicitly paused or stopped embedding build', async () => {
    for (const [action, status] of [['pauseEmbeddingIndexing', 'pausing'], ['stopEmbeddingIndexing', 'stopped']]) {
        let calls = 0;
        const { api, runtime } = harness(async () => { calls++; return json([]); });
        api[action]();
        api.scheduleEmbeddingIndexSync(world(), 0, true);
        await new Promise(resolve => setTimeout(resolve, 20));
        assert.equal(calls, 0);
        assert.equal(runtime.embeddingIndex.status, status);
    }
});

test('new and still-catching-up chats build saved memory without making roleplay wait for vectors', async () => {
    for (const [processed, eligible] of [[8, 8], [79, 100]]) {
        const started = deferred(), release = deferred(), complete = deferred();
        const saved = new Set(), calls = [];
        const { api, runtime } = harness(async (url, options) => {
            calls.push(url);
            if (url.endsWith('/list')) return json([...saved]);
            started.resolve();
            await release.promise;
            for (const item of JSON.parse(options.body).items) saved.add(item.hash);
            if (saved.size === 85) complete.resolve();
            return json({ ok: true });
        }, { getProcessingCoverage: () => ({ processed, total: eligible + 20, buffered: 20 }) });
        api.scheduleEmbeddingIndexSync(runtime.world, 0);
        await within(started.promise);
        try {
            await within(api.ensureGenerationEmbeddingIndex(runtime.world));
            assert.equal((await within(api.queryEmbeddingMemory(runtime.world, [{ mes: 'Continue' }]))).size, 0);
            assert.equal(calls.length, 2, 'the reply must not inspect, query, or wait on the running index');
        } finally {
            release.resolve();
        }
        await within(complete.promise);
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.equal(runtime.embeddingIndex.status, 'ready');
        const finishedCalls = calls.length;
        api.scheduleEmbeddingIndexSync(runtime.world, 0);
        await new Promise(resolve => setTimeout(resolve, 20));
        assert.equal(calls.length, finishedCalls, 'another message must not re-embed or inspect unchanged memory');
    }
});

test('an empty chat schedules no provider requests', async () => {
    let calls = 0;
    const { api, runtime } = harness(async () => { calls++; return json([]); },
        { getProcessingCoverage: () => ({ processed: 0, total: 2, buffered: 2 }) });
    runtime.world = { id: 'empty', revision: 1 };
    api.scheduleEmbeddingIndexSync(runtime.world, 0);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(calls, 0);
});

test('an automatic check queued by a message waits until visible generation is idle', () => {
    let generating = true;
    let calls = 0;
    const timers = [];
    const { api, runtime } = harness(async () => { calls++; return json([]); }, {
        isGenerating: () => generating,
        setTimeout: (callback, delay) => { timers.push({ callback, delay }); return timers.length; },
    });
    api.scheduleEmbeddingIndexSync(runtime.world, 0);
    timers.shift().callback();
    assert.equal(calls, 0);
    assert.equal(timers[0].delay, 300);
    generating = false;
    // A chat switch before the retry must still discard this automatic check.
    runtime.world = { ...runtime.world, id: 'another-chat' };
    timers.shift().callback();
    assert.equal(timers.length, 0);
    assert.equal(calls, 0);
});

test('memory Build drains one in-flight batch and suppresses queued and manually started vectors until released', async () => {
    const started = deferred(), release = deferred();
    const batches = [];
    const saved = new Set();
    const { api, runtime } = harness(async (url, options) => {
        if (url.endsWith('/list')) return json([...saved]);
        const items = JSON.parse(options.body).items;
        batches.push(items.map(item => item.hash));
        if (batches.length === 1) { started.resolve(); await release.promise; }
        for (const item of items) saved.add(item.hash);
        return json({ ok: true });
    });
    const indexing = api.ensureEmbeddingIndex(runtime.world);
    await within(started.promise);
    api.scheduleEmbeddingIndexSync(runtime.world, 0);
    const hold = api.holdEmbeddingIndexingForMemoryBuild();
    const changed = runtime.world = { ...world(), revision: 2 };
    api.scheduleEmbeddingIndexSync(changed, 0);
    assert.equal((await api.resumeEmbeddingIndexing(changed)).status, 'paused');
    release.resolve();
    await hold.settled;
    assert.equal((await indexing).status, 'paused');
    hold.release();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(batches.length, 1, 'release must not restart any earlier request');
    assert.equal((await api.resumeEmbeddingIndexing(changed)).status, 'ready');
    assert.equal(batches.length, 3, 'finished records should be reused');
});

test('a vector request queued behind a browser lock cannot index a pre-Build snapshot after release', async () => {
    const acquired = deferred(), unlock = deferred();
    let calls = 0;
    const { api, runtime } = harness(async () => { calls++; return json([]); }, {
        navigator: { locks: { request: async (_name, run) => { acquired.resolve(); await unlock.promise; return run(); } } },
    });
    const indexing = api.ensureEmbeddingIndex(runtime.world);
    await within(acquired.promise);
    const hold = api.holdEmbeddingIndexingForMemoryBuild();
    await hold.settled;
    hold.release();
    unlock.resolve();
    assert.equal((await indexing).status, 'superseded');
    assert.equal(calls, 0);
});

test('an index that meets its coverage keeps serving replies while a memory build pauses vector writes', async () => {
    // Build Memory holds indexing in this tab; a Build Lock job runs detached.
    for (const [begin, end] of [
        [h => h.api.holdEmbeddingIndexingForMemoryBuild(), hold => hold.release()],
        [h => { h.runtime.memoryJob = { worldId: h.runtime.world.id, status: 'processing' }; }, () => {}],
    ]) {
        const saved = new Set(buildEmbeddingDocuments(world()).map(item => item.hash));
        const calls = [];
        const h = harness(async url => {
            const route = url.split('/').pop();
            calls.push(route);
            if (route === 'list') return json([...saved]);
            if (route === 'query') return json({ metadata: [...saved].slice(0, 5).map(hash => ({ hash })) });
            assert.fail(`Unexpected ${route}`);
        });
        const memory = world();
        await h.api.ensureEmbeddingIndex(memory);
        calls.length = 0;
        const hold = begin(h);
        try {
            // Digest saved a chunk: nine new records leave 85 of 94 indexed.
            const grown = { ...memory, revision: 2, facts: [...memory.facts,
                ...Array.from({ length: 9 }, (_, i) => ({ id: `relic-${i}`, subject: `Actor ${i}`, predicate: 'holds', value: `Relic ${i}` }))] };
            for (const current of [memory, grown]) {
                assert.equal((await h.api.queryEmbeddingMemory(current, [{ mes: 'What do I own?' }])).size, 5, 'a reply must read the stored vectors during the build');
                await h.api.ensureGenerationEmbeddingIndex(current);
            }
            // A gap beyond one embedding batch is not servable. The build holds
            // vector writes, so the reply uses local recall without waiting or
            // failing instead of trying to close the gap itself.
            const short = { ...grown, revision: 3, facts: [...grown.facts,
                ...Array.from({ length: 41 }, (_, i) => ({ id: `relic-${i + 9}`, subject: `Actor ${i + 9}`, predicate: 'holds', value: `Relic ${i + 9}` }))] };
            assert.equal((await h.api.queryEmbeddingMemory(short, [{ mes: 'What do I own?' }])).size, 0);
            await h.api.ensureGenerationEmbeddingIndex(short);
            assert.equal(calls.includes('insert'), false, 'a reply must not resume vector writes');
        } finally { end(hold); }
    }
});

test('CM Stop with an incomplete index cancels the reply instead of rechecking the index without end', async () => {
    const documents = buildEmbeddingDocuments(world());
    const saved = new Set(documents.slice(0, 40).map(item => item.hash));
    const calls = [];
    const { api, runtime } = harness(async url => {
        const route = url.split('/').pop();
        calls.push(route);
        if (route === 'list') return json([...saved]);
        if (route === 'query') return json({ metadata: [...saved].slice(0, 5).map(hash => ({ hash })) });
        assert.fail(`Unexpected ${route}`);
    });
    const memory = world();
    runtime.paused = true;
    await assert.rejects(api.queryEmbeddingMemory(memory, [{ mes: 'Continue' }]), { code: 'CONTINUITY_EMBEDDING_INDEX_NOT_READY' });
    await assert.rejects(api.ensureGenerationEmbeddingIndex(memory),
        error => isRoleplayBlockingError(error) && /Memory processing is paused or stopped/.test(error.message));
    assert.equal(calls.filter(route => route === 'list').length, 1, 'the reply must not check the index again');
    // Once the index meets its coverage, stopped memory processing no longer matters.
    for (const item of documents) saved.add(item.hash);
    assert.equal((await api.queryEmbeddingMemory(memory, [{ mes: 'Continue' }])).size, 5);
    await api.ensureGenerationEmbeddingIndex(memory);
    assert.equal(calls.includes('insert'), false);
});

test('a reply still waits for an index build that was continued while memory processing is stopped', async () => {
    const started = deferred(), release = deferred();
    const saved = new Set();
    const { api, runtime } = harness(async (url, options) => {
        if (url.endsWith('/list')) return json([...saved]);
        started.resolve();
        await release.promise;
        for (const item of JSON.parse(options.body).items) saved.add(item.hash);
        return json({ ok: true });
    });
    const memory = world();
    runtime.paused = true;
    const building = api.ensureEmbeddingIndex(memory);
    await started.promise;
    let ready = false;
    const gate = api.ensureGenerationEmbeddingIndex(memory).then(() => { ready = true; });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(ready, false, 'the reply must wait for the continued build');
    release.resolve();
    await Promise.all([building, gate]);
    assert.equal(saved.size, 85);
});

test('a reply lookup wakes a partial build and returns local fallback immediately', async () => {
    const memory = world();
    const saved = new Set(buildEmbeddingDocuments(memory).slice(0, 40).map(item => item.hash));
    const complete = deferred();
    const { api, runtime } = harness(async (url, options) => {
        if (url.endsWith('/list')) return json([...saved]);
        for (const item of JSON.parse(options.body).items) saved.add(item.hash);
        if (saved.size === 85) complete.resolve();
        return json({ ok: true });
    });
    await assert.rejects(api.queryEmbeddingMemory(memory, [{ mes: 'Continue' }]), /index is incomplete/);
    assert.equal(saved.size, 40, 'reply must not wait for the build');
    await within(complete.promise);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(runtime.embeddingIndex.status, 'ready');
});

test('a late inspection cannot invalidate a completed build or its cached signature', async () => {
    const firstList = deferred(), listStarted = deferred();
    let lists = 0;
    const { api, runtime } = harness(async url => {
        if (url.endsWith('/list')) {
            if (++lists === 1) { listStarted.resolve(); await firstList.promise; }
            return json([]);
        }
        if (url.endsWith('/query')) return json({ metadata: [] });
        return json({ ok: true });
    });
    const memory = world();
    const inspecting = api.inspectEmbeddingIndex(memory);
    await listStarted.promise;
    await api.ensureEmbeddingIndex(memory);
    const ready = runtime.embeddingIndex;
    firstList.resolve();
    await inspecting;
    assert.equal(runtime.embeddingIndex, ready);
    await api.queryEmbeddingMemory(memory, [{ mes: 'Continue' }]);
    assert.equal(lists, 2, 'completed index must stay cached');
});

test('automatic continuation stays disabled when auto sync is off', async () => {
    const memory = world();
    const saved = buildEmbeddingDocuments(memory).slice(0, 40).map(item => item.hash);
    const checked = deferred();
    let inserts = 0;
    const { api, settings } = harness(async url => {
        if (url.endsWith('/insert')) inserts++;
        checked.resolve();
        return json(saved);
    });
    settings.embeddingAutoSync = false;
    api.scheduleEmbeddingIndexSync(memory, 0, false);
    await checked.promise;
    await assert.rejects(api.queryEmbeddingMemory(memory, [{ mes: 'Continue' }]), /index is incomplete/);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(inserts, 0);
});

test('gateway errors retry with capped backoff until recovery, preserving completed batches', async () => {
    const saved = new Set(), delays = [], attempts = [];
    let failures = 0;
    const { api, runtime } = harness(async (url, options) => {
        if (url.endsWith('/list')) return json([...saved]);
        const items = JSON.parse(options.body).items;
        attempts.push(items.map(item => item.hash));
        if (saved.size === 40 && failures++ < 5) {
            return new Response(JSON.stringify({ error: 'VLLM: Failed to get vector for text: Bad Gateway <html><title>502 Bad Gateway</title></html>' }),
                { status: 500, statusText: 'Internal Server Error', headers: { 'content-type': 'application/json' } });
        }
        for (const item of items) saved.add(item.hash);
        return json({ ok: true });
    }, { setTimeout: (callback, delay) => {
        if ([10000, 20000, 40000, 60000].includes(delay)) { delays.push(delay); return setTimeout(callback, 0); }
        return setTimeout(callback, delay);
    } });
    await api.ensureEmbeddingIndex(world());
    assert.deepEqual(delays, [10000, 20000, 40000, 60000, 60000]);
    assert.equal(saved.size, 85);
    assert.equal(runtime.embeddingIndex.status, 'ready');
    assert.equal(attempts.filter(batch => batch[0] === attempts[0][0]).length, 1, 'completed first batch must not be re-embedded');
});

test('retry reconciles saved hashes and survives a temporary failure of its recovery check', async () => {
    const saved = new Set(), insertSizes = [];
    let recoveryChecks = 0;
    const { api } = harness(async (url, options) => {
        if (url.endsWith('/list')) {
            if (insertSizes.length && recoveryChecks++ === 0) throw new TypeError('Failed to fetch');
            return json([...saved]);
        }
        const items = JSON.parse(options.body).items;
        insertSizes.push(items.length);
        if (insertSizes.length === 1) {
            for (const item of items.slice(0, 20)) saved.add(item.hash);
            throw new TypeError('Failed to fetch');
        }
        for (const item of items) saved.add(item.hash);
        return json({ ok: true });
    }, { setTimeout: (callback, delay) => setTimeout(callback, [10000, 20000].includes(delay) ? 0 : delay) });
    await api.ensureEmbeddingIndex(world());
    assert.deepEqual(insertSizes, [40, 20, 40, 5]);
    assert.equal(saved.size, 85);
});

test('stop cancels the provider retry wait without sending another insert', async () => {
    const waiting = deferred();
    let inserts = 0;
    const { api, runtime } = harness(async url => {
        if (url.endsWith('/list')) return json([]);
        inserts++;
        return new Response('', { status: 502 });
    }, { setTimeout: (callback, delay) => {
        if (delay === 10000) waiting.resolve();
        return setTimeout(callback, delay);
    } });
    const building = api.ensureEmbeddingIndex(world());
    await within(waiting.promise);
    api.stopEmbeddingIndexing();
    const result = await building;
    assert.equal(result.status, 'stopped');
    assert.equal(runtime.embeddingIndex.status, 'stopped');
    assert.equal(inserts, 1);
});

test('pause ends a provider retry wait immediately without claiming unsaved records', async () => {
    const waiting = deferred();
    let inserts = 0;
    const { api, runtime } = harness(async url => {
        if (url.endsWith('/list')) return json([]);
        inserts++;
        return new Response('', { status: 503 });
    }, { setTimeout: (callback, delay) => {
        if (delay === 10000) waiting.resolve();
        return setTimeout(callback, delay);
    } });
    const building = api.ensureEmbeddingIndex(world());
    await within(waiting.promise);
    api.pauseEmbeddingIndexing();
    const result = await within(building);
    assert.equal(result.status, 'paused');
    assert.equal(runtime.embeddingIndex.indexed, 0);
    assert.equal(inserts, 1);
});

test('permanent authentication, model, and stored-vector failures remain actionable errors', async () => {
    for (const detail of ['No API key found', 'VLLM: Unauthorized 401', 'VLLM: Not Found 404 unknown model', 'Embedding vector dimensions do not match the stored index', 'Invalid vector item in Continuity Memory vector store']) {
        let inserts = 0;
        const { api } = harness(async url => {
            if (url.endsWith('/list')) return json([]);
            inserts++;
            return new Response(JSON.stringify({ error: detail }), { status: 500, headers: { 'content-type': 'application/json' } });
        });
        await assert.rejects(api.ensureEmbeddingIndex(world()), /Vector Storage insert failed/);
        assert.equal(inserts, 1);
    }
});


test('non-embedding modes preserve stored vectors without starting any build path', async () => {
    for (const mode of ['local', 'ai-expanded']) {
        const { api, settings } = harness(() => assert.fail('Unselected embeddings must not access vector storage'));
        settings.retrievalMode = mode;
        settings.embeddingProxyModel = ''; // No embedding configuration is needed.
        const memory = world();
        await api.ensureEmbeddingIndex(memory);
        await api.ensureEmbeddingIndex(memory, true);
        await api.resumeEmbeddingIndexing(memory);
        await api.rebuildEmbeddingIndex(memory);
        await api.ensureGenerationEmbeddingIndex(memory);
        api.scheduleEmbeddingIndexSync(memory, 0);
        await new Promise(resolve => setTimeout(resolve, 20));
    }
});

test('deselecting embeddings during a batch preserves stored vectors and stops further batches and cleanup', async () => {
    for (const mode of ['local', 'ai-expanded']) {
        const started = deferred(), release = deferred();
        const saved = new Set([-1]); // An old vector must survive as well.
        const calls = [];
        const { api, settings } = harness(async (url, options) => {
            const route = url.split('/').pop();
            calls.push(route);
            if (route === 'list') return json([...saved]);
            if (route === 'delete') {
                assert.equal(settings.retrievalMode, 'embedding-hybrid');
                for (const hash of JSON.parse(options.body).hashes) saved.delete(hash);
                return json({ ok: true });
            }
            assert.equal(route, 'insert', 'switching modes must not delete existing vectors');
            started.resolve();
            await release.promise;
            for (const item of JSON.parse(options.body).items) saved.add(item.hash);
            return json({ ok: true });
        });
        const memory = world();
        const building = api.ensureEmbeddingIndex(memory);
        await started.promise;
        settings.retrievalMode = mode;
        api.scheduleEmbeddingIndexSync(memory, 0);
        release.resolve();
        const result = await building;
        assert.equal(result.status, 'paused');
        assert.deepEqual(calls, ['list', 'insert']);
        assert.equal(saved.size, 41, 'keep the old vector and the completed current batch');
        assert.ok(saved.has(-1));

        // Selecting embeddings again can resume from the preserved batch.
        settings.retrievalMode = 'embedding-hybrid';
        await api.resumeEmbeddingIndexing(memory);
        assert.equal(saved.size, 85);
        assert.equal(calls.filter(route => route === 'insert').length, 3);
    }
});

test('deselecting embeddings while checking stored hashes prevents inserts and deletes', async () => {
    const started = deferred(), release = deferred();
    const { api, settings } = harness(async url => {
        assert.ok(url.endsWith('/list'));
        started.resolve();
        await release.promise;
        return json([-1]);
    });
    const building = api.ensureEmbeddingIndex(world());
    await started.promise;
    settings.retrievalMode = 'local';
    release.resolve();
    assert.equal((await building).status, 'paused');
});

test('deselecting embeddings clears queued builds even if embeddings are selected again before the timer fires', async () => {
    let calls = 0;
    const { api, settings } = harness(async () => { calls++; return json([]); });
    const memory = world();
    api.scheduleEmbeddingIndexSync(memory, 10);
    settings.retrievalMode = 'local';
    api.scheduleEmbeddingIndexSync(memory, 0);
    settings.retrievalMode = 'embedding-hybrid';
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(calls, 0);
});

test('deselecting embeddings releases provider retry backoff without retrying or deleting vectors', async () => {
    const waiting = deferred();
    const calls = [];
    const { api, settings } = harness(async url => {
        const route = url.split('/').pop();
        calls.push(route);
        if (route === 'list') return json([-1]);
        return new Response('', { status: 503 });
    }, { setTimeout: (callback, delay) => {
        if (delay === 10000) waiting.resolve();
        return setTimeout(callback, delay);
    } });
    const building = api.ensureEmbeddingIndex(world());
    await within(waiting.promise);
    settings.retrievalMode = 'local';
    api.scheduleEmbeddingIndexSync(world(), 0);
    assert.equal((await within(building)).status, 'paused');
    assert.deepEqual(calls, ['list', 'insert']);
});

test('index build retries transient failures during initial list and final stale-vector cleanup', async () => {
    const saved = new Set([-99]);
    let listAttempts = 0;
    let deleteAttempts = 0;
    const { api, runtime } = harness(async (url, options) => {
        const route = url.split('/').pop();
        if (route === 'list') {
            if (++listAttempts === 1) throw new TypeError('Failed to fetch');
            return json([...saved]);
        }
        if (route === 'insert') {
            for (const item of JSON.parse(options.body).items) saved.add(item.hash);
            return json({ ok: true });
        }
        if (route === 'delete') {
            if (++deleteAttempts === 1) return new Response('', { status: 504 });
            for (const hash of JSON.parse(options.body).hashes) saved.delete(hash);
            return json({ ok: true });
        }
        assert.fail(`Unexpected ${route}`);
    }, { setTimeout: (callback, delay) => setTimeout(callback, delay === 10000 ? 0 : delay) });
    const result = await api.ensureEmbeddingIndex(world());
    assert.equal(result.status, 'ready');
    assert.equal(runtime.embeddingIndex.status, 'ready');
    assert.equal(listAttempts, 2);
    assert.equal(deleteAttempts, 2);
    assert.equal(saved.has(-99), false);
    assert.equal(saved.size, 85);
});

test('returning from another app wakes an embedding retry wait immediately instead of waiting out backoff', async () => {
    const listeners = new Map();
    const doc = {
        hidden: true,
        addEventListener: (name, cb) => {
            if (!listeners.has(name)) listeners.set(name, new Set());
            listeners.get(name).add(cb);
        },
        removeEventListener: (name, cb) => listeners.get(name)?.delete(cb),
    };
    const waiting = deferred();
    const saved = new Set();
    let inserts = 0;
    const { api, runtime } = harness(async (url, options) => {
        if (url.endsWith('/list')) return json([...saved]);
        inserts++;
        if (inserts === 1) throw new TypeError('Failed to fetch');
        for (const item of JSON.parse(options.body).items) saved.add(item.hash);
        return json({ ok: true });
    }, {
        document: doc,
        setTimeout: (callback, delay) => {
            if (delay === 10000) waiting.resolve();
            return setTimeout(callback, delay);
        },
    });
    const building = api.ensureEmbeddingIndex(world());
    await within(waiting.promise);
    doc.hidden = false;
    for (const cb of [...(listeners.get('visibilitychange') || [])]) cb();
    await within(building);
    assert.equal(runtime.embeddingIndex.status, 'ready');
    assert.equal(saved.size, 85);
    assert.equal(listeners.get('visibilitychange')?.size || 0, 0);
});

test('inspectEmbeddingIndex retries once after returning from background instead of marking an error', async () => {
    const listeners = new Map();
    const doc = {
        hidden: true,
        addEventListener: (name, cb) => {
            if (!listeners.has(name)) listeners.set(name, new Set());
            listeners.get(name).add(cb);
        },
        removeEventListener: (name, cb) => listeners.get(name)?.delete(cb),
    };
    const documents = buildEmbeddingDocuments(world());
    let lists = 0;
    const { api, runtime } = harness(async () => {
        lists++;
        if (lists === 1) throw new TypeError('Failed to fetch');
        return json(documents.map(item => item.hash));
    }, { document: doc });

    const inspecting = api.inspectEmbeddingIndex(runtime.world);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(lists, 1);
    assert.notEqual(runtime.embeddingIndex.status, 'error');
    doc.hidden = false;
    for (const cb of [...(listeners.get('visibilitychange') || [])]) cb();
    const result = await within(inspecting);
    assert.equal(lists, 2);
    assert.equal(result.status, 'ready');
    assert.equal(runtime.embeddingIndex.status, 'ready');
    assert.equal(listeners.get('visibilitychange')?.size || 0, 0);
});
