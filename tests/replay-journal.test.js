import assert from 'node:assert/strict';
import test from 'node:test';
import { forkWorldToBranch } from '../extension/branch-cache.js';
import { addChroniclePromotion } from '../extension/chronicle.js';
import { createFileStorageApi } from '../extension/file-storage.js';
import { applyCorrectionProposal } from '../extension/memory-correction.js';
import { applyManualMemoryEdit } from '../extension/memory-edit.js';
import { mergeExtraction, replaceExtraction, replayStoredDigests, undoLatestDigestExtraction } from '../extension/memory-model.js';
import { createContinuationPackage, prepareContinuationWorld } from '../extension/continuation-handoff.js';
import { alignWorldToChat, fingerprintMessage } from '../extension/message-digest.js';
import { createPortableSnapshot } from '../extension/portable-state.js';
import { JOURNAL_CHUNK_SIZE, JOURNAL_LIMIT, rewindReplayJournal, withMatchingReplayJournal, withoutUnsealedJournal } from '../extension/replay-journal.js';

const chatKey = 'character:1:chat:journal';
const messages = Array.from({ length: 4000 }, (_, index) => ({
    index, name: index % 2 ? 'Guide' : 'Player', text: `Message ${index}.`, isUser: index % 2 === 0,
}));

function storage(files = new Map()) {
    const reply = (body, status = 200) => ({ ok: status < 400, status, statusText: '',
        text: async () => typeof body === 'string' ? body : JSON.stringify(body), json: async () => body });
    return createFileStorageApi({ fetchFn: async (url, options) => {
        if (url.startsWith('/user/files/')) {
            const name = decodeURIComponent(url.slice(12).split('?')[0]);
            return files.has(name) ? reply(files.get(name)) : reply('missing', 404);
        }
        const body = JSON.parse(options.body);
        if (url.endsWith('/upload')) files.set(body.name, Buffer.from(body.data, 'base64').toString());
        else files.delete(body.path.replace('user/files/', ''));
        return reply({});
    } });
}

// Every part rewrites the same location, fact and relationship, so stepping
// back has earlier values to restore rather than only records to remove.
function result(part, extra = {}) {
    return {
        chronicleEntry: `Mara crossed part ${part}. She kept walking.`,
        sceneCapsule: { title: `Part ${part}`, opening: `Mara crossed part ${part}.`, beats: ['She kept walking.'], closing: 'Night fell.',
            participants: ['Mara'], importance: 3, temporal: { frame: 'main narrative', relation: 'after', elapsed: '', certainty: 'implicit' } },
        scene: { location: `Place ${part}`, time: 'Night', participants: ['Mara'], activity: 'Walking', mood: `Mood ${part}` },
        entities: [{ name: 'Mara', type: 'person', aliases: [], description: `Traveller seen in part ${part}.`, importance: 3 },
            { name: `Guard ${part}`, type: 'person', aliases: [], description: 'Keeps the gate.', importance: 2 }],
        facts: [{ subject: 'Mara', predicate: 'carries', value: `Burden ${part}`, category: 'possession', importance: 3, persistence: 'persistent' }],
        states: [{ subject: 'Mara', attribute: 'location', value: `Place ${part}`, scope: 'ongoing', operation: 'set', importance: 3 }],
        relationships: [{ from: 'Mara', to: 'Ansel', kind: 'ally', status: `Status ${part}`, dynamic: 'They travel together.', importance: 3 }],
        identityResolutions: [], recordMerges: [],
        events: [{ title: `Event ${part}`, summary: `Something happened in part ${part}.`, participants: ['Mara'], importance: 3 }],
        threads: [], backgrounds: [], ...extra,
    };
}

const metaFor = (part, key = chatKey) => ({ chatKey: key, from: part * 8, to: part * 8 + 7, allowStateUpdates: true,
    messageFingerprints: messages.slice(part * 8, part * 8 + 8).map(message => ({ index: message.index, fingerprint: fingerprintMessage(message) })) });

async function story(parts, api = storage()) {
    let world = (await api.createWorld('Journal')).world;
    const save = async next => { world = (await api.saveWorld(next)).world; return world; };
    const digest = async (part, extra, key) => save(mergeExtraction(structuredClone(world), result(part, extra), metaFor(part, key)));
    for (let part = 0; part < parts; part++) await digest(part);
    return { api, save, digest, get world() { return world; } };
}

