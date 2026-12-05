import assert from 'node:assert/strict';
import { planExtractionOutput } from '../extension/extraction-budget.js';
import test from 'node:test';
import { assertCompleteExtractionRecords, extractionSchema, EXTRACTION_FIELD_GUIDE, EXTRACTION_COMPLETENESS_RULE, extractionCompletenessFeedback, normalizeDigestNarrative, digestNarrativeText, digestExtractionSchema, DIGEST_EXTRACTION_FIELD_GUIDE } from '../extension/extraction-contract.js';
import { buildExtractionSystemPrompt } from '../extension/prompts.js';

const fact = { subject: 'Alice', predicate: 'takes tea', value: 'without sugar', category: 'preference' };

test('rejects degenerate Chronicle prose without changing the extraction', () => {
    for (const chronicleEntry of ['M', ' A. ', 'O…', 'c!!!', 'é', '界。', '𝒜', '', ' \n ', '...', '📝', null, 1, ['A']]) {
        const result = { facts: [fact], chronicleEntry };
        const before = structuredClone(result);
        assert.throws(() => assertCompleteExtractionRecords(result), { code: 'CM_INCOMPLETE_RECORDS' });
        assert.deepEqual(result, before);
    }
    for (const chronicleEntry of ['Alice waits.', '天亮。', '夜が明ける。', 'Éva attend.', 'انتهى اللقاء.']) {
        assert.equal(assertCompleteExtractionRecords({ chronicleEntry }).chronicleEntry, chronicleEntry);
    }
    assert.equal(extractionSchema.properties.chronicleEntry.minLength, 2);
});

test('legacy browser reviews and detached tasks still reject single-letter Chronicle output before reconciliation', async () => {
    const { readFileSync } = await import('node:fs');
    const { runInNewContext } = await import('node:vm');
    for (const path of ['../extension/engine.js', '../plugin/detached-jobs.js']) {
        const source = readFileSync(new URL(path, import.meta.url), 'utf8');
        assert.throws(() => runInNewContext(source.match(/function validateResult\([^]*?^}/m)[0] + '\nvalidateResult(result, {}, []);', {
            result: { sceneCapsule: { beats: [] }, entities: [], facts: [fact], states: [], relationships: [],
                events: [], threads: [], backgrounds: [], chronicleEntry: 'M' },
            assertCompleteExtractionRecords, migrateLegacyBeliefs: () => {},
            sanitizeReconciliationMetadata: () => assert.fail('Degenerate Chronicle reached reconciliation'),
        }), { code: 'CM_INCOMPLETE_RECORDS', field: 'chronicleEntry' });
    }
});

test('new extraction has one narrative and ignores obsolete parallel fields', () => {
    assert.ok(!digestExtractionSchema.required.includes('chronicleEntry'));
    assert.ok(!Object.hasOwn(digestExtractionSchema.properties, 'chronicleEntry'));
    assert.doesNotMatch(DIGEST_EXTRACTION_FIELD_GUIDE, /chronicleEntry/);
    const input = { sceneCapsule: { opening: '天亮。', beats: ['A.', 'Éva attend.', 'Éva attend.', 'N/A'], closing: '…' },
        chronicleEntry: 'A.', storySoFar: { text: 'Unrequested prior history.' }, facts: [fact] };
    const result = normalizeDigestNarrative(input);
    assert.equal(digestNarrativeText(result.sceneCapsule), '天亮。 Éva attend.');
    assertCompleteExtractionRecords(result);
    assert.deepEqual(result.facts, [fact]);
    assert.equal(input.chronicleEntry, 'A.');
    assert.equal(Object.hasOwn(result, 'chronicleEntry'), false);
    assert.equal(Object.hasOwn(result, 'storySoFar'), false);
    assert.throws(() => normalizeDigestNarrative({ sceneCapsule: { opening: 'A.', beats: ['N/A'], closing: '' },
        chronicleEntry: 'This parallel field is no longer authoritative.' }), { code: 'CM_INCOMPLETE_RECORDS', field: 'sceneCapsule' });
    assert.throws(() => assertCompleteExtractionRecords(normalizeDigestNarrative({ sceneCapsule:
        { opening: 'Éva attend.', beats: ['<stat>Time = noon</stat>'], closing: '' } })), { code: 'CM_INCOMPLETE_RECORDS' });
});

