import assert from 'node:assert/strict';
import test from 'node:test';
import { fitFirstPinnedTask, MAX_DETACHED_BUILD_BYTES, remainingDetachedBytes, remainingPinnedBytes } from '../extension/detached-build-budget.js';

test('detached budget covers UTF-8, escaped content and repeated split prompts without stringifying the job', () => {
    const prompt = { messages: [{ content: '漢字 🧪\r\n\u0000\\"' }], temperature: 1e-10 };
    const task = { request: prompt, fallbackRequest: prompt, parts: [{ request: prompt }, { request: prompt }] };
    const counted = MAX_DETACHED_BUILD_BYTES - remainingDetachedBytes(task);
    assert.ok(counted >= Buffer.byteLength(JSON.stringify(task)));
    assert.ok(remainingDetachedBytes([task, task], counted) < 0);
    assert.ok(remainingDetachedBytes({ request: 'x'.repeat(MAX_DETACHED_BUILD_BYTES / 2) }) < 0);
});

test('pinned build measures actual UTF-8 and can fit normal prompts rejected by the conservative budget', () => {
    const request = { messages: [{ content: 'ASCII \\ 漢字 🧪'.repeat(250) }] };
    const bytes = Buffer.byteLength(JSON.stringify(request));
    assert.equal(remainingPinnedBytes(request, bytes), 0);
    assert.ok(remainingDetachedBytes(request, bytes) < 0);
});

test('an oversized opening section fits without recursive fallbacks when only those exceed the cap', async () => {
    const chunk = { messages: [0, 1, 2, 3] };
    const result = await fitFirstPinnedTask(chunk, async (source, depth) => depth === 0 ? { prepared: source } : null,
        () => assert.fail('No source split is needed'));
    assert.equal(result.prepared, chunk);
    assert.deepEqual(result.pending, []);
});

test('a still-oversized opening section uses its earliest intact messages, leaves the rest in order', async () => {
    const chunk = { messages: [0, 1, 2, 3, 4, 5, 6, 7] };
    const split = ({ messages }) => {
        if (messages.length < 2) return null;
        return [messages.slice(0, messages.length / 2), messages.slice(messages.length / 2)].map(part => ({ messages: part }));
    };
    const result = await fitFirstPinnedTask(chunk, async source => source.messages.length <= 2 ? { prepared: source } : null, split);
    assert.deepEqual(result.prepared.messages, [0, 1]);
    assert.deepEqual(result.pending.flatMap(part => part.messages), [2, 3, 4, 5, 6, 7]);
    assert.equal(await fitFirstPinnedTask(chunk, async () => null, split), null);
});
