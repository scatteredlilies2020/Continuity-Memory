import assert from 'node:assert/strict';
import test from 'node:test';
import { ATTACHMENT_HISTORY_KEY, attachmentSelection, loadPreviousAttachment, readAttachmentHistory, saveAttachmentSwitch, verifyAttachmentRestore } from '../extension/attachment-history.js';
import { collectFingerprintMessages, fingerprintMessage } from '../extension/message-digest.js';
import { sanitizeChatExport } from '../extension/chat-sanitizer.js';
import { removePortableMemoryFromChatExport } from '../extension/chat-export-portability.js';

const key = 'character:2:chat:destination';
const imported = { id: 'inherited', name: 'Original arc', revision: 6, facts: [{ id: 'fact' }],
    continuation: { attachedChatKey: key, originWorldId: 'origin' }, sources: {} };
const rebuilt = { id: 'fresh', name: 'Fresh build', revision: 4, sources: {} };
const makeContext = () => ({
    chatId: 'destination', characterId: 2, chatMetadata: {},
    chat: [{ name: 'User', is_user: true, mes: 'Imported recap.' }],
});

test('detach and restore round-trip through synced JSONL metadata without the export or replaying the recap', async () => {
    const desktop = makeContext();
    const originalMessages = structuredClone(desktop.chat);
    let saved;
    desktop.saveMetadata = async () => { saved = JSON.stringify({ chat_metadata: desktop.chatMetadata }); };
    const stored = new Map([[imported.id, structuredClone(imported)], [rebuilt.id, structuredClone(rebuilt)]]);
    await saveAttachmentSwitch(desktop, () => desktop, rebuilt, imported, false);
    assert.deepEqual(desktop.chat, originalMessages);
    assert.equal(desktop.chatMetadata.continuityMemory, undefined);

    const phone = { ...makeContext(), characterId: 9, chatMetadata: JSON.parse(saved).chat_metadata };
    phone.saveMetadata = async () => { saved = JSON.stringify({ chat_metadata: phone.chatMetadata }); };
    const history = readAttachmentHistory(phone);
    assert.equal(attachmentSelection(history, imported.id), rebuilt.id);
    assert.equal(attachmentSelection(history, ''), rebuilt.id);
    assert.equal(attachmentSelection(history, 'unrelated'), '');
    const previous = await loadPreviousAttachment(history, async id => ({ world: stored.get(id) }));
    const aligned = verifyAttachmentRestore(previous, [], 'character:9:chat:destination');
    assert.equal(aligned.code, 'continuation-baseline');
    assert.equal(aligned.world.continuation.attachedChatKey, 'character:9:chat:destination');
    await saveAttachmentSwitch(phone, () => phone, aligned.world, rebuilt, true);
    assert.equal(readAttachmentHistory(phone).previous.id, rebuilt.id);
    assert.equal(phone.chatMetadata.continuityMemory.world.id, imported.id);
    assert.deepEqual(phone.chat, originalMessages);
    assert.deepEqual(stored.get(imported.id), imported);
    assert.deepEqual(stored.get(rebuilt.id), rebuilt);
    desktop.chatMetadata = JSON.parse(saved).chat_metadata;
    assert.equal(attachmentSelection(readAttachmentHistory(desktop), rebuilt.id), imported.id);
});

test('a different chat, branch, or newer unrelated import cannot use the saved link', async () => {
    const context = makeContext();
    context.saveMetadata = async () => {};
    await saveAttachmentSwitch(context, () => context, rebuilt, imported, true);
    assert.equal(readAttachmentHistory({ ...context, chatId: 'destination - Branch #1' }), null);
    assert.equal(readAttachmentHistory({ ...context, groupId: 'group' }), null);
    context.chatMetadata.continuityMemory.world.id = 'new-import';
    assert.equal(readAttachmentHistory(context), null);
});

test('missing, incomplete, or older synced memory is not restored', async () => {
    const history = { previous: { id: imported.id, revision: imported.revision } };
    for (const status of [404, 503]) {
        await assert.rejects(loadPreviousAttachment(history, async () => { throw Object.assign(new Error('not ready'), { status }); }), /finish syncing/);
    }
    await assert.rejects(loadPreviousAttachment(history, async () => ({ world: { ...imported, revision: 5 } })), /finish syncing/);
    await assert.rejects(loadPreviousAttachment(history, async () => ({ world: rebuilt })), /finish syncing/);
    await assert.rejects(loadPreviousAttachment(history, async () => { throw new Error('Forbidden'); }), /Forbidden/);
});

test('a failed save restores both metadata fields; a chat switch blocks writes', async () => {
    const context = makeContext();
    context.saveMetadata = async () => {};
    await saveAttachmentSwitch(context, () => context, rebuilt, imported, true);
    const before = structuredClone(context.chatMetadata);
    context.saveMetadata = async () => { throw new Error('disk full'); };
    await assert.rejects(saveAttachmentSwitch(context, () => context, imported, rebuilt, false), /disk full/);
    assert.deepEqual(context.chatMetadata, before);
    await assert.rejects(saveAttachmentSwitch(context, () => ({ ...context, chatId: 'other' }), imported, rebuilt, true), /cannot safely save/);
    assert.deepEqual(context.chatMetadata, before);
    context.saveMetadata = async () => {}; // SillyTavern can report a save failure without throwing.
    await assert.rejects(saveAttachmentSwitch(context, () => context, imported, rebuilt, false, async () => before), /did not confirm/);
    assert.deepEqual(context.chatMetadata, before);
});

test('restore rejects changed source messages instead of silently attaching stale memory', () => {
    const messages = collectFingerprintMessages(makeContext().chat);
    const world = { ...imported, sources: { [key]: { processedMessages: [{ index: 0, fingerprint: fingerprintMessage(messages[0]) }] } } };
    assert.equal(verifyAttachmentRestore(world, messages, key).ok, true);
    assert.throws(() => verifyAttachmentRestore(world, [{ ...messages[0], text: 'Different recap' }], key), /Cannot restore/);
    assert.throws(() => verifyAttachmentRestore(imported, [], 'character:2:chat:different'), /Cannot restore/);
});

test('clean exports do not retain a dangling attachment history', () => {
    const header = { chat_metadata: { [ATTACHMENT_HISTORY_KEY]: { version: 1 }, keep: true } };
    const raw = `${JSON.stringify(header)}\n${JSON.stringify(makeContext().chat[0])}\n`;
    for (const cleaned of [sanitizeChatExport(raw, 'chat.jsonl').text, removePortableMemoryFromChatExport(raw)]) {
        assert.deepEqual(JSON.parse(cleaned.split('\n')[0]).chat_metadata, { keep: true });
    }
});
