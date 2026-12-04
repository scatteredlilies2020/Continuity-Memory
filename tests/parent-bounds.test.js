import assert from 'node:assert/strict';
import test from 'node:test';
import { boundedNarrative, boundedOutline, boundedParentPlan, boundedSelectPrompt, boundedStoryTime, boundedWritePrompt } from '../extension/parent-bounds.js';

const node = (id, from) => ({ id, level: 0, from, to: from + 7, chatKey: 'chat', childIds: [], text: `${id} ${'Consequential history. '.repeat(160)}` });
const big = Array.from({ length: 8 }, (_, i) => node('n' + i, i * 8));

test('the size plan follows the adjustable compression target and scales with the sources', () => {
    const small = boundedParentPlan([node('a', 0)], {});
    const large = boundedParentPlan(big, {});
    // The largest parent is planned at the compression guide's own ceiling.
    assert.equal(large.target, 2000);
    assert.equal(large.narrativeWords, Math.round(2000 * 0.8 / 1.35));
    assert.equal(large.bulletWords, 22);
    assert.equal(large.bullets, Math.round(large.narrativeWords * 0.5 / 22));
    assert.ok(small.target < large.target && small.narrativeWords < large.narrativeWords && small.bullets < large.bullets);
    assert.ok(small.bullets >= 4 && large.bullets <= 32);
    // A smaller compression target lowers every limit with it.
    const lower = boundedParentPlan(big, { chronicleTokenTarget: 2000 });
    assert.equal(lower.target, 500);
    assert.equal(lower.narrativeWords, Math.round(500 * 0.8 / 1.35));
    assert.equal(lower.bullets, Math.round(lower.narrativeWords * 0.5 / 22));
    // The plan is the same for the same sources, so a retry asks for the same shape.
    assert.deepEqual(boundedParentPlan(big.slice(0, 3), {}), boundedParentPlan(big.slice(0, 3), {}));
});

test('an outline is trimmed mechanically: too many points keep the whole span, long points lose words', () => {
    const plan = { bullets: 5, bulletWords: 6 };
    const raw = Array.from({ length: 40 }, (_, i) => `${i + 1}. ${Array.from({ length: 12 }, (_, w) => `w${i}x${w}`).join(' ')}`).join('\n');
    const outline = boundedOutline(raw, plan);
    assert.equal(outline.length, 5);
    // First and last survive, and the rest are spread across the span.
    assert.ok(outline[0].startsWith('w0x0'));
    assert.ok(outline.at(-1).startsWith('w39x0'));
    assert.deepEqual(outline.map(line => line.slice(0, line.indexOf('x'))), ['w0', 'w10', 'w20', 'w29', 'w39']);
    assert.ok(outline.every(line => line.split(' ').length <= 6));
    // Fewer points than allowed are all kept.
    assert.equal(boundedOutline('- One.\n- Two.', plan).length, 2);
    // A reply without line breaks becomes one point per sentence.
    assert.deepEqual(boundedOutline('One two three. Four five six. Seven eight nine.', { bullets: 10, bulletWords: 4 }),
        ['One two three.', 'Four five six.', 'Seven eight nine.']);
    // Fences, markers and headings are removed; nothing usable gives no points.
    assert.deepEqual(boundedOutline('```\n- Alpha beta.\n* Gamma delta.\n```', { bullets: 5, bulletWords: 6 }), ['Alpha beta.', 'Gamma delta.']);
    assert.deepEqual(boundedOutline('   ', { bullets: 5, bulletWords: 6 }), []);
    assert.deepEqual(boundedOutline(null, { bullets: 5, bulletWords: 6 }), []);
});

test('a narrative keeps whole sentences and is only word-cut when there is no sentence end', () => {
    const sentence = 'The party rested by the river. ';
    const kept = boundedNarrative(sentence.repeat(100), 100);
    // Room is 110 words; the last complete sentence ends at word 108.
    assert.equal(kept.split(' ').length, 108);
    assert.ok(kept.endsWith('.'));
    assert.equal(boundedNarrative('Short  reply.', 100), 'Short reply.');
    assert.equal(boundedNarrative('', 100), '');
    assert.equal(boundedNarrative(null, 100), '');
    const noEnd = boundedNarrative(Array.from({ length: 60 }, (_, i) => `word${i}`).join(' '), 50);
    assert.equal(noEnd, `${Array.from({ length: 50 }, (_, i) => `word${i}`).join(' ')}.`);
});

test('prompts state the limits and the story time spans the sources', () => {
    const plan = { bullets: 9, bulletWords: 15, narrativeWords: 300 };
    const select = boundedSelectPrompt('ENTRY TEXT', plan);
    assert.match(select, /at most 9 lines, each at most 15 words/);
    assert.ok(select.endsWith('ENTRY TEXT'));
    const write = boundedWritePrompt(['First point.', 'Second point.'], plan);
    assert.match(write, /at most 300 words/);
    assert.ok(write.endsWith('- First point.\n- Second point.'));
    const time = (id, storyTime) => ({ id, storyTime });
    assert.equal(boundedStoryTime([time('a', 'Monday'), time('b', 'Friday')]), 'Monday → Friday');
    assert.equal(boundedStoryTime([time('a', 'Monday'), time('b', 'Monday')]), 'Monday');
    assert.equal(boundedStoryTime([time('a', 'Monday')]), 'Monday');
    assert.equal(boundedStoryTime([]), '');
});
