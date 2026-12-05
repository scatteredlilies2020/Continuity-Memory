import assert from 'node:assert/strict';
import test from 'node:test';
import { isCopiedStatusPanel } from '../extension/status-panel.js';

test('recognizes inline and multiline copied panels, not short values or ordinary punctuation', () => {
    assert.equal(isCopiedStatusPanel('Yui and Mio: Psyche = Minerva | ID: protect | EGO: probe | SUPEREGO: loyalty'), true);
    assert.equal(isCopiedStatusPanel('<stat>**Psyche:** Minerva\n- **ID:** protect\n- **EGO:** probe\n</stat>'), true);
    assert.equal(isCopiedStatusPanel('<stat>Psyche: Minerva\n- **ID:** protect\n- **EGO:** probe\n</stat>'), true);
    for (const value of ['A', 'X', '2', 'Frieren-sensei', 'Elara-chan', 'Psyche was a guest at the inn.', 'Psyche: guard | ID: A', 'ID: X | EGO: a name', 'pass = A | counter = 1']) {
        assert.equal(isCopiedStatusPanel(value), false, value);
    }
});
