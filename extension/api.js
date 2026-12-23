import { getRequestHeaders } from '/script.js';
import { createFileStorageApi } from './file-storage.js?v=0.15.0-testing.30&stored-identity=1&auto-capacity=1';
import { withoutUnsealedJournal } from './replay-journal.js';
import { migrateLegacyBeliefs } from './attributed-beliefs.js';
import { localRequest } from './local-request.js?pending-recovery=1&mobile-resume=1';

const BASE = '/api/plugins/continuity-memory';
// Listing the library and opening one memory read everything stored for this
// user. On a phone that can take longer than a status request, so these reads
// wait longer before the browser abandons work the server is already doing.
const LIBRARY_READ_TIMEOUT_MS = 45000;
const fileApi = createFileStorageApi({ requestHeaders: getRequestHeaders });
let backendPromise;

async function request(path, options = {}) {
    const { timeoutMs, ...init } = options;
    const { response, text } = await localRequest(`${BASE}${path}`, {
        ...init,
        headers: options.body ? getRequestHeaders() : undefined,
    }, timeoutMs);
    let payload;
    try {
        payload = text ? JSON.parse(text) : {};
    } catch {
        payload = { error: text || response.statusText };
    }
    if (!response.ok) {
        const error = new Error(payload.error || `${response.status} ${response.statusText}`);
        error.status = response.status;
        throw error;
    }
    return payload;
}

const pluginApi = {
    health: () => request('/health'),
    getStoragePolicy: () => request('/storage-policy'),
    saveStoragePolicy: policy => request('/storage-policy', { method: 'PUT', body: JSON.stringify(policy) }),
    getStorageMigration: () => request('/storage-migration'),
    checkAllStorage: () => request('/storage-migration', { method: 'POST', body: JSON.stringify({}) }),
    getStorageUsage: () => request('/storage-usage', { timeoutMs: LIBRARY_READ_TIMEOUT_MS }),
    cleanupStorage: plan => request('/storage-cleanup', { method: 'POST', body: JSON.stringify(plan) }),
    listWorlds: () => request('/worlds', { timeoutMs: LIBRARY_READ_TIMEOUT_MS }),
    getWorld: id => request(`/worlds/${encodeURIComponent(id)}`, { timeoutMs: LIBRARY_READ_TIMEOUT_MS }),
    createWorld: name => request('/worlds', { method: 'POST', body: JSON.stringify({ name }) }),
    saveWorld: world => request(`/worlds/${encodeURIComponent(world.id)}`, { method: 'PUT', body: JSON.stringify(withoutUnsealedJournal(world)) }),
    commitDigest: (id, commit) => request(`/worlds/${encodeURIComponent(id)}/digest-commits`, { method: 'POST', body: JSON.stringify(commit) }),
    deleteWorld: id => request(`/worlds/${encodeURIComponent(id)}`, { method: 'DELETE', body: JSON.stringify({}) }),
    importWorld: world => request('/import', { method: 'POST', body: JSON.stringify({ world }) }),
    migrateWorld: world => request('/migrate-world', { method: 'POST', body: JSON.stringify({ world }) }),
    recoverWorld: world => request('/recover-world', { method: 'POST', body: JSON.stringify({ world }) }),
    startExtractionJob: job => request('/extraction-jobs', { method: 'POST', body: JSON.stringify(job) }),
    getExtractionJob: id => request(`/extraction-jobs/${encodeURIComponent(id)}`),
    listExtractionJobs: ({ worldId = '', chatKey = '' } = {}) => request(`/extraction-jobs?worldId=${encodeURIComponent(worldId)}&chatKey=${encodeURIComponent(chatKey)}`),
    lockExtractionJob: scope => request('/extraction-jobs/lock', { method: 'POST', body: JSON.stringify(scope) }),
    cancelExtractionJob: (id, { unlessPinned = false } = {}) => request(`/extraction-jobs/${encodeURIComponent(id)}?unlessPinned=${unlessPinned}`, { method: 'DELETE', body: JSON.stringify({}) }),
};

