// Local status/storage requests need a bounded browser wait, including body
// reads. Model generation belongs to detached jobs and has a progress watchdog.
// Termux devices share one CPU between the browser and the server, so status
// and storage writes can take well over 15 s under load.
//
// A phone browser suspends a hidden tab's event loop and sockets when the user
// switches apps, so time spent hidden must not count against the wait. On
// return the visible budget (at least a short resume grace) is restored so a
// response buffered while the app was away still lands instead of surfacing a
// spurious timeout.
export const LOCAL_RESUME_GRACE_MS = 5000;

export async function localRequest(url, options = {}, timeoutMs = 45000) {
    const controller = new AbortController();
    const abort = () => controller.abort(options.signal?.reason);
    if (options.signal?.aborted) abort();
    else options.signal?.addEventListener('abort', abort, { once: true });
    const hidden = () => Boolean(globalThis.document?.hidden);
    const budgetMs = Math.max(0, Number(timeoutMs) || 0);
    const graceMs = Math.min(budgetMs, LOCAL_RESUME_GRACE_MS);
    let remaining = budgetMs;
    let visibleSince = hidden() ? null : Date.now();
    let timer = null;
    let onAbort;
    const cancelled = new Promise((_, reject) => {
        onAbort = () => reject(controller.signal.reason);
        controller.signal.addEventListener('abort', onAbort, { once: true });
    });
    const clearTimer = () => {
        if (timer !== null) globalThis.clearTimeout(timer);
        timer = null;
    };
    const fail = () => {
        clearTimer();
        controller.abort(new Error('Continuity server request timed out.'));
    };
    function noteHidden() {
        clearTimer();
        if (visibleSince === null) return;
        remaining = Math.max(0, remaining - (Date.now() - visibleSince));
        visibleSince = null;
    }
    function arm() {
        clearTimer();
        if (visibleSince === null || controller.signal.aborted) return;
        timer = globalThis.setTimeout(() => {
            timer = null;
            if (hidden()) { noteHidden(); return; }
            if (visibleSince === null) { noteVisible(); return; }
            fail();
        }, remaining);
    }
    function noteVisible() {
        if (visibleSince !== null || hidden()) return;
        visibleSince = Date.now();
        remaining = Math.max(remaining, graceMs);
        arm();
    }
    const onVisibility = () => { if (hidden()) noteHidden(); else noteVisible(); };
    globalThis.document?.addEventListener?.('visibilitychange', onVisibility);
    globalThis.addEventListener?.('pagehide', noteHidden);
    globalThis.addEventListener?.('pageshow', noteVisible);
    globalThis.addEventListener?.('focus', noteVisible);
    arm();
    try {
        return await Promise.race([(async () => {
            controller.signal.throwIfAborted();
            const response = await fetch(url, { ...options, signal: controller.signal });
            const text = await response.text();
            controller.signal.throwIfAborted();
            return { response, text };
        })(), cancelled]);
    } finally {
        clearTimer();
        globalThis.document?.removeEventListener?.('visibilitychange', onVisibility);
        globalThis.removeEventListener?.('pagehide', noteHidden);
        globalThis.removeEventListener?.('pageshow', noteVisible);
        globalThis.removeEventListener?.('focus', noteVisible);
        controller.signal.removeEventListener('abort', onAbort);
        options.signal?.removeEventListener('abort', abort);
    }
}