const kept = (world, parts, key = chatKey) => world.extractions.filter(item => item.chatKey === key && item.to < parts * 8).sort((a, b) => a.from - b.from);
const rewind = (world, parts) => { const next = structuredClone(world); return { next, info: replayStoredDigests(next, chatKey, kept(next, parts)) }; };
const replay = (world, parts) => { const { replayJournal, ...bare } = structuredClone(world); replayStoredDigests(bare, chatKey, kept(bare, parts)); return bare; };
const VOLATILE = new Set(['updatedAt', 'createdAt', 'lastProcessedAt', 'capturedAt', 'correctedAt', 'nodeIds', 'revision', 'replayJournal']);
// `sources` of corrected records differ on purpose: a replay forgets the range a corrected record first came from.
const memory = world => JSON.parse(JSON.stringify(world, (key, value) => VOLATILE.has(key) ? undefined : value));
const same = (actual, expected) => assert.deepEqual(memory(actual), memory(expected));

test('removing the newest Digests steps back to the same memory a replay produces', async () => {
    const chat = await story(14);
    for (const parts of [13, 10, 5, 1]) {
        const { next, info } = rewind(chat.world, parts);
        assert.deepEqual(info, { rewound: true, merged: 0 });
        assert.equal(next.facts.find(item => item.predicate === 'carries').value, `Burden ${parts - 1}`);
        same(next, replay(chat.world, parts));
    }
});

test('every save is recorded and a repaired memory stays repairable', async () => {
    const chat = await story(10);
    assert.equal(chat.world.replayJournal.length, 10);
    const first = rewind(chat.world, 8).next;
    await chat.save(first);
    assert.equal(chat.world.replayJournal.at(-1).after, first.replayJournal.at(-1).after);
    await chat.digest(8, { facts: [] });
    const { next, info } = rewind(chat.world, 6);
    assert.equal(info.rewound, true);
    same(next, replay(chat.world, 6));
});

test('a memory without history replays once and can step back afterwards', async () => {
    const chat = await story(12);
    const { replayJournal, ...older } = structuredClone(chat.world);
    const info = replayStoredDigests(older, chatKey, kept(older, 11));
    assert.deepEqual(info, { rewound: false, merged: 11 });
    await chat.save(older);
    const again = rewind(chat.world, 7);
    assert.equal(again.info.rewound, true);
    same(again.next, replay(chat.world, 7));
});

test('reviewed corrections and hand edits survive stepping back past them', async () => {
    const chat = await story(10);
    const find = (world, category, match) => world[category].find(match);
    const edit = async (target, patch) => chat.save(applyManualMemoryEdit(chat.world, target, patch, { chatKey, to: 79 }).world);
    const event = find(chat.world, 'events', item => item.title === 'Event 2'), guard = find(chat.world, 'entities', item => item.name === 'Guard 3');
    const removed = find(chat.world, 'events', item => item.title === 'Event 4'), capsule = chat.world.capsules[1];
    await edit({ category: 'events', id: event.id }, { summary: 'First wording.' });
    await edit({ category: 'events', id: event.id }, { summary: 'Final wording.' });
    await edit({ category: 'entities', id: guard.id }, { description: 'Sleeps on duty.' });
    await edit({ category: 'capsules', id: capsule.id }, { opening: 'Mara swam across.' });
    const next = structuredClone(chat.world);
    applyCorrectionProposal(next, { instruction: 'x', summary: 'x', operations: [{ action: 'delete', category: 'events', targetId: removed.id }] }, { chatKey, to: 79 });
    await chat.save(next);
    await chat.digest(10);
    const stepped = rewind(chat.world, 8);
    assert.equal(stepped.info.rewound, true);
    for (const world of [stepped.next, replay(chat.world, 8)]) {
        assert.deepEqual(world.events.filter(item => item.title === 'Event 2').map(item => item.summary), ['Final wording.']);
        assert.equal(find(world, 'entities', item => item.id === guard.id).description, 'Sleeps on duty.');
        assert.equal(find(world, 'capsules', item => item.id === capsule.id).opening, 'Mara swam across.');
        assert.equal(world.events.some(item => item.id === removed.id), false);
        assert.equal(world.corrections.length, 5);
        assert.equal(world.extractions.length, 8);
    }
});

