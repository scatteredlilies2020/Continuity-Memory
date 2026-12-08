import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { describeCleanup, formatBytes, selectionBytes, selectionCount } from '../extension/storage-cleanup.js';

// The review dialog is the only place that turns checkboxes into a deletion
// request, so it runs here against the real function with a small fake DOM.
const uiSource = readFileSync(new URL('../extension/ui.js', import.meta.url), 'utf8');
const dialogSource = uiSource.slice(uiSource.indexOf('function openStorageCleanupDialog('), uiSource.indexOf('\nconst measureChronicleTokens'));

class Element {
    constructor(tag) {
        this.tag = tag;
        this.children = [];
        this.className = '';
        this.checked = false;
        this.disabled = false;
        this.removed = false;
        this._text = '';
    }
    // Memory names are user content: the dialog must never hand them to the HTML parser.
    get textContent() { return this._text; }
    set textContent(value) { this._text = String(value); }
    set innerHTML(_) { throw new Error('The storage review must not use innerHTML'); }
    append(...nodes) { this.children.push(...nodes); }
    setAttribute(name, value) { this[name] = value; }
    remove() { this.removed = true; }
    *walk() { yield this; for (const child of this.children) yield* child.walk(); }
    where(predicate) { return [...this.walk()].filter(predicate); }
}

function open(plan, { confirm = () => true, remove = async () => ({ removed: [], skipped: [], bytes: 0 }) } = {}) {
    const popups = [];
    const confirmations = [];
    const removed = [];
    const scope = {
        document: { createElement: tag => new Element(tag) },
        Popup: class { constructor(content, type, value, options) { Object.assign(this, { content, type, value, options }); popups.push(this); }
            show() { return new Promise(() => {}); } },
        POPUP_TYPE: { TEXT: 'text' },
        formatBytes, selectionBytes, selectionCount, describeCleanup, Date, Set, Promise,
        window: { confirm: message => { confirmations.push(message); return confirm(); } },
    };
    vm.createContext(scope);
    vm.runInContext(dialogSource, scope);
    const shown = scope.openStorageCleanupDialog(plan, { remove: async selection => { removed.push(selection); return remove(selection); } });
    const popup = popups[0];
    return { popup, content: popup.content, rows: popup.content.where(node => node.className === 'continuity-cleanup-item'),
        result: popup.content.where(node => node.className === 'continuity-cleanup-result')[0],
        headings: popup.content.where(node => node.tag === 'h4').map(node => node.textContent),
        button: popup.options.customButtons[0], confirmations, removed, shown };
}

const memory = (id, extra = {}) => ({ id, name: `Memory <b>${id}</b>`, updatedAt: '2026-12-07T10:00:00.000Z', revision: 1, records: 0,
    broken: false, memoryBytes: 300, vectorBytes: 0, bytes: 300, inUse: false, suggested: true, ...extra });
const plan = {
    memories: [memory('empty'), memory('story', { records: 300, revision: 515, bytes: 900, suggested: false }), memory('busy', { inUse: true, suggested: false }),
        memory('damaged', { broken: true, error: 'Stored memory is incomplete or corrupt (damaged): missing shard', suggested: false })],
    orphaned: [{ collection: 'continuity_gone', bytes: 2300, models: 1, kinds: ['native', 'detached'], suggested: true }],
    superseded: [{ source: 'vllm', collection: 'continuity_story', worldName: 'Story <i>', model: 'model-old', bytes: 500, keptModel: 'model-a', suggested: true }],
};

