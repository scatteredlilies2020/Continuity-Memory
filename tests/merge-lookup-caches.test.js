import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeExtraction } from '../extension/memory-model.js';

const chatKey = 'character:1:chat:cache-check';

function emptyWorld() {
    return {
        id: 'cache-check', name: 'Cache check', revision: 1, scene: null,
        entities: [], facts: [], states: [], relationships: [], events: [], capsules: [],
        arcs: [], eras: [], extractions: [], threads: [], backgrounds: [], corrections: [], sources: {},
    };
}

function extraction(part, entities, relationships = []) {
    return {
        scene: { location: 'Harbor', time: '', participants: ['Player'], activity: 'Talking', mood: '' },
        sceneCapsule: {
            title: `Part ${part}`, storyTime: '', location: 'Harbor', participants: ['Player'], opening: `Opening ${part}.`,
            beats: [`Something happened in part ${part}.`], emotionalArc: '', closing: `Closing ${part}.`, importance: 3,
            temporal: { frame: 'main narrative', relation: 'after', elapsed: '', certainty: 'implicit' },
        },
        entities, identityResolutions: [], recordMerges: [], facts: [], states: [],
        relationships, events: [], threads: [], backgrounds: [],
    };
}

function merge(world, part, entities, relationships) {
    const from = part * 8;
    mergeExtraction(world, extraction(part, entities, relationships), {
        chatKey, from, to: from + 7, allowStateUpdates: true,
        messageFingerprints: Array.from({ length: 8 }, (_, offset) => ({ index: from + offset, fingerprint: `f${from + offset}` })),
    });
}

const inn = description => ({ name: 'Silver Lantern Inn', type: 'place', aliases: [], description, importance: 3 });
const hyphenatedInn = description => ({ name: 'Silver-Lantern Inn', type: 'place', aliases: [], description, importance: 3 });

function story(world) {
    merge(world, 0, [inn('A crooked waterfront tavern with green shutters.'), hyphenatedInn('Somewhere travellers mention.')]);
    const afterFirst = world.entities.map(entity => entity.name);
    // The second place is now described in the first one's words. A verdict
    // remembered for the earlier descriptions must not hide the new match.
    merge(world, 1, [hyphenatedInn('A crooked waterfront tavern with green shutters and a cellar.')]);
    return { afterFirst, afterSecond: world.entities.map(entity => entity.name) };
}

test('a remembered duplicate verdict does not outlive the descriptions it was made for', () => {
    const first = story(emptyWorld());
    assert.equal(first.afterFirst.length, 2);
    assert.equal(first.afterSecond.length, 1);
    // Same inputs again with every lookup already warm.
    assert.deepEqual(story(emptyWorld()), first);
});

test('warm lookups give the same merged records as cold ones', () => {
    const build = () => {
        const world = emptyWorld();
        for (let part = 0; part < 12; part++) {
            const mentor = { name: 'Ansel Brandt', type: 'person', aliases: [], description: `Harbor pilot, seen in part ${part % 3}.`, importance: 3 };
            const pupil = { name: `Deckhand ${part % 4}`, type: 'person', aliases: [], description: 'Works the night ferry.', importance: 2 };
            merge(world, part, [mentor, pupil], [{
                from: 'Ansel Brandt', to: pupil.name, kind: 'Jedi master and apprentice',
                status: 'steady', dynamic: `Ansel Brandt trains ${pupil.name} as a Jedi Padawan.`, importance: 3,
            }]);
        }
        const stable = record => { const { id, createdAt, updatedAt, sources, temporalAnchorId, ...rest } = record; return rest; };
        return { entities: world.entities.map(stable), relationships: world.relationships.map(stable) };
    };
    const cold = build();
    assert.deepEqual(build(), cold);
    assert.ok(cold.entities.length >= 5);
});