test('a Chronicle summary written after the cut stays when everything it covers does', async () => {
    const chat = await story(12);
    const promoted = structuredClone(chat.world);
    addChroniclePromotion(promoted, { title: 'Arc', summary: 'Mara crossed the first ten parts.', turningPoints: [], closingState: 'Night.', participants: ['Mara'] },
        promoted.chronicle.slice(0, 10));
    await chat.save(promoted);
    assert.equal(rewind(chat.world, 11).next.chronicle.filter(item => item.level === 1).length, 1);
    assert.equal(rewind(chat.world, 9).next.chronicle.filter(item => item.level === 1).length, 0);
});

test('an old Digest that was read again is merged again rather than keeping its discarded wording', async () => {
    const chat = await story(8);
    const reread = structuredClone(chat.world);
    replaceExtraction(reread, result(3, { facts: [{ subject: 'Guard 3', predicate: 'owes', value: 'A debt', category: 'history', importance: 3, persistence: 'persistent' }] }), { ...metaFor(3), allowStateUpdates: false });
    await chat.save(reread);
    await chat.digest(8);
    const { next, info } = rewind(chat.world, 7);
    assert.deepEqual(info, { rewound: true, merged: 4 });
    same(next, replay(chat.world, 7));
    // Those four are recorded again, so the next removal merges nothing.
    await chat.save(next);
    assert.deepEqual(rewind(chat.world, 5).info, { rewound: true, merged: 0 });
    same(rewind(chat.world, 5).next, replay(chat.world, 5));
});

test('history that does not match the memory is ignored', async () => {
    const chat = await story(6);
    const altered = structuredClone(chat.world);
    altered.facts[0].value = 'Changed by something else';
    assert.equal(rewind(altered, 5).info.rewound, false);
    const damaged = structuredClone(chat.world);
    damaged.replayJournal[4].undo = '{"facts":{"changed":{"missing":{}},"added":[],"removed":{}}}';
    const warn = console.warn; console.warn = () => {};
    try { assert.equal(rewind(damaged, 4).info.rewound, false); } finally { console.warn = warn; }
    // A step that undoes cleanly but to the wrong memory is caught by its hash.
    const wrong = structuredClone(chat.world), entry = wrong.replayJournal[5], undo = JSON.parse(entry.undo);
    undo.scene.fields.set.mood = 'Wrong';
    entry.undo = JSON.stringify(undo);
    assert.equal(rewindReplayJournal(wrong, world => world.extractions.length === 5), null);
    // A copy saved by a version that does not know the field simply has none.
    const imported = (await chat.api.importWorld({ ...altered, id: '' })).world;
    assert.deepEqual(imported.replayJournal, []);
});

test('a change that cannot be recorded never blocks a save, a repair or a branch', async () => {
    const warn = console.warn; console.warn = () => {};
    try {
        for (const [first, second] of [[null, { processedMessages: [] }], [{ processedMessages: [] }, null]]) {
            const chat = await story(4);
            for (const value of [first, second]) {
                const next = structuredClone(chat.world);
                next.sources['character:9:chat:old'] = value;
                await chat.save(next);
                assert.deepEqual(chat.world.sources['character:9:chat:old'], value);
            }
            await chat.digest(4);
            const { next } = rewind(chat.world, 3);
            await chat.save(next);
            assert.equal(chat.world.extractions.length, 3);
            assert.equal(chat.world.facts.find(item => item.predicate === 'carries').value, 'Burden 2');
        }
        const chat = await story(5), broken = structuredClone(chat.world);
        broken.replayJournal[1].undo = 'not JSON';
        assert.equal(forkWorldToBranch(broken, messages.slice(0, 37), `${chatKey} - Branch #1`, chatKey).retained, 4);
    } finally { console.warn = warn; }
});

