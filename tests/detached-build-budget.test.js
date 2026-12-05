import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_DETACHED_BUILD_BYTES, remainingDetachedBytes } from '../extension/detached-build-budget.js';

test('detached budget covers UTF-8, escaped content and repeated split prompts without stringifying the job', () => {
    const prompt = { messages: [{ content: '漢字 🧪\r\n\u0000\\"' }], temperature: 1e-10 };
    const task = { request: prompt, fallbackRequest: prompt, parts: [{ request: prompt }, { request: prompt }] };
    const counted = MAX_DETACHED_BUILD_BYTES - remainingDetachedBytes(task);
    assert.ok(counted >= Buffer.byteLength(JSON.stringify(task)));
    assert.ok(remainingDetachedBytes([task, task], counted) < 0);
    assert.ok(remainingDetachedBytes({ request: 'x'.repeat(MAX_DETACHED_BUILD_BYTES / 2) }) < 0);
});
