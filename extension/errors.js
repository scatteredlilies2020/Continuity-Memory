export function errorChainText(error) {
    const parts = [];
    const seen = new Set();
    let current = error;
    while (current && !seen.has(current) && parts.length < 8) {
        seen.add(current);
        if (current.status) parts.push(String(current.status));
        if (typeof current.code === 'string') parts.push(current.code);
        if (current.message) parts.push(String(current.message));
        else if (typeof current === 'string') parts.push(current);
        current = current.cause;
    }
    return parts.join(' · ');
}

const billingFailure = /\b402\b|\binsufficient[ _-]?quota\b|\bbilling[ _-]?(?:hard[ _-]?)?limit\b|\b(?:payment required|insufficient credits)\b/iu;

export function isRateLimitError(error) {
    const message = errorChainText(error);
    return !billingFailure.test(message) && /\b429\b|too many requests|rate[ _-]?limit|another request in the queue|requests? in[- ]flight/i.test(message);
}

export function isTransientApiError(error) {
    const message = errorChainText(error);
    if (/\b(?:401|403)\b|unauthori[sz]ed|forbidden|invalid (?:api )?key|incorrect (?:api )?key/iu.test(message)) return false;
    if (billingFailure.test(message)) return false;
    // Older SillyTavern backends hide transport failures behind HTTP 200
    // and { error: true }; do not turn those into terminal promotion errors.
    if (/\bAPI\b/iu.test(message) && /(?:^|: | · )true(?:$| ·)/u.test(message)) return true;
    if (isRateLimitError(error)) return true;
    if (/\b(?:408|425|500|502|503|504|520|521|522|523|524|529)\b/.test(message)) return true;
    return /bad gateway|gateway timeout|aborted|connection (?:closed|reset)|econnreset|econnrefused|enotfound|eai_again|etimedout|enetunreach|und_err_socket|fetch failed|failed to fetch|\bload failed\b|network ?error|socket hang up|temporarily unavailable|timed? ?out|timeout/i.test(message);
}
