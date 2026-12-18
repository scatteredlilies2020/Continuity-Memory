import { getRequestHeaders, isGenerating } from '/script.js';
import { buildEmbeddingDocuments, buildEmbeddingQuery, semanticRanksFromResponse } from './embedding-index.js?v=0.15.0-testing.30&historical-recall=1';
import { resolveIndexedEmbeddingProvider } from './embedding-provider.js?portable-vectors=1';
import { getSettings } from './settings.js?v=0.15.0-testing.30&belief-wording=4&pending-recovery=1&historical-recall=1&events-rule=1';
import { onRuntimeChange, runtime, updateRuntime } from './runtime.js?v=0.15.0-testing.30&cancel-status=1';
import { createVectorStorageRequester, vectorStorageError } from './vector-storage-client.js?portable-vectors=1&cache-status=1&embedding-resume=1';
import { embeddingRetryDelay, isRetryableEmbeddingError } from './embedding-retry.js?v=0.15.0-testing.30';
import { checkRetrievalDeadline } from './retrieval-assist.js?bounded-recall=1&catchup-gate=1&embedding-resume=1';
import { asRoleplayBlockingError } from './generation-policy.js?v=0.15.0-testing.30';
import { embeddingCatchUpEligible, embeddingCoverageReady } from './embedding-policy.js?embedding-background=1&coverage-slack=1';
import { embeddingCollectionId as collectionId } from './embedding-portability.js?branch-vectors=1';
import { getProcessingCoverage } from './engine.js?v=0.15.0-testing.30&belief-wording=4&pending-recovery=1&output-recovery=2&mobile-recovery=1&output-planning=1&health-status=1&provenance-recovery=2&storage-recovery=1&historical-recall=1&continuity-recheck=1&storage-conversion=1&chronicle-defer=3&digest-narrative=1&build-memory-budget=3&custom-effort=1&pinned-builds=7&continuation-recap=1&recap-budget=1&events-rule=1&auto-capacity=1&mobile-resume=1';

const syncedIndexes = new Map();
const activeSyncs = new Map();
const activeWorldSyncs = new Map();
const queryCache = new Map();
const embeddingWorldNames = new Map();
const syncTimers = new Map();
const activeControllers = new Set();
const activeRestartWaiters = new Set();
// Hashes a running build knows are stored, by world id. An unchanged record
// keeps its hash across revisions, so an older revision's progress can count
// toward the current memory instead of holding replies until it restarts.
const buildRecords = new Map();
// Hashing every record is too slow to repeat on each runtime update while a
// reply waits, so each memory revision's records are hashed once.
const revisionRecords = new WeakMap();
const VECTOR_REQUEST_TIMEOUT_MS = 45000;
const EMBEDDING_INSERT_TIMEOUT_MS = 180000;
const EMBEDDING_STALL_RESTART_DELAY_MS = 10000;
const VECTOR_RESUME_GRACE_MS = 5000;
let indexingControl = 'running';
let memoryBuildHolds = 0;
let memoryBuildEpoch = 0;
const requestVectorStorage = createVectorStorageRequester();

function waitForVisiblePage(signal) {
    signal?.throwIfAborted();
    if (!globalThis.document?.hidden) return Promise.resolve();
    return new Promise((resolve, reject) => {
        const cleanup = () => {
            globalThis.document?.removeEventListener?.('visibilitychange', check);
            globalThis.removeEventListener?.('pageshow', check);
            globalThis.removeEventListener?.('focus', check);
            signal?.removeEventListener?.('abort', stop);
        };
        const check = () => {
            if (globalThis.document?.hidden) return;
            cleanup();
            resolve();
        };
        const stop = () => {
            cleanup();
            reject(signal.reason || new DOMException('Vector request stopped.', 'AbortError'));
        };
        globalThis.document?.addEventListener?.('visibilitychange', check);
        globalThis.addEventListener?.('pageshow', check);
        globalThis.addEventListener?.('focus', check);
        signal?.addEventListener?.('abort', stop, { once: true });
        check();
    });
}

function providerRequest(world = runtime.world) {
    if (world?.id) embeddingWorldNames.set(collectionId(world.id), String(world.name || world.id));
    const saved = world?.id && requestVectorStorage.providerFor(collectionId(world.id));
    const provider = resolveIndexedEmbeddingProvider(getSettings(), saved);
    const { source, model, apiUrl } = provider.body;
    return { ...provider, fingerprint: `portable:${JSON.stringify({ source, model, apiUrl })}` };
}

async function prepareProvider(world, signal) {
    await requestVectorStorage.prepare(collectionId(world.id), { headers: getRequestHeaders(), signal });
    return providerRequest(world);
}

