import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { injectionScope, latestAvailableWorld, prepareInjectionSnapshot, readyInjectionSnapshot } from '../extension/prepared-injection.js';
import { collectMemoryEligibleMessages } from '../extension/message-digest.js';
import { roleplaySourceMessages } from '../extension/generation-policy.js';
import { createRetrievalSnapshot } from '../extension/retrieval-snapshot.js';
import { resolveInjectionBudget } from '../extension/injection-budget.js';
import { GENERATION_RETRIEVAL_RESTART_LIMIT_MS, GENERATION_RETRIEVAL_TIMEOUT_MS, resolveRetrievalAssist } from '../extension/retrieval-assist.js';
import { ensureGenerationMemory, ensureGenerationSourceSync, waitForGenerationTask } from '../extension/generation-readiness.js';
import { fitGenerationMemory } from '../extension/generation-context-budget.js';
import { asRoleplayBlockingError, isRoleplayBlockingError } from '../extension/generation-policy.js';
import { isTransientApiError } from '../extension/errors.js';
import { parseExpandedTerms } from '../extension/semantic-terms.js';

const settings = { enabled: true, retrievalMode: 'embedding-hybrid', injectionRole: 'user' };
const chat = [{ name: 'User', is_user: true, mes: 'Remember the red key.' }];
const world = { id: 'world-a', revision: 3 };
const snapshot = { injection: 'The key is red.', injectionTokens: 6 };
const sourceMessages = collectMemoryEligibleMessages(chat);
const scope = injectionScope(settings, 60000);
const prepared = prepareInjectionSnapshot({ chatKey: 'chat-a', world, scope, sourceMessages, recentMessages: chat, snapshot,
    retrievalKey: JSON.stringify(['embedding-hybrid', [], []]) });
const input = { chatKey: 'chat-a', world, scope, sourceMessages, recentMessages: chat };

test('appending a new query cannot reuse recall selected for an earlier turn', () => {
    const appended = [...chat,
        { name: 'Character', mes: 'The door opens.' },
        { name: 'User', is_user: true, mes: 'I enter.' },
    ];
    assert.equal(readyInjectionSnapshot(prepared, { ...input, sourceMessages: collectMemoryEligibleMessages(appended), recentMessages: appended }), null);
    assert.equal(readyInjectionSnapshot(prepared, { ...input, recentMessages: [{ ...chat[0], is_user: false }] }), null);
});

test('the newest available memory wins, including an embedded copy during storage loading', () => {
    const newer = { ...world, revision: 4 };
    assert.equal(latestAvailableWorld(world.id, world, newer), newer);
    assert.equal(latestAvailableWorld(world.id, null, newer), newer);
    assert.equal(latestAvailableWorld(world.id, { id: 'other', revision: 99 }), null);
    assert.equal(latestAvailableWorld(undefined, null, undefined), null);
});

test('edited, deleted, or replaced source messages cannot reuse prepared memory', () => {
    assert.equal(readyInjectionSnapshot(prepared, { ...input, sourceMessages: [] }), null);
    assert.equal(readyInjectionSnapshot(prepared, { ...input, sourceMessages: [{ ...sourceMessages[0], text: 'The key is blue.' }] }), null);
    assert.equal(readyInjectionSnapshot(prepared, { ...input, sourceMessages: [{ ...sourceMessages[0], index: 1 }] }), null);
});

test('prepared memory cannot cross chat, world, revision, settings, or context boundaries', () => {
    for (const change of [
        { chatKey: 'chat-b' }, { world: { ...world, id: 'world-b' } },
        { world: { ...world, revision: 4 } }, { world: null },
        { scope: injectionScope({ ...settings, retrievalMode: 'local' }, 60000) },
        { scope: injectionScope(settings, 32000) },
    ]) assert.equal(readyInjectionSnapshot(prepared, { ...input, ...change }), null);
});

test('prepared memory cannot cross a change in which raw messages the request keeps', () => {
    const ranges = [{ from: 8, to: 15 }];
    const bound = prepareInjectionSnapshot({ chatKey: 'chat-a', world, scope, sourceMessages, recentMessages: chat, snapshot, rawTailRanges: ranges });
    assert.equal(readyInjectionSnapshot(bound, { ...input, rawTailRanges: ranges }), bound.snapshot);
    for (const other of [null, [], [{ from: 10, to: 15 }], [{ from: 8, to: 15 }, { from: 24, to: 31 }]]) {
        assert.equal(readyInjectionSnapshot(bound, { ...input, rawTailRanges: other }), null, JSON.stringify(other));
    }
    // No kept raw messages and an empty list mean the same thing.
    assert.equal(readyInjectionSnapshot(prepared, { ...input, rawTailRanges: [] }), prepared.snapshot);
});

const indexSource = readFileSync(new URL('../extension/index.js', import.meta.url), 'utf8');
const interceptorSource = indexSource.slice(indexSource.indexOf('globalThis.continuityMemoryGenerateInterceptor ='),
    indexSource.indexOf('async function prepareRoleplayGeneration'));