test('single-letter Chronicle failure requests corrected prose, not padding', () => {
    let failure;
    try { assertCompleteExtractionRecords({ chronicleEntry: 'M' }); } catch (error) { failure = error; }
    const feedback = extractionCompletenessFeedback(failure);
    assert.match(feedback, /chronicleEntry/);
    assert.match(feedback, /complete prose/);
    assert.match(feedback, /do not pad/i);
});
test('JSON and shape errors receive safe corrective feedback, not silent identical retries', () => {
    for (const error of [
        Object.assign(new Error('private content'), { code: 'CM_INVALID_JSON' }),
        new Error('Extractor returned text without a valid JSON object.'),
        new Error('Extractor field "facts" is not an array.'),
        new Error('Extractor returned no valid chronological scene capsule.'),
    ]) {
        const feedback = extractionCompletenessFeedback(error);
        assert.match(feedback, /one complete JSON object/);
        assert.match(feedback, /field definitions/);
        assert.match(feedback, /Escape quotation marks and line breaks/);
        assert.doesNotMatch(feedback, /private content/);
    }
    for (const error of [undefined, new Error('401 Unauthorized'), new Error('429 Too Many Requests')]) {
        assert.equal(extractionCompletenessFeedback(error), '');
    }
});
for (const field of ['subject', 'predicate', 'value', 'category']) {
    test(`rejects blank fact ${field} without discarding its valid peer`, () => {
        const result = { facts: [fact, { ...fact, [field]: '  ' }] };
        const before = structuredClone(result);
        assert.throws(() => assertCompleteExtractionRecords(result), { code: 'CM_INCOMPLETE_RECORDS' });
        assert.deepEqual(result, before);
        const wireField = extractionSchema.properties.facts.items.properties[field];
        assert.equal(wireField.minLength, 1);
        assert.equal(wireField.pattern, undefined);
    });
}
test('empty categories and unknown optional details remain valid', () => {
    assertCompleteExtractionRecords({ entities: [], facts: [fact], states: [], relationships: [], events: [], threads: [], backgrounds: [] });
    assertCompleteExtractionRecords({ entities: [{ name: 'Alice', type: 'person', description: '', characterProfile: { roleBackground: [], ageDemographics: [], appearance: [], personalityQuirks: [] } }], events: [{ title: 'Tea', summary: 'Alice makes tea.', storyTime: '', location: '', consequences: '' }] });
});
test('extractor rejects the one-character field pattern without forbidding real short values', () => {
    for (const [category, record] of Object.entries({
        entities: { name: 'E', type: 'p' },
        facts: { subject: 'E', predicate: 'c', value: 'F', category: 'r' },
        states: { subject: 'E', attribute: 'a', value: 'v', operation: 'set' },
        relationships: { from: 'E', to: 'F', dynamic: 'm' },
        events: { title: 'T', summary: 'h' },
        threads: { title: 'P', detail: 'd' },
        backgrounds: { topic: 'R', summary: 'z' },
    })) assert.throws(() => assertCompleteExtractionRecords({ [category]: [record] }), /single-character placeholders/);
    assert.doesNotThrow(() => assertCompleteExtractionRecords({
        entities: [{ name: 'E', type: 'person' }],
        facts: [{ subject: 'E', predicate: 'backup key code', category: 'security', value: 'F' }],
        states: [{ subject: 'E', attribute: 'carried keys', value: '1', operation: 'set' }],
        relationships: [{ from: 'E', to: 'F', dynamic: 'F only opens the portal with E’s permission.' }],
    }));
});
test('clear remains explicit and blank set cannot erase a state', () => {
    const state = { subject: 'Alice', attribute: 'carrying', value: '', previous: '' };
    assertCompleteExtractionRecords({ states: [{ ...state, operation: 'clear' }] });
    for (const operation of ['set', undefined]) assert.throws(() => assertCompleteExtractionRecords({ states: [{ ...state, operation }] }), /value \(set\)/);
});
for (const [category, record] of Object.entries({
    entities: { name: '', type: 'person' },
    relationships: { from: 'Alice', to: 'Bob', dynamic: '' },
    events: { title: 'Tea', summary: '' },
    threads: { title: 'Promise', detail: '' },
    backgrounds: { topic: 'Road', summary: '' },
    identityResolutions: { reference: 'the traveler', canonical: 'Alice', evidence: '' },
    recordMerges: { canonicalId: 'f1', evidence: 'Same preference.', duplicateIds: [] },
})) test(`rejects incomplete ${category}`, () => {
    assert.throws(() => assertCompleteExtractionRecords({ [category]: [record] }), { code: 'CM_INCOMPLETE_RECORDS' });
});
test('legacy relationship description remains replayable', () => {
    assertCompleteExtractionRecords({ relationships: [{ from: 'Alice', to: 'Bob', description: 'Alice trusts Bob.' }] });
});
test('prompt-only contract uses field definitions, including array profiles and nonblank content', () => {
    const guide = JSON.parse(EXTRACTION_FIELD_GUIDE.slice(EXTRACTION_FIELD_GUIDE.indexOf('{')));
    assert.equal(guide.facts.emptyArrayAllowed, true);
    assert.equal(guide.facts.arrayOf.value, 'string (nonblank)');
    assert.equal(guide.entities.arrayOf.characterProfile.ageDemographics.emptyArrayAllowed, true);
    assert.equal(guide.states.arrayOf.value.includes('clear'), true);
    assert.ok(buildExtractionSystemPrompt('Custom extraction instructions').includes(EXTRACTION_COMPLETENESS_RULE));
});
test('bounded retry explains the missing fields without echoing source content', () => {
    let failure;
    try { assertCompleteExtractionRecords({ facts: [{ ...fact, value: '' }] }); } catch (error) { failure = error; }
    assert.match(extractionCompletenessFeedback(failure), /facts\[0\].value/);
    assert.doesNotMatch(extractionCompletenessFeedback(failure), /Alice/);
    assert.equal(extractionCompletenessFeedback(new Error('Network failed')), '');
});