async function vectorRequest(route, payload, signal, onDispatch) {
    const requestController = new AbortController();
    const timeoutMs = route === 'insert' ? EMBEDDING_INSERT_TIMEOUT_MS : VECTOR_REQUEST_TIMEOUT_MS;
    let timedOut = false;
    let hiddenSince = globalThis.document?.hidden ? Date.now() : null;
    let resumeGraceGranted = false;
    let deadline = Date.now() + timeoutMs;
    const forwardAbort = () => requestController.abort(signal?.reason || new DOMException('Vector request stopped.', 'AbortError'));
    if (signal?.aborted) forwardAbort();
    else signal?.addEventListener('abort', forwardAbort, { once: true });
    let timer = null;
    const grantResumeGrace = () => {
        if (hiddenSince === null || globalThis.document?.hidden) return false;
        hiddenSince = null;
        if (resumeGraceGranted || requestController.signal.aborted) return false;
        const graceMs = Math.min(timeoutMs, VECTOR_RESUME_GRACE_MS);
        if (deadline - Date.now() >= graceMs) return false;
        resumeGraceGranted = true;
        deadline = Date.now() + graceMs;
        globalThis.clearTimeout(timer);
        timer = globalThis.setTimeout(onTimeout, graceMs);
        return true;
    };
    const onTimeout = () => {
        if (hiddenSince !== null && !globalThis.document?.hidden && grantResumeGrace()) return;
        timedOut = true;
        requestController.abort(new DOMException('Vector request timed out.', 'TimeoutError'));
    };
    const onVisibility = () => {
        if (globalThis.document?.hidden) {
            if (hiddenSince === null) hiddenSince = Date.now();
            return;
        }
        grantResumeGrace();
    };
    const onPageHide = () => {
        if (hiddenSince === null) hiddenSince = Date.now();
    };
    globalThis.document?.addEventListener?.('visibilitychange', onVisibility);
    globalThis.addEventListener?.('pagehide', onPageHide);
    globalThis.addEventListener?.('pageshow', onVisibility);
    timer = globalThis.setTimeout(onTimeout, timeoutMs);
    try {
        const options = {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify(payload),
            signal: requestController.signal,
        };
        signal?.throwIfAborted();
        onDispatch?.();
        const response = await requestVectorStorage(route, options);
        if (!response.ok) throw await vectorStorageError(route, response);
        if (response.status === 204 || response.headers.get('content-length') === '0') return null;
        const contentType = response.headers.get('content-type') || '';
        return contentType.includes('application/json') ? response.json() : null;
    } catch (error) {
        if (error.code === 'CONTINUITY_EMBEDDINGS_UNAVAILABLE') {
            const name = embeddingWorldNames.get(payload.collectionId) || payload.collectionId;
            error.message = `Embeddings for “${name}”: ${error.message}`;
        }
        if (timedOut) {
            const timeoutError = new Error(`Vector Storage ${route} timed out after ${Math.round(timeoutMs / 1000)} seconds; it will resume from stored vectors.`, { cause: error });
            timeoutError.code = 'CONTINUITY_VECTOR_REQUEST_TIMEOUT';
            throw timeoutError;
        }
        throw error;
    } finally {
        globalThis.clearTimeout(timer);
        signal?.removeEventListener('abort', forwardAbort);
        globalThis.document?.removeEventListener?.('visibilitychange', onVisibility);
        globalThis.removeEventListener?.('pagehide', onPageHide);
        globalThis.removeEventListener?.('pageshow', onVisibility);
    }
}

function waitForEmbeddingRestart(signal, delay = EMBEDDING_STALL_RESTART_DELAY_MS) {
    return new Promise((resolve, reject) => {
        let timer = null;
        let wasHidden = Boolean(globalThis.document?.hidden);
        const onVisibility = () => {
            if (globalThis.document?.hidden) {
                wasHidden = true;
                return;
            }
            if (wasHidden) finish();
        };
        const onPageHide = () => { wasHidden = true; };
        const cleanup = () => {
            if (timer !== null) globalThis.clearTimeout(timer);
            signal?.removeEventListener('abort', stop);
            globalThis.document?.removeEventListener?.('visibilitychange', onVisibility);
            globalThis.removeEventListener?.('pagehide', onPageHide);
            globalThis.removeEventListener?.('pageshow', onVisibility);
            activeRestartWaiters.delete(finish);
        };
        const stop = () => {
            cleanup();
            reject(signal?.reason || new DOMException('Vector request stopped.', 'AbortError'));
        };
        const finish = () => {
            cleanup();
            resolve();
        };
        activeRestartWaiters.add(finish);
        globalThis.document?.addEventListener?.('visibilitychange', onVisibility);
        globalThis.addEventListener?.('pagehide', onPageHide);
        globalThis.addEventListener?.('pageshow', onVisibility);
        timer = globalThis.setTimeout(finish, delay);
        if (signal?.aborted) stop();
        else signal?.addEventListener('abort', stop, { once: true });
    });
}

