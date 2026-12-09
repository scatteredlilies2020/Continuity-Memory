export const MINIMUM_EMBEDDING_COVERAGE = 0.9;
// A fresh Digest rewrites many records at once, so the coverage ratio of a
// short index can fall far below the gate while only a single embedding batch
// is actually missing. Stale records stay lexically retrievable through hybrid
// ranking, so one missing batch may proceed while the background sync
// refreshes it. The floor stops that allowance from serving a mostly unbuilt
// index, where the missing records are the whole recent story.
export const EMBEDDING_GATE_SLACK_RECORDS = 40;
export const EMBEDDING_GATE_FLOOR_COVERAGE = 0.6;
export const MINIMUM_PROCESSED_MESSAGES_FOR_EMBEDDING_WAIT = 24;

export function embeddingCatchUpEligible(processed, eligible) {
    return processed >= MINIMUM_PROCESSED_MESSAGES_FOR_EMBEDDING_WAIT
        // Eligibility is a ratio decision: the batch allowance belongs to the
        // reply gate, not to deciding whether a chat is established enough.
        && embeddingCoverageReady(processed, eligible, 0.8, { slackRecords: 0 });
}

export function embeddingCoverage(indexed, total) {
    const available = Math.max(0, Number(indexed) || 0);
    const expected = Math.max(0, Number(total) || 0);
    return expected > 0 ? Math.min(1, available / expected) : 0;
}

export function embeddingCoverageReady(indexed, total, minimum = MINIMUM_EMBEDDING_COVERAGE,
    { slackRecords = EMBEDDING_GATE_SLACK_RECORDS, floor = EMBEDDING_GATE_FLOOR_COVERAGE } = {}) {
    const expected = Math.max(0, Number(total) || 0);
    if (!(expected > 0)) return false;
    const available = Math.min(expected, Math.max(0, Number(indexed) || 0));
    const ratio = embeddingCoverage(available, expected);
    const threshold = Math.min(1, Math.max(0, Number(minimum) || 0));
    if (ratio >= threshold) return true;
    const missing = expected - available;
    const slack = Math.max(0, Number(slackRecords) || 0);
    const minimumFloor = Math.min(1, Math.max(0, Number(floor) || 0));
    return missing <= slack && ratio >= minimumFloor;
}
