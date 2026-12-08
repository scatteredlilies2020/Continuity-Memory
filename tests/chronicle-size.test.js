import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { AUTOMATIC_CHRONICLE_NODE_TOKENS, activeChronicleNodes, addChroniclePromotion, chronicleAllowance, chronicleCompressionGuide, chronicleContextShare, chronicleLayerCapacity, chronicleSize, chronicleSourceBudget, chronicleTokenBudget, chronicleTokenTarget, nextChroniclePromotion, normalizeChronicleLayerCapacity, renderChronicleFrontier, validateChronicleCompression } from '../extension/chronicle.js';
import { chronicleProseOutputTokens, chronicleRetrySources, isChronicleTruncationError, retryChroniclePromotion } from '../extension/chronicle-retry.js';
import { buildMemoryPrompt } from '../extension/retrieval.js';

const node = (id, level, from, chatKey = 'chat') => ({ id, level, from, to: from + 9, chatKey, childIds: [], text: `${id} ${'Consequential history. '.repeat(160)}` });

test('compression validates the complete rendered parent without changing sources', () => {
    const children = [node('a', 0, 0), node('b', 0, 10)];
    const before = JSON.stringify(children);
    const sizes = validateChronicleCompression({ summary: 'A promise changed their plans.' }, children);
    assert.ok(sizes.parentCharacters < sizes.sourceCharacters);
    assert.throws(() => validateChronicleCompression({ summary: 'Short.', closingState: 'Hidden bloat. '.repeat(1000) }, children), { code: 'CONTINUITY_COMPRESSION_NOT_SMALLER' });
    assert.equal(JSON.stringify(children), before);
});

test('expanding parents get bounded correction feedback, never endless retries', async () => {
    const children = [node('a', 1, 0), node('b', 1, 10)];
    let attempts = 0;
    await assert.rejects(retryChroniclePromotion(previous => {
        if (attempts++) assert.equal(previous.code, 'CONTINUITY_COMPRESSION_NOT_SMALLER');
        validateChronicleCompression({ summary: 'Expansion. '.repeat(1000) }, children);
    }, { wait: async () => {} }), { code: 'CONTINUITY_INVALID_RESPONSE' });
    assert.equal(attempts, 3);
});

test('Story target has safe defaults and finite bounds', () => {
    for (const value of [undefined, 0, -1, 'bad', Infinity]) assert.equal(chronicleTokenTarget({ chronicleTokenTarget: value }), 8000);
    assert.equal(chronicleTokenTarget({ chronicleTokenTarget: 5 }), 1000);
    assert.equal(chronicleTokenTarget({ chronicleTokenTarget: 999999 }), 64000);
});

test('token estimates never promote partially filled layers', () => {
    const world = { chronicle: [node('old-a', 1, 0), node('old-b', 1, 10), node('new-a', 0, 20), node('new-b', 0, 30)] };
    assert.equal(nextChroniclePromotion(world, { chronicleTokenTarget: 1000 }), null);
});

test('59 C0 entries retain a full recent tail without premature C2 or C3', () => {
    const world = { chronicle: Array.from({ length: 59 }, (_, i) => node('entry-' + i, 0, i * 8)) };
    for (let children; (children = nextChroniclePromotion(world));) addChroniclePromotion(world, {summary:'Compact history.'}, children);
    const frontier = activeChronicleNodes(world, 'chat');
    // These nodes are about 920 tokens each, so seven fit one request; five promotions bring 59 down to the capacity of 24.
    assert.equal(frontier.filter(n => n.level === 0).length, 24);
    assert.equal(frontier.filter(n => n.level === 1).length, 5);
    assert.equal(world.chronicle.some(n => n.level > 1), false);
    assert.equal(world.chronicle.filter(n => n.level === 0).length, 59);
});

test('every layer promotes only its oldest group on overflow, including above C2', () => {
    for (const level of [0,1,2,3,4]) {
        const world = {chronicle:Array.from({length:24}, (_,i)=>node('n'+i,level,i*8))};
        assert.equal(nextChroniclePromotion(world),null);
        world.chronicle.push(node('overflow',level,192));
        const children=nextChroniclePromotion(world);
        // Seven of these 920-token nodes fit the automatic source budget.
        assert.deepEqual(children.map(n=>n.id),Array.from({length:7},(_,i)=>'n'+i));
        addChroniclePromotion(world,{summary:'Compact.'},children);
        assert.equal(activeChronicleNodes(world,'chat').filter(n=>n.level===level).length,18);
        assert.equal(nextChroniclePromotion(world),null);
    }
});