async function retryEmbeddingStep(run, signal, onRestart = () => {}, { canContinue = () => true } = {}) {
    let restart = 0;
    while (true) {
        if (!embeddingBuildAllowed()) return { interrupted: true };
        if (!canContinue()) return { superseded: true };
        try {
            return { interrupted: false, value: await run() };
        } catch (error) {
            if (signal?.aborted) throw error;
            if (!embeddingBuildAllowed()) return { interrupted: true };
            if (!canContinue()) return { superseded: true };
            if (!isRetryableEmbeddingError(error)) throw error;
            const delay = embeddingRetryDelay(++restart);
            onRestart(restart, delay);
            await waitForEmbeddingRestart(signal, delay);
        }
    }
}

function embeddingBuildAllowed() {
    return getSettings().retrievalMode === 'embedding-hybrid' && indexingControl === 'running' && !memoryBuildHolds;
}

function shouldWaitForEmbeddingIndex(world) {
    const { total, processed, buffered } = getProcessingCoverage(world);
    // The newest unprocessed messages are deliberately left raw by Digest.
    return embeddingCatchUpEligible(processed, total - buffered);
}

function detachedMemoryBuildActive(world) {
    const job = runtime.memoryJob;
    return Boolean(job?.worldId === world.id && (job.status === 'queued' || job.status === 'processing'));
}

async function insertEmbeddingBatch(base, items, signal, onRestart = () => {}) {
    let pending = items;
    let restart = 0;
    let reconcile = false;
    while (true) {
        if (!embeddingBuildAllowed()) return { interrupted: true };
        try {
            if (reconcile) {
                // A lost response may still have stored the batch. A failed
                // recovery check is retried too, before sending more embeddings.
                const saved = await vectorRequest('list', base, signal) || [];
                const savedHashes = new Set((Array.isArray(saved) ? saved : []).map(Number).filter(Number.isFinite));
                pending = items.filter(item => !savedHashes.has(Number(item.hash)));
                if (!pending.length) return { ok: true, inserted: 0, recovered: true };
                if (!embeddingBuildAllowed()) return { interrupted: true };
            }
            return await vectorRequest('insert', { ...base, items: pending }, signal);
        } catch (error) {
            if (signal?.aborted) throw error;
            if (!embeddingBuildAllowed()) return { interrupted: true };
            if (!isRetryableEmbeddingError(error)) throw error;
            const delay = embeddingRetryDelay(++restart);
            onRestart(restart, delay);
            await waitForEmbeddingRestart(signal, delay);
            reconcile = true;
        }
    }
}

function indexSignature(world, provider) {
    return `${world?.id || ''}:${world?.revision ?? 0}:${provider.fingerprint}`;
}

function currentRecords(world) {
    if (!world || typeof world !== 'object') return buildEmbeddingDocuments(world);
    const cached = revisionRecords.get(world);
    if (cached?.revision === world.revision) return cached.documents;
    const documents = buildEmbeddingDocuments(world);
    revisionRecords.set(world, { revision: world.revision, documents });
    return documents;
}

// Coverage of records by a running build. Vectors stored through another
// provider are never counted.
function buildCoverage(world, provider, documents = currentRecords(world)) {
    const stored = buildRecords.get(world.id);
    if (!stored || stored.fingerprint !== provider.fingerprint) return null;
    let indexed = 0;
    for (const document of documents) if (stored.hashes.has(document.hash)) indexed++;
    return { indexed, total: documents.length };
}

function setIndexStatus(patch) {
    // An old chat's in-flight build/check must not replace the active chat's
    // progress or publish its failure after a switch.
    if (patch?.worldId && patch.worldId !== runtime.world?.id) return;
    const previous = runtime.embeddingIndex?.worldId === (patch?.worldId || runtime.world?.id) ? runtime.embeddingIndex : {};
    updateRuntime({ embeddingIndex: { ...previous, ...(patch || {}) } });
}

function interruptedResult(world, provider) {
    const status = indexingControl === 'stopped' ? 'stopped' : 'paused';
    const phase = getSettings().retrievalMode !== 'embedding-hybrid'
        ? 'Embedding retrieval is off; stored vectors were preserved'
        : status === 'stopped' ? 'Stopped; completed vectors were preserved'
            : memoryBuildHolds || detachedMemoryBuildActive(world) ? 'Waiting for Digest and Chronicle' : 'Paused after the current batch';
    const result = { status, phase, provider: provider?.label, worldId: world.id };
    setIndexStatus(result);
    return result;
}

function clearSyncTimers() {
    for (const { timer } of syncTimers.values()) clearTimeout(timer);
    syncTimers.clear();
}

export function holdEmbeddingIndexingForMemoryBuild() {
    memoryBuildHolds++;
    memoryBuildEpoch++;
    clearSyncTimers();
    // Let the current provider request settle rather than aborting only the
    // browser fetch while the provider may still be computing/storing vectors.
    for (const finish of activeRestartWaiters) finish();
    let released = false;
    return {
        settled: Promise.allSettled([...activeWorldSyncs.values()]),
        release() {
            if (released) return;
            released = true;
            memoryBuildHolds--;
        },
    };
}

export function isEmbeddingIndexHeldForMemoryBuild() {
    return memoryBuildHolds > 0;
}