test('an erased memory leaves nothing behind in its history', async () => {
    const files = new Map(), chat = await story(4, storage(files)), { id, name, revision, createdAt } = chat.world;
    assert.equal(chat.world.replayJournal.length, 4);
    await chat.save({ id, name, revision, createdAt });
    assert.equal(chat.world.facts.length, 0);
    assert.deepEqual(chat.world.replayJournal, []);
    assert.deepEqual(JSON.parse(files.get(`continuity-memory-world-${id}.json`)).shards.replayJournal, []);
    // A fresh build starts a history of its own.
    for (let part = 0; part < 3; part++) await chat.digest(part);
    assert.equal(chat.world.replayJournal.length, 3);
    const { next, info } = rewind(chat.world, 2);
    assert.equal(info.rewound, true);
    same(next, replay(chat.world, 2));
});

test('a missing or damaged history file never keeps a memory from opening', async () => {
    const warn = console.warn; console.warn = () => {};
    try {
        for (const spoil of [(files, name) => files.delete(name), (files, name) => files.set(name, '{"cut'), (files, name) => files.set(name, '{}')]) {
            const files = new Map(), chat = await story(4, storage(files)), { id } = chat.world, before = structuredClone(chat.world);
            for (const name of [...files.keys()].filter(name => name.includes('-replayJournal-'))) spoil(files, name);
            const { world } = await chat.api.getWorld(id);
            same(world, before);
            assert.deepEqual(world.replayJournal, []);
            // The next save starts a new history and leaves nothing unreadable behind.
            await chat.digest(4);
            assert.equal((await chat.api.getWorld(id)).world.replayJournal.length, 1);
            // Every other file is still required.
            spoil(files, [...files.keys()].filter(name => name.includes('-facts-')).at(-1));
            await assert.rejects(chat.api.getWorld(id));
        }
    } finally { console.warn = warn; }
});

test('undoing the latest Digest and branching use the history too', async () => {
    const chat = await story(9);
    const undone = structuredClone(chat.world), { replayJournal, ...bare } = structuredClone(chat.world);
    undoLatestDigestExtraction(undone, chatKey);
    undoLatestDigestExtraction(bare, chatKey);
    same(undone, bare);
    assert.deepEqual(undone.sources[chatKey].requiredMemoryIndexes, [64, 65, 66, 67, 68, 69, 70, 71]);

    const branch = `${chatKey} - Branch #1`, cut = messages.slice(0, 53);
    const fast = forkWorldToBranch(structuredClone(chat.world), cut, branch, chatKey);
    const { replayJournal: ignored, ...plain } = structuredClone(chat.world);
    const slow = forkWorldToBranch(plain, cut, branch, chatKey);
    assert.equal(fast.retained, 6);
    same(fast.world, slow.world);
    // The branch can step back into the part it inherited.
    const imported = (await chat.api.importWorld({ ...fast.world, id: '' })).world;
    assert.ok(imported.replayJournal.length > 1);
    const next = structuredClone(imported);
    assert.equal(replayStoredDigests(next, branch, kept(next, 4, branch)).rewound, true);
    assert.equal(next.replayJournal.length, 4);
    assert.deepEqual((await chat.api.saveWorld(structuredClone(next))).world.replayJournal, JSON.parse(JSON.stringify(next.replayJournal)));
    same(next, (() => { const { replayJournal: none, ...world } = structuredClone(imported); replayStoredDigests(world, branch, kept(world, 4, branch)); return world; })());
});

test('the copy embedded in a chat borrows the stored history only while both match', async () => {
    const chat = await story(7);
    const portable = createPortableSnapshot(chat.world).world;
    const cut = messages.slice(0, 45), branch = `${chatKey} - Branch #1`;
    const borrowed = withMatchingReplayJournal(portable, chat.world);
    assert.deepEqual(borrowed.replayJournal, chat.world.replayJournal);
    assert.ok(forkWorldToBranch(borrowed, cut, branch, chatKey).world.replayJournal.length > 1);
    await chat.digest(7);
    assert.equal(withMatchingReplayJournal(portable, chat.world), portable);
    assert.equal(withMatchingReplayJournal(portable, null), portable);
});

test('a branch taken at the end keeps its Chronicle summaries through a later replay', async () => {
    const chat = await story(11);
    const promoted = structuredClone(chat.world);
    addChroniclePromotion(promoted, { title: 'Arc', summary: 'Mara crossed the first ten parts.', turningPoints: [], closingState: 'Night.', participants: ['Mara'] },
        promoted.chronicle.slice(0, 10));
    await chat.save(promoted);
    const branch = `${chatKey} - Branch #1`;
    const { world } = forkWorldToBranch(structuredClone(chat.world), messages.slice(0, 91), branch, chatKey);
    delete world.replayJournal;
    replayStoredDigests(world, branch, kept(world, 10, branch));
    assert.equal(world.chronicle.filter(item => item.level === 1).length, 1);
});

