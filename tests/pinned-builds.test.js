import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate as nextTurn } from 'node:timers/promises';
import test from 'node:test';
import vm from 'node:vm';
import { backgroundBuildRows, buildProgressLabel, mountPinnedBuilds, PINNED_BUILD_REASON } from '../extension/pinned-builds.js';
import { cancelDetachedJob, createDetachedJob, getDetachedJob, listDetachedJobs, lockDetachedJob, stageDetachedPlan } from '../plugin/detached-jobs.js';

test('background build list separates chats, favors active jobs, and displays Chronicle progress', () => {
    const pinned = { worldId: 'shared', chatKey: 'A', reason: PINNED_BUILD_REASON, createdAt: '1' };
    const a = { ...pinned, id: 'running-a', status: 'processing', phase: 'chronicle', chronicle: 2 };
    const b = { ...pinned, id: 'done-b', chatKey: 'B', status: 'complete', createdAt: '3' };
    assert.deepEqual(backgroundBuildRows([
        { ...pinned, id: 'regular', reason: 'manual', status: 'queued' },
        { ...pinned, id: 'old-a', status: 'complete', createdAt: '2' },
        a, b,
    ]).map(job => job.id), ['running-a', 'done-b']);
    assert.equal(buildProgressLabel(a), 'Promoting Chronicles · 2 saved');
    assert.equal(buildProgressLabel({ status: 'processing', messages: 16 }), 'Building Digest · 16 messages saved');
});

test('Build Lock in Continuity Memory toggles the selected chat without stopping another build', async t => {
    class Element {
        constructor(name) { this.name = name; this.children = []; this.attributes = {}; }
        append(...children) { this.children.push(...children); }
        replaceChildren(...children) { this.children = children; }
        setAttribute(key, value) { this.attributes[key] = value; }
        addEventListener() {}
    }
    const doc = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', { configurable: true,
        value: { createElement: name => new Element(name), hidden: false, addEventListener() {} } });
    t.after(() => doc ? Object.defineProperty(globalThis, 'document', doc) : Reflect.deleteProperty(globalThis, 'document'));
    t.mock.method(globalThis, 'setInterval', () => 1);
    const jobs = new Map();
    const stopped = [];
    const started = [];
    const host = new Element('section');
    let chatKey = 'character:1:chat:First';
    const api = {
        health: async () => ({ detachedJobs: true }),
        listExtractionJobs: async () => ({ jobs: [...jobs.values()] }),
        cancelExtractionJob: async id => {
            stopped.push(id);
            const job = { ...jobs.get(id), status: 'cancelled' };
            jobs.set(id, job);
            return { job };
        },
    };
    const builds = mountPinnedBuilds({ host, api, getChatKey: () => chatKey, getSettings: () => ({ enabled: true }),
        start: async key => {
            const existing = [...jobs.values()].find(job => job.chatKey === key && job.status === 'processing');
            if (existing) {
                existing.pinned = true;
                return { job: existing, existing: true };
            }
            started.push(key);
            const job = { id: key, chatKey: key, worldId: key, reason: PINNED_BUILD_REASON, status: 'queued' };
            jobs.set(key, job);
            return { job };
        },
    });
    await nextTurn();
    const [start, state, notice, details] = host.children;
    const [summary, list] = details.children;
    assert.equal(start.disabled, false);
    assert.equal(start.textContent, 'Lock this chat');
    assert.equal(start.attributes['aria-pressed'], 'false');
    assert.equal(jobs.size, 0);
    await start.onclick();
    assert.match(notice.textContent, /Build locked. You can switch chats/);
    assert.equal(start.textContent, 'Remove build lock');
    assert.equal(start.attributes['aria-pressed'], 'true');
    assert.match(state.textContent, /Locked to this chat/);
    assert.equal(details.hidden, true);
    chatKey = 'character:2:chat:Second';
    jobs.set(chatKey, { id: chatKey, chatKey, worldId: chatKey, reason: 'auto', status: 'processing', messages: 8 });
    await builds.refresh();
    builds.render();
    assert.equal(summary.textContent, 'Other locked builds (1 running)');
    assert.equal(start.disabled, false);
    assert.equal(start.textContent, 'Lock running build');
    await start.onclick();
    assert.equal(summary.textContent, 'Other locked builds (1 running)');
    assert.equal(list.children[0].children[0].textContent, 'First');
    assert.equal(jobs.get(chatKey).status, 'processing');
    assert.equal(jobs.get(chatKey).messages, 8);
    assert.equal(jobs.size, 2);
    assert.match(notice.textContent, /without restarting/);
    assert.deepEqual(started, ['character:1:chat:First']);
    await start.onclick();
    assert.deepEqual(stopped, [chatKey]);
    assert.equal(jobs.get('character:1:chat:First').status, 'queued');
    assert.equal(start.attributes['aria-pressed'], 'false');
    const first = list.children.find(row => row.children[0].textContent === 'First');
    await first.children[2].onclick();
    assert.deepEqual(stopped, [chatKey, 'character:1:chat:First']);
    assert.equal(summary.textContent, 'Recent locked builds');
});

