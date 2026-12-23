// A short undo history for saved memory. Removing the newest Digests used to
// mean merging every earlier Digest again, because a merge overwrites records
// and keeps no previous value. Each save now stores what it replaced, so the
// memory can be stepped back instead. The history is only an accelerator: when
// it is missing, incomplete or does not match the memory, callers replay the
// stored Digests exactly as before.
const LISTS = ['entities', 'facts', 'states', 'relationships', 'events', 'threads', 'backgrounds', 'capsules', 'arcs', 'eras', 'extractions', 'corrections'];
// Chronicle nodes and the Story view are derived and restored from the current
// memory, so neither is recorded.
const SINGLES = { scene: null, sources: {}, continuation: null };
export const JOURNAL_CHUNK_SIZE = 32;
export const JOURNAL_LIMIT = 256;
const JOURNAL_CHARACTER_LIMIT = 4_000_000;
const ENTRY_CHARACTER_FLOOR = 256_000;
const SEALED = Symbol.for('continuity-memory.sealed-replay-journal');

const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const text = value => JSON.stringify(value) ?? 'null';
const parse = value => JSON.parse(value);

// `view` may present a record differently without changing the memory itself.
export function snapshotForJournal(world, view = (key, record) => record) {
    const snapshot = {};
    for (const key of LISTS) {
        snapshot[key] = (Array.isArray(world?.[key]) ? world[key] : []).map(item => {
            const record = view(key, item);
            return [record?.id, text(record)];
        });
    }
    for (const [key, empty] of Object.entries(SINGLES)) snapshot[key] = text(world?.[key] ? view(key, world[key]) : empty);
    return snapshot;
}

// Nearly every record is unchanged from one save to the next, so the hash of
// each record is kept with its text and only new text is read again.
let recentHashes = new Map();

function textHash(value) {
    let first = 0x811c9dc5, second = 0x9e3779b9;
    for (let index = 0; index < value.length; index++) {
        const code = value.charCodeAt(index);
        first = Math.imul(first ^ code, 0x01000193);
        second = Math.imul(second ^ code, 0x85ebca6b);
    }
    return `${(first >>> 0).toString(16).padStart(8, '0')}${(second >>> 0).toString(16).padStart(8, '0')}`;
}

function digest(snapshot) {
    if (snapshot.hash) return snapshot.hash;
    const hashes = new Map();
    const hash = (key, value) => {
        const known = recentHashes.get(key);
        const entry = known?.value === value ? known : { value, hash: textHash(value) };
        hashes.set(key, entry);
        return entry.hash;
    };
    const parts = [];
    for (const key of LISTS) parts.push(key, ...snapshot[key].map(([id, value], index) => hash(`${key}/${id ?? index}`, value)));
    for (const key of Object.keys(SINGLES)) parts.push(key, hash(key, snapshot[key]));
    recentHashes = hashes;
    return snapshot.hash = textHash(parts.join('|'));
}

function snapshotSize(snapshot) {
    let size = 0;
    for (const key of LISTS) for (const [, value] of snapshot[key]) size += value.length;
    for (const key of Object.keys(SINGLES)) size += snapshot[key].length;
    return size;
}

// The earlier fields of a changed record. Lists that only grew are kept as
// their previous length: source ranges alone would otherwise be copied on
// every save.
function fieldChanges(before, after) {
    const set = {}, cut = {};
    for (const key of Object.keys(before)) {
        if (text(before[key]) === text(after[key])) continue;
        const grew = Array.isArray(before[key]) && Array.isArray(after[key]) && after[key].length >= before[key].length
            && before[key].every((value, index) => text(value) === text(after[key][index]));
        if (grew) cut[key] = before[key].length;
        else set[key] = before[key];
    }
    const drop = Object.keys(after).filter(key => !Object.hasOwn(before, key));
    const order = Object.keys(before);
    const kept = Object.keys(after).filter(key => Object.hasOwn(before, key));
    return { set, cut, drop, ...(text(order) === text(kept) ? {} : { order }) };
}

function restoreFields(record, { set, cut, drop, order }) {
    for (const key of drop) delete record[key];
    for (const [key, length] of Object.entries(cut)) record[key] = record[key].slice(0, length);
    Object.assign(record, set);
    return order ? Object.fromEntries(order.map(key => [key, record[key]])) : record;
}