export function pauseEmbeddingIndexing() {
    indexingControl = 'paused';
    clearSyncTimers();
    for (const finish of activeRestartWaiters) finish();
    setIndexStatus({ status: 'pausing', phase: activeControllers.size ? 'Pausing after the current vector request' : 'Paused', error: '' });
}

export function stopEmbeddingIndexing() {
    indexingControl = 'stopped';
    clearSyncTimers();
    for (const controller of activeControllers) controller.abort();
    setIndexStatus({ status: 'stopped', phase: 'Stopped; completed vectors were preserved', error: '' });
}

export async function resumeEmbeddingIndexing(world) {
    if (!world?.id) throw new Error('Open a chat with Continuity memory first.');
    if (memoryBuildHolds || detachedMemoryBuildActive(world) || getSettings().retrievalMode !== 'embedding-hybrid') return interruptedResult(world);
    indexingControl = 'running';
    setIndexStatus({ status: 'syncing', phase: 'Resuming from stored vector hashes', error: '', worldId: world.id });
    return ensureEmbeddingIndex(world);
}

export function embeddingProviderDescription() {
    try { return providerRequest().label; }
    catch (error) { return error.message; }
}

export async function inspectEmbeddingIndex(world, { signal } = {}) {
    if (!world?.id) throw new Error('No Continuity memory is open for embedding indexing.');
    const provider = await prepareProvider(world, signal);
    const documents = buildEmbeddingDocuments(world);
    // Reply lookups must not replace a running build's progress or queue a
    // cancellable inspection behind its current insert on the server.
    if (activeWorldSyncs.has(world.id)) {
        const progress = runtime.embeddingIndex?.worldId === world.id ? runtime.embeddingIndex : {};
        const sameRevision = activeSyncs.get(indexSignature(world, provider)) === activeWorldSyncs.get(world.id);
        // A build from an earlier revision still stores every unchanged record,
        // so report its coverage of the current records instead of none.
        const indexed = sameRevision ? null : buildCoverage(world, provider, documents)?.indexed || 0;
        return { ...progress, ...(indexed === null ? {} : { indexed, existing: indexed, missing: documents.length - indexed }),
            status: 'syncing', provider: provider.label, total: documents.length, worldId: world.id };
    }
    const base = { ...provider.body, collectionId: collectionId(world.id) };
    const publishStatus = indexingControl === 'running';
    const previousStatus = runtime.embeddingIndex;
    if (publishStatus) setIndexStatus({
        status: 'checking',
        phase: 'Checking stored vector records (no embeddings are being requested)',
        provider: provider.label,
        total: documents.length,
        indexed: 0,
        worldId: world.id,
        error: '',
    });
    const inspectionStatus = runtime.embeddingIndex;
    let saved;
    let resumedOnce = false;
    while (true) {
        let wasHidden = Boolean(globalThis.document?.hidden);
        const noteHidden = () => { if (globalThis.document?.hidden) wasHidden = true; };
        const notePageHide = () => { wasHidden = true; };
        globalThis.document?.addEventListener?.('visibilitychange', noteHidden);
        globalThis.addEventListener?.('pagehide', notePageHide);
        try {
            saved = await vectorRequest('list', base, signal) || [];
            break;
        } catch (error) {
            wasHidden ||= Boolean(globalThis.document?.hidden);
            if (!signal && !resumedOnce && wasHidden && isRetryableEmbeddingError(error)) {
                resumedOnce = true;
                await waitForVisiblePage();
                if (activeWorldSyncs.has(world.id) || runtime.embeddingIndex !== inspectionStatus
                    || runtime.world?.id !== world.id || indexingControl !== 'running') {
                    throw error;
                }
                continue;
            }
            if (runtime.embeddingIndex === inspectionStatus) {
                if (Boolean(globalThis.document?.hidden) && isRetryableEmbeddingError(error)) {
                    if (previousStatus?.worldId === world.id && previousStatus.status !== 'checking') {
                        setIndexStatus(previousStatus);
                    }
                } else {
                    setIndexStatus({ status: 'error', error: error.message, worldId: world.id });
                }
            }
            throw error;
        } finally {
            globalThis.document?.removeEventListener?.('visibilitychange', noteHidden);
            globalThis.removeEventListener?.('pagehide', notePageHide);
        }
    }
    const desiredHashes = new Set(documents.map(document => document.hash));
    const savedHashes = [...new Set((Array.isArray(saved) ? saved : []).map(Number).filter(Number.isFinite))];
    const retained = savedHashes.filter(hash => desiredHashes.has(hash)).length;
    const stale = savedHashes.length - retained;
    const missing = Math.max(0, documents.length - retained);
    const status = !documents.length ? 'empty' : !missing && !stale ? 'ready' : retained ? 'incomplete' : 'empty';
    const result = {
        status,
        phase: status === 'ready'
            ? 'Stored index is complete'
            : status === 'incomplete'
                ? 'Stored index needs an update'
                : 'No stored vectors; use Build index to begin',
        provider: provider.label,
        total: documents.length,
        indexed: retained,
        existing: retained,
        missing,
        removed: 0,
        worldId: world.id,
        error: '',
    };
    // A build, another inspection, or an explicit pause/stop may have taken
    // ownership while the list request was in flight.
    if (!activeWorldSyncs.has(world.id) && runtime.embeddingIndex === inspectionStatus) {
        if (status === 'ready') syncedIndexes.set(world.id, indexSignature(world, provider));
        else syncedIndexes.delete(world.id);
        if (publishStatus && indexingControl === 'running') setIndexStatus(result);
    }
    return result;
}