test('rolling back a continuation returns inherited records to their inherited values', async () => {
    const source = await story(3);
    const exported = createContinuationPackage(source.world);
    assert.equal(exported.world.replayJournal, undefined);
    const next = 'character:1:chat:next', api = storage();
    let world = (await api.importWorld({ ...prepareContinuationWorld(exported, { chatKey: next }), id: '' })).world;
    const inherited = structuredClone(world);
    for (const part of [0, 1]) {
        world = (await api.saveWorld(mergeExtraction(structuredClone(world), result(part + 10), metaFor(part, next)))).world;
    }
    assert.equal(world.facts.find(item => item.predicate === 'carries').value, 'Burden 11');
    for (const [parts, value] of [[1, 'Burden 10'], [0, 'Burden 2']]) {
        const rolledBack = structuredClone(world);
        assert.equal(replayStoredDigests(rolledBack, next, kept(rolledBack, parts, next)).rewound, true);
        assert.equal(rolledBack.facts.find(item => item.predicate === 'carries').value, value);
        assert.equal(rolledBack.extractions.length, parts);
        if (!parts) for (const key of ['facts', 'states', 'entities', 'relationships', 'scene']) assert.deepEqual(memory(rolledBack)[key], memory(inherited)[key]);
    }
});

test('a renamed chat starts a new history and never uses the old one', async () => {
    const chat = await story(6);
    const renamed = 'character:1:chat:renamed';
    const { ok, world } = alignWorldToChat(chat.world, messages.slice(0, 60), renamed);
    assert.equal(ok, true);
    const plain = structuredClone(world);
    delete plain.replayJournal;
    await chat.save(world);
    const next = structuredClone(chat.world);
    assert.equal(replayStoredDigests(next, renamed, kept(next, 4, renamed)).rewound, false);
    replayStoredDigests(plain, renamed, kept(plain, 4, renamed));
    assert.deepEqual(next.facts.map(item => item.value), plain.facts.map(item => item.value));
    await chat.save(next);
    assert.equal(replayStoredDigests(structuredClone(chat.world), renamed, kept(chat.world, 3, renamed)).rewound, true);
});

test('other chats sharing the memory are never rolled back', async () => {
    const chat = await story(5);
    const other = 'character:2:chat:other';
    await chat.digest(0, {}, other);
    await chat.digest(5);
    const pending = structuredClone(chat.world);
    pending.sources[other].requiredMemoryIndexes = [3];
    await chat.save(pending);
    const kept5 = rewind(chat.world, 5);
    assert.equal(kept5.info.rewound, true);
    assert.deepEqual(kept5.next.sources[other].requiredMemoryIndexes, [3]);
    const { next, info } = rewind(chat.world, 3);
    assert.equal(info.rewound, false);
    assert.equal(next.extractions.filter(item => item.chatKey === other).length, 1);
    assert.equal(next.chronicle.filter(item => item.chatKey === other).length, 1);
});

test('the history is bounded, chunked for storage and left out of portable copies', async () => {
    const chat = await story(1);
    let world = chat.world;
    for (let index = 0; index < JOURNAL_LIMIT + JOURNAL_CHUNK_SIZE + 5; index++) {
        const next = structuredClone(world);
        next.facts[0].value = `Burden revision ${index}`;
        world = await chat.save(next);
        assert.ok(world.replayJournal.length <= JOURNAL_LIMIT + JOURNAL_CHUNK_SIZE);
    }
    assert.ok(world.replayJournal.length >= JOURNAL_LIMIT);
    assert.deepEqual((await chat.api.getWorld(world.id)).world.replayJournal, world.replayJournal);
    assert.equal(Object.hasOwn(createPortableSnapshot(world).world, 'replayJournal'), false);
    assert.equal(Object.hasOwn(withoutUnsealedJournal(world), 'replayJournal'), false);
    const { next } = rewind((await story(4)).world, 3);
    assert.equal(withoutUnsealedJournal(next), next);
});
