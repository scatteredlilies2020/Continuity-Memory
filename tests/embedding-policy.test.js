import assert from 'node:assert/strict';
import test from 'node:test';

import {
    embeddingCatchUpEligible,
    embeddingCoverage,
    embeddingCoverageReady,
    EMBEDDING_GATE_FLOOR_COVERAGE,
    EMBEDDING_GATE_SLACK_RECORDS,
    MINIMUM_EMBEDDING_COVERAGE,
} from '../extension/embedding-policy.js';

test('only established chats with enough eligible Digest coverage can wait for vectors', () => {
    assert.equal(embeddingCatchUpEligible(23, 23), false);
    assert.equal(embeddingCatchUpEligible(24, 31), false);
    assert.equal(embeddingCatchUpEligible(24, 30), true);
    assert.equal(embeddingCatchUpEligible(24, 0), false);
});

test('embedding retrieval stays closed below 90% coverage', () => {
    assert.equal(MINIMUM_EMBEDDING_COVERAGE, 0.9);
    assert.equal(embeddingCoverageReady(416, 417), true);
    assert.equal(embeddingCoverageReady(417, 417), true);
    assert.equal(embeddingCoverageReady(0, 0), false);
    assert.equal(embeddingCoverage(417, 417), 1);
    assert.equal(embeddingCoverageReady(900, 1000), true);
    // More than one missing batch keeps the ratio in charge.
    assert.equal(embeddingCoverageReady(899, 1000), false);
});

test('one missing embedding batch may proceed so a fresh Digest does not stall the reply', () => {
    assert.equal(EMBEDDING_GATE_SLACK_RECORDS, 40);
    assert.equal(EMBEDDING_GATE_FLOOR_COVERAGE, 0.6);
    // A Digest rewrote 30 of 120 records: 75% coverage, one batch of work.
    assert.equal(embeddingCoverageReady(90, 120), true);
    assert.equal(embeddingCoverageReady(89, 100), true);
    assert.equal(embeddingCoverageReady(60, 100), true);
    // The floor still refuses a mostly unbuilt index, where the missing
    // records are the recent story rather than a refresh.
    assert.equal(embeddingCoverageReady(59, 100), false);
    assert.equal(embeddingCoverageReady(20, 45), false);
    // Callers that pass their own minimum keep the strict ratio.
    assert.equal(embeddingCoverageReady(89, 100, 0.9, { slackRecords: 0 }), false);
});

test('coverage is clamped to a valid ratio', () => {
    assert.equal(embeddingCoverage(12, 10), 1);
});