export async function ensureEmbeddingIndex(world, force = false, lockHeld = false, buildEpoch = memoryBuildEpoch) {
    if (!world?.id) throw new Error('No Continuity memory is open for embedding indexing.');
    if (!embeddingBuildAllowed() || detachedMemoryBuildActive(world)) return interruptedResult(world);
    // A web-lock or provider-preparation waiter can outlive the hold. Never
    // start indexing the old snapshot once Digest has started changing it.
    if (buildEpoch !== memoryBuildEpoch) return { status: 'superseded' };
    if (!lockHeld && globalThis.navigator?.locks?.request) {
        const lockName = `continuity-embedding-index:${world.id}`;
        return globalThis.navigator.locks.request(lockName, () => ensureEmbeddingIndex(world, force, true, buildEpoch));
    }
    let provider;
    const prepareController = new AbortController();
    activeControllers.add(prepareController);
    try {
        const prepared = await retryEmbeddingStep(
            () => prepareProvider(world, prepareController.signal),
            prepareController.signal,
            (restart, delay) => setIndexStatus({
                status: 'syncing',
                phase: `Checking synced embedding model: storage unavailable; retry ${restart} in ${Math.round(delay / 1000)} seconds`,
                worldId: world.id,
                error: '',
            }),
            { canContinue: () => buildEpoch === memoryBuildEpoch && !detachedMemoryBuildActive(world) },
        );
        if (buildEpoch !== memoryBuildEpoch) return { status: 'superseded' };
        if (prepared.superseded || prepared.interrupted || !embeddingBuildAllowed() || detachedMemoryBuildActive(world)) return interruptedResult(world);
        provider = prepared.value;
    } catch (error) {
        if (error?.name === 'AbortError' && !embeddingBuildAllowed()) return interruptedResult(world);
        throw error;
    } finally {
        activeControllers.delete(prepareController);
    }
    const signature = indexSignature(world, provider);
    if (!force && syncedIndexes.get(world.id) === signature) return { status: 'ready', unchanged: true, provider: provider.label };
    if (!force && activeSyncs.has(signature)) return activeSyncs.get(signature);
    const currentWorldSync = activeWorldSyncs.get(world.id);
    if (currentWorldSync) {
        await currentWorldSync.catch(() => {});
        return ensureEmbeddingIndex(world, force, lockHeld, buildEpoch);
    }

    const controller = new AbortController();
    activeControllers.add(controller);
    let stored = null;
    const operation = (async () => {
        const documents = buildEmbeddingDocuments(world);
        setIndexStatus({
            status: 'syncing',
            phase: 'Checking existing vector records',
            provider: provider.label,
            total: documents.length,
            indexed: 0,
            added: 0,
            removed: 0,
            batch: 0,
            batches: 0,
            worldId: world.id,
        });
        const base = { ...provider.body, collectionId: collectionId(world.id) };
        const listed = await retryEmbeddingStep(
            async () => await vectorRequest('list', base, controller.signal),
            controller.signal,
            (restart, delay) => setIndexStatus({
                status: 'syncing',
                phase: `Checking existing vector records: storage unavailable; retry ${restart} in ${Math.round(delay / 1000)} seconds`,
                provider: provider.label,
                total: documents.length,
                indexed: 0,
                added: 0,
                removed: 0,
                batch: 0,
                batches: 0,
                worldId: world.id,
                error: '',
            }),
        );
        if (listed.interrupted || !embeddingBuildAllowed()) return interruptedResult(world, provider);
        const saved = listed.value || [];
        const desiredByHash = new Map(documents.map(document => [document.hash, document]));
        const savedHashes = [...new Set((Array.isArray(saved) ? saved : []).map(Number).filter(Number.isFinite))];
        stored = { fingerprint: provider.fingerprint, hashes: new Set(savedHashes) };
        buildRecords.set(world.id, stored);
        const stale = savedHashes.filter(hash => !desiredByHash.has(hash));
        const missing = documents.filter(document => !stored.hashes.has(document.hash));
        const batchSize = 40;
        const retained = documents.length - missing.length;
        const batches = Math.ceil(missing.length / batchSize);
        setIndexStatus({
            status: 'syncing',
            phase: missing.length ? 'Preparing embedding batches' : stale.length ? 'Preparing stale vector cleanup' : 'Verifying completed index',
            provider: provider.label,
            total: documents.length,
            indexed: retained,
            existing: retained,
            missing: missing.length,
            added: 0,
            removed: 0,
            batch: 0,
            batches,
            worldId: world.id,
        });
        for (let index = 0; index < missing.length; index += batchSize) {
            const items = missing.slice(index, index + batchSize).map(({ hash, text, index: itemIndex }) => ({ hash, text, index: itemIndex }));
            const batch = Math.floor(index / batchSize) + 1;
            setIndexStatus({
                status: 'syncing',
                phase: `Embedding batch ${batch} of ${batches}`,
                provider: provider.label,
                total: documents.length,
                indexed: retained + index,
                existing: retained,
                missing: missing.length,
                added: index,
                removed: 0,
                batch,
                batches,
                worldId: world.id,
            });
            await insertEmbeddingBatch(base, items, controller.signal, (restart, delay) => {
                setIndexStatus({
                    status: 'syncing',
                    phase: `Embedding batch ${batch}: provider unavailable; retry ${restart} in ${Math.round(delay / 1000)} seconds`,
                    provider: provider.label,
                    total: documents.length,
                    indexed: retained + index,
                    existing: retained,
                    missing: missing.length,
                    added: index,
                    removed: 0,
                    batch,
                    batches,
                    worldId: world.id,
                    error: '',
                });
            });
            if (!embeddingBuildAllowed()) return interruptedResult(world, provider);
            for (const item of items) stored.hashes.add(item.hash);
            setIndexStatus({
                status: 'syncing',
                phase: `Completed embedding batch ${batch} of ${batches}`,
                provider: provider.label,
                total: documents.length,
                indexed: Math.min(documents.length, retained + index + items.length),
                existing: retained,
                missing: missing.length,
                added: Math.min(missing.length, index + items.length),
                removed: 0,
                batch,
                batches,
                worldId: world.id,
            });
            if (!embeddingBuildAllowed()) return interruptedResult(world, provider);
        }
        // Keep obsolete vectors until every replacement has been stored. If a
        // mobile browser suspends or closes mid-build, the last usable index
        // remains intact and completed replacement batches are preserved.
        if (stale.length) {
            setIndexStatus({
                status: 'syncing',
                phase: 'Cleaning up replaced vector records',
                provider: provider.label,
                total: documents.length,
                indexed: documents.length,
                existing: retained,
                missing: 0,
                added: missing.length,
                removed: 0,
                batch: batches,
                batches,
                worldId: world.id,
            });
            if (!embeddingBuildAllowed()) return interruptedResult(world, provider);
            const cleaned = await retryEmbeddingStep(
                async () => await vectorRequest('delete', { ...base, hashes: stale }, controller.signal),
                controller.signal,
                (restart, delay) => setIndexStatus({
                    status: 'syncing',
                    phase: `Cleaning up replaced vector records: storage unavailable; retry ${restart} in ${Math.round(delay / 1000)} seconds`,
                    provider: provider.label,
                    total: documents.length,
                    indexed: documents.length,
                    existing: retained,
                    missing: 0,
                    added: missing.length,
                    removed: 0,
                    batch: batches,
                    batches,
                    worldId: world.id,
                    error: '',
                }),
            );
            if (cleaned.interrupted || !embeddingBuildAllowed()) return interruptedResult(world, provider);
            for (const hash of stale) stored.hashes.delete(hash);
        for (const key of queryCache.keys()) if (key.startsWith(`${world.id}|`)) queryCache.delete(key);
        }
        syncedIndexes.set(world.id, signature);
        const result = { status: 'ready', phase: 'Complete', provider: provider.label, total: documents.length, indexed: documents.length, existing: retained, missing: 0, added: missing.length, removed: stale.length, batch: batches, batches, worldId: world.id };
        setIndexStatus(result);
        return result;
    })().catch(error => {
        if (error?.name === 'AbortError' && !embeddingBuildAllowed()) return interruptedResult(world, provider);
        setIndexStatus({ status: 'error', provider: provider.label, error: error.message, worldId: world.id });
        throw error;
    }).finally(() => {
        activeControllers.delete(controller);
        activeSyncs.delete(signature);
        if (activeWorldSyncs.get(world.id) === operation) activeWorldSyncs.delete(world.id);
        if (buildRecords.get(world.id) === stored) buildRecords.delete(world.id);
    });
    activeSyncs.set(signature, operation);
    activeWorldSyncs.set(world.id, operation);
    return operation;
}

