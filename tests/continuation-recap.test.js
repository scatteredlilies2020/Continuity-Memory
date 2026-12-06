import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createContinuationPackage, prepareContinuationWorld } from '../extension/continuation-handoff.js';
import { canAddContinuationRecap, continuationRecapPrompt, createContinuationRecapMessage, requestContinuationRecap, selectContinuationDialogue } from '../extension/continuation-recap.js';
import { collectFingerprintMessages, fingerprintMessage } from '../extension/message-digest.js';
import { EXTRACTION_VERSION } from '../extension/coverage.js';
import { DEFAULT_CONTINUATION_VERBATIM_MESSAGES, selectContinuationVerbatim } from '../extension/continuation-verbatim.js';

const user = mes => ({ name: 'Mira', is_user: true, mes });
const assistant = mes => ({ name: 'Kai', is_user: false, mes });
const world = {
    id: 'origin',
    name: 'Voyage',
    storySoFar: { source: { text: 'Mira and Kai set out across the sea.', to: 9 } },
};

test('recap starts with provider-managed output and accepts prose beyond the old cap', async () => {
    const recap = 'Important detail. '.repeat(850).trim();
    assert.equal(await requestContinuationRecap(async budget => {
        assert.equal(budget, undefined);
        return recap;
    }), recap);
    assert.equal(createContinuationPackage(world, undefined, recap).recap, recap);
});

test('recap retries provider truncation once with a larger allowance', async () => {
    const cut = new Error('Direct extraction API reached its output limit (finish_reason: length).');
    const budgets = [];
    const request = async budget => {
        budgets.push(budget);
        if (budget === undefined) throw cut;
        return 'Complete recap.';
    };
    assert.equal(await requestContinuationRecap(request), 'Complete recap.');
    assert.deepEqual(budgets, [undefined, 16384]);
    budgets.length = 0;
    await assert.rejects(requestContinuationRecap(async budget => { budgets.push(budget); throw cut; }), error => error === cut);
    assert.deepEqual(budgets, [undefined, 16384]);
});

test('recap does not retry unrelated errors', async () => {
    const failure = new Error('The source chat changed.');
    let calls = 0;
    await assert.rejects(requestContinuationRecap(async () => { calls++; throw failure; }), error => error === failure);
    assert.equal(calls, 1);
});

test('recap includes the configured raw tail and unprocessed dialogue outside it', () => {
    const chat = Array.from({ length: 30 }, (_, i) => user(`turn ${i}`));
    chat.push({ is_system: true, mes: 'secret system text' }, assistant('The compass falls overboard.'));
    const messages = collectFingerprintMessages(chat);
    const processedMessages = messages.filter(({ index }) => index < 30 && index !== 3)
        .map(message => ({ index: message.index, version: EXTRACTION_VERSION, fingerprint: fingerprintMessage(message) }));
    const saved = { ...world, sources: { source: { processedMessages } } };
    // A reply configured to keep more than eight messages has its full tail handed off.
    const selected = selectContinuationDialogue(saved, 'source', messages, 10);
    const prompt = continuationRecapPrompt(saved, 'source', selected);
    assert.match(prompt, /set out across the sea/);
    assert.match(prompt, /Mira: turn 3\b/);
    assert.match(prompt, /Mira: turn 10[\s\S]+Kai: The compass falls overboard/);
    assert.doesNotMatch(prompt, /turn 0\b|turn 9\b|secret system text/);
    const file = createContinuationPackage(saved, undefined, 'Only the latest event is in the recap.', selected);
    const opener = createContinuationRecapMessage(file.recap, 'Mira', 123, file.recentDialogue);
    assert.match(opener.mes, /\[Message 4 · Mira \(user\)\]\nturn 3\b/);
    assert.match(opener.mes, /\[Message 32 · Kai \(character\)\]\nThe compass falls overboard/);
    assert.equal(file.recentDialogue.length, 22);
});