test('browser extraction rejects incomplete records before reconciliation or saving', async () => {
    const { readFileSync } = await import('node:fs');
    const { runInNewContext } = await import('node:vm');
    const engine = readFileSync(new URL('../extension/engine.js', import.meta.url), 'utf8');
    const result = { facts: [{ ...fact, value: '' }] };
    assert.throws(() => runInNewContext(engine.match(/function validateResult\([^]*?^}/m)[0] + '\nvalidateResult(result, {}, []);', {
        result, assertCompleteExtractionRecords, migrateLegacyBeliefs: () => {},
        sanitizeReconciliationMetadata: () => assert.fail('Incomplete output reached reconciliation'),
    }), { code: 'CM_INCOMPLETE_RECORDS' });
});


test('Chronicle field definitions require real core text without priming blank records', async () => {
    const { chronicleParentSchema, schemaFieldGuide, formatStructuredResponseGuide } = await import('../extension/extraction-contract.js');
    const guide = schemaFieldGuide(chronicleParentSchema);
    const fields = JSON.parse(guide.slice(guide.indexOf('{')));
    assert.equal(fields.title, 'string (nonblank)');
    assert.match(fields.summary, /^string \(nonblank\).*complete prose/);
    assert.equal(fields.turningPoints.emptyArrayAllowed, true);
    assert.equal(fields.turningPoints.maxItems, 8);
    assert.match(fields.openThreads.description, /historical context/);
    assert.match(formatStructuredResponseGuide(guide), /not output keys/);
    assert.match(formatStructuredResponseGuide(guide, true), /schema-valid/);
});

test('custom and default extraction prompts include first-response checks in both transports', async () => {
    const contract = await import('../extension/extraction-contract.js');
    const prompts = await import('../extension/prompts.js');
    const { readFileSync } = await import('node:fs');
    const { runInNewContext } = await import('node:vm');
    const engine = readFileSync(new URL('../extension/engine.js', import.meta.url), 'utf8');
    for (const native of [false, true]) for (const template of [undefined, 'Custom task: {{messages}}; keep chronicleEntry concise.']) {
        const scope = { ...contract, ...prompts, planExtractionOutput, runtime: { world: {} },
            getSettings: () => ({ extractionTaskTemplate: template }), getContext: () => ({ chat: [] }),
            extractionJsonSchema: {}, requestSupportsStructuredSchema: () => native,
            precedingUserAttributionContext: () => '', formatExtractionMessages: () => 'SOURCE',
            extractionStateContext: () => 'CANONICAL', extractionTemporalContext: () => 'TIME',
            JSON_SHAPE_EXAMPLE: contract.DIGEST_EXTRACTION_FIELD_GUIDE,
        };
        const functions = ['renderStructuredTaskPrompt', 'prepareExtractionPrompts'].map(name => engine.match(new RegExp('function ' + name + '\\([^]*?^}', 'm'))[0]).join('\n');
        const result = runInNewContext(functions + '\nprepareExtractionPrompts([], {});', scope);
        for (const prompt of [result.prompt, result.fallbackPrompt]) {
            assert.ok(prompt.includes(contract.EXTRACTION_OUTPUT_CHECK));
            assert.match(prompt, /entire JSON response, including the Digest narrative/);
            assert.doesNotMatch(prompt, /chronicleEntry/);
            assert.match(prompt, /soft target, not a minimum/);
            assert.ok(prompt.includes('SOURCE') && prompt.includes('CANONICAL') && prompt.includes('TIME'));
        }
        assert.equal(result.responseTokens, 32768);
    }
});

test('detached Chronicle and browser prompts use the same response definitions and first-response checks', async () => {
    const contract = await import('../extension/extraction-contract.js');
    const { renderPromptTemplate } = await import('../extension/prompts.js');
    const { readFileSync } = await import('node:fs');
    const { runInNewContext } = await import('node:vm');
    const source = readFileSync(new URL('../plugin/detached-jobs.js', import.meta.url), 'utf8');
    const layer = { taskTemplate: '{{format}}\n{{nodes}}\n' + contract.CHRONICLE_OUTPUT_CHECK,
        valueKey: 'nodes', shapeExample: contract.schemaFieldGuide(contract.chronicleParentSchema) };
    for (const withSchema of [false, true]) {
        const prompt = runInNewContext(source.match(/function hierarchyPrompt\([^]*?^}/m)[0] + '\nhierarchyPrompt(layer, [], withSchema);', {
            ...contract, renderPromptTemplate, formatChronicleNodes: () => 'SOURCE NODES', layer, withSchema,
        });
        assert.ok(prompt.includes(contract.CHRONICLE_OUTPUT_CHECK));
        assert.ok(prompt.includes(contract.formatStructuredResponseGuide(layer.shapeExample, withSchema)));
        assert.ok(prompt.includes('SOURCE NODES'));
    }
});
