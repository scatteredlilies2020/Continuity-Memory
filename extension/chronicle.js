import { randomUuid } from './uuid.js';
import { assertChronicleNarrative, hasChronicleNarrative } from './chronicle-validation.js';

export const CHRONICLE_VERSION = 1;
export const DEFAULT_CHRONICLE_CAPACITY = 24;
export const DEFAULT_CHRONICLE_FAN_IN = 10;
export const DEFAULT_CHRONICLE_TOKEN_TARGET = 8000;

// Planning estimates only; provider tokenizers differ. Never clip stored prose.
export function chronicleTokenTarget(settings = {}) {
    const value = Number(settings.chronicleTokenTarget);
    return Number.isFinite(value) && value > 0 ? Math.max(1000, Math.min(64000, Math.round(value))) : DEFAULT_CHRONICLE_TOKEN_TARGET;
}

export function chronicleSize(nodes) {
    if (!nodes?.length) return 0;
    return Math.ceil(renderChronicleFrontier({ chronicle: nodes.map(node => ({ ...node, childIds: [] })) }, nodes[0].chatKey).length / 4);
}

// Compare the exact prose that would be injected, including every detail field
// and recovered provenance. Character counts are deterministic on both sides;
// they are not a claim about a provider's tokenizer.
export function validateChronicleCompression(result, children) {
    const preview = { chronicle: children.map(node => ({ ...node, childIds: [] })) };
    const parent = addChroniclePromotion(preview, result, children);
    const sourceCharacters = renderChronicleFrontier({ chronicle: children.map(node => ({ ...node, childIds: [] })) }, parent.chatKey).length;
    const parentCharacters = renderChronicleFrontier(preview, parent.chatKey).length;
    if (parentCharacters >= sourceCharacters) {
        throw Object.assign(new Error(`Chronicle compression did not shrink: parent ${parentCharacters} characters versus sources ${sourceCharacters}. Shorten ALL prose fields together, remove repeated detail, and preserve consequential events and knowledge boundaries. Source memory was kept.`), { code: 'CONTINUITY_COMPRESSION_NOT_SMALLER' });
    }
    return { sourceCharacters, parentCharacters };
}

export function chronicleCompressionGuide(nodes, settings = {}) {
    const source = chronicleSize(nodes);
    const target = Math.max(128, Math.min(2000, Math.floor(chronicleTokenTarget(settings) / 4), Math.ceil(source * CHRONICLE_COMPRESSION_RATIO)));
    return `Compression planning target: approximately ${target} tokens TOTAL across all parent prose fields (source approximately ${source} tokens). Aim for about 30% of the source size or less. This is a soft target, not a wire output limit: finish complete sentences and retain consequential causes, outcomes, attribution, conditions, and who knows what. Merge repeated developments, omit incidental detail, and do not repeat the summary in turningPoints, closingState, or other fields. Original children remain stored for detailed retrieval. Never invent, truncate, or erase a critical knowledge boundary to meet the target.`;
}

