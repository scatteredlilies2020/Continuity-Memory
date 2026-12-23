import assert from 'node:assert/strict';
import test from 'node:test';
import { EMBEDDING_REQUEST_TIMEOUT_MS, getProxyBatchVector, proxyEmbeddingUrl, proxyEmbeddingUrls } from '../plugin/proxy-embeddings.js';
import { getModelCatalog } from '../plugin/model-discovery.js';
import { hostEmbedTexts } from '../plugin/vector-store.js';

test('proxy embeddings support regular ST base URLs and fork reverse-proxy prefixes', () => {
    for (const [base, endpoint] of [
        ['https://api.openai.com', 'https://api.openai.com/v1/embeddings'],
        ['https://api.openai.com/', 'https://api.openai.com/v1/embeddings'],
        ['https://api.openai.com/v1', 'https://api.openai.com/v1/embeddings'],
        ['https://api.openai.com/v1/', 'https://api.openai.com/v1/embeddings'],
        ['http://127.0.0.1:17777/cute/openai', 'http://127.0.0.1:17777/cute/openai/v1/embeddings'],
        ['http://127.0.0.1:17777/cute/openai/v1///', 'http://127.0.0.1:17777/cute/openai/v1/embeddings'],
        ['https://proxy.example/prefix/v1?region=test', 'https://proxy.example/prefix/v1/embeddings?region=test'],
    ]) assert.equal(proxyEmbeddingUrl(base).href, endpoint);
});

test('proxy embedding layouts keep the prefix and fall back to the server root', () => {
    assert.deepEqual(
        proxyEmbeddingUrls('http://127.0.0.1:17777/cute/qwen').map(url => url.href),
        ['http://127.0.0.1:17777/cute/qwen/v1/embeddings', 'http://127.0.0.1:17777/v1/embeddings']);
    assert.deepEqual(
        proxyEmbeddingUrls('http://127.0.0.1:17777/cute/qwen/v1').map(url => url.href),
        ['http://127.0.0.1:17777/cute/qwen/v1/embeddings', 'http://127.0.0.1:17777/v1/embeddings']);
    assert.deepEqual(
        proxyEmbeddingUrls('https://api.openai.com').map(url => url.href),
        ['https://api.openai.com/v1/embeddings']);
    assert.deepEqual(
        proxyEmbeddingUrls('https://api.openai.com/v1').map(url => url.href),
        ['https://api.openai.com/v1/embeddings']);
    assert.deepEqual(
        proxyEmbeddingUrls('https://api.openai.com/v1/embeddings').map(url => url.href),
        ['https://api.openai.com/v1/embeddings']);
});

test('proxy model discovery preserves the prefix and uses the embedding credentials', async () => {
    const base = 'http://127.0.0.1:17777/cute/qwen/v1/';
    const directories = { root: 'test-user' };
    const payload = { data: [{ id: 'qwen3.7-text-embedding-flash' }] };
    const host = {
        setAdditionalHeadersByType(headers, type, apiUrl, dirs) {
            assert.equal(type, 'vllm');
            assert.equal(apiUrl, base);
            assert.equal(dirs, directories);
            headers.Authorization = 'Bearer test-key';
        },
        async fetch(url, options) {
            assert.equal(url.href, 'http://127.0.0.1:17777/cute/qwen/v1/models');
            assert.equal(options.headers.Authorization, 'Bearer test-key');
            return { ok: true, json: async () => payload };
        },
    };
    const connection = { source: 'vllm', apiUrl: base, embeddings: true };
    assert.deepEqual(await getModelCatalog(connection, directories, host), payload);
    host.fetch = async () => ({ ok: false, status: 404, statusText: 'Not Found' });
    await assert.rejects(getModelCatalog(connection, directories, host), { status: 502, message: /HTTP 404 Not Found/ });
});

test('OpenRouter vector requests use the same custom base as discovery', async () => {
    const provider = { source: 'openrouter', apiUrl: 'https://proxy.example/router/api/v1/', model: 'test-embedding' };
    const host = {
        readKey: () => 'test-key',
        setAdditionalHeadersByType() {},
        async fetch(url, options) {
            assert.equal(url.href, 'https://proxy.example/router/api/v1/embeddings');
            assert.equal(options.headers.Authorization, 'Bearer test-key');
            assert.equal(JSON.parse(options.body).model, provider.model);
            return { ok: true, json: async () => ({ data: [{ index: 0, embedding: [1] }] }) };
        },
    };
    assert.deepEqual(await hostEmbedTexts({ provider, texts: ['test'], directories: {} }, { loadProxyHost: async () => host }), [[1]]);
});

