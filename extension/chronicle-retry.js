import { errorChainText, isTransientApiError } from './errors.js';

export function chronicleProseRetryFeedback(error) {
    if (!error || error.status === 409 || isTransientApiError(error)) return '';
    return `\n\nPrevious attempt: ${chronicleFailureReason(error)} Write a new complete and shorter account using only the source entries supplied in this request.`;
}

// Chronicle parents follow the Digest policy: no wire output cap unless the
// user configures one. A cap also covers a reasoning model's thinking, which
// cut the visible prose off before it completed on routes that count it.
// The compression target in the prompt stays the soft goal. `undefined` means
// provider-managed; both request paths then behave exactly as Digest does.
export function chronicleProseOutputTokens(_previousError = null, configured = 0, truncations = 0) {
    const value = Math.floor(Number(configured));
    if (Number.isFinite(value) && value > 0) return Math.min(65536, value);
    // A proxy may apply a small default of its own, or count thinking inside
    // the limit. After a reply is cut off, ask for an explicit allowance that
    // doubles like Digest recovery, so the next attempt can finish.
    const cuts = Math.max(0, Math.min(3, Math.floor(Number(truncations) || 0)));
    return cuts === 0 ? undefined : Math.min(65536, 16384 * 2 ** (cuts - 1));
}

// A reply that stopped at an output limit; the same evidence
// chronicleFailureReason reports.
export function isChronicleTruncationError(error) {
    return Boolean(error) && /output limit|output (?:was |is )?(?:truncated|incomplete)/iu.test(errorChainText(error));
}

export function chronicleOutputBudgetRejected(error) {
    const detail = errorChainText(error);
    return !isTransientApiError(error)
        && /\b(?:max_tokens|max_completion_tokens|maxOutputTokens|max output tokens)\b/iu.test(detail)
        && /unsupported|unknown|unrecognized|not (?:supported|allowed)|invalid|at most|out of range|must be (?:less|between|at most)|too (?:large|high)|exceed/iu.test(detail)
        && !/finish_reason|context length|context_length_exceeded/iu.test(detail);
}

export function isRetryableChronicleError(error) {
    if (error?.code === 'CM_INCOMPLETE_CHRONICLE') return true;
    if (error?.code === 'CM_PROVENANCE_REVIEW_INVALID' || error?.code === 'CM_OOC_PROVENANCE') return true;
    if (error?.code === 'CONTINUITY_COMPRESSION_NOT_SMALLER') return true;
    if (error?.status === 409) return true;
    if (isTransientApiError(error)) return true;
    if (/context length|context_length_exceeded/iu.test(errorChainText(error))) return true;
    return /(?:without a valid JSON object|summarizer returned no (?:JSON object|summary)|field ".+" is not an array|OOC provenance violation|returned no text|reached its output limit|output (?:was |is )?(?:truncated|incomplete)|Chronicle sources changed)/iu.test(errorChainText(error));
}

export function waitForChronicleRetry(delay, signal) {
    return new Promise((resolve, reject) => {
        const finish = () => { signal?.removeEventListener('abort', cancel); resolve(); };
        const cancel = () => { clearTimeout(timer); signal?.removeEventListener('abort', cancel); reject(signal.reason); };
        const timer = setTimeout(finish, delay);
        if (signal?.aborted) cancel();
        else signal?.addEventListener('abort', cancel, { once: true });
    });
}

export function chronicleRetryFeedback(error) {
    if (!error || error.status === 409 || /Chronicle sources changed/u.test(error.message) || isTransientApiError(error)) return '';
    return `\n\nThe previous parent failed validation: ${String(error.message).slice(0, 1200)}\nGenerate a corrected, complete JSON parent using only the sources supplied in this request. Preserve source attribution; author notes must not become character speech or knowledge. Use neutral narration for author-level context. Summarize in your own words; do not paste the source nodes back as the summary or repeat their account across detail fields. Return all required fields and a source-supported summary in complete prose, never a single letter or padded placeholder.`;
}

