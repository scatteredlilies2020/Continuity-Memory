import assert from 'node:assert/strict';
import { setImmediate as nextTurn } from 'node:timers/promises';
import test from 'node:test';
import { backgroundBuildRows, buildProgressLabel, mountPinnedBuilds, PINNED_BUILD_REASON } from '../extension/pinned-builds.js';
import { cancelDetachedJob, createDetachedJob, getDetachedJob, listDetachedJobs } from '../plugin/detached-jobs.js';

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
    assert.match(buildProgressLabel({ status: 'processing', current: 3, total: 8, messages: 16 }), /2\/8 sections finished · 16 messages saved/);
});

test('top-bar builds are opt-in, persist across chat navigation, and stop by job ID', async t => {
    class Element {
        constructor(name) { this.name = name; this.children = []; }
        append(...children) { this.children.push(...children); }
        replaceChildren(...children) { this.children = children; }
        setAttribute() {}
        addEventListener() {}
    }
    const doc = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', { configurable: true,
        value: { createElement: name => new Element(name), hidden: false, addEventListener() {} } });
    t.after(() => doc ? Object.defineProperty(globalThis, 'document', doc) : Reflect.deleteProperty(globalThis, 'document'));
    t.mock.method(globalThis, 'setInterval', () => 1);
    const jobs = new Map();
    const stopped = [];
    const host = new Element('header');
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
            const job = { id: key, chatKey: key, worldId: key, reason: PINNED_BUILD_REASON, status: 'queued' };
            jobs.set(key, job);
            return { job };
        },
    });
    await nextTurn();
    const [summary, panel] = host.children[0].children;
    const [start, current, , , list] = panel.children;
    assert.equal(start.disabled, false);
    assert.equal(jobs.size, 0);
    await start.onclick();
    assert.equal(start.disabled, true);
    assert.equal(summary.textContent, 'CM Builds (1)');
    chatKey = 'character:2:chat:Second';
    builds.render();
    assert.equal(current.textContent, 'Current chat: Second');
    assert.equal(start.disabled, false);
    assert.equal(jobs.size, 1);
    await start.onclick();
    assert.equal(summary.textContent, 'CM Builds (2)');
    const first = list.children.find(row => row.children[0].textContent === 'First');
    await first.children[2].onclick();
    assert.deepEqual(stopped, ['character:1:chat:First']);
    assert.equal(jobs.get(chatKey).status, 'queued');
    assert.equal(summary.textContent, 'CM Builds (1)');
});

test('server runs two explicitly selected jobs and cancellation does not cross chat keys', async t => {
    const req = { headers: {}, socket: { localPort: 8000 }, user: { directories: { root: 'pinned-build-test-profile' } } };
    const fixture = { worldId: 'shared', reason: PINNED_BUILD_REASON, tasks: [{ messages: [{ index: 0 }], request: {} }] };
    // Hold both workers at the storage read; no model call or disk write needed.
    const releases = [];
    const storage = { loadWorld: () => new Promise(resolve => releases.push(resolve)) };
    t.mock.method(console, 'error', () => {});
    const options = { fetchImpl: async () => assert.fail('Cancelled jobs must not call the model') };
    const a = createDetachedJob(req, { ...fixture, chatKey: 'a' }, storage, options);
    const b = createDetachedJob(req, { ...fixture, chatKey: 'b' }, storage, options);
    assert.notEqual(a.job.id, b.job.id);
    try {
        await nextTurn();
        assert.equal(releases.length, 2);
        assert.deepEqual(listDetachedJobs(req).map(job => job.status), ['processing', 'processing']);
        assert.equal(createDetachedJob(req, { ...fixture, chatKey: 'a' }, storage).job.id, a.job.id);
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