test('lock sends one compact, retryable snapshot for 4,000 messages without browser batch preparation', async () => {
    const source = Array.from({ length: 4001 }, (_, index) => ({ index, name: 'Alice', text: 'message ' + index, isUser: false }));
    const requests = [];
    let present = true;
    let ids = 0;
    let templates = 0;
    const scope = vm.createContext({
        api: {
            getWorld: async () => ({ world: {} }),
            startExtractionJob: async payload => {
                requests.push(structuredClone(payload));
                return { job: { id: 'accepted' } };
            },
        },
        getContext: () => ({ chat: source }),
        getSettings: () => ({ memoryProfileId: 'direct' }),
        DIRECT_PROFILE_ID: 'direct', PINNED_BUILD_REASON, randomUuid: () => 'chat-' + ++ids,
        DETACHED_DIGEST_PROMPT: 'marker', extractionJsonSchema: {}, requestSupportsStructuredSchema: () => false,
        buildExtractionSystemPrompt: () => 'system', precedingUserAttributionContext: () => null,
        getBranchRepairStatus: () => ({}), digestStabilityRepairFrom: () => null,
        getProcessingCoverage: () => ({ extractableMessages: source, latestCompleteExtractableIndex: 3999 }),
        collectMemoryEligibleMessages: chat => chat, fingerprintMessage: message => message.text,
        partitionDigestStabilityBuffer: () => ({ extractable: present ? source.slice(0, 4000) : [] }),
        prepareDetachedHierarchyPlan: () => null, resolveDigestGroupSize: () => 2,
        resolveExtractionChunk: () => 50, prepareDetachedPrefills: async value => value,
        detachedRequestBodies: ({ prompt }) => { templates++; return { request: { prompt } }; },
    });
    const engine = readFileSync(new URL('../extension/engine.js', import.meta.url), 'utf8');
    vm.runInContext(engine.match(/async function submitPinnedBuild\([^]*?^}/m)[0], scope);
    const send = async operation => {
        const result = await operation();
        if (result.job) return operation(); // retry after a lost HTTP response
        return result;
    };
    assert.equal((await scope.submitPinnedBuild('one-chat', 'world', () => {}, null, send)).job.id, 'accepted');
    assert.equal(templates, 1);
    assert.equal(ids, 1);
    assert.deepEqual(requests, Array(2).fill({
        worldId: 'world', chatKey: 'one-chat', requestId: 'chat-1', reason: PINNED_BUILD_REASON, hierarchy: null,
        requestIdleTimeoutMs: 600000, sourcePlan: { messages: source.slice(0, 4000), groupSize: 2, chunkTokens: 50,
            settings: { extractionTaskTemplate: undefined, extractionOutputTokens: undefined, detail: undefined },
            requests: { request: { prompt: 'marker' } } },
    }));
    present = false;
    requests.length = 0;
    await assert.rejects(scope.submitPinnedBuild('one-chat', 'world', () => {}, null, send), /chat changed/);
    assert.equal(requests.length, 0);
});