test('token pressure never mixes chats or layers and counts retained parent details', () => {
    const world = { chronicle: [node('a', 0, 0), node('b', 1, 10), node('c', 0, 20, 'other')] };
    assert.equal(nextChroniclePromotion(world, { chronicleTokenTarget: 1000 }), null);
    const record = node('details', 1, 0);
    const basic = chronicleSize([record]);
    record.closingState = 'Only A knows. '.repeat(200);
    assert.ok(chronicleSize([record]) > basic);
    assert.match(renderChronicleFrontier({ chronicle: [record] }, 'chat'), /\[C1\]/);
});

test('shared compression guidance targets all fields without imposing truncation', () => {
    const guide = chronicleCompressionGuide([node('a', 0, 0), node('b', 0, 10)]);
    assert.match(guide, /30%/);
    assert.match(guide, /TOTAL across all parent prose fields/);
    assert.match(guide, /not a wire output limit/);
    assert.match(guide, /Original children remain stored/);
    const engine = readFileSync(new URL('../extension/engine.js', import.meta.url), 'utf8');
    const detached = readFileSync(new URL('../plugin/detached-jobs.js', import.meta.url), 'utf8');
    assert.match(engine, /chronicleCompressionGuide\(nodes, settings\)/);
    assert.match(engine, /chronicleTokenTarget: settings.chronicleTokenTarget/);
    assert.match(detached, /chronicleCompressionGuide\(records, job.hierarchy\?\.settings\)/);
    for (const source of [engine, detached]) {
        const format = source.match(/function formatChronicleNodes\([^]*?^}/m)[0];
        const record = { ...node('source', 1, 0), title: 'A promise', emotionalArc: 'Trust became conditional.', closingState: 'Only A knew.' };
        const output = JSON.parse(runInNewContext(`${format}\nformatChronicleNodes([record]);`, { record }));
        assert.equal(output.title, record.title);
        assert.equal(output.emotionalArc, record.emotionalArc);
        assert.equal(output.closingState, record.closingState);
    }
});

test('size pressure promotes oldest and highest first below capacity so the frontier always fits its context share', () => {
    const settings = { contextSize: 50000 };
    const budget = chronicleTokenBudget(settings);
    assert.equal(budget, 15000);
    assert.equal(chronicleTokenBudget({}), null);
    // Fifteen C1 and twenty C0 nodes: no layer overflows, but the frontier is far too large.
    const world = { chronicle: [
        ...Array.from({ length: 15 }, (_, i) => node('c1-' + i, 1, i * 40)),
        ...Array.from({ length: 20 }, (_, i) => node('c0-' + i, 0, 600 + i * 8)),
    ] };
    assert.equal(nextChroniclePromotion(world), null);
    assert.ok(chronicleSize(activeChronicleNodes(world, 'chat')) > budget);
    const levels = [];
    for (let children, guard = 0; (children = nextChroniclePromotion(world, settings)) && guard++ < 100;) {
        levels.push(children[0].level);
        addChroniclePromotion(world, { summary: 'Compact history.' }, children);
    }
    // Highest layer first, oldest group: recent Digests are the last to fold. C2 appears without a full layer.
    assert.deepEqual(levels.slice(0, 3), [1, 1, 0]);
    assert.ok(world.chronicle.some(n => n.level === 2));
    assert.ok(chronicleSize(activeChronicleNodes(world, 'chat')) <= budget);
    assert.equal(nextChroniclePromotion(world, settings), null);
    assert.equal(world.chronicle.length, 35 + levels.length);
});

test('size pressure never promotes a lone node or mixes chats, and takes the smallest sufficient group', () => {
    const settings = { contextSize: 4000 };
    const ladder = { chronicle: [node('a', 2, 0), node('b', 1, 40), node('c', 0, 60)] };
    assert.equal(nextChroniclePromotion(ladder, settings), null);
    const world = { chronicle: [node('x', 0, 0, 'other'), node('y', 0, 10, 'other'), node('z', 0, 20, 'other'), node('solo', 1, 0)] };
    // 2767 tokens against a 1500 budget: two of the three cover the overshoot.
    assert.deepEqual(nextChroniclePromotion(world, settings).map(n => n.id), ['x', 'y']);
});