test('large raw messages reach the summarizer intact even beyond the old character cap', () => {
    const first = 'first beat ' + 'old '.repeat(8000);
    const final = 'long '.repeat(400) + 'final beat';
    const chat = [user(first), assistant(final)];
    const source = collectFingerprintMessages(chat).map(message => ({ ...message, rawText: chat[message.index].mes }));
    const dialogue = selectContinuationDialogue(world, 'source', source, 0);
    const prompt = continuationRecapPrompt(world, 'source', dialogue);
    assert.ok(prompt.includes(first.trim()));
    assert.ok(prompt.includes(final));
    assert.match(prompt, /final beat$/);
    assert.doesNotMatch(prompt, /earlier text omitted/);
    const file = JSON.parse(JSON.stringify(createContinuationPackage(world, undefined, 'Things happened.', dialogue)));
    assert.equal(file.version, 2);
    assert.equal(file.recentDialogue[0].text, first);
    assert.ok(createContinuationRecapMessage(file.recap, 'Mira', 123, file.recentDialogue).mes.includes(first));
    assert.equal(prepareContinuationWorld(file, { chatKey: 'destination' }).recentDialogue, undefined);
});

test('the export UI defaults to including a recap, with a checkbox to opt out', () => {
    const html = readFileSync(new URL('../extension/settings.html', import.meta.url), 'utf8');
    assert.match(html, /<input id="continuity_continuation_recap" type="checkbox" checked>/);
    assert.match(html, new RegExp(`<input id="continuity_continuation_verbatim_count"[^>]*value="${DEFAULT_CONTINUATION_VERBATIM_MESSAGES}">`));
});

test('only the newest eight messages are copied by default without cutting recap input', () => {
    const chat = Array.from({ length: 24 }, (_, i) => user(`turn ${i}`));
    const dialogue = selectContinuationDialogue(world, 'source', collectFingerprintMessages(chat), 0);
    const selected = selectContinuationVerbatim(dialogue);
    const file = createContinuationPackage(world, undefined, 'Recap', selected);
    assert.match(continuationRecapPrompt(world, 'source', dialogue), /turn 0[\s\S]+turn 23$/);
    assert.deepEqual(file.recentDialogue, dialogue.slice(16));
    assert.deepEqual(selectContinuationVerbatim(dialogue, '3'), dialogue.slice(-3));
    assert.deepEqual(selectContinuationVerbatim(dialogue, '40'), dialogue);
    assert.deepEqual(selectContinuationVerbatim(dialogue, '0'), []);
    for (const invalid of ['', '-1', '3.5']) assert.deepEqual(selectContinuationVerbatim(dialogue, invalid), selected);
});

test('recap is optional package data and does not become an inherited memory record', () => {
    assert.equal(Object.hasOwn(createContinuationPackage(world), 'recap'), false);
    assert.equal(Object.hasOwn(createContinuationPackage(world), 'recentDialogue'), false);
    const file = JSON.parse(JSON.stringify(createContinuationPackage(world, undefined, ' The compass fell overboard. ')));
    assert.equal(file.version, 1);
    assert.equal(file.recap, 'The compass fell overboard.');
    assert.equal(prepareContinuationWorld(file, { chatKey: 'destination' }).recap, undefined);
    assert.throws(() => createContinuationPackage(world, undefined, '  '), /empty or invalid/);
});

test('malformed or unordered transcript data is rejected instead of partly imported', () => {
    const message = { index: 4, name: 'Kai', isUser: false, text: 'Text' };
    assert.throws(() => createContinuationPackage(world, undefined, undefined, [message]), /requires a continuation recap/);
    assert.throws(() => createContinuationPackage(world, undefined, 'Recap', [message, { ...message, index: 3 }]), /chronological order/);
    assert.throws(() => createContinuationRecapMessage('Recap', 'Mira', 123, [{ ...message, text: null }]), /invalid/);
});

test('recap becomes a normal first user message without replacing the greeting', () => {
    const chat = [assistant('Greeting')];
    assert.equal(canAddContinuationRecap([]), true);
    assert.equal(canAddContinuationRecap(chat), true);
    chat.push(createContinuationRecapMessage('The compass fell overboard.', 'Mira', 123));
    assert.equal(chat[0].mes, 'Greeting');
    assert.equal(chat[1].name, 'Mira');
    assert.equal(chat[1].is_user, true);
    assert.equal(chat[1].is_system, false);
    assert.match(chat[1].mes, /Out of character[\s\S]+The compass fell overboard/);
    assert.equal(canAddContinuationRecap(chat), false);
    assert.equal(canAddContinuationRecap([user('Existing opener')]), false);
});
