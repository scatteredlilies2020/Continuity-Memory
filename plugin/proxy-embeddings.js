import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Endpoint layouts that already answered successfully, keyed by provider and
 * base URL. Lets a proxied setup skip the failing probe on later batches.
 */
const resolvedEmbeddingEndpoints = new Map();

// The browser gives up on a retrieval lookup after 60 seconds and a vector
// request after 65 seconds. Keep a slightly longer server cap so a slow I2P
// tunnel connect can finish and report its own result before the socket is
// abandoned.
export const EMBEDDING_REQUEST_TIMEOUT_MS = 65000;

async function fetchWithin(host, url, options, name, timeoutMs) {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
    }, timeoutMs);
    // A settled request must not keep a test process or a stopping server alive.
    timer.unref?.();
    const abandoned = new Promise((_, reject) => {
        controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
    });
    try {
        return await Promise.race([host.fetch(url, { ...options, signal: controller.signal }), abandoned]);
    } catch (error) {
        if (timedOut) {
            throw Object.assign(
                new Error(`${name}: Failed to get vector for text: timed out after ${Math.round(timeoutMs / 1000)} seconds (request abandoned)`),
                { status: 504 },
            );
        }
        throw error;
    } finally {
        clearTimeout(timer);
    }
}

export function connectionApiUrl(apiUrl, resource, { appendVersion = false } = {}) {
    const url = new URL(apiUrl);
    const base = url.pathname.replace(/\/+$/, '');
    const prefix = appendVersion && !base.endsWith('/v1') ? `${base}/v1` : base;
    url.pathname = `${prefix}/${resource}`;
    return url;
}

// Match ST's base-URL convention while preserving reverse-proxy prefixes.
export function proxyEmbeddingUrl(apiUrl) {
    return proxyEmbeddingUrls(apiUrl)[0];
}

/**
 * Builds the ordered embedding endpoints for a vLLM-compatible base URL.
 *
 * The saved URL is honored as a base: a reverse-proxy prefix such as
 * `http://host:17777/cute/qwen` is kept, and `/v1` is only added when missing.
 * The plain `/v1/embeddings` at the server root is kept as a backup so regular
 * non-proxied servers (and proxies without a prefix) keep working.
 * @param {string} apiUrl - Saved connection URL
 * @returns {URL[]} - Candidate endpoints, most specific first
 */
export function proxyEmbeddingUrls(apiUrl) {
    const url = new URL(apiUrl);
    const base = url.pathname.replace(/\/+$/, '');
    /** @type {URL[]} */
    const urls = [];

    const add = (pathname) => {
        const candidate = new URL(url.href);
        candidate.pathname = pathname;
        if (!urls.some(existing => existing.href === candidate.href)) urls.push(candidate);
    };

    if (base.endsWith('/embeddings')) add(base);
    else if (base.endsWith('/v1')) add(`${base}/embeddings`);
    else add(`${base}/v1/embeddings`);

    // Backup: the endpoint directly at the server root.
    add('/v1/embeddings');

    return urls;
}

export async function loadProxyEmbeddingHost() {
    const root = process.cwd();
    const require = createRequire(path.join(root, 'package.json'));
    const [{ default: fetch }, { setAdditionalHeadersByType }, secrets, { OPENROUTER_HEADERS }] = await Promise.all([
        import(pathToFileURL(require.resolve('node-fetch')).href),
        import(pathToFileURL(path.join(root, 'src', 'additional-headers.js')).href),
        import(pathToFileURL(path.join(root, 'src', 'endpoints', 'secrets.js')).href),
        import(pathToFileURL(path.join(root, 'src', 'constants.js')).href),
    ]);
    function readKey(directories, source, secretId) {
        const slot = source === 'openrouter' ? secrets.SECRET_KEYS.OPENROUTER : secrets.SECRET_KEYS.CUSTOM;
        if (secrets.SecretManager) return new secrets.SecretManager(directories).readSecret(slot, secretId || null);
        return secrets.readSecret(directories, slot, secretId || undefined);
    }
    return { fetch, setAdditionalHeadersByType, readKey, openRouterHeaders: OPENROUTER_HEADERS };
}

export function setConnectionHeaders(headers, { source, apiUrl, secretId }, directories, host) {
    if (source === 'openrouter') Object.assign(headers, host.openRouterHeaders);
    if (source === 'voyage' && !secretId) {
        // SillyTavern has no Voyage slot; its CUSTOM slot belongs to other
        // connections, so an unsaved Voyage key must never borrow one.
        throw Object.assign(new Error('No Voyage AI API key is saved for this connection. Enter a key in Continuity Memory embedding settings.'), { status: 400 });
    }
    if (source !== 'vllm') {
        const key = host.readKey(directories, source, secretId);
        if (key) headers.Authorization = `Bearer ${key}`;
        else if (secretId) throw Object.assign(new Error('The saved API key for this connection was not found. Save the key again.'), { status: 400 });
    }
    host.setAdditionalHeadersByType(headers, source, apiUrl, directories);
}

/**
 * Orders candidates so the layout that worked last time is tried first.
 * @param {URL[]} candidates - Endpoints built from the saved URL
 * @param {string} known - Previously resolved endpoint
 * @returns {URL[]} - Candidates, best known first
 */
function preferKnownEndpoint(candidates, known) {
    const index = known ? candidates.findIndex(candidate => candidate.href === known) : -1;
    if (index <= 0) return candidates;
    return [candidates[index], ...candidates.slice(0, index), ...candidates.slice(index + 1)];
}

export async function getProxyBatchVector(texts, provider, directories, host, { timeoutMs = EMBEDDING_REQUEST_TIMEOUT_MS, isQuery = false } = {}) {
    const bound = Number(timeoutMs) > 0 ? Number(timeoutMs) : EMBEDDING_REQUEST_TIMEOUT_MS;
    const headers = { 'Content-Type': 'application/json' };
    const source = provider.source || 'vllm';
    setConnectionHeaders(headers, { ...provider, source }, directories, host);
    const name = source === 'vllm' ? 'VLLM' : source === 'voyage' ? 'Voyage' : 'OpenRouter';
    const cacheKey = `${source}|${provider.apiUrl}`;
    const candidates = preferKnownEndpoint(
        source === 'vllm' ? proxyEmbeddingUrls(provider.apiUrl)
            : [connectionApiUrl(provider.apiUrl, 'embeddings', { appendVersion: source === 'voyage' })],
        resolvedEmbeddingEndpoints.get(cacheKey));
    const requestBody = source === 'voyage'
        ? { input: texts, model: provider.model, input_type: isQuery ? 'query' : 'document' }
        : { input: texts, model: provider.model };
    /** @type {Error | undefined} */
    let lastError;
    for (const url of candidates) {
        const response = await fetchWithin(host, url, {
            method: 'POST',
            headers,
            body: JSON.stringify(requestBody),
        }, name, bound);
        if (!response.ok) {
            lastError = new Error(`${name}: Failed to get vector for text: ${response.status} ${response.statusText} ${await response.text()}`);
            // Only a missing endpoint means the layout is wrong. Surface everything else as-is.
            if (response.status !== 404 || url === candidates[candidates.length - 1]) throw lastError;
            continue;
        }
        resolvedEmbeddingEndpoints.set(cacheKey, url.href);
        const data = await response.json();
        if (!Array.isArray(data?.data)) throw new Error('API response was not an array');
        return data.data.sort((left, right) => left.index - right.index).map(item => item.embedding);
    }
    throw lastError;
}