test('the app supplies its context size to every promotion check', () => {
    for (const file of ['engine.js', 'index.js']) {
        const source = readFileSync(new URL('../extension/' + file, import.meta.url), 'utf8');
        assert.match(source, /contextSize: getContext\(\)\.maxContext/);
        assert.doesNotMatch(source, /nextChroniclePromotion\((?:world|runtime\.world), (?:getSettings\(\)|settings)\)/);
    }
});

test('the context share is an adjustable percentage with safe bounds and a default', () => {
    assert.equal(chronicleContextShare({}), 30);
    assert.equal(chronicleTokenBudget({ contextSize: 50000, chronicleContextShare: 40 }), 20000);
    assert.equal(chronicleTokenBudget({ contextSize: 50000, chronicleContextShare: 1 }), 5000);
    assert.equal(chronicleTokenBudget({ contextSize: 50000, chronicleContextShare: 500 }), 30000);
    assert.equal(chronicleTokenBudget({ contextSize: 50000, chronicleContextShare: 'abc' }), 15000);
    assert.equal(chronicleTokenBudget({ contextSize: 60000 }), 18000);
    assert.equal(chronicleTokenBudget({ chronicleContextShare: 40 }), null);
    const html = readFileSync(new URL('../extension/settings.html', import.meta.url), 'utf8');
    assert.match(html, /id="continuity_chronicle_context_share"[^>]*min="10" max="60"/);
    const engine = readFileSync(new URL('../extension/engine.js', import.meta.url), 'utf8');
    assert.match(engine, /chronicleContextShare: settings\.chronicleContextShare/);
});

test('the Chronicle yields whole oldest entries for one reply and says so, without changing saved memory', () => {
    const world = { chronicle: Array.from({ length: 6 }, (_, i) => node('k' + i, 0, i * 8)) };
    const one = chronicleSize([node('x', 0, 0)]);
    // Entries are kept whole: two and a half entries' worth holds only two.
    assert.deepEqual([...chronicleAllowance(world, 'chat', () => true, one * 2.5)], ['k5', 'k4']);
    assert.deepEqual([...chronicleAllowance(world, 'chat', () => true, one * 3.5)], ['k5', 'k4', 'k3']);
    // Even no allowance keeps the newest entry.
    assert.deepEqual([...chronicleAllowance(world, 'chat', () => true, 0)], ['k5']);
    const full = buildMemoryPrompt(world, [], 6000, 'chat').prompt;
    const trimmed = buildMemoryPrompt(world, [], 6000, 'chat', [], '', new Map(), { chronicleTokenLimit: one }).prompt;
    assert.match(full, /\[C0\] k0 /);
    assert.doesNotMatch(trimmed, /\[C0\] k0 /);
    assert.match(trimmed, /\[C0\] k5 /);
    assert.match(trimmed, /Older Chronicle entries are left out of this reply/);
    assert.doesNotMatch(full, /Older Chronicle entries are left out/);
    assert.equal(world.chronicle.length, 6);
    assert.ok(trimmed.length < full.length);
});

