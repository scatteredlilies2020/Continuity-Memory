import { resolveDigestGroupSize } from './digest-policy.js';
import { isTransientApiError } from './errors.js?network-retry=1';
import { roleplayBacklogPolicy } from './generation-policy.js?v=0.15.0-testing.30&catchup-gate=3';
import { CONTINUITY_VERSION } from './build-info.js?historical-recall=1&chronicle-defer=3&digest-narrative=1';

const MAX_PROBLEMS = 40;
const notificationTimes = new Map();
// Dismissal affects the display, not the error fields used by recovery and
// generation gates. Runtime errors are ephemeral; persisted jobs use the
// existing per-chat clear watermark instead.
const dismissedProblems = new WeakMap();

function liveHealthProblems(state) {
    return {
        Storage: state.storageError,
        Memory: state.lastError,
        Chronicle: state.arcError,
        Story: state.storyLastError,
        Embeddings: state.embeddingIndex?.status === 'error' ? state.embeddingIndex.error : '',
        Connection: state.memoryJob?.connection?.phase === 'retrying' ? state.memoryJob.connection.error || state.retryStatus : '',
    };
}

export function dismissHealthProblems(state, chatKey) {
    if (!chatKey) return;
    dismissedProblems.set(state, { chatKey, jobId: state.memoryJob?.id, messages: new Map(Object.entries(liveHealthProblems(state))
        .filter(([, message]) => message)
        .map(([source, message]) => [source, String(message).trim()])) });
}

function currentHealthProblems(state, chatKey) {
    const problems = liveHealthProblems(state);
    const dismissed = dismissedProblems.get(state);
    if (dismissed?.chatKey !== chatKey) return problems;
    for (const [source, message] of Object.entries(problems)) {
        // Polling drops the active-job pointer after a job ends. That must not
        // revive a dismissed error, while a new job must be free to fail again.
        const newJob = ['Memory', 'Connection'].includes(source) && state.memoryJob?.id
            && state.memoryJob.id !== dismissed.jobId;
        if (!newJob && dismissed.messages.get(source) === String(message || '').trim()) problems[source] = '';
        else dismissed.messages.delete(source);
    }
    return problems;
}

function problemIdentity(message) {
    return String(message || '').replace(/^(?:(?:Automatic memory update failed:|Memory catch-up failed;|Embedding catch-up failed;|Reply cancelled during memory preparation:)\s*)+/u, '').trim();
}

export function rememberHealthProblem(history, problem) {
    const message = String(problem.message || '').trim().slice(0, 2000);
    if (!message) return history;
    const key = `${problem.chatKey}|${problem.source}|${problem.id || problemIdentity(message)}`;
    const previous = history.find(item => item.key === key);
    const time = Number(problem.time) || Date.now();
    if (previous && time <= previous.time) return history;
    const entry = { key, chatKey: problem.chatKey, source: problem.source, message, time,
        count: (previous?.count || 0) + 1 };
    return [entry, ...history.filter(item => item.key !== key)].sort((a, b) => b.time - a.time).slice(0, MAX_PROBLEMS);
}

export function clearHealthProblemHistory(settings, chatKey, time = Date.now()) {
    if (!chatKey) return 0;
    const history = settings.healthProblemHistory || [];
    settings.healthProblemHistory = history.filter(problem => problem.chatKey !== chatKey);
    // Keep a per-chat watermark so polling or reloading old failed server jobs
    // cannot recreate the history the user just cleared. New failures still log.
    settings.healthProblemClearedAt = { ...settings.healthProblemClearedAt,
        [chatKey]: Math.max(Number(settings.healthProblemClearedAt?.[chatKey]) || 0, time) };
    return history.length - settings.healthProblemHistory.length;
}