async function getBackend() {
    if (!backendPromise) {
        backendPromise = (async () => {
            try {
                const health = await pluginApi.health();
                return { api: pluginApi, health };
            } catch (error) {
                // A disconnected phone or restarting server does not prove
                // the plugin is absent. Retry discovery on the next call.
                if (error.status !== 404) throw error;
                return { api: fileApi, health: null };
            }
        })().catch(error => {
            backendPromise = null;
            throw error;
        });
    }
    return await backendPromise;
}

function sameWorldSummary(current, legacy) {
    return current?.id === legacy?.id
        && current?.name === legacy?.name
        && Number(current?.revision || 0) === Number(legacy?.revision || 0)
        && String(current?.updatedAt || '') === String(legacy?.updatedAt || '')
        && JSON.stringify(current?.counts || {}) === JSON.stringify(legacy?.counts || {});
}

async function migrateAndRetireLegacyWorld(id) {
    const legacy = await fileApi.getWorld(id);
    const migrated = await pluginApi.migrateWorld(legacy.world);
    if (!migrated?.verified) return migrated;
    await fileApi.deleteWorld(id);
    console.info(`[Continuity] Verified world ${id} in detached server storage and retired its former file-storage copy.`);
    return migrated;
}

async function call(method, ...args) {
    const backend = await getBackend();
    // Backend discovery is cached; connection health must be checked afresh.
    if (method === 'health') return await backend.api.health();
    if (backend.api === pluginApi && method === 'listWorlds') {
        let [current, legacy] = await Promise.all([pluginApi.listWorlds(), fileApi.listWorlds()]);
        const currentById = new Map(current.worlds.map(world => [world.id, world]));
        let migratedAny = false;
        for (const world of legacy.worlds) {
            const detached = currentById.get(world.id);
            if (detached && !sameWorldSummary(detached, world)) continue;
            try {
                const migrated = await migrateAndRetireLegacyWorld(world.id);
                migratedAny ||= Boolean(migrated?.verified);
            } catch (error) {
                console.warn(`[Continuity] Could not safely migrate legacy world ${world.id}; its source files were preserved.`, error);
            }
        }
        if (migratedAny) [current, legacy] = await Promise.all([pluginApi.listWorlds(), fileApi.listWorlds()]);
        const worlds = new Map(legacy.worlds.map(world => [world.id, world]));
        for (const world of current.worlds) worlds.set(world.id, world);
        return { ok: true, worlds: [...worlds.values()].sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))) };
    }
    if (backend.api === pluginApi && method === 'deleteWorld') {
        const result = await pluginApi.deleteWorld(...args);
        try { await fileApi.deleteWorld(...args); }
        catch (error) { if (error.status !== 404) console.warn('[Continuity] Could not remove the retired file-storage copy.', error); }
        return result;
    }
    let result;
    try {
        result = await backend.api[method](...args);
    } catch (error) {
        if (backend.api !== pluginApi || method !== 'getWorld' || error.status !== 404) throw error;
        result = await migrateAndRetireLegacyWorld(...args);
    }
    if (result?.world) migrateLegacyBeliefs(result.world);
    return result;
}

export const api = {
    health: () => call('health'),
    getStoragePolicy: () => pluginApi.getStoragePolicy(),
    saveStoragePolicy: policy => pluginApi.saveStoragePolicy(policy),
    getStorageMigration: () => pluginApi.getStorageMigration(),
    checkAllStorage: () => pluginApi.checkAllStorage(),
    getStorageUsage: () => pluginApi.getStorageUsage(),
    cleanupStorage: plan => pluginApi.cleanupStorage(plan),
    listWorlds: () => call('listWorlds'),
    getWorld: id => call('getWorld', id),
    createWorld: name => call('createWorld', name),
    saveWorld: world => call('saveWorld', world),
    commitDigest: (id, commit) => call('commitDigest', id, commit),
    deleteWorld: id => call('deleteWorld', id),
    importWorld: world => call('importWorld', world),
    recoverWorld: world => call('recoverWorld', world),
    startExtractionJob: job => call('startExtractionJob', job),
    getExtractionJob: id => call('getExtractionJob', id),
    listExtractionJobs: filter => call('listExtractionJobs', filter),
    lockExtractionJob: scope => call('lockExtractionJob', scope),
    cancelExtractionJob: (id, options) => call('cancelExtractionJob', id, options),
};
