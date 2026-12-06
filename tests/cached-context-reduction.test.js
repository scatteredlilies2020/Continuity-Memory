import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fingerprintMessage } from '../extension/message-digest.js';
import { EXTRACTION_VERSION } from '../extension/coverage.js';
import { mapContextMessages } from '../extension/context-message-map.js';
import { canReduceContext } from '../extension/reduction-policy.js';
import { tailPolicy } from '../extension/tail-policy.js';
import { asRoleplayBlockingError, isRoleplayBlockingError } from '../extension/generation-policy.js';

const source = readFileSync(new URL('../extension/context-reducer.js', import.meta.url), 'utf8')
    .replace(/\r\n?/gu, '\n').replace(/^import .*\n/gmu, '').replace(/^export /gmu, '');

function fixture({ loaded = true, changed = false, promptManager = {} } = {}) {
    const chat = Array.from({ length: 12 }, (_, index) => ({ name: index % 2 ? 'Character' : 'User',
        is_user: index % 2 === 0, mes: `Message ${index}` }));
    const processedMessages = chat.map((message, index) => ({ index, version: EXTRACTION_VERSION,
        fingerprint: fingerprintMessage({ index, name: message.name, text: message.mes }) }));
    if (changed) chat[0].mes = 'Edited source must stay raw.';
    const world = { id: 'world-a', sources: { 'chat-a': { processedMessages } } };
    let requests = 0;
    const context = {
        getTokenCountAsync: () => { requests++; return new Promise(() => {}); },
        loadBoundWorld: () => { requests++; return new Promise(() => {}); },
        getContext: () => ({ chat, maxContext: 60000 }),
        getSettings: () => ({ enabled: true, contextReductionEnabled: true, rawTailMode: 'turns', rawTailValue: 2 }),
        getBoundWorldId: () => 'world-a', getChatKey: () => 'chat-a',
        runtime: { world: loaded ? world : null }, updateRuntime: () => {},
        fingerprintMessage, EXTRACTION_VERSION, mapContextMessages, canReduceContext, tailPolicy,
        asRoleplayBlockingError, isRoleplayBlockingError,
        promptManager, TextEncoder, console,
    };
    vm.runInNewContext(source, context);
    return { context, chat, requests: () => requests };
}

test('cached reduction never requests token counts, including an uncached newest message', async () => {
    const { context, chat, requests } = fixture();
    const core = chat.map((message, index) => ({ ...message, index }));
    await context.reduceChatContext(core, 60000, null, 'normal', { cachedOnly: true });
    assert.equal(requests(), 0);
    assert.deepEqual(core.map(message => message.index), [8, 9, 10, 11]);
});

test('cached reduction preserves edited source and the protected recent tail', async () => {
    const { context, chat, requests } = fixture({ changed: true });
    const core = chat.map((message, index) => ({ ...message, index }));
    await context.reduceChatContext(core, 60000, null, 'normal', { cachedOnly: true });
    assert.equal(requests(), 0);
    assert.deepEqual(core.map(message => message.index), [0, 8, 9, 10, 11]);
});

test('continuation export selects the same unsqueezed tail as replies in turns and tokens modes', async () => {
    for (const [rawTailMode, rawTailValue, expected] of [['turns', 5, 2], ['tokens', 4500, 8]]) {
        const { context, chat } = fixture();
        context.getSettings = () => ({ enabled: true, contextReductionEnabled: true, rawTailMode, rawTailValue });
        context.getTokenCountAsync = async () => 1000;
        const source = chat.map((message, index) => ({ index, text: message.mes, name: message.name }));
        const core = chat.map((message, index) => ({ ...message, index }));
        const result = await context.reduceChatContext(core, 60000, null, 'normal');
        assert.equal(result.rawTailRange.from, expected);
        assert.equal(await context.continuationRawTailStart(source, 'chat-a', 60000), expected);
        assert.equal(core.at(-1).index, chat.length - 1);
    }
});