// This reason is exposed in job status and saved in the problem log. Do not
// copy raw model output, provider bodies, or provenance excerpts into it.
function chronicleFailureReason(error) {
    switch (error?.code) {
        case 'CM_INCOMPLETE_CHRONICLE': return 'A required narrative field was blank or incomplete.';
        case 'CM_PROVENANCE_REVIEW_INVALID': return 'The source-attribution review returned an invalid result.';
        case 'CM_OOC_PROVENANCE': return 'The summary treated author-only information as character speech or knowledge.';
        case 'CONTINUITY_COMPRESSION_NOT_SMALLER': return 'The summary and its detail fields were not smaller than the source entries.';
    }
    const detail = errorChainText(error);
    if (/context length|context_length_exceeded/iu.test(detail)) return 'The source entries exceeded the model’s context limit.';
    if (/output limit|output (?:was |is )?(?:truncated|incomplete)/iu.test(detail)) return 'The response was cut off before it was complete.';
    if (/valid JSON object|returned no JSON object|is not an array/iu.test(detail)) return 'The response did not match the required JSON structure.';
    if (/returned no (?:text|summary)/iu.test(detail)) return 'The model returned no usable summary.';
    if (/Chronicle sources changed/iu.test(detail)) return 'The source entries changed during promotion.';
    return 'The response did not pass Chronicle validation.';
}

// Preserve order and only shrink after invalid model responses, not outages
// or revision conflicts. Save the parent against exactly this subset.
export function chronicleRetrySources(nodes, corrections = 0) {
    if (!corrections || nodes.length <= 3) return nodes;
    return nodes.slice(0, Math.max(3, Math.ceil(nodes.length / (2 ** corrections))));
}

// A transport-level stall: the route produced no output before the idle
// timeout. Distinct from an outage, which must not shrink the group.
export function isStalledChronicleRequest(error) {
    return isTransientApiError(error) && /timed? ?out|timeout|stall|no progress/iu.test(errorChainText(error));
}

export async function retryChroniclePromotion(attempt, {
    signal,
    wait = delay => waitForChronicleRetry(delay, signal),
    onRetry = () => {},
    retryDelayMs = 2000,
    maxRetryDelayMs = 60000,
    maxCorrections = 2,
} = {}) {
    let previousError = null;
    let corrections = 0;
    let stalls = 0;
    for (let failures = 0; ; failures++) {
        signal?.throwIfAborted();
        try {
            const result = await attempt(previousError, corrections);
            signal?.throwIfAborted();
            return result;
        } catch (error) {
            signal?.throwIfAborted();
            if (!isRetryableChronicleError(error)) throw error;
            // A dropped connection looks like a stall too, so a request that
            // stalls before producing any output is retried as is twice. Only
            // three stalls in a row mean the request is too large for this
            // route: then shrink the group like any other correction instead
            // of repeating the same timeout forever.
            if (isStalledChronicleRequest(error)) stalls++;
            else stalls = 0;
            if (stalls >= 3 && corrections < maxCorrections) corrections++;
            // Outages can recover without user intervention. A completed but
            // invalid response gets a small correction allowance, not a loop.
            if (!isTransientApiError(error) && error.status !== 409 && ++corrections > maxCorrections) {
                throw Object.assign(new Error(`Chronicle correction stopped after ${corrections} invalid responses. Last failure: ${chronicleFailureReason(error)} Source memory was kept.`, { cause: error }), { code: 'CONTINUITY_INVALID_RESPONSE' });
            }
            // A transport failure must not erase correction feedback from the
            // last actual model response.
            if (!previousError || !isTransientApiError(error)) previousError = error;
            const delay = Math.min(maxRetryDelayMs, retryDelayMs * (2 ** Math.min(10, failures)));
            onRetry(error, delay, failures + 1);
            await wait(delay);
        }
    }
}
