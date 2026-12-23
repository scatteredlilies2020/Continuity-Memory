import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { embeddingModelChoices, resolveEmbeddingProvider } from '../extension/embedding-provider.js';

test('resolves a standalone OpenAI-compatible proxy provider', () => {
    const provider = resolveEmbeddingProvider({
        embeddingProvider: 'proxy',
        embeddingProxyUrl: 'https://proxy.example/openai/',
        embeddingProxyModel: 'text-embedding-3-small',
    });
    assert.equal(provider.source, 'vllm');
    assert.deepEqual(provider.body, {
        source: 'vllm',
        apiUrl: 'https://proxy.example/openai',
        model: 'text-embedding-3-small',
    });
    assert.match(provider.label, /Custom proxy/);
});

test('defaults a blank proxy URL to the official OpenAI endpoint', () => {
    const provider = resolveEmbeddingProvider({
        embeddingProvider: 'proxy',
        embeddingProxyModel: 'text-embedding-3-small',
    });
    assert.equal(provider.body.apiUrl, 'https://api.openai.com');
});

test('resolves OpenRouter without any Vector Storage settings', () => {
    const provider = resolveEmbeddingProvider({
        embeddingProvider: 'openrouter',
        embeddingOpenRouterModel: 'openai/text-embedding-3-large',
    });
    assert.equal(provider.source, 'openrouter');
    assert.deepEqual(provider.body, {
        source: 'openrouter',
        model: 'openai/text-embedding-3-large',
        apiUrl: 'https://openrouter.ai/api/v1',
    });
});

test('allows an independent manual OpenRouter endpoint', () => {
    const provider = resolveEmbeddingProvider({
        embeddingProvider: 'openrouter',
        embeddingOpenRouterUrl: 'https://router.example/openai/',
        embeddingOpenRouterModel: 'vendor/embed-model',
    });
    assert.equal(provider.body.apiUrl, 'https://router.example/openai');
    assert.match(provider.fingerprint, /router\.example/);
});

test('resolves a Voyage AI provider with its default endpoint and optional saved key ID', () => {
    const provider = resolveEmbeddingProvider({
        embeddingProvider: 'voyage',
        embeddingVoyageModel: 'voyage-4',
        embeddingVoyageSecretId: 'saved-voyage-secret',
    });
    assert.equal(provider.source, 'voyage');
    assert.deepEqual(provider.body, {
        source: 'voyage',
        model: 'voyage-4',
        apiUrl: 'https://api.voyageai.com/v1',
        secretId: 'saved-voyage-secret',
    });
    assert.equal(provider.fingerprint, 'voyage:voyage-4:https://api.voyageai.com/v1');
    assert.match(provider.label, /Voyage AI/);
    const blankKey = resolveEmbeddingProvider({
        embeddingProvider: 'voyage',
        embeddingVoyageUrl: 'https://voyage-proxy.example/prefix/',
        embeddingVoyageModel: 'voyage-4-lite',
    });
    assert.deepEqual(blankKey.body, {
        source: 'voyage',
        model: 'voyage-4-lite',
        apiUrl: 'https://voyage-proxy.example/prefix',
    });
    assert.throws(() => resolveEmbeddingProvider({ embeddingProvider: 'voyage' }), /Voyage embedding model is required/);
});

test('rejects incomplete or unsafe proxy configuration', () => {
    assert.throws(() => resolveEmbeddingProvider({ embeddingProvider: 'proxy' }), /model is required/);
    assert.throws(() => resolveEmbeddingProvider({
        embeddingProvider: 'proxy',
        embeddingProxyUrl: 'file:///tmp/model',
        embeddingProxyModel: 'model',
    }), /HTTP or HTTPS/);
});

test('prefers discovered embedding models while retaining the coded model', () => {
    const models = embeddingModelChoices({ data: [
        { id: 'gpt-chat-only' },
        { id: 'text-embedding-3-large' },
        { id: 'text-embedding-3-small' },
    ] }, 'text-embedding-3-small');
    assert.deepEqual(models, ['text-embedding-3-large', 'text-embedding-3-small']);
});

test('falls back to all discovered models when providers do not label embeddings', () => {
    assert.deepEqual(embeddingModelChoices([{ id: 'model-b' }, { id: 'model-a' }]), ['model-a', 'model-b']);
});

test('all embedding model controls accept typed IDs while discovery remains optional', async () => {
    const html = await readFile(new URL('../extension/settings.html', import.meta.url), 'utf8');
    const ui = await readFile(new URL('../extension/ui.js', import.meta.url), 'utf8');
    for (const [provider, setting] of [['proxy', 'Proxy'], ['openrouter', 'OpenRouter'], ['voyage', 'Voyage']]) {
        const id = `continuity_embedding_${provider}_model`;
        assert.match(html, new RegExp(`<input[^>]+id="${id}"[^>]+type="text"[^>]+list="${id}_choices"`));
        assert.match(html, new RegExp(`<datalist id="${id}_choices">`));
        assert.match(ui, new RegExp(`setSetting\\('#${id}', 'embedding${setting}Model'`));
    }
});