export function scheduleEmbeddingIndexSync(world, delay = 300, allowAutomaticBuild = true) {
    if (getSettings().retrievalMode !== 'embedding-hybrid') {
        clearSyncTimers();
        // Release a retry backoff so the build can observe the mode change.
        for (const finish of activeRestartWaiters) finish();
        return;
    }
    if (!world?.id || memoryBuildHolds) return;
    const existing = syncTimers.get(world.id);
    if (existing) {
        clearTimeout(existing.timer);
        allowAutomaticBuild ||= existing.allowAutomaticBuild;
    }
    // Do not retain the entire old world while waiting for the build to finish.
    const worldId = world.id;
    const timer = setTimeout(() => {
        syncTimers.delete(worldId);
        const settings = getSettings();
        if (settings.retrievalMode !== 'embedding-hybrid' || indexingControl !== 'running' || memoryBuildHolds || runtime.paused) return;
        if (runtime.world?.id !== worldId) return;
        if (isGenerating() || runtime.roleplayGate?.active || runtime.processing || runtime.queue?.length || detachedMemoryBuildActive(runtime.world)) {
            scheduleEmbeddingIndexSync(runtime.world, Math.max(300, delay), allowAutomaticBuild);
            return;
        }
        const current = runtime.world;
        if (!currentRecords(current).length && !syncedIndexes.has(worldId) && !buildRecords.has(worldId)) return;
        const task = async () => {
            if (syncedIndexes.has(worldId) || activeWorldSyncs.has(worldId)) {
                const signature = indexSignature(current, providerRequest(current));
                if (syncedIndexes.get(worldId) === signature || activeSyncs.has(signature)) return;
            }
            return allowAutomaticBuild && settings.embeddingAutoSync
                ? ensureEmbeddingIndex(current)
                : inspectEmbeddingIndex(current);
        };
        task().catch(error => console.warn('[Continuity] Embedding index check or synchronization failed; local retrieval remains available.', error));
    }, Math.max(0, delay));
    syncTimers.set(worldId, { timer, allowAutomaticBuild });
}

