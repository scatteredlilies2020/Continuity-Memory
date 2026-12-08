import fs from 'node:fs/promises';
import path from 'node:path';
import { embeddingCollectionId, embeddingDescriptorFilename, portableEmbeddingDescriptor } from '../extension/embedding-portability.js';
import { listDetachedJobs } from './detached-jobs.js';
import { readShardPolicy, withShardWorldLock } from './shard-retention.js';
import { assertPlainStoragePath } from './storage-json.js';
import { withLock } from './vector-store.js';

// Storage that no longer serves a chat: memories detached from every chat,
// embedding indexes whose memory is gone, and folders left by an earlier
// embedding model. Nothing here decides on its own what is unused. The report
// only describes what is stored; the browser marks what is attached and sends
// an explicit list back, which is deleted one item at a time under the same
// locks that saves and index builds take.
const WORLD_ID = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const SOURCE = /^[a-z0-9_-]{1,40}$/;
const COLLECTION = /^continuity_[a-zA-Z0-9_-]{1,149}$/;
const DESCRIPTOR_PREFIX = 'continuity-embedding-';
const RECOVERY_BACKUP = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})-(.+)-[a-f0-9]{6}\.json$/;
const RUNNING = ['queued', 'processing'];
const CLEANUP_LIMIT = 500;

const worldIdOf = collection => collection.slice('continuity_'.length);

function locations(req) {
    const { root, vectors, files } = req.user.directories;
    const memory = path.join(root, 'continuity-memory');
    return { root, memory, worlds: path.join(memory, 'worlds'), detached: path.join(memory, 'vectors'),
        vectors: vectors || path.join(root, 'vectors'), files: files || path.join(root, 'user', 'files') };
}

async function list(directory) {
    try {
        return (await fs.readdir(directory, { withFileTypes: true })).sort((left, right) => left.name.localeCompare(right.name));
    } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}

const isDirectory = entry => entry.isDirectory() && !entry.isSymbolicLink();