function interceptorFixture(cache = prepared, messages = chat, { liveWorld = world, portableWorld = null, cachedRanks = null,
    mode = settings.retrievalMode, lookup = null, expandedTerms = [], timeoutMs = 50, now = null } = {}) {
    const applied = [], reduced = [], calls = [], patches = [], selections = [], lookups = [], notifications = [];
    const listeners = new Set();
    const never = () => { calls.push('optional preparation'); return new Promise(() => {}); };
    const context = {
        PROMPT_KEY: 'continuity_memory_context',
        generationInjectionRunning: false,
        generationRetrievalController: null, injectionRefreshRevision: 1,
        injectionRefreshIsCurrent: revision => revision === 1,
        AbortController, DOMException,
        getGenerationTiming: () => null,
        GENERATION_RETRIEVAL_RESTART_LIMIT_MS, GENERATION_RETRIEVAL_TIMEOUT_MS,
        ...(now ? { Date: { now } } : {}),
        getSettings: () => ({ ...settings, retrievalMode: mode }),
        ensureGenerationMemory, ensureGenerationSourceSync, waitForGenerationTask, asRoleplayBlockingError, isRoleplayBlockingError,
        isTransientApiError,
        fitGenerationMemory, getTokenCountAsync: async text => Math.ceil(text.length / 4),
        divergenceRepairRequested: false, mutationRepairPromise: null,
        synchronizeSourceMutation: async () => ({ repaired: true }),
        setTimeout: callback => { queueMicrotask(callback); return 0; },
        onRuntimeChange: listener => { listeners.add(listener); return () => listeners.delete(listener); },
        maybeAutoExtract: never, ensureGenerationEmbeddingIndex: never,
        shouldGateRoleplayGeneration: () => true,
        invalidateInjectionRefresh: () => {},
        resolveInjectionPlacement: () => ({ position: 1, depth: 4, role: 1 }),
        extension_prompt_types: { NONE: -1, IN_PROMPT: 0 }, extension_prompt_roles: {},
        getContext: () => ({ chat: messages, maxContext: 60000, mainApi: 'openai' }),
        getBoundWorldId: () => world.id, getChatKey: () => 'chat-a', runtime: { world: liveWorld },
        getPortableSnapshot: () => portableWorld ? { world: portableWorld } : null,
        preparedInjection: cache,
        collectMemoryEligibleMessages, roleplaySourceMessages,
        readyInjectionSnapshot, injectionScope, latestAvailableWorld, prepareInjectionSnapshot,
        getCachedEmbeddingMemory: () => cachedRanks,
        resolveRetrievalAssist: options => resolveRetrievalAssist({ ...options, timeoutMs }),
        queryEmbeddingMemory: async (...args) => {
            lookups.push({ mode: 'embedding-hybrid', args });
            return lookup ? lookup(...args) : cachedRanks || new Map();
        },
        expandRetrievalTerms: async (...args) => {
            lookups.push({ mode: 'ai-expanded', args });
            return lookup ? lookup(...args) : expandedTerms;
        },
        getProcessingCoverage: () => ({ pending: 1, latestIndex: 0 }),
        findInvalidExtractionRanges: () => [], buildPlanningEvidence: () => [],
        createRetrievalSnapshot, resolveInjectionBudget,
        buildMemoryPrompt: (selectedWorld, recent, _budget, _key, terms, _instruction, ranks) => {
            selections.push({ world: selectedWorld, recent, ranks, terms });
            return { prompt: `Current ${selectedWorld.revision}: ${recent.at(-1)?.mes}`, estimatedTokens: 10 };
        },
        promptManager: {},
        continuityContextBridge: { publish: () => {} },
        configurePromptManagerInjection: (_manager, _settings, prompt) => { applied.push(prompt); return true; },
        clearPromptManagerInjection: () => {}, setExtensionPrompt: () => {},
        reduceChatContext: async (_chat, _size, _abort, _type, options) => { reduced.push(options); },
        timeGenerationStep: (_label, work) => work(),
        updateRuntime: patch => { patches.push(patch); Object.assign(context.runtime, patch); for (const listener of listeners) listener(context.runtime); },
        scheduleInjectionRefresh: () => {},
        prepareRoleplayGeneration: never, refreshInjection: never,
        showGenerationNotification: (...args) => notifications.push(args), console,
    };
    vm.runInNewContext(indexSource.match(/function cancelGenerationRetrieval\([^]*?^}/m)[0] + '\n' + interceptorSource, context);
    return { run: context.continuityMemoryGenerateInterceptor, context, applied, reduced, calls, patches, selections, lookups, notifications };
}

async function withoutWaiting(promise) {
    let timer;
    try {
        return await Promise.race([promise, new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('Reply waited for optional preparation')), 1000);
        })]);
    } finally { clearTimeout(timer); }
}

test('generation uses current retrieval while extraction and planning never settle', async () => {
    const fixture = interceptorFixture();
    await withoutWaiting(fixture.run([...chat], 60000, null, 'normal'));
    assert.deepEqual(fixture.applied, [snapshot.injection]);
    assert.equal(fixture.reduced[0].cachedOnly, true);
    assert.deepEqual(fixture.calls, []);
    assert.equal(fixture.lookups.length, 1);
});