test('a new multi-section lock waits for finalization, rejects incomplete uploads, and runs without a client', async t => {
    const req = { headers: {}, socket: { localPort: 8000 }, user: { directories: { root: 'full-build-test-profile' } } };
    const scope = { worldId: 'shared', chatKey: 'fresh', requestId: 'full-plan' };
    let loads = 0;
    const storage = { loadWorld: async () => { loads++; return { sources: {} }; } };
    const options = { fetchImpl: async () => { throw Object.assign(new Error('Unauthorized'), { status: 401 }); } };
    t.mock.method(console, 'error', () => {});
    const stage = (planPart, index) => stageDetachedPlan(req, {
        ...scope, planPart, tasks: [{ messages: [{ index, text: 'hello' }], request: {} }],
    }, storage, options);
    const finalize = planPart => stageDetachedPlan(req, { ...scope, planPart, planFinal: true }, storage, options);
    assert.equal(stage(0, 0).staged, true);
    assert.throws(() => finalize(2), /out of order|incomplete/);
    assert.equal(stage(1, 1).staged, true);
    await nextTurn();
    assert.equal(loads, 0);
    assert.deepEqual(listDetachedJobs(req), []);
    const { job } = finalize(2);
    assert.equal(job.total, 2);
    assert.equal(job.pinned, true);
    assert.equal(finalize(2).job.id, job.id);
    await nextTurn();
    await nextTurn();
    assert.equal(loads, 1);
    assert.equal(getDetachedJob(req, job.id).status, 'error');
});

test('server adopts automatic work in place, including submission races, without locking other chats', async t => {
    const req = { headers: {}, socket: { localPort: 8000 }, user: { directories: { root: 'pinned-build-test-profile' } } };
    const fixture = { worldId: 'shared', reason: PINNED_BUILD_REASON, tasks: [{ messages: [{ index: 0 }], request: {} }] };
    // Hold both workers at the storage read; no model call or disk write needed.
    const releases = [];
    const storage = { loadWorld: () => new Promise(resolve => releases.push(resolve)) };
    t.mock.method(console, 'error', () => {});
    const options = { fetchImpl: async () => assert.fail('Cancelled jobs must not call the model') };
    const a = createDetachedJob(req, { ...fixture, reason: 'auto', chatKey: 'a' }, storage, options);
    const b = createDetachedJob(req, { ...fixture, reason: 'auto', chatKey: 'b' }, storage, options);
    assert.notEqual(a.job.id, b.job.id);
    try {
        await nextTurn();
        assert.equal(releases.length, 2);
        assert.deepEqual(listDetachedJobs(req).map(job => job.status), ['processing', 'processing']);
        const scope = { worldId: 'shared', chatKey: 'a' };
        assert.equal(lockDetachedJob({ user: { directories: { root: 'different-profile' } } }, scope), null);
        const locked = lockDetachedJob(req, scope);
        assert.equal(locked.id, a.job.id);
        assert.equal(locked.status, 'processing');
        assert.equal(locked.pinned, true);
        assert.equal(locked.reason, 'auto');
        assert.equal(getDetachedJob(req, b.job.id).pinned, false);
        assert.equal(cancelDetachedJob(req, a.job.id, { unlessPinned: true }).pinned, true);
        assert.equal(a.job.controller.signal.aborted, false);
        const raced = createDetachedJob(req, { ...fixture, chatKey: 'b' }, storage);
        assert.equal(raced.existing, true);
        assert.equal(raced.job.id, b.job.id);
        assert.equal(getDetachedJob(req, b.job.id).pinned, true);
        assert.equal(releases.length, 2);
        cancelDetachedJob(req, a.job.id);
        assert.equal(a.job.controller.signal.aborted, true);
        assert.equal(b.job.controller.signal.aborted, false);
        assert.equal(getDetachedJob(req, b.job.id).status, 'processing');
    } finally {
        cancelDetachedJob(req, a.job.id);
        cancelDetachedJob(req, b.job.id);
        for (const release of releases) release({ sources: {} });
        await nextTurn();
    }
    assert.equal(getDetachedJob(req, a.job.id).status, 'cancelled');
    assert.equal(getDetachedJob(req, b.job.id).status, 'cancelled');
});