async function fileSize(file) {
    try {
        const stat = await fs.lstat(file);
        return stat.isFile() && !stat.isSymbolicLink() ? { bytes: stat.size, modifiedAt: stat.mtimeMs } : null;
    } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

// Android's encrypted storage makes each file stat cost more than a directory
// listing. Every tree is listed first, then all of its files are stat'ed in
// parallel batches, which keeps the report well inside a request timeout.
const STAT_BATCH = 256;

async function collectFiles(directory, files) {
    for (const entry of await list(directory)) {
        const target = path.join(directory, entry.name);
        if (isDirectory(entry)) await collectFiles(target, files);
        else if (entry.isFile() && !entry.isSymbolicLink()) files.push(target);
    }
    return files;
}

// Byte totals of regular files under each directory, in the same order.
async function treeBytes(directories) {
    const owners = new Map();
    await Promise.all(directories.map(async (directory, index) => {
        for (const file of await collectFiles(directory, [])) owners.set(file, index);
    }));
    const totals = directories.map(() => 0);
    const files = [...owners.keys()];
    for (let index = 0; index < files.length; index += STAT_BATCH) {
        const stats = await Promise.all(files.slice(index, index + STAT_BATCH).map(file => fs.lstat(file)));
        for (let position = 0; position < stats.length; position++) {
            const stat = stats[position];
            if (stat.isFile() && !stat.isSymbolicLink()) totals[owners.get(files[index + position])] += stat.size;
        }
    }
    return totals;
}

async function storedWorldIds(worlds) {
    return new Set((await fs.readdir(worlds)).filter(file => file.endsWith('.json') && WORLD_ID.test(file.slice(0, -5))).map(file => file.slice(0, -5)));
}

async function jobsRunningFor(req) {
    return new Set(listDetachedJobs(req).filter(job => RUNNING.includes(job.status)).map(job => job.worldId));
}

async function readDescriptor(files, collection) {
    try {
        return portableEmbeddingDescriptor(JSON.parse(await fs.readFile(path.join(files, embeddingDescriptorFilename(collection)), 'utf8')), collection);
    } catch (error) {
        if (error.code === 'ENOENT') return null;
        return { unreadable: true };
    }
}

// What is stored, per memory and for memories that no longer exist. Reads
// manifests, directory entries and file sizes only; no memory is loaded.
export async function storageUsage(req, worlds, { runningWorldIds } = {}) {
    const place = locations(req);
    const running = runningWorldIds || await jobsRunningFor(req);
    const stored = await storedWorldIds(place.worlds);

    const native = new Map();
    for (const source of await list(place.vectors)) {
        if (!isDirectory(source)) continue;
        const sourceDirectory = path.join(place.vectors, source.name);
        for (const collection of await list(sourceDirectory)) {
            if (!isDirectory(collection) || !COLLECTION.test(collection.name)) continue;
            for (const model of await list(path.join(sourceDirectory, collection.name))) {
                if (!isDirectory(model)) continue;
                const file = await fileSize(path.join(sourceDirectory, collection.name, model.name, 'index.json'));
                if (!file) continue;
                native.set(collection.name, [...(native.get(collection.name) || []),
                    { source: source.name, model: model.name, bytes: file.bytes, modifiedAt: file.modifiedAt }]);
            }
        }
    }
    const detached = new Map();
    for (const collection of await list(place.detached)) {
        if (isDirectory(collection) && COLLECTION.test(collection.name)) detached.set(collection.name, 0);
    }
    const detachedNames = [...detached.keys()];
    const detachedSizes = await treeBytes(detachedNames.map(name => path.join(place.detached, name)));
    detachedNames.forEach((name, position) => detached.set(name, detachedSizes[position]));
    const descriptors = new Map();
    for (const entry of await list(place.files)) {
        if (!entry.isFile() || entry.isSymbolicLink() || !entry.name.startsWith(DESCRIPTOR_PREFIX) || !entry.name.endsWith('.json')) continue;
        const collection = entry.name.slice(DESCRIPTOR_PREFIX.length, -5);
        if (COLLECTION.test(collection)) descriptors.set(collection, await readDescriptor(place.files, collection));
    }

    // One pass lists and stats every memory's shard directory.
    const memoryBytes = await treeBytes(worlds.map(world => path.join(place.worlds, `${world.id}.shards`)));
    const detachedBytes = await treeBytes([...detached.keys()].map(collection => path.join(place.detached, collection)));
    const manifests = await Promise.all(worlds.map(world => fileSize(path.join(place.worlds, `${world.id}.json`))));
    const entries = [];
    for (const [position, world] of worlds.entries()) {
        const collection = embeddingCollectionId(world.id);
        entries.push({
            ...world,
            memoryBytes: (manifests[position]?.bytes || 0) + memoryBytes[position],
            inUse: running.has(world.id),
            vectors: { native: native.get(collection) || [], detachedBytes: detached.get(collection) || 0, descriptor: descriptors.get(collection) || null },
        });
        native.delete(collection);
        detached.delete(collection);
        descriptors.delete(collection);
    }
    const orphans = [];
    // Leftovers of a memory whose manifest was removed. Files that belong to a
    // stored memory are reported on that memory instead.
    for (const [collection, folders] of native) {
        if (!stored.has(worldIdOf(collection))) orphans.push({ kind: 'native', collection, worldId: worldIdOf(collection), folders });
    }
    for (const [collection, bytes] of detached) {
        if (!stored.has(worldIdOf(collection))) orphans.push({ kind: 'detached', collection, worldId: worldIdOf(collection), bytes });
    }
    for (const collection of descriptors.keys()) {
        if (!stored.has(worldIdOf(collection))) orphans.push({ kind: 'descriptor', collection, worldId: worldIdOf(collection) });
    }
    return { policy: await readShardPolicy({ root: place.memory }), worlds: entries, orphans };
}

function invalid(message) {
    return Object.assign(new Error(message), { status: 400 });
}

// Deletes regular files and directories without following links, without a
// recursive removal and without ignoring errors. Returns the bytes removed.
async function removeTree(target) {
    let stat;
    try { stat = await fs.lstat(target); }
    catch (error) { if (error.code === 'ENOENT') return 0; throw error; }
    if (stat.isSymbolicLink() || !(stat.isDirectory() || stat.isFile())) {
        throw Object.assign(new Error(`Storage cleanup refused an unexpected path: ${target}`), { status: 409 });
    }
    await assertPlainStoragePath(target, { directory: stat.isDirectory() });
    if (stat.isFile()) {
        await fs.unlink(target);
        return stat.size;
    }
    let bytes = 0;
    for (const name of await fs.readdir(target)) bytes += await removeTree(path.join(target, name));
    await fs.rmdir(target);
    return bytes;
}

// Only the collection's own folder is removed when its last model folder is
// gone. SillyTavern's source folders and everything above them are left alone.
async function removeCollectionFolder(directory) {
    if (!(await list(directory)).length) await fs.rmdir(directory);
}

async function removeCollection(place, collection) {
    let bytes = 0;
    for (const source of await list(place.vectors)) {
        if (!isDirectory(source)) continue;
        const directory = path.join(place.vectors, source.name, collection);
        bytes += await withLock(directory, () => removeTree(directory));
    }
    bytes += await removeTree(path.join(place.detached, collection));
    bytes += await removeTree(path.join(place.files, embeddingDescriptorFilename(collection)));
    return bytes;
}

async function removeMemory(place, id) {
    return withShardWorldLock({ worlds: place.worlds }, id, async () => {
        const shards = path.join(place.worlds, `${id}.shards`);
        const manifest = path.join(place.worlds, `${id}.json`);
        let bytes = await removeTree(manifest);
        if (!bytes && !(await list(shards)).length) return null;
        bytes += await removeTree(shards);
        for (const file of await fs.readdir(place.worlds)) {
            // Recovery copies and retention ledgers of a deleted memory have
            // nothing left to restore or to protect.
            if (file.startsWith(`${id}.sync-conflict-`) && file.endsWith('.json')) bytes += await removeTree(path.join(place.worlds, file));
        }
        for (const directory of ['recovery-backups', path.join('..', 'shard-retention')]) {
            for (const entry of await list(path.join(place.worlds, directory))) {
                const recovery = RECOVERY_BACKUP.exec(entry.name);
                if (entry.name === `${id}.json` || recovery?.[6] === id) bytes += await removeTree(path.join(place.worlds, directory, entry.name));
            }
        }
        return bytes;
    });
}

// plan: { worlds: [id], vectors: [{ collection } | { source, collection, model }] }.
// A memory takes its embedding indexes with it; a whole collection is only
// removed once its memory is gone. One model folder is kept when the
// collection's saved descriptor names it as the model in use.
export async function cleanupStorage(req, plan, { runningWorldIds } = {}) {
    if (!plan || typeof plan !== 'object' || Array.isArray(plan)) throw invalid('Storage cleanup needs an explicit list.');
    const worldIds = [...new Set((Array.isArray(plan.worlds) ? plan.worlds : []).map(String))];
    if (worldIds.some(id => !WORLD_ID.test(id))) throw invalid('Storage cleanup received an invalid memory ID.');
    const targets = (Array.isArray(plan.vectors) ? plan.vectors : []).map(target => {
        const collection = String(target?.collection || '');
        if (!COLLECTION.test(collection)) throw invalid('Storage cleanup received an invalid embedding index.');
        // Without a model folder the whole collection is meant, in every source.
        if (target?.model === undefined) return { collection, model: null };
        const source = String(target?.source || '');
        const model = target.model;
        if (!SOURCE.test(source) || typeof model !== 'string' || !model || model.length > 255 || model === '.' || model === '..' || /[\\/\u0000]/.test(model)) {
            throw invalid('Storage cleanup received an invalid embedding index.');
        }
        return { source, collection, model };
    });
    if (!worldIds.length && !targets.length) throw invalid('Storage cleanup received an empty list.');
    if (worldIds.length + targets.length > CLEANUP_LIMIT) throw invalid(`Storage cleanup accepts at most ${CLEANUP_LIMIT} items per request.`);

    const place = locations(req);
    const running = runningWorldIds || await jobsRunningFor(req);
    const stored = await storedWorldIds(place.worlds);
    const removed = [];
    const skipped = [];
    let bytes = 0;
    for (const id of worldIds) {
        if (running.has(id)) {
            skipped.push({ kind: 'memory', id, reason: 'A memory job is still running for it.' });
            continue;
        }
        const memoryBytes = await removeMemory(place, id);
        if (memoryBytes === null) {
            skipped.push({ kind: 'memory', id, reason: 'Not stored.' });
            continue;
        }
        const collection = embeddingCollectionId(id);
        const vectorBytes = await removeCollection(place, collection);
        bytes += memoryBytes + vectorBytes;
        removed.push({ kind: 'memory', id, memoryBytes, vectorBytes });
        stored.delete(id);
    }
    for (const target of targets) {
        // Its memory was deleted above, indexes included.
        if (worldIds.includes(worldIdOf(target.collection))) continue;
        const named = target.model === null ? { collection: target.collection }
            : { source: target.source, collection: target.collection, model: target.model };
        if (target.model === null && stored.has(worldIdOf(target.collection))) {
            skipped.push({ kind: 'vectors', ...named, reason: 'Its memory still exists. Delete the memory, or one embedding model folder.' });
            continue;
        }
        if (target.model !== null) {
            const directory = path.join(place.vectors, target.source, target.collection);
            const descriptor = await readDescriptor(place.files, target.collection);
            if (descriptor?.provider?.model === target.model && descriptor.provider.source === target.source) {
                skipped.push({ kind: 'vectors', ...named, reason: 'This is the saved embedding model of its memory.' });
                continue;
            }
            const vectorBytes = await withLock(path.join(directory, target.model), () => removeTree(path.join(directory, target.model)));
            await removeCollectionFolder(directory);
            bytes += vectorBytes;
            removed.push({ kind: 'vectors', ...named, bytes: vectorBytes });
        } else {
            const vectorBytes = await removeCollection(place, target.collection);
            bytes += vectorBytes;
            removed.push({ kind: 'vectors', ...named, bytes: vectorBytes });
        }
    }
    return { removed, skipped, bytes };
}