test('the actual interceptor fits oversized Chronicle instead of cancelling the size step', async () => {
    const fixture = interceptorFixture(null, chat, { mode: 'local' });
    const savedPrompt = 'Earlier event. '.repeat(1000) + 'Latest event.';
    fixture.context.buildMemoryPrompt = () => ({ prompt: savedPrompt, estimatedTokens: 5000 });
    const aborted = [];
    await fixture.run([...chat], 2000, value => aborted.push(value), 'normal');
    assert.deepEqual(aborted, []);
    assert.equal(fixture.applied.length, 1);
    assert.ok(fixture.applied[0].endsWith('Latest event.'));
    assert.match(fixture.applied[0], /^\[Continuity Memory: context-limited excerpt/);
    assert.ok(fixture.context.runtime.lastInjectionTokens < 1500);
    assert.equal(fixture.context.runtime.lastGenerationRetrieval.injectionBudget.injectionShortened, true);
    assert.equal(savedPrompt, 'Earlier event. '.repeat(1000) + 'Latest event.');
});

test('the actual interceptor proceeds without CM when mandatory prompts leave no capacity', async () => {
    const fixture = interceptorFixture(null, chat, { mode: 'local' });
    fixture.context.promptManager.tokenHandler = { counts: { main: 50000 } };
    const aborted = [];
    await fixture.run([...chat], 2000, value => aborted.push(value), 'normal');
    assert.deepEqual(aborted, []);
    assert.deepEqual(fixture.applied, ['']);
    assert.equal(fixture.context.runtime.lastInjectionTokens, 0);
    assert.equal(fixture.context.runtime.lastGenerationRetrieval.injectionBudget.injectionShortened, true);
});

test('cold or stale recall performs current retrieval without waiting for background work', async () => {
    for (const cache of [null, { ...prepared, revision: 1 }, { ...prepared, snapshot: { injection: '' } }]) {
        const fixture = interceptorFixture(cache);
        const original = structuredClone(chat);
        await withoutWaiting(fixture.run(original, 60000, null, 'normal'));
        assert.deepEqual(original, chat);
        assert.deepEqual(fixture.applied, ['Current 3: Remember the red key.']);
        assert.equal(fixture.reduced[0].cachedOnly, true);
        assert.deepEqual(fixture.calls, []);
    }
});

test('new user input is used to select from a newer completed memory revision', async () => {
    const messages = [...chat, { name: 'User', is_user: true, mes: 'Now recall the blue gate.' }];
    const fixture = interceptorFixture(prepared, messages, { liveWorld: { ...world, revision: 4 } });
    await withoutWaiting(fixture.run([...messages], 60000, null, 'normal'));
    assert.deepEqual(fixture.applied, ['Current 4: Now recall the blue gate.']);
    assert.equal(fixture.selections[0].recent.at(-1).mes, messages.at(-1).mes);
    assert.deepEqual(fixture.calls, []);
});

test('already-loaded portable memory is used without awaiting storage recovery', async () => {
    const fixture = interceptorFixture(null, chat, { liveWorld: null, portableWorld: { ...world, revision: 5 } });
    await withoutWaiting(fixture.run([...chat], 60000, null, 'normal'));
    assert.deepEqual(fixture.applied, ['Current 5: Remember the red key.']);
    assert.deepEqual(fixture.calls, []);
});

test('newly completed embeddings replace a local-only prepared selection for the same query', async () => {
    const ranks = new Map([['fact:blue-gate', 1]]);
    const fixture = interceptorFixture(prepared, chat, { cachedRanks: ranks });
    await withoutWaiting(fixture.run([...chat], 60000, null, 'normal'));
    assert.equal(fixture.selections[0].ranks, ranks);
    assert.deepEqual(fixture.calls, []);
});

test('when no memory copy is loaded, raw history is kept without waiting for storage', async () => {
    const fixture = interceptorFixture(null, chat, { liveWorld: null });
    const original = structuredClone(chat);
    await withoutWaiting(fixture.run(original, 60000, null, 'normal'));
    assert.deepEqual(original, chat);
    assert.deepEqual(fixture.applied, ['']);
    assert.deepEqual(fixture.reduced, []);
    assert.deepEqual(fixture.calls, []);
});

test('swiping retrieves with the safe pre-reply query and reuses matching memory', async () => {
    const fixture = interceptorFixture(prepared, [...chat, { name: 'Character', mes: 'Rejected outcome.' }]);
    await withoutWaiting(fixture.run([...chat], 60000, null, 'swipe'));
    assert.deepEqual(fixture.applied, [snapshot.injection]);
    assert.deepEqual(fixture.calls, []);
    assert.deepEqual(fixture.lookups[0].args[1], chat);
});

test('fresh embedding ranks for this message are used without requiring a cached lookup', async () => {
    const ranks = new Map([['fact:current', 1]]);
    const fixture = interceptorFixture(null, chat, { lookup: async () => ranks });
    await fixture.run([...chat], 60000, null, 'normal');
    assert.equal(fixture.lookups.length, 1);
    assert.equal(fixture.lookups[0].args[0], world);
    assert.equal(fixture.lookups[0].args[1].at(-1).mes, chat[0].mes);
    assert.equal(fixture.selections[0].ranks, ranks);
});

test('AI retrieval uses current expansion terms and never calls embeddings', async () => {
    const fixture = interceptorFixture(null, chat, { mode: 'ai-expanded', expandedTerms: ['red key'] });
    await fixture.run([...chat], 60000, null, 'normal');
    assert.deepEqual(fixture.lookups.map(row => row.mode), ['ai-expanded']);
    assert.deepEqual(fixture.selections[0].terms, ['red key']);
});

test('invalid AI search-term output cancels the reply without substituting local recall', async () => {
    const fixture = interceptorFixture(null, chat, { mode: 'ai-expanded', lookup: async () => parseExpandedTerms('PRIVATE_SENTINEL') });
    const aborted = [];
    await fixture.run([...chat], 60000, value => aborted.push(value), 'normal');
    assert.deepEqual(aborted, [true]);
    assert.deepEqual(fixture.applied, []);
    assert.deepEqual(fixture.selections, []);
    assert.deepEqual(fixture.reduced, []);
    assert.equal(fixture.lookups.length, 1);
    assert.equal(fixture.context.runtime.lastGenerationRetrieval, null);
    const assist = fixture.context.runtime.retrievalAssist;
    assert.equal(assist.mode, 'ai-expanded');
    assert.equal(assist.requestedMode, 'ai-expanded');
    assert.equal(assist.fallback, false);
    assert.equal(assist.failed, true);
    assert.equal(assist.code, 'CONTINUITY_INVALID_RETRIEVAL_OUTPUT');
    assert.match(fixture.context.runtime.injectionStatus, /Local fallback was not used/);
    assert.equal(fixture.notifications[0][0], 'error');
    assert.doesNotMatch(JSON.stringify(fixture.context.runtime), /PRIVATE_SENTINEL/);
});

test('AI output-format recovery does not bypass embedding or authentication failures', async () => {
    for (const [mode, lookup] of [
        ['embedding-hybrid', async () => parseExpandedTerms('invalid')],
        ['ai-expanded', async () => { throw new Error('401 Unauthorized'); }],
    ]) {
        const fixture = interceptorFixture(null, chat, { mode, lookup });
        const aborted = [];
        await fixture.run([...chat], 60000, value => aborted.push(value), 'normal');
        assert.deepEqual(aborted, [true]);
        assert.deepEqual(fixture.applied, []);
        assert.equal(fixture.lookups.length, 1);
    }
});

test('invalid AI output arriving after the deadline remains a timeout rather than a local fallback', async t => {
    let now = 0;
    t.mock.method(Date, 'now', () => now);
    const fixture = interceptorFixture(null, chat, { mode: 'ai-expanded', timeoutMs: 50, now: () => now,
        lookup: async () => { now += GENERATION_RETRIEVAL_RESTART_LIMIT_MS; return parseExpandedTerms('invalid'); } });
    const aborted = [];
    await fixture.run([...chat], 60000, value => aborted.push(value), 'normal');
    assert.deepEqual(aborted, [true]);
    assert.deepEqual(fixture.applied, []);
    assert.equal(fixture.context.runtime.retrievalAssist.reason, 'ai-timeout');
    assert.equal(fixture.lookups.length, 1);
});

test('local mode selects current memory without any remote retrieval', async () => {
    const fixture = interceptorFixture(null, chat, { mode: 'local' });
    await fixture.run([...chat], 60000, null, 'normal');
    assert.deepEqual(fixture.lookups, []);
    assert.equal(fixture.applied[0], 'Current 3: Remember the red key.');
});

// A remote or proxied embedding service can be slow only on its first request
// after the phone or tab was idle. A timed-out lookup restarts until it
// succeeds instead of cancelling the reply or using local fallback.
for (const [mode, success, verify] of [
    ['embedding-hybrid', new Map([['fact:restarted', 1]]), (fixture, value) => assert.equal(fixture.selections[0].ranks, value)],
    ['ai-expanded', ['restarted term'], (fixture, value) => assert.deepEqual(fixture.selections[0].terms, value)],
]) {
    test(`${mode} restarts a timed-out lookup until a later attempt succeeds`, async () => {
        let attempts = 0;
        const signals = [];
        const fixture = interceptorFixture(null, chat, { mode, timeoutMs: 10,
            lookup: (...args) => {
                attempts++;
                signals.push(args.at(-1).signal);
                if (attempts < 3) return new Promise(() => {});
                return success;
            } });
        const aborted = [];
        await withoutWaiting(fixture.run([...chat], 60000, value => aborted.push(value), 'normal'));
        assert.deepEqual(aborted, []);
        assert.equal(fixture.lookups.length, 3);
        assert.equal(signals[0].aborted, true, 'each timed-out attempt is cancelled before restarting');
        assert.equal(signals[1].aborted, true);
        assert.equal(signals[2].aborted, false);
        verify(fixture, success);
        assert.ok(fixture.context.runtime.lastGenerationRetrieval, 'the recovered lookup is applied for this reply');
        assert.equal(fixture.context.runtime.retrievalAssist.fallback, false);
        assert.equal(fixture.patches.some(patch => /restarting \(attempt 3, up to 10 minutes\)/.test(patch.roleplayGate?.message || '')), true);
        assert.deepEqual(fixture.calls, []);
    });
}

test('a lookup that keeps failing cancels after the 10-minute restart limit', async () => {
    let now = 0;
    const fixture = interceptorFixture(null, chat, {
        timeoutMs: 10,
        now: () => now,
        lookup: async () => {
            now += 2 * 60 * 1000;
            throw new TypeError('Failed to fetch');
        },
    });
    const aborted = [];
    await fixture.run([...chat], 60000, value => aborted.push(value), 'normal');
    assert.deepEqual(aborted, [true]);
    assert.equal(fixture.lookups.length, 5);
    assert.deepEqual(fixture.applied, []);
    assert.equal(fixture.context.runtime.lastGenerationRetrieval, null);
    assert.match(fixture.context.runtime.lastError, /after 10 minutes of automatic restarts/);
});

test('stopping a reply cancels its lookup without applying a prompt or stopping CM jobs', async () => {
    let started;
    const ready = new Promise(resolve => { started = resolve; });
    const fixture = interceptorFixture(null, chat, { lookup: () => { started(); return new Promise(() => {}); } });
    const aborted = [];
    const run = fixture.run([...chat], 60000, value => aborted.push(value), 'normal');
    await ready;
    fixture.context.cancelGenerationRetrieval();
    await withoutWaiting(run);
    assert.deepEqual(aborted, [true]);
    assert.deepEqual(fixture.applied, []);
    assert.deepEqual(fixture.calls, []);
    assert.equal(fixture.context.generationInjectionRunning, false);
});

test('a temporary provider failure is retried using embeddings rather than local recall', async () => {
    let attempts = 0;
    const ranks = new Map([['fact:retried', 1]]);
    const fixture = interceptorFixture(null, chat, { lookup: async () => {
        if (++attempts === 1) throw new Error('503 temporarily unavailable');
        return ranks;
    } });
    await fixture.run([...chat], 60000, null, 'normal');
    assert.equal(attempts, 2);
    assert.equal(fixture.selections[0].ranks, ranks);
    assert.equal(fixture.context.runtime.lastGenerationRetrieval.assist.mode, 'embedding-hybrid');
    assert.equal(fixture.context.runtime.lastGenerationRetrieval.assist.fallback, false);
});

test('an embedding lookup that is unavailable once still succeeds on its second attempt', async () => {
    let attempts = 0;
    const ranks = new Map([['fact:second-try', 1]]);
    const fixture = interceptorFixture(null, chat, { lookup: async () => {
        if (++attempts < 2) throw new Error('504 Gateway Timeout');
        return ranks;
    } });
    const applied = [];
    await fixture.run([...chat], 60000, value => applied.push(value), 'normal');
    assert.equal(attempts, 2);
    assert.deepEqual(applied, []);
    assert.equal(fixture.selections[0].ranks, ranks);
    assert.equal(fixture.context.runtime.lastGenerationRetrieval.assist.fallback, false);
    assert.deepEqual(fixture.notifications, [], 'Routine retry notices stay in the status panel instead of popping up.');
    assert.equal(fixture.patches.some(patch => /restarting \(attempt 2, up to 10 minutes\)/.test(patch.roleplayGate?.message || '')), true);
});

test('a permanent provider failure cancels without retrying or injecting local recall', async () => {
    const fixture = interceptorFixture(null, chat, { lookup: async () => { throw new Error('401 Unauthorized'); } });
    const aborted = [];
    await fixture.run([...chat], 60000, value => aborted.push(value), 'normal');
    assert.deepEqual(aborted, [true]);
    assert.equal(fixture.lookups.length, 1);
    assert.deepEqual(fixture.applied, []);
    assert.match(fixture.context.runtime.lastError, /Local fallback was not used/);
});

test('memory completed during lookup is retrieved again against the newest revision', async () => {
    const fixture = interceptorFixture(null, chat, { lookup: async selectedWorld => {
        fixture.context.runtime.world = { ...world, revision: 4 };
        return new Map([[`fact:revision-${selectedWorld.revision}`, 1]]);
    } });
    await fixture.run([...chat], 60000, null, 'normal');
    assert.equal(fixture.lookups.length, 2);
    assert.equal(fixture.selections[0].world.revision, 4);
    assert.equal(fixture.selections[0].ranks.get('fact:revision-4'), 1);
});

test('the actual interceptor permits 16 through 23 pending while background work continues', async () => {
    for (const pending of [16, 23]) {
        const fixture = interceptorFixture(null, chat);
        fixture.context.runtime.processing = true;
        fixture.context.getProcessingCoverage = () => ({ pending: pending + 2, extractable: pending });
        await withoutWaiting(fixture.run([...chat], 60000, null, 'normal'));
        assert.deepEqual(fixture.calls, []);
        assert.equal(fixture.lookups.length, 1);
        assert.equal(fixture.context.runtime.processing, true);
        assert.equal(fixture.context.runtime.roleplayGate, null);
    }
});

test('the actual interceptor waits at three pending batches and retrieves from caught-up memory', async () => {
    const fixture = interceptorFixture(null, chat);
    fixture.context.getProcessingCoverage = selectedWorld => ({ pending: selectedWorld.revision === 3 ? 26 : 2,
        extractable: selectedWorld.revision === 3 ? 24 : 0, latestIndex: 0 });
    let extractions = 0;
    fixture.context.maybeAutoExtract = async (force, sources) => {
        assert.equal(force, true);
        assert.equal(sources.at(-1).text, chat[0].mes);
        extractions++;
        fixture.context.runtime.world = { ...world, revision: 4 };
    };
    await fixture.run([...chat], 60000, null, 'normal');
    assert.equal(extractions, 1);
    assert.equal(fixture.lookups[0].args[0].revision, 4);
    assert.equal(fixture.context.runtime.roleplayGate, null);
});

test('the actual interceptor waits for index catch-up before using fresh semantic ranks', async () => {
    let ready = false, waits = 0;
    const ranks = new Map([['fact:ready', 1]]);
    const fixture = interceptorFixture(null, chat, { lookup: async () => {
        if (!ready) throw Object.assign(new Error('index incomplete'), { code: 'CONTINUITY_EMBEDDING_INDEX_NOT_READY' });
        return ranks;
    } });
    fixture.context.ensureGenerationEmbeddingIndex = async selectedWorld => { assert.equal(selectedWorld.id, world.id); waits++; ready = true; };
    await fixture.run([...chat], 60000, null, 'normal');
    assert.equal(waits, 1);
    assert.equal(fixture.lookups.length, 2);
    assert.equal(fixture.selections[0].ranks, ranks);
});

test('failed mandatory catch-up cancels the reply instead of silently falling back', async () => {
    const fixture = interceptorFixture(null, chat);
    fixture.context.getProcessingCoverage = () => ({ pending: 26, extractable: 24 });
    fixture.context.maybeAutoExtract = async () => null;
    const aborted = [];
    await fixture.run([...chat], 60000, value => aborted.push(value), 'normal');
    assert.deepEqual(aborted, [true]);
    assert.deepEqual(fixture.lookups, []);
    assert.deepEqual(fixture.applied, []);
    assert.match(fixture.context.runtime.lastError, /no progress/);
});

test('RP Stop releases a mandatory index wait without applying a prompt', async () => {
    let started;
    const ready = new Promise(resolve => { started = resolve; });
    const fixture = interceptorFixture(null, chat, { lookup: async () => {
        throw Object.assign(new Error('index incomplete'), { code: 'CONTINUITY_EMBEDDING_INDEX_NOT_READY' });
    } });
    fixture.context.ensureGenerationEmbeddingIndex = (_world, { signal }) => new Promise((_, reject) => {
        started();
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    const aborted = [];
    const run = fixture.run([...chat], 60000, value => aborted.push(value), 'normal');
    await ready;
    fixture.context.cancelGenerationRetrieval();
    await withoutWaiting(run);
    assert.deepEqual(aborted, [true]);
    assert.deepEqual(fixture.applied, []);
    assert.deepEqual(fixture.calls, []);
    assert.equal(fixture.context.runtime.roleplayGate, null);
});

test('failed index catch-up cancels the reply rather than silently switching to local recall', async () => {
    const fixture = interceptorFixture(null, chat, { lookup: async () => {
        throw Object.assign(new Error('index incomplete'), { code: 'CONTINUITY_EMBEDDING_INDEX_NOT_READY' });
    } });
    fixture.context.ensureGenerationEmbeddingIndex = async () => { throw new Error('index provider failed'); };
    const aborted = [];
    await fixture.run([...chat], 60000, value => aborted.push(value), 'normal');
    assert.deepEqual(aborted, [true]);
    assert.deepEqual(fixture.applied, []);
    assert.match(fixture.context.runtime.lastError, /index provider failed/);
});

test('an index that cannot make progress cancels the reply instead of being rechecked without end', async () => {
    const fixture = interceptorFixture(null, chat, { lookup: async () => {
        throw Object.assign(new Error('index incomplete'), { code: 'CONTINUITY_EMBEDDING_INDEX_NOT_READY' });
    } });
    // A gate that returns without growing the index, as stopped memory processing once did.
    let gates = 0;
    fixture.context.ensureGenerationEmbeddingIndex = async () => { gates++; };
    const aborted = [];
    await fixture.run([...chat], 60000, value => aborted.push(value), 'normal');
    assert.deepEqual(aborted, [true]);
    assert.equal(gates, 3, 'the index must not be rechecked without end');
    assert.equal(fixture.lookups.length, 3);
    assert.deepEqual(fixture.applied, []);
    assert.match(fixture.context.runtime.lastError, /made no progress/);
});

test('deleting then immediately generating repairs before retrieval even with a small backlog', async () => {
    const fixture = interceptorFixture(null, chat);
    fixture.context.divergenceRepairRequested = true;
    let release;
    const repair = new Promise(resolve => { release = resolve; });
    fixture.context.synchronizeSourceMutation = async () => {
        await repair;
        fixture.context.runtime.world = { ...world, revision: 4 };
        fixture.context.divergenceRepairRequested = false;
        return { repaired: true };
    };
    const run = fixture.run([...chat], 60000, null, 'normal');
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(fixture.lookups.length, 0);
    assert.equal(fixture.applied.length, 0);
    release();
    await run;
    assert.equal(fixture.lookups[0].args[0].revision, 4);
    assert.equal(fixture.context.runtime.roleplayGate, null);
});

test('failed deletion repair cannot release stale mandatory memory', async () => {
    const fixture = interceptorFixture(prepared, chat);
    fixture.context.divergenceRepairRequested = true;
    fixture.context.synchronizeSourceMutation = async () => { throw new Error('repair storage offline'); };
    const aborted = [];
    await fixture.run([...chat], 60000, value => aborted.push(value), 'normal');
    assert.deepEqual(aborted, [true]);
    assert.equal(fixture.applied.length, 0);
    assert.equal(fixture.lookups.length, 0);
    assert.match(fixture.context.runtime.lastError, /Source mutation repair failed/);
});

// Raw chat that a request still sends is the best account of itself: memory
// must not retell it, yet must keep the Digest of any summarized message the
// request drops. Both are decided by what the request keeps.
function measuredRawTail(fixture, rangesForRoom) {
    const measures = [];
    fixture.context.reduceChatContext = async (_chat, _size, _abort, _type, options) => {
        measures.push(options);
        return { rawTailRanges: rangesForRoom(options), rawRoom: 40000, uncoveredTokens: 10 };
    };
    return measures;
}

test('a reply measures the raw chat it keeps before selecting memory, from cached counts', async () => {
    const fixture = interceptorFixture(null, chat, { mode: 'local' });
    const rawTailRanges = [{ from: 8, to: 15 }];
    const measures = measuredRawTail(fixture, () => rawTailRanges);
    const builds = [];
    fixture.context.buildMemoryPrompt = (_world, _recent, _budget, _key, _terms, _instruction, _ranks, options) => {
        builds.push(options);
        return { prompt: 'Memory without the scenes still sent as raw chat.', estimatedTokens: 10 };
    };
    await fixture.run([...chat], 60000, null, 'normal');
    // Measured before memory is selected, without waiting for the memory block's size.
    assert.equal(measures[0].cachedOnly, true);
    assert.equal(measures[0].memoryTokens, undefined);
    assert.deepEqual(builds.map(options => options.rawTailRange), [rawTailRanges]);
    assert.deepEqual(fixture.applied, ['Memory without the scenes still sent as raw chat.']);
    assert.deepEqual(fixture.context.preparedInjection.rawTailRanges, rawTailRanges);
});

test('memory prepared for other raw messages is rebuilt, and reused only for the same ones', async () => {
    const ranges = [{ from: 8, to: 15 }];
    for (const [preparedRanges, reused] of [[[{ from: 16, to: 23 }], false], [null, false], [ranges, true]]) {
        const cache = prepareInjectionSnapshot({ chatKey: 'chat-a', world, scope, sourceMessages, recentMessages: chat, snapshot,
            retrievalKey: JSON.stringify(['embedding-hybrid', [], []]), rawTailRanges: preparedRanges });
        const fixture = interceptorFixture(cache, chat);
        measuredRawTail(fixture, () => ranges);
        await fixture.run([...chat], 60000, null, 'normal');
        assert.equal(fixture.selections.length, reused ? 0 : 1, JSON.stringify(preparedRanges));
        assert.equal(fixture.context.runtime.lastGenerationRetrieval.prepared, reused);
    }
});

test('memory regains the Digest of a summarized message the request drops for room', async () => {
    const fixture = interceptorFixture(null, chat, { mode: 'local' });
    const besideNoMemory = [{ from: 8, to: 15 }];
    const besideMemory = [{ from: 12, to: 15 }];
    measuredRawTail(fixture, options => (options.memoryTokens ? besideMemory : besideNoMemory));
    const builds = [];
    fixture.context.buildMemoryPrompt = (...args) => {
        builds.push(args[7].rawTailRange);
        return { prompt: `Memory ${builds.length}.`, estimatedTokens: 10 };
    };
    await fixture.run([...chat], 60000, null, 'normal');
    // Once for what the request keeps beside no memory, then again once the
    // memory block itself pushes messages 8–11 out of the prompt.
    assert.deepEqual(builds, [besideNoMemory, besideMemory]);
    assert.deepEqual(fixture.applied, ['Memory 2.']);
});

test('a reply never omits a Digest: if the kept messages keep changing, memory keeps every Digest', async () => {
    const fixture = interceptorFixture(null, chat, { mode: 'local' });
    let probes = 0;
    measuredRawTail(fixture, options => [{ from: options.memoryTokens ? 8 + ++probes : 8, to: 15 }]);
    const builds = [];
    fixture.context.buildMemoryPrompt = (...args) => {
        builds.push(args[7].rawTailRange);
        return { prompt: 'Memory.', estimatedTokens: 10 };
    };
    await fixture.run([...chat], 60000, null, 'normal');
    // Selected once, rebuilt for each of eight measurements, then settled on
    // every Digest: repeating a scene costs tokens, omitting one costs the story.
    assert.equal(builds.length, 10);
    assert.equal(builds[0][0].from, 8);
    assert.equal(builds.at(-1), null);
    assert.deepEqual(fixture.applied, ['Memory.']);
});

test('an unmeasurable request selects memory once without repeating the attempt', async () => {
    const fixture = interceptorFixture(null, chat, { mode: 'local' });
    // Reduction off or a cold prompt reports nothing: nothing is known to be raw.
    fixture.context.reduceChatContext = async () => undefined;
    await fixture.run([...chat], 60000, null, 'normal');
    assert.equal(fixture.selections.length, 1);
    assert.deepEqual(fixture.applied, ['Current 3: Remember the red key.']);
});

test('a Chronicle limit memory already yielded to stays in force while it is rebuilt for kept messages', async () => {
    const fixture = interceptorFixture(null, chat, { mode: 'local' });
    fixture.context.chronicleSize = () => 0;
    fixture.context.activeChronicleNodes = () => [];
    const first = [{ from: 8, to: 15 }];
    const later = [{ from: 12, to: 15 }];
    let probes = 0;
    // Unsummarized messages need room on every probe; the kept set changes on the second.
    fixture.context.reduceChatContext = async (_chat, _size, _abort, _type, options) => ({
        rawTailRanges: options.memoryTokens && probes++ >= 1 ? later : first, rawRoom: 1000, uncoveredTokens: 1_000_000 });
    const builds = [];
    fixture.context.buildMemoryPrompt = (...args) => {
        builds.push({ range: args[7].rawTailRange, limit: args[7].chronicleTokenLimit });
        return { prompt: 'Memory.', estimatedTokens: 10 };
    };
    await fixture.run([...chat], 60000, null, 'normal');
    // Selected, yielded for room, then rebuilt for the narrower kept messages.
    assert.equal(builds.length, 3);
    assert.deepEqual(builds[1], { range: first, limit: 0 });
    assert.deepEqual(builds[2], { range: later, limit: 0 });
    assert.deepEqual(fixture.applied, ['Memory.']);
});

test('a hidden lookup restarts within the 10-minute cap and then cancels', async () => {
    let now = 0;
    const fixture = interceptorFixture(null, chat, {
        timeoutMs: 10,
        now: () => now,
        lookup: async () => {
            now += 5 * 60 * 1000;
            throw new TypeError('Failed to fetch');
        },
    });
    fixture.context.document = { hidden: true };
    const aborted = [];
    await fixture.run([...chat], 60000, value => aborted.push(value), 'normal');
    assert.deepEqual(aborted, [true], 'a hidden tab cannot hold the reply open beyond the restart cap');
    assert.equal(fixture.lookups.length, 2);
    assert.deepEqual(fixture.applied, []);
});

test('RP Stop cancels a hidden embedding lookup immediately', async () => {
    const listeners = new Map();
    const doc = {
        hidden: true,
        addEventListener: (name, cb) => {
            if (!listeners.has(name)) listeners.set(name, new Set());
            listeners.get(name).add(cb);
        },
        removeEventListener: (name, cb) => listeners.get(name)?.delete(cb),
    };
    const fixture = interceptorFixture(null, chat, {
        timeoutMs: 500,
        lookup: (_world, _messages, options) => new Promise((_resolve, reject) => {
            options.signal.addEventListener('abort', () => reject(options.signal.reason || new DOMException('Stopped', 'AbortError')), { once: true });
        }),
    });
    fixture.context.document = doc;
    const aborted = [];
    const run = fixture.run([...chat], 60000, value => aborted.push(value), 'normal');
    await new Promise(resolve => setTimeout(resolve, 40));
    fixture.context.cancelGenerationRetrieval();
    await withoutWaiting(run);
    assert.deepEqual(aborted, [true]);
    assert.deepEqual(fixture.applied, []);
    assert.equal(listeners.get('visibilitychange')?.size || 0, 0);
});

test('a lookup interrupted by background suspension restarts on the next attempt', async () => {
    let attempts = 0;
    const ranks = new Map([['fact:returned', 1]]);
    const fixture = interceptorFixture(null, chat, { timeoutMs: 20 });
    fixture.context.document = { hidden: false };
    fixture.context.resolveRetrievalAssist = async () => {
        attempts++;
        if (attempts === 1) {
            return {
                ranks: new Map(), terms: [],
                assist: { mode: 'local', requestedMode: 'embedding-hybrid', fallback: true, reason: 'embedding-timeout', retryable: true, backgroundSuspended: true, error: 'Embedding lookup timed out' },
            };
        }
        return {
            ranks, terms: [],
            assist: { mode: 'embedding-hybrid', fallback: false, reason: 'semantic-and-local', semanticMatches: 1 },
        };
    };
    const aborted = [];
    await fixture.run([...chat], 60000, value => aborted.push(value), 'normal');
    assert.deepEqual(aborted, []);
    assert.equal(attempts, 2);
    assert.equal(fixture.selections[0].ranks, ranks);
});
