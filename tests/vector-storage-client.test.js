import assert from 'node:assert/strict';
import test from 'node:test';
import { createVectorStorageRequester, EMBEDDING_PREPARE_TIMEOUT_MS, vectorStorageError } from '../extension/vector-storage-client.js';

function response(status) {
    return { ok: status >= 200 && status < 300, status };
}

test('vector errors expose server validation details and preserve HTTP status', async () => {
    const error = await vectorStorageError('purge', {
        status: 400, statusText: 'Bad Request',
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ error: 'Collection ID is invalid' }),
    });
    assert.equal(error.status, 400);
    assert.match(error.message, /purge failed \(400 Bad Request\): Collection ID is invalid/);
    const malformed = await vectorStorageError('list', {
        status: 503, headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => { throw new SyntaxError('bad JSON'); },
    });
    assert.equal(malformed.status, 503);
});

test('vector client falls back to native SillyTavern storage when the optional CM plugin is absent', async () => {
    const calls = [];
    const request = createVectorStorageRequester(async url => {
        calls.push(url);
        return response(url.startsWith('/api/plugins/') ? 404 : 200);
    });

    assert.equal((await request('list', {})).status, 200);
    assert.equal((await request('insert', {})).status, 200);
    assert.deepEqual(calls, [
        '/api/plugins/continuity-memory/vectors/native/list',
        '/api/vector/list',
        '/api/vector/insert',
    ]);
});

test('vector client keeps all operations on CM storage when its plugin is available', async () => {
    const calls = [];
    const request = createVectorStorageRequester(async url => {
        calls.push(url);
        return response(200);
    });

    await request('list', {});
    await request('delete', {});
    assert.deepEqual(calls, [
        '/api/plugins/continuity-memory/vectors/native/list',
        '/api/plugins/continuity-memory/vectors/native/delete',
    ]);
});

test('vector client does not hide real CM storage errors behind another backend', async () => {
    const calls = [];
    const request = createVectorStorageRequester(async url => {
        calls.push(url);
        return response(500);
    });

    assert.equal((await request('list', {})).status, 500);
    assert.deepEqual(calls, ['/api/plugins/continuity-memory/vectors/native/list']);
});

test('synced embedding model check gives local storage 45 s by default', () => {
    assert.equal(EMBEDDING_PREPARE_TIMEOUT_MS, 45000);
});

test('synced embedding model check times out while hidden instead of waiting for return', async t => {
    const doc = { hidden: true };
    const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', { configurable: true, value: doc });
    t.after(() => original ? Object.defineProperty(globalThis, 'document', original) : delete globalThis.document);

    let attempts = 0;
    const request = createVectorStorageRequester((_url, init) => {
        attempts++;
        return new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
        });
    });

    await assert.rejects(request.prepare('continuity_hidden', { timeoutMs: 15 }), /Synced embedding model check timed out/);
    assert.equal(attempts, 1);
    assert.equal(request.providerFor('continuity_hidden'), null);
});

test('synced embedding model check still times out promptly when the tab stayed visible', async () => {
    let attempts = 0;
    const request = createVectorStorageRequester((_url, init) => {
        attempts++;
        return new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
        });
    });
    await assert.rejects(request.prepare('continuity_visible', { timeoutMs: 15 }), /Synced embedding model check timed out/);
    assert.equal(attempts, 1);
});

test('synced embedding model check reports a failed hidden read without waiting for visibility', async t => {
    const doc = { hidden: true };
    const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', { configurable: true, value: doc });
    t.after(() => original ? Object.defineProperty(globalThis, 'document', original) : delete globalThis.document);

    const request = createVectorStorageRequester(async () => { throw new TypeError('Failed to fetch'); });
    await assert.rejects(request.prepare('continuity_hidden_fail', { timeoutMs: 50 }), /Failed to fetch/);
});

test('synced embedding model check cancels a hidden read on abort', async t => {
    const doc = { hidden: true };
    const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', { configurable: true, value: doc });
    t.after(() => original ? Object.defineProperty(globalThis, 'document', original) : delete globalThis.document);

    const request = createVectorStorageRequester((_url, init) => new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
    }));
    const controller = new AbortController();
    const pending = request.prepare('continuity_cancel', { signal: controller.signal, timeoutMs: 500 });
    await new Promise(resolve => setTimeout(resolve, 20));
    controller.abort(new DOMException('Stopped', 'AbortError'));
    await assert.rejects(pending, { name: 'AbortError' });
});