test('the reply never waits for room: memory yields to unsummarized messages and a preview never blocks', () => {
    const source = readFileSync(new URL('../extension/index.js', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /fits: async/);
    assert.match(source, /rebuild\(\{ chronicleTokenLimit: chronicleLimit \}\)/);
    assert.match(source, /memoryTokens: snapshot\.injectionTokens, allowBlock: false/);
    assert.match(source, /memoryTokens: snapshot\?\.injectionTokens \|\| 0/);
    assert.match(source, /reduceChatContext\(previewChat, context\.maxContext, null, 'normal', \{ allowBlock: false \}\)/);
    const readiness = readFileSync(new URL('../extension/generation-readiness.js', import.meta.url), 'utf8');
    assert.doesNotMatch(readiness, /fits/);
});

test('three stalls in a row shrink the promotion group instead of repeating the same timeout', async () => {
    const children = Array.from({ length: 10 }, (_, i) => node('n' + i, 1, i * 10));
    const stall = Object.assign(new Error('Detached API request timed out waiting for progress.'), { status: 504 });
    const groups = [];
    const result = await retryChroniclePromotion(async (_previous, corrections) => {
        const sources = chronicleRetrySources(children, corrections);
        groups.push(sources.length);
        if (groups.length < 4) throw stall;
        return sources.map(node => node.id);
    }, { wait: async () => {} });
    assert.deepEqual(groups, [10, 10, 10, 5]);
    assert.deepEqual(result, ['n0', 'n1', 'n2', 'n3', 'n4']);
    // A rate limit is an outage, not a stall: the group stays whole.
    const limited = Object.assign(new Error('429 Too Many Requests'), { status: 429 });
    const sizes = [];
    await retryChroniclePromotion(async (_previous, corrections) => {
        sizes.push(chronicleRetrySources(children, corrections).length);
        if (sizes.length < 3) throw limited;
        return true;
    }, { wait: async () => {} });
    assert.deepEqual(sizes, [10, 10, 10]);
    // A dropped connection that recovers never shrinks anything.
    const twice = [];
    await retryChroniclePromotion(async (_previous, corrections) => {
        twice.push(chronicleRetrySources(children, corrections).length);
        if (twice.length <= 2) throw stall;
        return true;
    }, { wait: async () => {} });
    assert.deepEqual(twice, [10, 10, 10]);
});

test('a promotion is sized by source text, not a fixed count', () => {
    const world = { chronicle: Array.from({ length: 30 }, (_, i) => node('n' + i, 1, i * 8)) };
    const ids = settings => nextChroniclePromotion(world, settings).map(n => n.id);
    // Automatic: derived from the adjustable compression target.
    assert.equal(chronicleSourceBudget({}), 6666);
    assert.equal(ids({}).length, 7);
    // The configured promotion size is still the ceiling.
    assert.deepEqual(ids({ chroniclePromotionSize: 5 }), ['n0', 'n1', 'n2', 'n3', 'n4']);
    // A small budget takes the minimum of two, never one.
    assert.deepEqual(ids({ chronicleSourceTokens: 500 }), ['n0', 'n1']);
    // A smaller compression target means a smaller budget, so fewer nodes per promotion.
    assert.deepEqual(ids({ chronicleTokenTarget: 1000 }), ['n0', 'n1']);
    assert.equal(chronicleSourceBudget({ chronicleTokenTarget: 1000 }), 833);
    // A large explicit budget is still capped by the configured promotion size.
    assert.deepEqual(ids({ chronicleSourceTokens: 20000 }), Array.from({ length: 10 }, (_, i) => 'n' + i));
    // Capacity overflow uses the same sizing.
    const tiny = { chronicle: Array.from({ length: 25 }, (_, i) => ({ id: 't' + i, level: 0, from: i, to: i, chatKey: 'chat', childIds: [], text: 'Short entry ' + i })) };
    assert.equal(nextChroniclePromotion(tiny, {}).length, 10);
});

test('nodes per layer can follow the context instead of a fixed count', () => {
    // The stored value: 0 asks for automatic, 8-100 is fixed, anything else is the default.
    assert.equal(normalizeChronicleLayerCapacity(undefined), 24);
    assert.equal(normalizeChronicleLayerCapacity(''), 24);
    assert.equal(normalizeChronicleLayerCapacity('   '), 24);
    assert.equal(normalizeChronicleLayerCapacity('abc'), 24);
    assert.equal(normalizeChronicleLayerCapacity(-5), 24);
    assert.equal(normalizeChronicleLayerCapacity(0), 0);
    assert.equal(normalizeChronicleLayerCapacity('0'), 0);
    assert.equal(normalizeChronicleLayerCapacity(3), 8);
    assert.equal(normalizeChronicleLayerCapacity(40.4), 40);
    assert.equal(normalizeChronicleLayerCapacity(500), 100);
    // The default stays a fixed 24: nothing changes for anyone who never touches the setting.
    assert.equal(chronicleLayerCapacity({}), 24);
    assert.equal(chronicleLayerCapacity({ contextSize: 200000 }), 24);
    assert.equal(chronicleLayerCapacity({ chronicleLayerCapacity: 24, contextSize: 200000 }), 24);
    // Automatic spends the Chronicle's own share, at about 600 tokens per Digest.
    assert.equal(AUTOMATIC_CHRONICLE_NODE_TOKENS, 600);
    assert.equal(chronicleLayerCapacity({ chronicleLayerCapacity: 0 }), 24, 'no context size to scale from');
    for (const [contextSize, nodes] of [[32000, 16], [60000, 30], [128000, 64], [1000000, 100]]) {
        assert.equal(chronicleLayerCapacity({ chronicleLayerCapacity: 0, contextSize }), nodes, String(contextSize));
    }
    // The share the user chose is respected, and the floor still applies.
    assert.equal(chronicleLayerCapacity({ chronicleLayerCapacity: 0, contextSize: 32000, chronicleContextShare: 60 }), 32);
    assert.equal(chronicleLayerCapacity({ chronicleLayerCapacity: 0, contextSize: 4000, chronicleContextShare: 10 }), 8);
});

test('an automatic capacity governs promotion exactly like a fixed one', () => {
    const tiny = count => ({ chronicle: Array.from({ length: count }, (_, i) => ({ id: 't' + i, level: 0, from: i, to: i, chatKey: 'chat', childIds: [], text: 'Short entry ' + i })) });
    const automatic = { chronicleLayerCapacity: 0, contextSize: 32000 };
    assert.equal(chronicleLayerCapacity(automatic), 16);
    // A layer filled to its automatic size promotes nothing; one more entry does.
    assert.equal(nextChroniclePromotion(tiny(16), automatic), null);
    assert.equal(nextChroniclePromotion(tiny(17), automatic).length, 10);
    // The same history under the default count is still far from promotion.
    assert.equal(nextChroniclePromotion(tiny(17), { contextSize: 32000 }), null);
    // A small context cannot hold ten children, so a promotion never exceeds the layer.
    const small = { chronicleLayerCapacity: 0, contextSize: 4000, chronicleContextShare: 10 };
    assert.equal(chronicleLayerCapacity(small), 8);
    assert.equal(nextChroniclePromotion(tiny(9), small).length, 8);
    // Without a context size, automatic means the default count.
    assert.equal(nextChroniclePromotion(tiny(24), { chronicleLayerCapacity: 0 }), null);
    assert.ok(nextChroniclePromotion(tiny(25), { chronicleLayerCapacity: 0 }));
});

test('the layer size accepts 0 for automatic and says what it does', () => {
    const html = readFileSync(new URL('../extension/settings.html', import.meta.url), 'utf8');
    assert.match(html, /id="continuity_chronicle_capacity"[^>]*min="0" max="100"/);
    assert.match(html, /Nodes allowed per layer[\s\S]{0,700}?0 sets the count from the context/u);
    const ui = readFileSync(new URL('../extension/ui.js', import.meta.url), 'utf8');
    // A typed 0 is kept, and the promotion size is capped by the size in effect.
    assert.match(ui, /'#continuity_chronicle_capacity', 'chronicleLayerCapacity', normalizeChronicleLayerCapacity, scheduleChronicleMaintenance/u);
    assert.match(ui, /const capacity = chronicleLayerCapacity\(\{ \.\.\.getSettings\(\), contextSize: getContext\(\)\.maxContext \}\);/u);
    // Automatic is opt-in: the shipped default is unchanged.
    assert.match(readFileSync(new URL('../extension/settings.js', import.meta.url), 'utf8'), /chronicleLayerCapacity: 24,/u);
});

test('size pressure compresses only as much as the overshoot needs', () => {
    const settings = { contextSize: 10000 };
    const world = { chronicle: ['a', 'b', 'c', 'd'].map((id, i) => node(id, 0, i * 8)) };
    // 3690 tokens against a 3000 budget: two of the four cover the overshoot.
    assert.deepEqual(nextChroniclePromotion(world, settings).map(n => n.id), ['a', 'b']);
    addChroniclePromotion(world, { summary: 'Compact history.' }, nextChroniclePromotion(world, settings));
    assert.equal(nextChroniclePromotion(world, settings), null);
    assert.equal(activeChronicleNodes(world, 'chat').filter(n => n.level === 0).length, 2);
});

test('a layer whose nodes are too small to help is skipped instead of building a pointless level', () => {
    const settings = { contextSize: 4000 };
    // Two tiny top-level nodes and four large Digests: the gap can only be closed by the Digests.
    const tiny = (id, level) => ({ id, level, from: 0, to: 9, chatKey: 'chat', childIds: [], text: 'Brief.' });
    const world = { chronicle: [tiny('top-a', 2), tiny('top-b', 2), ...['a', 'b', 'c', 'd'].map((id, i) => node(id, 0, i * 8))] };
    assert.equal(nextChroniclePromotion(world, settings)[0].level, 0);
});

test('the source budget setting reaches the panel, the server job plan and the promotion check', () => {
    const html = readFileSync(new URL('../extension/settings.html', import.meta.url), 'utf8');
    assert.match(html, /id="continuity_chronicle_source_tokens"[^>]*min="0"/);
    const engine = readFileSync(new URL('../extension/engine.js', import.meta.url), 'utf8');
    assert.match(engine, /chronicleSourceTokens: settings\.chronicleSourceTokens/);
    const ui = readFileSync(new URL('../extension/ui.js', import.meta.url), 'utf8');
    assert.match(ui, /setSetting\('#continuity_chronicle_source_tokens', 'chronicleSourceTokens'/);
    assert.match(ui, /#continuity_chronicle_source_tokens'\)\.val\(/);
});

test('a Chronicle parent is sent without a wire output cap unless one is configured', () => {
    // Automatic: provider-managed, like Digest. A reasoning model's thinking used to be cut off with the prose.
    assert.equal(chronicleProseOutputTokens(), undefined);
    assert.equal(chronicleProseOutputTokens(new Error('The response was cut off before it was complete.')), undefined);
    assert.equal(chronicleProseOutputTokens(null, 0), undefined);
    assert.equal(chronicleProseOutputTokens(null, 'abc'), undefined);
    assert.equal(chronicleProseOutputTokens(null, 8192), 8192);
    assert.equal(chronicleProseOutputTokens(null, 999999), 65536);
    // After a cut-off reply the allowance doubles like Digest recovery; a configured cap is respected.
    const cut = new Error('Extractor reached its output limit (finish_reason: length).');
    assert.equal(isChronicleTruncationError(cut), true);
    assert.equal(isChronicleTruncationError(new Error('summary did not shrink')), false);
    assert.equal(chronicleProseOutputTokens(cut, 0, 1), 16384);
    assert.equal(chronicleProseOutputTokens(cut, 0, 2), 32768);
    assert.equal(chronicleProseOutputTokens(cut, 0, 3), 65536);
    assert.equal(chronicleProseOutputTokens(cut, 0, 99), 65536);
    assert.equal(chronicleProseOutputTokens(cut, 4096, 2), 4096);
    const html = readFileSync(new URL('../extension/settings.html', import.meta.url), 'utf8');
    assert.match(html, /id="continuity_chronicle_output_tokens"[^>]*min="0"/);
    const engine = readFileSync(new URL('../extension/engine.js', import.meta.url), 'utf8');
    assert.match(engine, /chronicleOutputTokens: settings\.chronicleOutputTokens/);
    assert.match(engine, /chronicleProseOutputTokens\(null, settings\.chronicleOutputTokens, 0\)|chronicleProseOutputTokens\(previousError, settings\.chronicleOutputTokens, truncations\)/);
    assert.match(engine, /truncations = isChronicleTruncationError\(error\) \? truncations \+ 1 : 0/);
    const jobs = readFileSync(new URL('../plugin/detached-jobs.js', import.meta.url), 'utf8');
    assert.match(jobs, /chronicleProseOutputTokens\(previousError, job\.hierarchy\?\.settings\?\.chronicleOutputTokens, truncations\)/);
    assert.match(jobs, /truncations = isChronicleTruncationError\(previousError\) \? truncations \+ 1 : 0/);
    assert.doesNotMatch(jobs, /\? 8192 : 4096/);
});

test('bounded parents are the default parent mode and reach the server job plan', () => {
    const html = readFileSync(new URL('../extension/settings.html', import.meta.url), 'utf8');
    assert.match(html, /id="continuity_chronicle_parent_mode"[\s\S]{0,200}?<option value="compact">/);
    const settings = readFileSync(new URL('../extension/settings.js', import.meta.url), 'utf8');
    assert.match(settings, /chronicleParentMode: 'compact'/);
    const engine = readFileSync(new URL('../extension/engine.js', import.meta.url), 'utf8');
    assert.match(engine, /outputMode: settings\.chronicleParentMode === 'narrative' \? 'prose-v1' : 'bounded-v1'/);
    assert.match(engine, /chronicleParentMode: settings\.chronicleParentMode/);
    const ui = readFileSync(new URL('../extension/ui.js', import.meta.url), 'utf8');
    assert.match(ui, /setSetting\('#continuity_chronicle_parent_mode', 'chronicleParentMode'/);
    const jobs = readFileSync(new URL('../plugin/detached-jobs.js', import.meta.url), 'utf8');
    // A plan from a tab without the setting is built bounded rather than left to the model.
    assert.match(jobs, /const staleNarrative = layer\.outputMode === 'prose-v1' && job\.hierarchy\?\.settings\?\.chronicleParentMode === undefined;/);
    assert.match(jobs, /if \(layer\.outputMode === 'bounded-v1' \|\| staleNarrative\) return boundedParent\(/);
});