test('the review lists every item with its size, selects only what the plan suggests and never uses HTML for names', () => {
    const h = open(plan);
    assert.equal(h.popup.type, 'text');
    assert.equal(h.popup.options.okButton, false);
    assert.equal(h.popup.options.cancelButton, 'Close');
    assert.equal(h.popup.options.allowVerticalScrolling, true);
    assert.equal(h.button.text, 'Delete selected');
    assert.deepEqual(h.headings, ['Memories that no chat uses', 'Embedding data without a memory', 'Embedding folders of other models']);
    assert.equal(h.rows.length, 6);
    const [empty, story, busy, damaged, gone, folder] = h.rows;
    const state = row => ({ checked: row.children[0].checked, disabled: row.children[0].disabled, size: row.children[2].textContent });
    assert.deepEqual(state(empty), { checked: true, disabled: false, size: '300 B' });
    assert.deepEqual(state(story), { checked: false, disabled: false, size: '900 B' });
    assert.deepEqual(state(busy), { checked: false, disabled: true, size: '300 B' });
    assert.deepEqual(state(damaged), { checked: false, disabled: false, size: '300 B' });
    assert.deepEqual(state(gone), { checked: true, disabled: false, size: '2.2 KB' });
    assert.deepEqual(state(folder), { checked: true, disabled: false, size: '500 B' });
    // Names stay text, including markup-looking names.
    const name = row => row.children[1].children[0].textContent;
    assert.equal(name(empty), 'Memory <b>empty</b>');
    assert.equal(name(folder), 'model-old');
    assert.equal(folder.children[1].children[1].textContent, 'of “Story <i>”, which uses model-a');
    assert.match(story.children[1].children[1].textContent, /^300 stored records · revision 515 · last saved /);
    assert.match(busy.children[1].children[1].textContent, /memory job is still running/);
    assert.match(damaged.children[1].children[1].textContent, /^Damaged, so not selected: Stored memory is incomplete/);
    assert.equal(gone.children[1].children[0].textContent, 'gone');
    assert.match(gone.children[1].children[1].textContent, /1 embedding index folder and an older cached copy/);
    assert.equal(h.result.role, 'status');
    assert.equal(h.result.textContent, '');
});

test('deleting needs a selection and a confirmation that names the amount, then sends exactly the checked items', async () => {
    const outcome = { removed: [{ kind: 'memory', id: 'empty' }, { kind: 'vectors', collection: 'continuity_gone' }, { kind: 'vectors', collection: 'continuity_story', model: 'model-old' }],
        skipped: [{ kind: 'vectors', collection: 'continuity_story', model: 'model-a', reason: 'This is the saved embedding model of its memory.' }], bytes: 3100 };
    const h = open(plan, { confirm: () => false, remove: async () => outcome });
    // Nothing checked: the user is told, and nothing is sent.
    for (const row of h.rows) row.children[0].checked = false;
    await h.button.action();
    assert.equal(h.result.textContent, 'Select at least one item first.');
    assert.equal(h.removed.length, 0);

    // A declined confirmation sends nothing.
    h.rows[0].children[0].checked = true;
    h.rows[4].children[0].checked = true;
    h.rows[1].children[0].checked = true;
    await h.button.action();
    assert.deepEqual(h.confirmations, ['Permanently delete 3 selected items (3.4 KB)? This cannot be undone. Chat files are not changed, and a chat will not bring back a memory deleted here.']);
    assert.equal(h.removed.length, 0);

    // Accepted: exactly the checked items go, deleted rows disappear, kept ones stay.
    const accepted = open(plan, { confirm: () => true, remove: async () => outcome });
    accepted.rows[0].children[0].checked = true;
    accepted.rows[4].children[0].checked = true;
    accepted.rows[1].children[0].checked = true;
    await accepted.button.action();
    assert.equal(accepted.removed.length, 1);
    // Objects built inside the dialog belong to another realm, so compare their content.
    assert.equal(JSON.stringify(accepted.removed[0]), JSON.stringify({ memories: [plan.memories[0], plan.memories[1]], orphaned: [plan.orphaned[0]], superseded: [plan.superseded[0]] }));
    assert.equal(accepted.result.textContent, 'Deleted 1 memory and 2 embedding index items (3.0 KB). Kept 1: This is the saved embedding model of its memory.');
    // Rows leave the list when the server reports their item, whether or not they were checked:
    // "story" was requested but kept by the server, so its row stays.
    assert.deepEqual(accepted.rows.map(row => row.removed), [true, false, false, false, true, true]);
    assert.equal(accepted.rows.filter(row => !row.removed).length, 3);
});

test('a failed deletion is reported in the dialog and a superseded folder row retires only when its own model was removed', async () => {
    const failing = open(plan, { remove: async () => { throw new Error('Storage cleanup refused an unexpected path'); } });
    failing.rows[5].children[0].checked = true;
    await failing.button.action();
    assert.match(failing.result.textContent, /^Storage cleanup failed: Storage cleanup refused/);
    assert.equal(failing.rows[5].removed, false);

    const kept = open(plan, { remove: async () => ({ removed: [{ kind: 'vectors', collection: 'continuity_story', model: 'model-new' }], skipped: [], bytes: 1 }) });
    kept.rows[5].children[0].checked = true;
    await kept.button.action();
    assert.equal(kept.rows[5].removed, false, 'another model folder of the same memory was removed, not this one');
});
