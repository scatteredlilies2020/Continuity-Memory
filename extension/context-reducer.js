import { getTokenCountAsync } from '/scripts/tokenizers.js';
import { getContext } from '/scripts/st-context.js';
import { EXTRACTION_VERSION } from './coverage.js';
import { promptManager } from '/scripts/openai.js';
import { loadBoundWorld } from './engine.js?v=0.15.0-testing.30&belief-wording=4&pending-recovery=1&output-recovery=2&mobile-recovery=1&output-planning=1&health-status=1&provenance-recovery=2&storage-recovery=1&historical-recall=1&continuity-recheck=1&storage-conversion=1&chronicle-defer=3&digest-narrative=1&build-memory-budget=3&custom-effort=1&pinned-builds=7&continuation-recap=1&recap-budget=1&events-rule=1&auto-capacity=1&mobile-resume=1&voyage=1';
import { fingerprintMessage } from './message-digest.js?v=0.15.0-testing.30';
import { runtime, updateRuntime } from './runtime.js?v=0.15.0-testing.30&cancel-status=1';
import { getBoundWorldId, getChatKey, getSettings } from './settings.js?v=0.15.0-testing.30&belief-wording=4&pending-recovery=1&historical-recall=1&events-rule=1&voyage=1';
import { tailPolicy } from './tail-policy.js';
import { canReduceContext } from './reduction-policy.js';
import { mapContextMessages } from './context-message-map.js';
import { asRoleplayBlockingError, isRoleplayBlockingError } from './generation-policy.js?v=0.15.0-testing.30&catchup-gate=3';

const tokenCache = new Map();
const fixedPromptTokensByChat = new Map();
let pendingTextMeasurement = null;

// Input tokens the host can actually spend on a request: the interceptor's
// context size, less the response tokens a Chat Completion preset reserves.
export function rawHistoryInputSize(contextSize, manager = promptManager) {
    const limits = [Number(contextSize)].filter(value => Number.isFinite(value) && value > 0);
    const presetContext = Number(manager?.serviceSettings?.openai_max_context);
    if (Number.isFinite(presetContext) && presetContext > 0) {
        limits.push(Math.max(0, presetContext - Math.max(0, Number(manager?.serviceSettings?.openai_max_tokens) || 0)));
    }
    return limits.length ? Math.min(...limits) : 50000;
}

// Tokens left for raw chat after the fixed prompt and the memory injection.
// Null until a completed request has measured this chat's fixed prompt, so the
// first request after a reload is never refused on a guess.
export function rawHistoryRoom(contextSize, { memoryTokens = null, previousMemoryTokens = runtime.lastInjectionTokens } = {}) {
    const chatKey = getChatKey();
    const fixed = chatKey ? fixedPromptTokensByChat.get(chatKey) : undefined;
    if (!Number.isFinite(fixed)) return null;
    // The measured prompt held the previous injection; account for this one.
    const measured = Number.isFinite(memoryTokens) && Number.isFinite(previousMemoryTokens)
        ? fixed + memoryTokens - previousMemoryTokens : fixed;
    const size = rawHistoryInputSize(contextSize);
    return Math.max(0, size - measured - Math.max(2000, Math.round(size * 0.05)));
}

function messageRange(messages) {
    const indexes = (messages || []).map(message => Number(message?.index)).filter(Number.isFinite);
    return indexes.length ? { from: Math.min(...indexes), to: Math.max(...indexes) } : null;
}

// Maximal runs of consecutive chat indexes. A missing index ends the run it
// sat in instead of joining the two around it, unless the caller confirms
// that nothing memory can cite sits in the gap.
function contiguousRuns(indexes, gapIsMemoryless = () => false) {
    const runs = [];
    let run = null;
    for (const value of indexes) {
        const index = Number(value);
        if (!Number.isInteger(index)) {
            run = null;
            continue;
        }
        if (run && (index === run.to + 1 || gapIsMemoryless(run.to + 1, index))) run.to = index;
        else {
            run = { from: index, to: index };
            runs.push(run);
        }
    }
    return runs;
}

// Hidden (system) messages leave gaps between the chat indexes memory cites.
// They are never extracted, so such a gap does not split a run of raw chat.
function memorylessGap(from, to) {
    const gap = (getContext()?.chat || []).slice(from, to);
    return gap.length === to - from && gap.every(message => message?.is_system);
}