test('a cold memory binding leaves all history intact without loading storage', async () => {
    const { context, chat, requests } = fixture({ loaded: false });
    const core = chat.map((message, index) => ({ ...message, index }));
    await context.reduceChatContext(core, 60000, null, 'normal', { cachedOnly: true });
    assert.equal(requests(), 0);
    assert.equal(core.length, chat.length);
});

// Room = input size - fixed prompt - 5% safety. Input is 60000 - 8000 response tokens.
function measuredFixture(room, options = {}) {
    const fixed = 52000 - 2600 - room;
    const result = fixture({ ...options, promptManager: { serviceSettings: { openai_max_context: 60000, openai_max_tokens: 8000 },
        tokenHandler: { counts: { chatHistory: 100, main: fixed } } } });
    // Messages 0-8 are in memory; 9-11 have not been digested yet.
    result.context.runtime.world.sources['chat-a'].processedMessages = result.context.runtime.world.sources['chat-a'].processedMessages.slice(0, 9);
    result.context.updateRuntime = patch => Object.assign(result.context.runtime, patch);
    result.context.captureChatCompletionOverhead();
    return result;
}
const estimate = text => Math.ceil(text.length / 3.5) + 16;

test('summarized recent messages are dropped first so unsummarized ones fit the measured room', async () => {
    const { context, chat, requests } = measuredFixture(60);
    const core = chat.map((message, index) => ({ ...message, index }));
    // 0-8 are in memory, 9-11 are not. Three unsummarized messages need 57 tokens.
    const result = await context.reduceChatContext(core, 60000, null, 'normal', { cachedOnly: true });
    assert.equal(requests(), 0);
    assert.deepEqual(core.map(message => message.index), [9, 10, 11]);
    assert.equal(result.rawRoom, 60);
    assert.equal(result.uncoveredTokens, 3 * estimate('Message 9'));
    assert.equal(context.runtime.contextReduction.roomHiddenMessages, 1);
});

test('unsummarized messages that cannot fit refuse the request instead of being silently dropped', async () => {
    const { context, chat } = measuredFixture(30);
    const core = chat.map((message, index) => ({ ...message, index }));
    await assert.rejects(context.reduceChatContext(core, 60000, null, 'normal', { cachedOnly: true }),
        error => isRoleplayBlockingError(error) && /3 recent messages/.test(error.message) && /30 tokens left/.test(error.message));
    // Refusal leaves the decision to the caller; nothing was hidden.
    const preview = chat.map((message, index) => ({ ...message, index }));
    const result = await context.reduceChatContext(preview, 60000, null, 'normal', { cachedOnly: true, allowBlock: false });
    assert.equal(result.uncoveredTokens, 3 * estimate('Message 9'));
    assert.equal(result.rawRoom, 30);
    assert.equal(preview.length, chat.length);
});

test('an unmeasured prompt never squeezes or refuses, and the memory block is swapped for the previous one', async () => {
    const { context, chat } = fixture();
    const core = chat.map((message, index) => ({ ...message, index }));
    await context.reduceChatContext(core, 60000, null, 'normal', { cachedOnly: true });
    assert.deepEqual(core.map(message => message.index), [8, 9, 10, 11]);
    const swap = measuredFixture(100);
    swap.context.runtime.lastInjectionTokens = 4000;
    // 4000 tokens of memory measured last time, 1000 now: the room grows by 3000.
    assert.equal(swap.context.rawHistoryRoom(60000, { memoryTokens: 1000 }), 3100);
    assert.equal(swap.context.rawHistoryRoom(60000), 100);
    assert.equal(context.rawHistoryRoom(60000), null);
    swap.context.promptManager.serviceSettings.openai_max_tokens = 0;
    assert.equal(swap.context.rawHistoryRoom(60000), 60000 - (52000 - 2600 - 100) - 3000);
});