function clean(value) {
    return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function clipped(value, maximum) {
    const result = clean(value);
    if (result.length <= maximum) return result;
    const cut = result.slice(0, maximum + 1);
    const boundary = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
    return (boundary >= Math.floor(maximum * 0.6) ? cut.slice(0, boundary + 1) : cut.slice(0, maximum)).trim();
}

function unique(values) {
    return [...new Set((values || []).filter(Boolean))];
}

function ordered(records) {
    return records.slice().sort((a, b) => Number(a.from ?? 0) - Number(b.from ?? 0)
        || Number(a.to ?? 0) - Number(b.to ?? 0)
        || String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
        || String(a.id || '').localeCompare(String(b.id || '')));
}

export function chronicleTextFromCapsule(capsule) {
    if (!capsule) return '';
    const supplied = clean(capsule.chronicleText);
    if (hasChronicleNarrative(capsule.chronicleText)) return supplied;
    const body = unique([
        clean(capsule.opening),
        ...(capsule.beats || []).map(clean),
        clean(capsule.closing),
    ]).join(' ');
    const title = clean(capsule.title);
    const storyTime = clean(capsule.storyTime);
    const heading = [title, storyTime].filter(Boolean).join(' — ');
    // Legacy corrupt summaries must not override intact source Digest prose.
    // Never manufacture padding or accept a heading as replacement narrative.
    if (supplied) assertChronicleNarrative(body, 'Digest fallback narrative', 'CM_INVALID_CHRONICLE_SOURCE');
    return [heading, body].filter(Boolean).join(': ');
}

function nodeFromCapsule(capsule) {
    return {
        id: `chronicle_${capsule.id}`,
        version: CHRONICLE_VERSION,
        chatKey: capsule.chatKey || '',
        level: 0,
        title: clean(capsule.title) || 'Chronicle entry',
        storyTime: clean(capsule.storyTime),
        text: chronicleTextFromCapsule(capsule),
        from: Number(capsule.from),
        to: Number(capsule.to),
        capsuleIds: [capsule.id],
        childIds: [],
        provenanceBoundaries: structuredClone(capsule.provenanceBoundaries || []),
        temporalAnchorIds: unique([capsule.temporal?.anchorId]),
        createdAt: capsule.createdAt || new Date().toISOString(),
        updatedAt: capsule.updatedAt || new Date().toISOString(),
    };
}

function dependentNodeIds(nodes, sourceIds) {
    const affected = new Set(sourceIds);
    let changed = true;
    while (changed) {
        changed = false;
        for (const node of nodes) {
            if (affected.has(node.id) || !(node.childIds || []).some(id => affected.has(id))) continue;
            affected.add(node.id);
            changed = true;
        }
    }
    return affected;
}

function sameChronicleSource(left, right) {
    return left.text === right.text && left.title === right.title && left.storyTime === right.storyTime
        && Number(left.from) === Number(right.from) && Number(left.to) === Number(right.to)
        && left.chatKey === right.chatKey
        && JSON.stringify(left.provenanceBoundaries || []) === JSON.stringify(right.provenanceBoundaries || []);
}

export function syncChronicleBase(world, chatKey = '') {
    const capsules = (world.capsules || []).filter(item => !chatKey || item.chatKey === chatKey);
    // Validate all incoming nodes before invalidating or replacing any history.
    const incomingNodes = capsules.map(nodeFromCapsule);
    for (const node of incomingNodes) assertChronicleNarrative(node.text, 'C0 narrative', 'CM_INVALID_CHRONICLE_SOURCE');
    world.chronicle ||= [];
    const capsuleIds = new Set(capsules.map(item => item.id));
    const chats = new Set(capsules.map(item => item.chatKey || ''));
    if (chatKey) chats.add(chatKey);
    const changedIds = new Set();

    for (const node of world.chronicle) {
        if (node.level !== 0 || (!chatKey || node.chatKey === chatKey)) {
            const capsuleId = node.capsuleIds?.[0];
            if (node.level === 0 && capsuleId && !capsuleIds.has(capsuleId)) changedIds.add(node.id);
        }
    }

    for (const incoming of incomingNodes) {
        const index = world.chronicle.findIndex(item => item.id === incoming.id);
        if (index < 0) {
            world.chronicle.push(incoming);
            continue;
        }
        const prior = world.chronicle[index];
        if (!sameChronicleSource(prior, incoming)) {
            changedIds.add(prior.id);
            world.chronicle[index] = { ...incoming, createdAt: prior.createdAt || incoming.createdAt };
        }
    }

    if (changedIds.size) {
        const affected = dependentNodeIds(world.chronicle, changedIds);
        world.chronicle = world.chronicle.filter(node => {
            if (!affected.has(node.id)) return true;
            if (node.level > 0) return false;
            return capsuleIds.has(node.capsuleIds?.[0]);
        });
    }

    for (const key of chats) refreshChronicleStory(world, key);
    return world;
}

export function restoreChronicleAfterReplay(world, previousWorld, chatKey, { rekeyed = false } = {}) {
    syncChronicleBase(world, chatKey);
    const previousNodes = (previousWorld?.chronicle || []).filter(node => node.chatKey === chatKey);
    const priorById = new Map(previousNodes.map(node => [node.id, node]));
    const priorSources = new Map((previousWorld?.sources?.[chatKey]?.processedMessages || []).map(item => [Number(item.index), item.fingerprint]));
    const nowSources = new Map((world.sources?.[chatKey]?.processedMessages || []).map(item => [Number(item.index), item.fingerprint]));
    const changedIndexes = [...new Set([...priorSources.keys(), ...nowSources.keys()])]
        .filter(index => priorSources.get(index) !== nowSources.get(index));
    const retained = new Map();
    const allIds = new Set(world.chronicle.map(node => node.id));
    const covered = new Set(world.chronicle.flatMap(node => node.childIds || []));
    for (const node of world.chronicle) {
        const prior = priorById.get(node.id);
        if (node.chatKey === chatKey && node.level === 0 && prior?.level === 0 && sameChronicleSource(prior, node)
            && !changedIndexes.some(index => index >= node.from && index <= node.to)
            && (rekeyed || JSON.stringify(prior.temporalAnchorIds || []) === JSON.stringify(node.temporalAnchorIds || []))) retained.set(node.id, node);
    }
    // Restore bottom-up. Matching IDs alone are insufficient: replay can
    // reuse a capsule ID for a range that was re-extracted or corrected.
    for (const parent of previousNodes.filter(node => node.level > 0).sort((a, b) => a.level - b.level)) {
        const children = parent.childIds || [];
        if (allIds.has(parent.id) || children.length < 2 || !hasChronicleNarrative(parent.text || parent.summary)
            || !children.every(id => !covered.has(id) && retained.get(id)?.level === parent.level - 1)) continue;
        const copy = structuredClone(parent);
        if (rekeyed) copy.temporalAnchorIds = unique(children.flatMap(id => retained.get(id).temporalAnchorIds || []));
        world.chronicle.push(copy);
        allIds.add(parent.id);
        retained.set(parent.id, copy);
        for (const id of children) covered.add(id);
    }
    refreshChronicleStory(world, chatKey);
    return world;
}

export function activeChronicleNodes(world, chatKey) {
    const nodes = (world?.chronicle || []).filter(item => item.chatKey === chatKey);
    const covered = new Set(nodes.flatMap(item => item.childIds || []));
    return ordered(nodes.filter(item => !covered.has(item.id)));
}

// The newest entries that fit an estimated token allowance, each kept whole.
// Used when a single request must make room for messages memory has not
// reached yet; saved memory is never changed.
export function chronicleAllowance(world, chatKey, include = () => true, tokenLimit = Infinity) {
    const nodes = activeChronicleNodes(world, chatKey).filter(include).reverse();
    const allowed = new Set();
    let used = 0;
    for (const node of nodes) {
        const size = chronicleSize([node]);
        if (allowed.size && used + size > tokenLimit) break;
        allowed.add(node.id);
        used += size;
    }
    return allowed;
}

export const DEFAULT_CHRONICLE_CONTEXT_SHARE = 30;

export function chronicleContextShare(settings = {}) {
    return Math.min(60, Math.max(10, Math.round(Number(settings.chronicleContextShare) || DEFAULT_CHRONICLE_CONTEXT_SHARE)));
}

// Share of the host context the whole active frontier may occupy. Applied only
// when the caller supplies the host's context size; a count-only caller keeps
// the capacity-first rule.
export function chronicleTokenBudget(settings = {}) {
    const size = Number(settings.contextSize);
    if (!Number.isFinite(size) || size <= 0) return null;
    return Math.max(1500, Math.floor(Math.max(4000, size) * chronicleContextShare(settings) / 100));
}

// A Digest runs about 500 tokens, so plan 600 per node to leave room for the
// parent summaries that accumulate above a full layer.
export const AUTOMATIC_CHRONICLE_NODE_TOKENS = 600;

// The value a user keeps: 0 asks for the automatic size and 8–100 is fixed.
// A blank or impossible value is the default, so clearing the field cannot
// silently switch a chat to automatic.
export function normalizeChronicleLayerCapacity(value) {
    if (value == null || (typeof value === 'string' && !value.trim())) return DEFAULT_CHRONICLE_CAPACITY;
    const number = Math.round(Number(value));
    if (!Number.isFinite(number) || number < 0) return DEFAULT_CHRONICLE_CAPACITY;
    return number === 0 ? 0 : Math.max(8, Math.min(100, number));
}

// Nodes one layer may hold. A fixed count is the same ceiling in every
// context. At 0 it follows the context instead, so the verbatim Digests fill
// about the Chronicle's own share of it: a larger model gets more detail and a
// smaller one less, without being configured. Without a context size the
// default stands.
export function chronicleLayerCapacity(settings = {}) {
    const configured = normalizeChronicleLayerCapacity(settings.chronicleLayerCapacity);
    if (configured > 0) return configured;
    const budget = chronicleTokenBudget(settings);
    if (!budget) return DEFAULT_CHRONICLE_CAPACITY;
    return Math.max(8, Math.min(100, Math.round(budget / AUTOMATIC_CHRONICLE_NODE_TOKENS)));
}

// A parent is planned at roughly this share of its sources. It is the same
// ratio the compression guide gives the summarizer.
export const CHRONICLE_COMPRESSION_RATIO = 0.30;

// How much source text one promotion sends. By default it follows the
// adjustable Story compression target: enough source to become one
// target-sized parent, so the parent fits the model's normal output allowance
// instead of being cut off and retried. A configured value overrides it.
export function chronicleSourceBudget(settings = {}) {
    const configured = Number(settings.chronicleSourceTokens);
    if (Number.isFinite(configured) && configured > 0) return Math.max(500, Math.round(configured));
    const parentTarget = Math.min(2000, Math.floor(chronicleTokenTarget(settings) / 4));
    return Math.max(500, Math.floor(parentTarget / CHRONICLE_COMPRESSION_RATIO));
}

// The oldest nodes that together fit a source budget. A parent needs at least
// two sources, so two are always taken even when they exceed the budget.
function fittingGroup(nodes, budget, fanIn) {
    let count = 0;
    let tokens = 0;
    for (const node of nodes) {
        if (count >= fanIn) break;
        const size = chronicleSize([node]);
        if (count >= 2 && tokens + size > budget) break;
        count++;
        tokens += size;
    }
    return { nodes: nodes.slice(0, count), tokens };
}

export function nextChroniclePromotion(world, settings = {}) {
    const capacity = chronicleLayerCapacity(settings);
    const fanIn = Math.max(3, Math.min(capacity, Math.round(Number(settings.chroniclePromotionSize) || DEFAULT_CHRONICLE_FAN_IN)));
    const sourceBudget = chronicleSourceBudget(settings);
    const budget = chronicleTokenBudget(settings);
    const chatKeys = unique((world?.chronicle || []).map(item => item.chatKey)).sort();
    for (const chatKey of chatKeys) {
        const frontier = activeChronicleNodes(world, chatKey);
        const levels = [...new Set(frontier.map(item => Number(item.level) || 0))].sort((a, b) => a - b);
        for (const level of levels) {
            const sameLevel = frontier.filter(item => Number(item.level) === level);
            // On overflow, promote as many of the oldest nodes as fit one request.
            if (sameLevel.length <= capacity) continue;
            return fittingGroup(sameLevel, sourceBudget, fanIn).nodes;
        }
        // The Chronicle must always fit its share of the context. When the
        // rendered frontier is too large, promote from the highest layer that
        // can still form a parent, even below capacity: older parents compress
        // before any recent Digest is folded in.
        if (budget === null || frontier.length < 2 || chronicleSize(frontier) <= budget) continue;
        const overshoot = chronicleSize(frontier) - budget;
        // Compress only as much as the overshoot needs: the smallest group
        // whose expected saving covers it keeps the most detail. Layers are
        // checked from the top so older parents compress before recent Digests.
        let fallback = null;
        for (const level of levels.slice().reverse()) {
            const sameLevel = frontier.filter(item => Number(item.level) === level);
            if (sameLevel.length < 2) continue;
            const largest = fittingGroup(sameLevel, sourceBudget, fanIn);
            const saving = count => Math.floor(fittingGroup(sameLevel, Infinity, count).tokens * (1 - CHRONICLE_COMPRESSION_RATIO));
            for (let count = 2; count <= largest.nodes.length; count++) {
                if (saving(count) >= overshoot) return sameLevel.slice(0, count);
            }
            // A lower layer replaces the fallback only when it saves clearly
            // more: older history compresses before more recent Digests.
            if (!fallback || saving(largest.nodes.length) > fallback.saving * 1.5) {
                fallback = { nodes: largest.nodes, saving: saving(largest.nodes.length) };
            }
        }
        // No single promotion can close the gap: take the step that saves the
        // most, unless it would save too little to be worth a request.
        if (fallback && fallback.saving >= Math.max(200, Math.ceil(overshoot * 0.05))) return fallback.nodes;
    }
    return null;
}

export function addChroniclePromotion(world, result, children) {
    assertChronicleNarrative(result?.summary ?? result?.text);
    if (result?.title !== undefined) assertChronicleNarrative(result.title, 'Chronicle title');
    for (const child of children || []) assertChronicleNarrative(child.text || child.summary, 'Chronicle source narrative; repair this source before promotion', 'CM_INVALID_CHRONICLE_SOURCE');
    const childIds = (children || []).map(item => item.id).filter(Boolean);
    if (childIds.length < 2) throw new Error('Cannot promote Chronicle history without at least two source nodes.');
    const signature = childIds.join('|');
    const duplicate = (world.chronicle || []).find(item => (item.childIds || []).join('|') === signature);
    if (duplicate) return duplicate;
    const activeIds = new Set(activeChronicleNodes(world, children[0].chatKey).map(item => item.id));
    if (childIds.some(id => !activeIds.has(id))) {
        throw new Error('Chronicle sources changed while promotion was being built; retry with the current frontier.');
    }
    const levels = children.map(item => Number(item.level) || 0);
    if (new Set(levels).size !== 1) throw new Error('Chronicle promotion sources must come from one layer.');
    const starts = children.map(item => Number(item.from)).filter(Number.isFinite);
    const ends = children.map(item => Number(item.to)).filter(Number.isFinite);
    const summary = clean(result.summary || result.text);
    if (!summary) throw new Error('Chronicle promotion returned no summary.');
    const now = new Date().toISOString();
    const node = {
        id: `chronicle_${randomUuid()}`,
        version: CHRONICLE_VERSION,
        chatKey: children[0].chatKey || '',
        level: levels[0] + 1,
        title: clipped(result.title, 160) || `Chronicle C${levels[0] + 1}`,
        storyTime: clipped(result.storyTime, 160),
        text: summary,
        summary,
        turningPoints: (result.turningPoints || []).map(clean).filter(Boolean),
        emotionalArc: clean(result.emotionalArc),
        closingState: clean(result.closingState),
        openThreads: (result.openThreads || []).map(clean).filter(Boolean),
        importance: Math.max(1, Math.min(5, Number(result.importance) || 3)),
        participants: unique((result.participants || []).map(clean)),
        childIds,
        capsuleIds: unique(children.flatMap(item => item.capsuleIds || [])),
        provenanceBoundaries: children.flatMap(item => structuredClone(item.provenanceBoundaries || [])),
        temporalAnchorIds: unique(children.flatMap(item => item.temporalAnchorIds || [])),
        ...(starts.length && ends.length ? { from: Math.min(...starts), to: Math.max(...ends) } : {}),
        createdAt: now,
        updatedAt: now,
    };
    (world.chronicle ||= []).push(node);
    refreshChronicleStory(world, node.chatKey);
    return node;
}

export function renderChronicleFrontier(world, chatKey, include = () => true, maximumTokens = Infinity) {
    const nodes = activeChronicleNodes(world, chatKey).filter(include);
    if (!nodes.length) return '';
    const full = nodes.map(node => {
        const label = `C${Number(node.level) || 0}`;
        const heading = [clean(node.title), clean(node.storyTime)].filter(Boolean).join(' — ');
        const body = clean(node.text || node.summary);
        // Legacy openThreads remains stored for compatibility, but represents
        // historical context at this node's boundary, never a live status list.
        // Suppress only identical whole fields within this node; similar wording
        // across intervals can describe a real change and must survive.
        const seen = new Set([body]);
        const details = [];
        const addDetail = (value, prefix = '') => {
            const text = clean(value);
            if (!text || seen.has(text)) return;
            seen.add(text);
            details.push(`${prefix}${text}`);
        };
        for (const point of node.turningPoints || []) addDetail(point);
        addDetail(node.emotionalArc);
        addDetail(node.closingState);
        for (const note of node.openThreads || []) addDetail(note, 'Context at that point: ');
        return `[${label}] ${[heading, body, ...details].filter(Boolean).join('\n')}`;
    }).join('\n\n');
    // The configured allowance is a planning target, never permission to alter
    // canonical Chronicle prose. SillyTavern may manage the surrounding context,
    // but every active Chronicle node is injected whole and in source order.
    void maximumTokens;
    return full;
}

export function refreshChronicleStory(world, chatKey) {
    world.storySoFar ||= {};
    const text = renderChronicleFrontier(world, chatKey);
    if (!text) {
        delete world.storySoFar[chatKey];
        return null;
    }
    const nodes = activeChronicleNodes(world, chatKey);
    const starts = nodes.map(item => Number(item.from)).filter(Number.isFinite);
    const ends = nodes.map(item => Number(item.to)).filter(Number.isFinite);
    const snapshot = {
        text,
        from: starts.length ? Math.min(...starts) : 0,
        to: ends.length ? Math.max(...ends) : -1,
        updatedAt: new Date().toISOString(),
        sourceMode: 'chronicle',
        sourcePolicyVersion: CHRONICLE_VERSION,
        storyFormat: 'recursive-chronicle-frontier',
        rebuiltFromRawChat: false,
        nodeIds: nodes.map(item => item.id),
    };
    const previous = world.storySoFar[chatKey];
    if (previous) {
        const { updatedAt: ignoredPreviousUpdate, ...previousStable } = previous;
        const { updatedAt: ignoredSnapshotUpdate, ...snapshotStable } = snapshot;
        if (JSON.stringify(previousStable) === JSON.stringify(snapshotStable)) return previous;
    }
    world.storySoFar[chatKey] = snapshot;
    return snapshot;
}

export function removeChronicleChat(world, chatKey) {
    world.chronicle = (world.chronicle || []).filter(item => item.chatKey !== chatKey);
    if (world.storySoFar) delete world.storySoFar[chatKey];
    return world;
}