// The chat indexes a request keeps as raw chat when it hides nothing. Memory
// sources cite the mapped source index, so a message without one never joins
// a run.
function wholeChatRuns(coreChat) {
    try {
        return contiguousRuns(mapContextMessages(coreChat, getContext()?.chat)
            .filter(item => !item.message?.is_system)
            .map(item => item.sourceIdentity?.index), memorylessGap);
    } catch (error) {
        return contiguousRuns((coreChat || []).map(message => message?.index));
    }
}

async function countMessage(identity) {
    const fingerprint = fingerprintMessage(identity);
    if (tokenCache.has(fingerprint)) return tokenCache.get(fingerprint);
    const count = Math.max(1, Number(await getTokenCountAsync(`${identity.name}: ${identity.text}`, 0)) || 1);
    tokenCache.set(fingerprint, count);
    if (tokenCache.size > 5000) tokenCache.delete(tokenCache.keys().next().value);
    return count;
}

function fitsRawTail(policy, messages, tokens, nextTokens) {
    return messages < policy.maxMessages
        && (messages < policy.minimumMessages || tokens + nextTokens <= policy.budget);
}

// Match the configured reply tail before the final room squeeze. This is
// intentionally not based on the previous reply: it includes the newest swipe.
export async function continuationRawTailStart(messages, chatKey, contextSize = getContext().maxContext) {
    const settings = getSettings();
    const size = Number(contextSize) || 50000;
    const policy = settings.enabled && settings.contextReductionEnabled
        ? tailPolicy(settings, size, fixedPromptTokensByChat.get(chatKey))
        : { minimumMessages: 4, maxMessages: Infinity, budget: rawHistoryRoom(size) ?? rawHistoryInputSize(size) };
    let start = Infinity;
    let tokens = 0;
    let count = 0;
    for (let i = messages.length - 1; i >= 0 && count < policy.maxMessages; i--) {
        const next = await countMessage(messages[i]);
        if (!fitsRawTail(policy, count, tokens, next)) break;
        start = messages[i].index;
        tokens += next;
        count++;
    }
    return start;
}