export function getCachedEmbeddingMemory(world, messages) {
    const settings = getSettings();
    const provider = providerRequest(world);
    const query = buildEmbeddingQuery(messages, settings.retrievalQueryMessages, 6000);
    const topK = Math.min(200, Math.max(10, Number(settings.embeddingTopK) || 100));
    const threshold = Math.min(1, Math.max(0, Number(settings.embeddingThreshold) || 0));
    const cacheKey = `${world.id}|${world.revision ?? 0}|${provider.fingerprint}|ready|${topK}|${threshold}|${query}`;
    return queryCache.has(cacheKey) ? new Map(queryCache.get(cacheKey)) : null;
}

function generationEmbeddingCoverageReady(world) {
    const provider = providerRequest(world);
    const signature = indexSignature(world, provider);
    if (syncedIndexes.get(world.id) === signature) return true;
    const active = activeWorldSyncs.get(world.id);
    if (!active || runtime.embeddingIndex?.worldId !== world.id) return false;
    if (activeSyncs.get(signature) === active) return embeddingCoverageReady(runtime.embeddingIndex.indexed, runtime.embeddingIndex.total);
    // The build began from an earlier revision. Records it has already stored
    // still cover the current memory, so count them instead of holding the
    // reply until the build finishes and starts again for this revision.
    const coverage = buildCoverage(world, provider);
    return Boolean(coverage) && embeddingCoverageReady(coverage.indexed, coverage.total);
}

function waitForGenerationEmbeddingCoverage(world, work, signal) {
    signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
        let unsubscribe = () => {};
        let settled = false;
        const finish = error => {
            if (settled) return;
            settled = true;
            unsubscribe();
            signal?.removeEventListener('abort', cancel);
            if (error) reject(error); else resolve();
        };
        const cancel = () => finish(signal.reason);
        const inspect = () => {
            try {
                if (generationEmbeddingCoverageReady(world)) finish();
                else if (indexingControl !== 'running') finish(asRoleplayBlockingError(new Error('Embedding indexing is paused or stopped. Resume the index before retrying this reply.')));
            } catch (error) { finish(error); }
        };
        unsubscribe = onRuntimeChange(inspect);
        signal?.addEventListener('abort', cancel, { once: true });
        Promise.resolve().then(() => {
            signal?.throwIfAborted();
            return work();
        }).then(() => finish(), error => finish(error));
        inspect();
    });
}

// Runs only after a lookup reported the index below its coverage requirement.
// Each silent return leaves a state where the next lookup cannot report that
// again; otherwise the interceptor would repeat the lookup without end.
export async function ensureGenerationEmbeddingIndex(world, { signal } = {}) {
    if (memoryBuildHolds || detachedMemoryBuildActive(world)
        || getSettings().retrievalMode !== 'embedding-hybrid' || !shouldWaitForEmbeddingIndex(world)) return;
    const buildEpoch = memoryBuildEpoch;
    await prepareProvider(world, signal);
    while (true) {
        signal?.throwIfAborted();
        if (buildEpoch !== memoryBuildEpoch || detachedMemoryBuildActive(world)
            || getSettings().retrievalMode !== 'embedding-hybrid') return;
        if (generationEmbeddingCoverageReady(world)) return;
        if (indexingControl !== 'running') {
            throw asRoleplayBlockingError(new Error('Embedding indexing is paused or stopped. Resume the index before retrying this reply.'));
        }
        const active = activeWorldSyncs.get(world.id);
        if (!active && !getSettings().embeddingAutoSync) {
            throw asRoleplayBlockingError(new Error('The embedding index is incomplete and automatic indexing is off. Build the index before retrying this reply.'));
        }
        // CM Stop also drains the index build and suspends its automatic sync.
        // With no build left to adopt, waiting could never end.
        if (!active && runtime.paused) {
            throw asRoleplayBlockingError(new Error('Memory processing is paused or stopped, so the embedding index cannot finish. Resume it or continue the index before retrying this reply.'));
        }
        try {
            // Adopt a running build rather than queueing another insert or
            // acquiring its browser lock again. RP Stop only releases this wait.
            await waitForGenerationEmbeddingCoverage(world, () => active || ensureEmbeddingIndex(world), signal);
        } catch (error) {
            if (signal?.aborted) throw error;
            throw asRoleplayBlockingError(error, 'Embedding catch-up failed;');
        }
    }
}