function listChanges(before, after) {
    const beforeIds = new Set(before.map(([id]) => id)), afterById = new Map(after);
    if (beforeIds.size !== before.length || afterById.size !== after.length || beforeIds.has(undefined) || afterById.has(undefined)) {
        return { whole: before.map(([, value]) => parse(value)) };
    }
    const removed = {}, changed = {};
    for (const [id, value] of before) {
        const next = afterById.get(id);
        if (next === value) continue;
        if (next === undefined) removed[id] = parse(value);
        else changed[id] = fieldChanges(parse(value), parse(next));
    }
    const added = after.filter(([id]) => !beforeIds.has(id)).map(([id]) => id);
    const order = before.map(([id]) => id);
    const kept = after.filter(([id]) => beforeIds.has(id)).map(([id]) => id);
    return { removed, changed, added, ...(text(order) === text(kept) ? {} : { order }) };
}

function describeUndo(before, after) {
    const undo = {};
    for (const key of LISTS) {
        const left = before[key], right = after[key];
        if (left.length === right.length && left.every(([, value], index) => value === right[index][1])) continue;
        undo[key] = listChanges(left, right);
    }
    for (const key of Object.keys(SINGLES)) {
        if (before[key] === after[key]) continue;
        const left = parse(before[key]), right = parse(after[key]);
        if (key !== 'sources' && isObject(left) && isObject(right)) undo[key] = { fields: fieldChanges(left, right) };
        else if (key === 'sources') {
            undo[key] = { removed: {}, changed: {}, added: Object.keys(right).filter(chat => !Object.hasOwn(left, chat)), order: Object.keys(left) };
            for (const chat of Object.keys(left)) {
                if (!Object.hasOwn(right, chat)) undo[key].removed[chat] = left[chat];
                else if (text(left[chat]) !== text(right[chat])) undo[key].changed[chat] = fieldChanges(left[chat], right[chat]);
            }
        } else undo[key] = { whole: left };
    }
    return undo;
}

function applyUndo(world, undo) {
    for (const [key, change] of Object.entries(undo)) {
        if (Object.hasOwn(change, 'whole')) { world[key] = change.whole; continue; }
        if (change.fields) { world[key] = restoreFields(world[key], change.fields); continue; }
        if (key === 'sources') {
            const restored = {};
            for (const chat of change.order) {
                restored[chat] = change.removed[chat]
                    ?? (change.changed[chat] ? restoreFields(world.sources[chat], change.changed[chat]) : world.sources[chat]);
            }
            world.sources = restored;
            continue;
        }
        const records = new Map((world[key] || []).map(record => [record.id, record]));
        for (const id of change.added) records.delete(id);
        for (const [id, record] of Object.entries(change.removed)) records.set(id, record);
        for (const [id, fields] of Object.entries(change.changed)) records.set(id, restoreFields(records.get(id), fields));
        world[key] = change.order ? change.order.map(id => records.get(id)) : [...records.values()];
    }
}

// Reading an old Digest again replaces its stored result, but merged records
// may still hold wording from the discarded one. Only a replay clears that.
function reextracted(before, after) {
    const range = item => text([item.chatKey, item.from, item.to]);
    const unchanged = new Set(before.extractions.map(([, value]) => value));
    const changed = after.extractions.filter(([, value]) => !unchanged.has(value)).map(([, value]) => parse(value));
    if (!changed.length) return false;
    const ranges = new Set(changed.map(range));
    const previous = new Map(before.extractions.map(([, value]) => value)
        .filter(value => !changed.length || value.includes('"from"')).map(parse).filter(item => ranges.has(range(item)))
        .map(item => [range(item), text(item.result)]));
    return changed.some(item => previous.has(range(item)) && previous.get(range(item)) !== text(item.result));
}

function trimmed(journal) {
    let entries = journal, size = entries.reduce((total, entry) => total + entry.undo.length, 0);
    // Whole storage chunks only, so older files are not rewritten on every save.
    while (entries.length > JOURNAL_CHUNK_SIZE && (entries.length > JOURNAL_LIMIT + JOURNAL_CHUNK_SIZE || size > JOURNAL_CHARACTER_LIMIT)) {
        size -= entries.slice(0, JOURNAL_CHUNK_SIZE).reduce((total, entry) => total + entry.undo.length, 0);
        entries = entries.slice(JOURNAL_CHUNK_SIZE);
    }
    return entries;
}

const validJournal = value => Array.isArray(value) && value.every(entry => typeof entry?.undo === 'string') ? value : [];

// The journal for a saved `next`, given the snapshot and journal of the memory
// it replaces. A journal that already describes `next` (one built while
// replaying) is kept as it is.
export function recordReplayJournal(before, journal, next) {
    // Without a stored Digest there is nothing to step back to, and an erased
    // memory must not live on in its own history.
    if (!next.extractions?.length) return [];
    const after = snapshotForJournal(next), supplied = validJournal(next.replayJournal);
    return supplied.at(-1)?.after === digest(after) ? trimmed(supplied) : extendReplayJournal(before, journal, after);
}