export function notifyHealthProblem(message, { chatKey, enabled, toastr, now = Date.now(), options = {} } = {}) {
    if (!enabled || !toastr?.error) return false;
    const key = `${chatKey}|${problemIdentity(message)}`;
    if (notificationTimes.has(key) && now - notificationTimes.get(key) < 60000) return false;
    notificationTimes.set(key, now);
    if (notificationTimes.size > 100) notificationTimes.delete(notificationTimes.keys().next().value);
    toastr.error(message, 'Continuity Memory', { timeOut: 12000, closeButton: true, ...options, escapeHtml: true });
    return true;
}

// Capture errors synchronously, before a retry or a throttled UI paint clears
// them. Only problem descriptions and job identifiers are saved, never prompts
// or model response bodies.
export function createHealthProblemTracker({ getHistory, saveHistory, getChatKey, onProblem = () => {},
    getClearedAt = () => 0, isCancellation = () => false, now = () => Date.now() }) {
    const seen = new Map();
    const record = (problem, notify = false) => {
        if (problem.time <= (Number(getClearedAt(problem.chatKey)) || 0)) return;
        const history = getHistory();
        const next = rememberHealthProblem(history, problem);
        if (next === history) return;
        saveHistory(next);
        // Timeouts, dropped connections, and gateway failures are retried or
        // recovered from automatically. Keep them in the saved problem history
        // for the panel, but do not raise an error toast for each one.
        if (notify && !isTransientApiError(new Error(problem.message))) onProblem(problem.message);
    };
    return state => {
        const chatKey = getChatKey();
        if (!chatKey) return;
        for (const job of state.memoryJobs || []) {
            if (job.chatKey !== chatKey || job.status !== 'error' || !job.error) continue;
            record({ chatKey, id: job.id, source: 'Memory', message: job.error,
                time: Date.parse(job.completedAt || job.createdAt) || now() });
        }
        // Observe recovery synchronously so the same error can be reported
        // again if it returns, even between throttled UI paints.
        const problems = currentHealthProblems(state, chatKey);
        for (const [source, value] of Object.entries(problems)) {
            const message = String(value || '').trim();
            const signature = `${chatKey}|${problemIdentity(message)}`;
            if (seen.get(source) === signature) continue;
            seen.set(source, signature);
            if (!message || state.paused && isCancellation(new Error(message))) continue;
            const failedJob = source === 'Memory' && state.memoryJob?.status === 'error'
                && problemIdentity(state.memoryJob.error) === problemIdentity(message) ? state.memoryJob : null;
            const time = failedJob ? Date.parse(failedJob.completedAt || failedJob.createdAt) || now() : now();
            record({ chatKey, source, message, time,
                id: ['Memory', 'Connection'].includes(source) ? state.memoryJob?.id : undefined }, source !== 'Connection' && source !== 'Storage');
        }
    };
}