export async function queryEmbeddingMemory(world, messages, { signal, deadline, onDispatch } = {}) {
    checkRetrievalDeadline(signal, deadline);
    // Early replies use local recall without contacting the vector provider.
    // The independent background timer can start as soon as records are saved.
    if (!shouldWaitForEmbeddingIndex(world)) return new Map();
    const settings = getSettings();
    const provider = await prepareProvider(world, signal);
    checkRetrievalDeadline(signal, deadline);
    const signature = indexSignature(world, provider);
    let index = syncedIndexes.get(world.id) === signature
        ? { status: 'ready' }
        : await inspectEmbeddingIndex(world, { signal });
    checkRetrievalDeadline(signal, deadline);
    const indexed = Number(index.indexed ?? index.existing ?? 0);
    const total = Number(index.total ?? 0);
    if (index.status === 'empty' && total === 0) return new Map();
    const completeIndex = index.status === 'ready' && indexed === total;
    if (!completeIndex && !embeddingCoverageReady(indexed, total)) {
        // Digest and Chronicle pause vector writes, never lookups: an index that
        // already covers its requirement keeps serving replies while they run.
        // Below it they cannot close the gap for this reply, so it does not wait.
        if (memoryBuildHolds || detachedMemoryBuildActive(world) || !shouldWaitForEmbeddingIndex(world)) return new Map();
        if (index.status === 'incomplete' && settings.embeddingAutoSync && indexingControl === 'running') {
            scheduleEmbeddingIndexSync(world);
        }
        const error = new Error(`Embedding index is ${index.status}; waiting for at least 90% of ${total} records to be ready.`);
        error.code = 'CONTINUITY_EMBEDDING_INDEX_NOT_READY';
        throw error;
    }
    const query = buildEmbeddingQuery(messages, settings.retrievalQueryMessages, 6000);
    if (!query) return new Map();
    const topK = Math.min(200, Math.max(10, Number(settings.embeddingTopK) || 100));
    const threshold = Math.min(1, Math.max(0, Number(settings.embeddingThreshold) || 0));
    const cacheKey = `${world.id}|${world.revision ?? 0}|${provider.fingerprint}|ready|${topK}|${threshold}|${query}`;
    if (completeIndex && queryCache.has(cacheKey)) return new Map(queryCache.get(cacheKey));
    const documents = buildEmbeddingDocuments(world);
    const response = await vectorRequest('query', {
        ...provider.body,
        collectionId: collectionId(world.id),
        searchText: query,
        topK,
        threshold,
    }, signal, onDispatch);
    checkRetrievalDeadline(signal, deadline);
    const ranks = semanticRanksFromResponse(response, documents);
    if (completeIndex) queryCache.set(cacheKey, [...ranks.entries()]);
    if (queryCache.size > 100) queryCache.delete(queryCache.keys().next().value);
    return ranks;
}

export async function purgeEmbeddingIndex(worldId) {
    if (!worldId) return false;
    const timer = syncTimers.get(worldId);
    if (timer) clearTimeout(timer.timer);
    syncTimers.delete(worldId);
    const currentWorldSync = activeWorldSyncs.get(worldId);
    if (currentWorldSync) await currentWorldSync.catch(() => {});
    const id = collectionId(worldId);
    await vectorRequest('purge', { collectionId: id });
    syncedIndexes.delete(worldId);
    for (const key of queryCache.keys()) if (key.startsWith(`${worldId}|`)) queryCache.delete(key);
    setIndexStatus({ status: 'empty', total: 0, worldId });
    return true;
}

export async function rebuildEmbeddingIndex(world) {
    if (!world?.id) throw new Error('Open a chat with Continuity memory before rebuilding its embedding index.');
    if (memoryBuildHolds || detachedMemoryBuildActive(world) || getSettings().retrievalMode !== 'embedding-hybrid') return interruptedResult(world);
    indexingControl = 'running';
    const buildEpoch = memoryBuildEpoch;
    await purgeEmbeddingIndex(world.id);
    return ensureEmbeddingIndex(world, true, false, buildEpoch);
}
