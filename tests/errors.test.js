import test from 'node:test';
import assert from 'node:assert/strict';
import { isRateLimitError, isTransientApiError } from '../extension/errors.js';

test('detects nested endpoint rate limits without confusing other API failures', () => {
    const limited = new Error('API request failed', { cause: new Error('429 Too Many Requests: another request in the queue') });
    assert.equal(isRateLimitError(limited), true);
    assert.equal(isRateLimitError(new Error('401 Unauthorized')), false);
    assert.equal(isRateLimitError(new Error('Extractor returned invalid JSON')), false);
});

test('retries transient transport and server failures but not configuration errors', () => {
    assert.equal(isTransientApiError(Object.assign(new Error('Detached API request failed: true'), { status: 200 })), true);
    assert.equal(isTransientApiError(new Error('Direct summary API failed: true')), true);
    assert.equal(isTransientApiError(new Error('API request failed', { cause: new Error('true') })), true);
    assert.equal(isTransientApiError(new Error('503 Service Unavailable')), true);
    assert.equal(isTransientApiError(new Error('Detached API request failed: Bad Gateway')), true);
    assert.equal(isTransientApiError(new Error('TypeError: fetch failed because ECONNRESET')), true);
    assert.equal(isTransientApiError(new Error('408 request timeout')), true);
    for (const message of ['Load failed', 'NetworkError when attempting to fetch resource.', '529 Overloaded']) {
        assert.equal(isTransientApiError(new Error(message)), true, message);
    }
    assert.equal(isTransientApiError(new Error('Connection failed', { cause: Object.assign(new Error('DNS'), { code: 'EAI_AGAIN' }) })), true);
    const quota = Object.assign(new Error('insufficient_quota'), { status: 429 });
    assert.equal(isRateLimitError(quota), false);
    assert.equal(isTransientApiError(quota), false);
    assert.equal(isTransientApiError(new Error('401 Unauthorized')), false);
    assert.equal(isTransientApiError(Object.assign(new Error('401 Unauthorized'), { status: 500 })), false);
    assert.equal(isTransientApiError(new Error('400 invalid model')), false);
});