export async function reduceChatContext(coreChat, contextSize, _abort, type, { cachedOnly = false, memoryTokens = null, allowBlock = true } = {}) {
    const settings = getSettings();
    if (!canReduceContext(settings, coreChat, type)) {
        return { rawTailRange: messageRange(coreChat), rawTailRanges: wholeChatRuns(coreChat) };
    }

    try {
        const worldId = getBoundWorldId();
        const chatKey = getChatKey();
        if (!worldId || !chatKey) return { rawTailRange: messageRange(coreChat), rawTailRanges: wholeChatRuns(coreChat) };
        let world = runtime.world?.id === worldId ? runtime.world : cachedOnly ? null : await loadBoundWorld();
        const processed = new Map((world?.sources?.[chatKey]?.processedMessages || [])
            .filter(item => Number(item.version) === EXTRACTION_VERSION)
            .map(item => [Number(item.index), item.fingerprint]));
        if (!processed.size) {
            updateRuntime({ contextReduction: { mode: 'waiting-for-extraction', hiddenMessages: 0, hiddenTokens: 0, tailMessages: coreChat.length, tailTurns: Math.ceil(coreChat.length / 2), tailTokens: 0 } });
            return { rawTailRange: messageRange(coreChat), rawTailRanges: wholeChatRuns(coreChat) };
        }

        const mapped = mapContextMessages(coreChat, getContext().chat || []);
        const mappedByPosition = new Map(mapped.map(item => [item.position, item]));
        const comparable = mapped.filter(item => item.promptIdentity?.text);
        // Reply preparation must not issue tokenizer requests. A byte count
        // conservatively reserves space for a new/edited message until the
        // background preparation has cached its exact token count.
        const counts = cachedOnly
            ? comparable.map(item => tokenCache.get(fingerprintMessage(item.promptIdentity))
                ?? new TextEncoder().encode(`${item.promptIdentity.name}: ${item.promptIdentity.text}`).length + 16)
            : await Promise.all(comparable.map(item => countMessage(item.promptIdentity)));
        const countByPosition = new Map(comparable.map((item, index) => [item.position, counts[index]]));
        const size = Number(contextSize) || Number(getContext().maxContext) || 50000;
        const budgetInfo = tailPolicy(settings, size, fixedPromptTokensByChat.get(chatKey));
        const budget = budgetInfo.budget;
        const tailPositions = new Set();
        let tailTokens = 0;
        let tailMessages = 0;
        for (let cursor = comparable.length - 1; cursor >= 0; cursor--) {
            const item = comparable[cursor];
            const count = Math.max(1, Number(counts[cursor]) || 1);
            if (!fitsRawTail(budgetInfo, tailMessages, tailTokens, count)) break;
            tailPositions.add(item.position);
            tailTokens += count;
            tailMessages++;
        }

        const entries = [];
        let hiddenMessages = 0;
        let hiddenTokens = 0;
        const positionByIdentity = new Map(comparable.map(item => [item.position, item]));
        // A byte estimate stands in for a message whose exact count is not
        // cached yet; the raw byte count used for budgeting overstates it 4x.
        const fitTokens = position => {
            if (!cachedOnly) return Math.max(1, Number(countByPosition.get(position)) || 1);
            const identity = positionByIdentity.get(position)?.promptIdentity;
            const cached = identity ? tokenCache.get(fingerprintMessage(identity)) : undefined;
            return cached ?? Math.ceil(String(identity?.text || '').length / 3.5) + 16;
        };
        for (let position = 0; position < coreChat.length; position++) {
            const message = coreChat[position];
            const mappedMessage = mappedByPosition.get(position);
            const promptIdentity = mappedMessage?.promptIdentity;
            const sourceIdentity = mappedMessage?.sourceIdentity;
            if (!promptIdentity || !sourceIdentity) {
                entries.push({ message, covered: null, tokens: fitTokens(position), system: Boolean(message?.is_system) });
                continue;
            }
            const fingerprint = fingerprintMessage(sourceIdentity);
            const covered = processed.get(sourceIdentity.index) === fingerprint;
            if (covered && !tailPositions.has(position)) {
                hiddenTokens += Math.max(1, Number(countByPosition.get(position)) || 1);
                hiddenMessages++;
                continue;
            }
            entries.push({ message, covered, tokens: fitTokens(position),
                sourceIndex: sourceIdentity.index, tail: tailPositions.has(position), system: Boolean(message?.is_system) });
        }

        // Messages memory has not reached yet are the only raw history no
        // summary can replace. If they do not fit the room the host has left,
        // drop already-summarized recent messages first; only then refuse.
        const room = rawHistoryRoom(contextSize, { memoryTokens });
        const totalTokens = () => entries.reduce((sum, item) => sum + (item.dropped ? 0 : item.tokens), 0);
        let roomHiddenMessages = 0;
        let roomHiddenTokens = 0;
        if (room !== null) {
            // The newest exchanges stay raw while the unsummarized ones fit.
            const protectedCount = budgetInfo.minimumMessages;
            const squeeze = limit => {
                for (let index = 0; index < limit && totalTokens() > room; index++) {
                    const item = entries[index];
                    if (item.covered !== true) continue;
                    item.dropped = true;
                    roomHiddenMessages++;
                    roomHiddenTokens += item.tokens;
                }
            };
            squeeze(entries.length - protectedCount);
            if (entries.some(item => item.covered === false && !item.dropped)) squeeze(entries.length);
        }
        const uncoveredTokens = entries.reduce((sum, item) => sum + (!item.dropped && item.covered === false ? item.tokens : 0), 0);
        const uncoveredMessages = entries.filter(item => !item.dropped && item.covered === false).length;
        if (room !== null && uncoveredTokens > room) {
            // The host would silently drop the oldest of these messages: a
            // stretch of story in neither memory nor raw chat.
            const detail = `${uncoveredMessages} recent message${uncoveredMessages === 1 ? '' : 's'} (about ${uncoveredTokens} tokens) are not in memory yet and exceed the ${room} tokens left for raw chat.`;
            if (allowBlock) {
                throw asRoleplayBlockingError(new Error(`${detail} Wait for memory to catch up and retry, or raise the context size or lower the memory share.`));
            }
            updateRuntime({ contextReduction: { mode: 'raw-over-room', hiddenMessages, hiddenTokens, tailMessages: coreChat.length, tailTurns: Math.ceil(coreChat.length / 2), tailTokens: 0, rawRoom: room, uncoveredTokens } });
            return { rawTailRange: messageRange(coreChat), rawTailRanges: wholeChatRuns(coreChat), rawRoom: room, uncoveredTokens };
        }
        const kept = entries.filter(item => !item.dropped).map(item => item.message);
        hiddenMessages += roomHiddenMessages;
        hiddenTokens += roomHiddenTokens;

        coreChat.splice(0, coreChat.length, ...kept);
        pendingTextMeasurement = {
            chatKey,
            conversationTokens: Math.max(0, counts.reduce((sum, count) => sum + count, 0) - hiddenTokens),
        };
        updateRuntime({ contextReduction: {
            mode: budgetInfo.measured ? 'active-measured' : 'active-learning',
            hiddenMessages,
            hiddenTokens,
            roomHiddenMessages,
            rawRoom: room,
            uncoveredTokens,
            tailMessages,
            tailTurns: Math.ceil(tailMessages / 2),
            tailTokens,
            tailBudget: budget,
            fixedPromptTokens: budgetInfo.fixedPromptTokens,
            safetyTokens: budgetInfo.safetyTokens,
        } });
        const rawTailIndexes = comparable
            .filter(item => tailPositions.has(item.position))
            .map(item => item.sourceIdentity?.index)
            .filter(Number.isFinite);
        // Only tail messages memory has summarized can be dropped, and only raw
        // chat that is actually sent may let memory omit a Digest. Report the
        // kept runs exactly: the span above still includes a dropped message,
        // and an empty message inside the tail is sent but never budgeted.
        const firstKeptTail = entries.findIndex(item => !item.dropped && item.tail);
        const rawTailRanges = firstKeptTail < 0 ? [] : contiguousRuns(entries.slice(firstKeptTail)
            .filter(item => !item.dropped && !item.system)
            .map(item => item.sourceIndex), memorylessGap);
        return { rawTailRange: rawTailIndexes.length ? { from: Math.min(...rawTailIndexes), to: Math.max(...rawTailIndexes) } : null,
            rawTailRanges, rawRoom: room, uncoveredTokens };
    } catch (error) {
        // A refusal is the decision, not a failure: it must reach the caller.
        if (isRoleplayBlockingError(error)) throw error;
        console.error('[Continuity] Context reduction failed; sending original chat.', error);
        updateRuntime({
            contextReduction: { mode: 'failed-open', hiddenMessages: 0, hiddenTokens: 0, tailMessages: coreChat.length, tailTurns: Math.ceil(coreChat.length / 2), tailTokens: 0 },
            lastError: `Context reduction failed safely: ${error.message}`,
        });
        return { rawTailRange: messageRange(coreChat), rawTailRanges: wholeChatRuns(coreChat) };
    }
}