// Saving and repairing must work even for a damaged memory whose changes cannot
// be described. It then simply starts without history.
export function extendReplayJournal(before, journal, after) {
    try { return extended(before, journal, after); }
    catch (error) {
        console.warn('[Continuity] This change could not be added to the undo history.', error);
        return [];
    }
}

function extended(before, journal, after) {
    const beforeHash = digest(before), afterHash = digest(after);
    let entries = validJournal(journal);
    if (entries.length && entries.at(-1).after !== beforeHash) entries = [];
    if (beforeHash === afterHash) return entries;
    const undo = text(describeUndo(before, after));
    // A save that rewrites most of the memory is a new starting point.
    if (undo.length > Math.max(ENTRY_CHARACTER_FLOOR, snapshotSize(after) / 4)) return [];
    const staleBefore = Boolean(entries.at(-1)?.stale);
    return trimmed([...entries, { undo, before: beforeHash, after: afterHash, staleBefore, stale: staleBefore || reextracted(before, after) }]);
}

// The history is stored in files of its own. One that is missing or damaged
// must never keep the memory itself from opening.
export async function readableReplayJournal(reading) {
    try { return await reading; }
    catch (error) {
        console.warn('[Continuity] The stored undo history is unreadable; the memory opens without it.', error);
        return [];
    }
}

// Imported and restored memories keep their journal only while it matches.
export function alignedReplayJournal(world) {
    const journal = validJournal(world?.replayJournal);
    return journal.length && journal.at(-1).after === digest(snapshotForJournal(world)) ? journal : [];
}

// A portable copy has no history of its own. The stored memory it was made from
// can lend its history, but only while both hold exactly the same records.
export function withMatchingReplayJournal(world, stored) {
    const replayJournal = alignedReplayJournal({ ...world, replayJournal: stored?.replayJournal });
    return replayJournal.length ? { ...world, replayJournal } : world;
}

// Step back until `accept` recognises the memory. Returns the earlier memory
// with the part of the journal that still leads up to it, or null.
export function rewindReplayJournal(world, accept) {
    const journal = alignedReplayJournal(world);
    if (!journal.length) return null;
    try {
        const { replayJournal, chronicle, storySoFar, ...rest } = world;
        const earlier = structuredClone(rest);
        for (let left = journal.length; ; left--) {
            const stale = left ? journal[left - 1].stale : journal[0].staleBefore;
            if (!stale && accept(earlier)) {
                const reached = digest(snapshotForJournal(earlier));
                if (left < journal.length && journal[left].before && journal[left].before !== reached) return null;
                // Entries a branch inherited do not know their own hash yet.
                const kept = journal.slice(0, left);
                if (left) kept[left - 1] = { ...kept[left - 1], after: reached };
                return { ...earlier, chronicle: [], storySoFar: {}, replayJournal: kept };
            }
            if (!left) return null;
            applyUndo(earlier, parse(journal[left - 1].undo));
        }
    } catch (error) {
        console.warn('[Continuity] Undo history could not be used; replaying stored Digests instead.', error);
        return null;
    }
}

// A branch keeps its parent's history under its own chat identifier. Hashes of
// intermediate states cannot be carried over; the final one is recomputed.
export function rekeyReplayJournal(world, from, to, anchors = value => value) {
    const rename = value => {
        if (typeof value === 'string') return value === from ? to : value.startsWith(`${from}|`) ? `${to}${value.slice(from.length)}` : anchors(value);
        if (Array.isArray(value)) return value.map(rename);
        if (!isObject(value)) return value;
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [key === from ? to : key, rename(item)]));
    };
    let journal = [];
    try {
        journal = validJournal(world.replayJournal).map(({ undo, staleBefore, stale }) => ({ undo: text(rename(parse(undo))), before: '', after: '', staleBefore, stale }));
    } catch (error) {
        console.warn('[Continuity] The parent’s undo history is unreadable; this branch starts without it.', error);
    }
    if (journal.length) journal.at(-1).after = digest(snapshotForJournal(world));
    return journal;
}

// The browser sends a journal back only when a replay built it; otherwise the
// stored one is extended where the memory is saved.
export function sealReplayJournal(journal) {
    return Object.defineProperty([...journal], SEALED, { value: true });
}

export function withoutUnsealedJournal(world) {
    if (!world?.replayJournal || world.replayJournal[SEALED]) return world;
    const { replayJournal, ...rest } = world;
    return rest;
}