test('Voyage embeddings send query or document input_type and read the selected key ID', async () => {
    const provider = { source: 'voyage', model: 'voyage-4', apiUrl: 'https://proxy.example/voyage' };
    const directories = { root: 'test-user' };
    const bodies = [];
    const host = {
        readKey(dirs, source, secretId) {
            assert.equal(dirs, directories);
            assert.equal(source, 'voyage');
            assert.equal(secretId, 'saved-voyage-secret');
            return 'voyage-key';
        },
        setAdditionalHeadersByType(headers, type, apiUrl, dirs) {
            assert.equal(type, 'voyage');
            assert.equal(apiUrl, provider.apiUrl);
            assert.equal(dirs, directories);
        },
        async fetch(url, options) {
            assert.equal(url.href, 'https://proxy.example/voyage/v1/embeddings');
            assert.equal(options.headers.Authorization, 'Bearer voyage-key');
            bodies.push(JSON.parse(options.body));
            return { ok: true, json: async () => ({ data: [{ index: 0, embedding: [3] }] }) };
        },
    };
    const loadProxyHost = async () => host;
    assert.deepEqual(await hostEmbedTexts({ provider, texts: ['stored memory'], directories, isQuery: false, secretId: 'saved-voyage-secret' }, { loadProxyHost }), [[3]]);
    assert.deepEqual(await hostEmbedTexts({ provider, texts: ['search query'], directories, isQuery: true, secretId: 'saved-voyage-secret' }, { loadProxyHost }), [[3]]);
    assert.deepEqual(bodies, [
        { input: ['stored memory'], model: 'voyage-4', input_type: 'document' },
        { input: ['search query'], model: 'voyage-4', input_type: 'query' },
    ]);
});

test('Voyage requests never borrow another custom-slot key when no Voyage key is saved', async () => {
    let calls = 0;
    const host = {
        readKey() { throw new Error('no secret should be read'); },
        setAdditionalHeadersByType() {},
        async fetch() { calls++; throw new Error('no request should be made'); },
    };
    await assert.rejects(
        hostEmbedTexts({
            provider: { source: 'voyage', model: 'voyage-4', apiUrl: 'https://api.voyageai.com/v1' },
            texts: ['stored memory'], directories: {}, isQuery: false,
        }, { loadProxyHost: async () => host }),
        error => error.status === 400 && /No Voyage AI API key is saved/.test(error.message),
    );
    assert.equal(calls, 0);
});

test('host embedding batches preserve prefixes, model, ST auth headers, and vector order', async () => {
    const provider = { source: 'vllm', apiUrl: 'https://proxy.example/prefix/v1/', model: 'embed-model' };
    const directories = { root: 'test-user' };
    const texts = Array.from({ length: 23 }, (_, index) => `text-${index}`);
    const calls = [];
    let loads = 0;
    const vectors = await hostEmbedTexts({ provider, texts, directories }, {
        loadProxyHost: async () => {
            loads++;
            return {
                setAdditionalHeadersByType(headers, type, apiUrl, dirs) {
                    assert.equal(type, 'vllm');
                    assert.equal(apiUrl, provider.apiUrl);
                    assert.equal(dirs, directories);
                    headers.Authorization = 'Bearer test-only-key';
                    headers['X-Proxy'] = 'test-override';
                },
                async fetch(url, options) {
                    assert.equal(url.href, 'https://proxy.example/prefix/v1/embeddings');
                    assert.equal(options.method, 'POST');
                    assert.equal(options.headers['Content-Type'], 'application/json');
                    assert.equal(options.headers.Authorization, 'Bearer test-only-key');
                    assert.equal(options.headers['X-Proxy'], 'test-override');
                    const body = JSON.parse(options.body);
                    assert.equal(body.model, provider.model);
                    calls.push(body.input);
                    return { ok: true, json: async () => ({ data: body.input.map((text, index) => ({ index, embedding: [Number(text.split('-')[1])] })).reverse() }) };
                },
            };
        },
    });
    assert.equal(loads, 1);
    assert.deepEqual(calls.map(batch => batch.length), [10, 10, 3]);
    assert.deepEqual(vectors, texts.map((_, index) => [index]));
});

