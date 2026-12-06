export const DEFAULT_CONTINUATION_VERBATIM_MESSAGES = 8;

export function selectContinuationVerbatim(recent, count) {
    const requested = count == null || String(count).trim() === '' ? NaN : Number(count);
    const limit = Number.isSafeInteger(requested) && requested >= 0
        ? requested
        : DEFAULT_CONTINUATION_VERBATIM_MESSAGES;
    return limit === 0 ? [] : recent.slice(-limit);
}