export function captureChatCompletionOverhead() {
    const chatKey = getChatKey();
    if (!chatKey) return;
    const counts = promptManager?.tokenHandler?.counts;
    if (!counts || typeof counts !== 'object') return;
    const total = Object.values(counts).map(Number).filter(Number.isFinite).reduce((sum, value) => sum + value, 0);
    const conversation = Math.max(0, Number(counts.chatHistory ?? counts.conversation) || 0);
    if (!total || total < conversation) return;
    const fixedPromptTokens = Math.max(0, Math.round(total - conversation));
    fixedPromptTokensByChat.set(chatKey, fixedPromptTokens);
    updateRuntime({ contextReduction: { ...runtime.contextReduction, fixedPromptTokens, totalPromptTokens: Math.round(total) } });
}

export async function captureTextCompletionOverhead(eventData) {
    if (!pendingTextMeasurement || eventData?.dryRun || typeof eventData?.prompt !== 'string') return;
    const currentKey = getChatKey();
    if (!currentKey || currentKey !== pendingTextMeasurement.chatKey) return;
    const total = await getTokenCountAsync(eventData.prompt, 0);
    const fixedPromptTokens = Math.max(0, Math.round(total - pendingTextMeasurement.conversationTokens));
    fixedPromptTokensByChat.set(currentKey, fixedPromptTokens);
    pendingTextMeasurement = null;
    updateRuntime({ contextReduction: { ...runtime.contextReduction, fixedPromptTokens, totalPromptTokens: Math.round(total) } });
}
