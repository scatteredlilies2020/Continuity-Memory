export const EMBEDDING_PROVIDERS = Object.freeze({
    PROXY: 'proxy',
    OPENROUTER: 'openrouter',
    VOYAGE: 'voyage',
});

export const DEFAULT_OPENAI_EMBEDDING_URL = 'https://api.openai.com';
export const DEFAULT_OPENROUTER_EMBEDDING_URL = 'https://openrouter.ai/api/v1';
export const DEFAULT_VOYAGE_EMBEDDING_URL = 'https://api.voyageai.com/v1';

// Voyage has no public model-list endpoint, so its selector uses this built-in
// catalog. Manual entry remains available for new or preview model IDs.
export const VOYAGE_EMBEDDING_MODELS = Object.freeze([
    'voyage-4-large',
    'voyage-4',
    'voyage-4-lite',
    'voyage-4-nano',
    'voyage-code-4',
    'voyage-finance-2',
    'voyage-law-2',
    'voyage-3-large',
    'voyage-3.5',
    'voyage-3.5-lite',
    'voyage-code-3',
]);

export function embeddingModelChoices(payload, currentModel = '') {
    const source = Array.isArray(payload) ? payload : Array.isArray(payload?.data) ? payload.data : [];
    const ids = [...new Set(source.map(item => String(typeof item === 'string' ? item : item?.id || '').trim()).filter(Boolean))];
    const embeddingIds = ids.filter(id => /(^|[\s/_.-])embed(ding|dings)?([\s/_.-]|$)/i.test(id));
    const discovered = embeddingIds.length ? embeddingIds : ids;
    const current = String(currentModel || '').trim();
    return [...new Set([current, ...discovered].filter(Boolean))].sort((left, right) => left.localeCompare(right));
}

function required(value, label) {
    const text = String(value || '').trim();
    if (!text) throw new Error(`${label} is required.`);
    return text;
}

export function resolveEmbeddingConnection(settings = {}) {
    if (settings.embeddingProvider === EMBEDDING_PROVIDERS.OPENROUTER) {
        const apiUrl = validatedEndpoint(settings.embeddingOpenRouterUrl || DEFAULT_OPENROUTER_EMBEDDING_URL, 'OpenRouter endpoint URL');
        return { source: 'openrouter', apiUrl };
    }
    if (settings.embeddingProvider === EMBEDDING_PROVIDERS.VOYAGE) {
        const apiUrl = validatedEndpoint(settings.embeddingVoyageUrl || DEFAULT_VOYAGE_EMBEDDING_URL, 'Voyage endpoint URL');
        return { source: 'voyage', apiUrl };
    }
    const apiUrl = validatedEndpoint(settings.embeddingProxyUrl || DEFAULT_OPENAI_EMBEDDING_URL, 'Embedding proxy URL');
    return { source: 'vllm', apiUrl };
}

export function resolveEmbeddingProvider(settings = {}) {
    const { source, apiUrl } = resolveEmbeddingConnection(settings);
    if (source === 'openrouter') {
        const model = required(settings.embeddingOpenRouterModel, 'OpenRouter embedding model');
        return {
            source: 'openrouter',
            body: { source: 'openrouter', model, apiUrl },
            fingerprint: `openrouter:${model}:${apiUrl}`,
            label: `OpenRouter · ${model}`,
        };
    }
    if (source === 'voyage') {
        const model = required(settings.embeddingVoyageModel, 'Voyage embedding model');
        const secretId = String(settings.embeddingVoyageSecretId || '').trim();
        return {
            source: 'voyage',
            body: { source: 'voyage', model, apiUrl, ...(secretId ? { secretId } : {}) },
            fingerprint: `voyage:${model}:${apiUrl}`,
            label: `Voyage AI · ${model}`,
        };
    }

    const model = required(settings.embeddingProxyModel, 'Proxy embedding model');
    return {
        source: 'vllm',
        body: { source: 'vllm', apiUrl, model },
        fingerprint: `proxy:${model}:${apiUrl}`,
        label: `Custom proxy · ${model}`,
    };
}

export function resolveIndexedEmbeddingProvider(settings, saved) {
    if (!saved) return resolveEmbeddingProvider(settings);
    const provider = resolveEmbeddingProvider({ ...settings,
        embeddingProvider: saved.source === 'openrouter' ? EMBEDDING_PROVIDERS.OPENROUTER
            : saved.source === 'voyage' ? EMBEDDING_PROVIDERS.VOYAGE : EMBEDDING_PROVIDERS.PROXY,
        embeddingProxyModel: saved.model, embeddingOpenRouterModel: saved.model, embeddingVoyageModel: saved.model,
    });
    return { ...provider, label: `${provider.label} (saved with this index)` };
}

function validatedEndpoint(value, label) {
    const apiUrl = required(value, label).replace(/\/+$/, '');
    let parsed;
    try { parsed = new URL(apiUrl); }
    catch { throw new Error(`${label} must be a valid URL.`); }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw new Error(`${label} must use HTTP or HTTPS.`);
    }
    return apiUrl;
}
