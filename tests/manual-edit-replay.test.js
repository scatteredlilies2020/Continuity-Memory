import assert from 'node:assert/strict';
import test from 'node:test';
import { forkWorldToBranch } from '../extension/branch-cache.js';
import { applyCorrectionProposal, isSuppressedByCorrection } from '../extension/memory-correction.js';
import { applyManualMemoryEdit } from '../extension/memory-edit.js';
import { mergeExtraction, undoLatestDigestExtraction } from '../extension/memory-model.js';
import { fingerprintMessage } from '../extension/message-digest.js';

const chatKey = 'character:1:chat:edits';
const messages = Array.from({ length: 40 }, (_, index) => ({
    index, name: index % 2 ? 'Guide' : 'Player', text: `Message ${index}.`, isUser: index % 2 === 0,
}));

function digest(world, part, extra = {}) {
    const from = part * 8;
    return mergeExtraction(world, {
        chronicleEntry: `Mara crossed part ${part}. She kept walking.`,
        sceneCapsule: {
            title: `Part ${part}`, opening: `Mara crossed part ${part}.`, beats: ['She kept walking.'],
            closing: 'Night fell.', participants: ['Mara'], importance: 3,
        },
        scene: { location: `Place ${part}`, time: 'Night', participants: ['Mara'], activity: 'Walking', mood: `Mood ${part}` },
        entities: [], facts: [], states: [], relationships: [], events: [], threads: [], backgrounds: [],
        ...extra,
    }, {
        chatKey, from, to: from + 7, allowStateUpdates: true,
        messageFingerprints: messages.slice(from, from + 8).map(message => ({ index: message.index, fingerprint: fingerprintMessage(message) })),
    });
}

const fire = { events: [{ title: 'The mill fire', summary: 'Mara burned the mill.', participants: ['Mara'], importance: 4 }] };
const lantern = { threads: [{ title: 'The lost lantern', detail: 'Nobody knows where it went.', participants: ['Mara'], importance: 3 }] };

function edit(world, target, patch) {
    const result = applyManualMemoryEdit(world, target, patch, { chatKey, to: 23 });
    assert.equal(result.changed, true);
    return result.world;
}

function correct(world, operation) {
    applyCorrectionProposal(world, { instruction: 'Fix.', summary: 'Fix.', operations: [operation] }, { chatKey, to: 23 });
    return world;
}

// The three local replays a reader can trigger: removing the newest Digest,
// and branching inside it with the same or a new chat identifier.
const replays = {
    undo: world => { const next = structuredClone(world); undoLatestDigestExtraction(next, chatKey); return next; },
    branch: world => {
        const result = forkWorldToBranch(structuredClone(world), messages.slice(0, 19), `${chatKey} - Branch #1`, chatKey);
        assert.equal(result.ok, true);
        assert.equal(result.retained, 2);
        return result.world;
    },
};

for (const [name, replay] of Object.entries(replays)) {
    test(`${name}: an event edited more than once does not return in its original wording`, () => {
        for (const summaries of [['Mara saw the mill burn.'], ['Mara saw the mill burn.', 'Lightning burned the mill.'], ['One.', 'Two.', 'Three.']]) {
            let world = digest(digest({}, 0, fire), 1);
            const { id } = world.events[0];
            for (const summary of summaries) world = edit(world, { category: 'events', id }, { summary });
            digest(world, 2);
            const replayed = replay(world);
            assert.deepEqual(replayed.events.map(item => [item.id, item.summary]), [[id, summaries.at(-1)]]);
        }
    });

    test(`${name}: an event edited and then removed stays removed`, () => {
        let world = digest(digest({}, 0, fire), 1);
        const { id } = world.events[0];
        world = edit(world, { category: 'events', id }, { summary: 'Mara saw the mill burn.' });
        correct(world, { action: 'delete', category: 'events', targetId: id });
        digest(world, 2);
        assert.deepEqual(replay(world).events, []);
    });

    test(`${name}: a scene edit survives when its Digest does`, () => {
        let world = digest(digest({}, 0), 1);
        world = edit(world, { category: 'scene' }, { mood: 'Uneasy' });
        world = edit(world, { category: 'scene' }, { mood: 'Hopeful', participants: ['Mara', 'Ansel'] });
        digest(world, 2);
        assert.equal(world.scene.mood, 'Mood 2');
        const { scene } = replay(world);
        assert.equal(scene.location, 'Place 1');
        assert.equal(scene.mood, 'Hopeful');
        assert.deepEqual(scene.participants, ['Mara', 'Ansel']);
    });

    test(`${name}: a scene edit goes with the Digest it was made on`, () => {
        const world = edit(digest(digest(digest({}, 0), 1), 2), { category: 'scene' }, { mood: 'Hopeful' });
        assert.equal(replay(world).scene.mood, 'Mood 1');
    });
}

test('a scene edit is not forced onto a Digest that was read again with different wording', () => {
    const world = edit(digest(digest({}, 0), 1), { category: 'scene' }, { mood: 'Hopeful' });
    digest(world, 2);
    world.extractions[1].result.scene.mood = 'Reread mood';
    assert.equal(replays.undo(world).scene.mood, 'Reread mood');
});

test('the newest review decides whether later evidence may restore an earlier wording', () => {
    const original = lantern.threads[0];
    const later = { chatKey, from: 24, to: 31, allowStateUpdates: true };
    const earlier = { chatKey, from: 0, to: 7, allowStateUpdates: true };
    for (const [first, second, blocked] of [
        ['keep-until-corrected', 'allow-supported-change', false],
        ['allow-supported-change', 'keep-until-corrected', true],
    ]) {
        const world = digest({}, 0, lantern);
        const targetId = world.threads[0].id;
        for (const [title, futurePolicy] of [['The missing lantern', first], ['The stolen lantern', second]]) {
            correct(world, { action: 'update', category: 'threads', targetId, futurePolicy,
                replacement: { title, detail: 'Someone moved it.', status: 'open', participants: ['Mara'], importance: 3 } });
        }
        assert.equal(isSuppressedByCorrection(world, 'threads', original, later), blocked);
        assert.equal(isSuppressedByCorrection(world, 'threads', original, earlier), true);
    }
});