export function continuityHealth(state, settings, coverage = {}, now = Date.now(), chatKey = '') {
    const size = resolveDigestGroupSize(settings.extractionBatchMessages);
    const pending = Math.max(0, Number(coverage.extractable) || 0);
    const totalPending = Math.max(0, Number(coverage.pending) || 0);
    const job = state.memoryJob;
    const connection = job?.connection;
    const index = state.embeddingIndex;
    const versions = `Browser ${CONTINUITY_VERSION} · ${state.health?.detachedJobs
        ? `server ${state.health.version || 'unknown'}${state.health.version !== CONTINUITY_VERSION ? ' — restart SillyTavern to load the updated server plugin' : ''}`
        : state.health ? 'SillyTavern file storage' : 'checking storage'}`;
    const backlog = `${totalPending} pending · ${pending} stable · automatic batch ${size} · reply catch-up at ${roleplayBacklogPolicy(pending, size).hardLimit}`;
    const result = (level, label, message, hasProblem = false) => ({ level, label, message, backlog, versions, totalPending, hasProblem });
    if (!settings.enabled) return result('muted', 'Disabled', 'Continuity Memory is turned off.');
    const latestJob = [...(job ? [job] : []), ...(state.memoryJobs || [])]
        .filter(item => !chatKey || item.chatKey === chatKey)
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
    const clearedAt = Number(settings.healthProblemClearedAt?.[chatKey]) || 0;
    const jobFailureTime = Date.parse(latestJob?.completedAt || latestJob?.createdAt) || 0;
    const failedAfterLastSuccess = latestJob?.status === 'error'
        && jobFailureTime > Math.max(clearedAt, Date.parse(state.lastCompletedAt) || 0);
    const problems = currentHealthProblems(state, chatKey);
    const failure = problems.Memory || (settings.hierarchyMode !== 'off' && problems.Chronicle)
        || problems.Story || (settings.retrievalMode === 'embedding-hybrid' && problems.Embeddings)
        || (!state.processing && !state.queue?.length && failedAfterLastSuccess && latestJob.error);
    if (failure) return result('error', 'Problem', String(failure), true);
    if (state.storageError) return result('warning', 'Reconnecting storage', `${problems.Storage ? `${problems.Storage} ` : ''}CM retries automatically while this tab is visible; saved memory is preserved.`, Boolean(problems.Storage));
    if (state.paused) return result('warning', 'Paused', 'Memory processing is paused. Saved sections remain intact.');
    if (state.roleplayGate?.active) return result('warning', 'Reply waiting', state.roleplayGate.message);
    if (state.status === 'reconnecting' || connection?.phase === 'retrying') {
        const message = problems.Connection || (connection?.phase !== 'retrying' ? state.retryStatus : '');
        return result('warning', 'Retrying', message || 'CM is reconnecting automatically; completed sections are saved.', Boolean(problems.Connection));
    }
    if (state.processing || state.queue?.length || ['queued', 'processing'].includes(job?.status)) {
        // Between requests (for example, while saving a Digest), the job can
        // still be active without a model idle timer. Never use the job's age.
        const lastProgress = Number(connection?.lastProgressAt) || Number(connection?.startedAt);
        const quietSeconds = Number.isFinite(lastProgress) && lastProgress > 0 ? Math.max(0, Math.floor((now - lastProgress) / 1000)) : 0;
        const idleTimeoutSeconds = Math.max(1, Number(settings.requestIdleTimeoutSeconds) || 600);
        // A slow route stays visible long before it is retried, so a long
        // timeout on an unstable connection does not look like a hang.
        if (quietSeconds >= Math.min(120, idleTimeoutSeconds)) {
            const retry = quietSeconds < idleTimeoutSeconds
                ? `CM will retry after ${idleTimeoutSeconds}s of inactivity.`
                : `The ${idleTimeoutSeconds}s request idle limit has passed; waiting for the next status update.`;
            return result('warning', 'No recent progress', `No model progress for ${quietSeconds}s on this request. Saved sections are kept. ${retry}`);
        }
        const stage = job?.phase === 'chronicle' ? 'Promoting Chronicle'
            : connection?.phase === 'receiving' && !connection.outputCharacters ? 'Model thinking'
                : connection?.outputCharacters ? 'Receiving summary' : 'Building memory';
        const range = job?.from != null && job?.to != null ? ` · messages ${job.from}–${job.to}` : '';
        return result('working', stage, `${state.retryStatus || 'Completed sections are saved as processing continues.'}${range}`);
    }
    if (state.chronicleDeferred && settings.hierarchyMode !== 'off') {
        return result('warning', 'Chronicle pending', state.arcStatus || 'No parent was saved. Source memory remains available.');
    }
    if (pending >= size && settings.autoExtract) return result('warning', 'Update pending', 'A complete stable batch is waiting for automatic extraction.');
    if (!settings.autoExtract) return result('warning', 'Automatic updates off', 'Memory updates are manually managed.');
    if (settings.retrievalMode === 'embedding-hybrid' && index?.status === 'syncing') return result('working', 'Indexing', `${index.indexed || 0}/${index.total || 0} memory records indexed.`);
    return result('ready', totalPending ? 'Recent messages raw' : 'Up to date', totalPending
        ? 'Recent messages remain available as raw chat until a stable Digest batch is complete.'
        : 'No pending messages are waiting for memory processing.');
}