test('proxy 404 falls back once to the server root endpoint', async () => {
    const calls = [];
    const host = {
        setAdditionalHeadersByType() {},
        async fetch(url) {
            calls.push(url.href);
            if (url.href === 'http://127.0.0.1:17777/cute/qwen/v1/embeddings') {
                return { ok: false, status: 404, statusText: 'Not Found', text: async () => '{"error":"Not found"}' };
            }
            return { ok: true, json: async () => ({ data: [{ index: 0, embedding: [7] }] }) };
        },
    };
    const vector = await getProxyBatchVector(['test'], { apiUrl: 'http://127.0.0.1:17777/cute/qwen', model: 'embed-model' }, {}, host);
    assert.deepEqual(vector, [[7]]);
    assert.deepEqual(calls, ['http://127.0.0.1:17777/cute/qwen/v1/embeddings', 'http://127.0.0.1:17777/v1/embeddings']);
});

test('proxy failures other than a missing endpoint are never retried', async () => {
    let calls = 0;
    const host = {
        setAdditionalHeadersByType() {},
        async fetch() {
            calls++;
            return { ok: false, status: 500, statusText: 'Internal Server Error', text: async () => '{"error":"boom"}' };
        },
    };
    await assert.rejects(getProxyBatchVector(['test'], { apiUrl: 'https://proxy.example/prefix', model: 'embed-model' }, {}, host), /500 Internal Server Error.*boom/);
    assert.equal(calls, 1);
});

test('proxy failures retain the upstream status when every layout is missing', async () => {
    let calls = 0;
    const host = {
        setAdditionalHeadersByType() {},
        async fetch() {
            calls++;
            return { ok: false, status: 404, statusText: 'Not Found', text: async () => '{"error":"Not found"}' };
        },
    };
    await assert.rejects(getProxyBatchVector(['test'], { apiUrl: 'https://proxy.example/prefix', model: 'embed-model' }, {}, host), /404 Not Found.*Not found/);
    assert.equal(calls, 2);
});

test('proxy embeddings reject malformed response data', async () => {
    await assert.rejects(getProxyBatchVector(['test'], { apiUrl: 'https://proxy.example', model: 'embed-model' }, {}, {
        setAdditionalHeadersByType() {},
        fetch: async () => ({ ok: true, json: async () => ({ error: 'invalid response' }) }),
    }), /API response was not an array/);
});

test('the provider request bound matches the browser’s 45-second vector request budget', () => {
    assert.equal(EMBEDDING_REQUEST_TIMEOUT_MS, 65000);
});

test('each provider request is cancellable, and a request that answers within the bound is kept', async () => {
    const signals = [];
    const host = {
        setAdditionalHeadersByType() {},
        async fetch(url, options) {
            assert.ok(options.signal instanceof AbortSignal);
            signals.push(options.signal);
            await new Promise(resolve => setTimeout(resolve, 25));
            return { ok: true, json: async () => ({ data: [{ index: 0, embedding: [Number(options.signal.aborted)] }] }) };
        },
    };
    assert.deepEqual(await getProxyBatchVector(['test'], { apiUrl: 'https://proxy.example', model: 'embed-model' }, {}, host, { timeoutMs: 4000 }), [[0]]);
    assert.equal(signals.length, 1);
    assert.equal(signals[0].aborted, false, 'the bound is cleared once the request has answered');
});

test('a provider request that never answers is abandoned at the bound instead of waiting on the socket', { timeout: 2000 }, async t => {
    // A real pending fetch has a socket; keep this mock alive while the
    // unref'ed production timeout runs.
    const socket = setInterval(() => {}, 1000);
    t.after(() => clearInterval(socket));
    let signal;
    let attempts = 0;
    const host = {
        setAdditionalHeadersByType() {},
        fetch(url, options) {
            attempts++;
            signal = options.signal;
            // Like a real fetch, it only settles once its signal is aborted.
            return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true }));
        },
    };
    await assert.rejects(
        getProxyBatchVector(['test'], { apiUrl: 'http://127.0.0.1:17777/cute/qwen', model: 'embed-model' }, {}, host, { timeoutMs: 20 }),
        error => error.status === 504 && /VLLM: Failed to get vector for text: timed out after/.test(error.message),
    );
    assert.equal(signal.aborted, true);
    assert.equal(attempts, 1, 'an abandoned request is not retried on the backup endpoint');
});
