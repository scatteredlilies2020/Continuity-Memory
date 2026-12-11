import { planExtractionOutput } from './extraction-budget.js';
import { formatStructuredResponseGuide, EXTRACTION_OUTPUT_CHECK, DIGEST_EXTRACTION_FIELD_GUIDE, DIGEST_AUTHOR_PLAN_RULE } from './extraction-contract.js';
import { formatExtractionMessages } from './extraction-context.js';
import { buildExtractionSystemPrompt, DEFAULT_EXTRACTION_TASK_TEMPLATE, renderPromptTemplate, rewriteDigestNarrativeInstructions } from './prompts.js?template-literal=1&events-rule=1';
import { canonicalFactReference } from './reconciliation-policy.js';
import { isActiveState, latestSourceRange } from './state-lifecycle.js';
import { temporalContext } from './temporal-anchors.js';
import { withholdCopiedStatusPanelRecords } from './status-panel.js';

export const DETACHED_DIGEST_PROMPT = '{{CONTINUITY_DETACHED_DIGEST_PROMPT}}';

const CONTEXT_STOP_WORDS = new Set('a an the and are as at be by for from has have in is it of on or that the their this to was were will with'.split(' '));

function contextTerms(value) {
    return new Set((String(value || '').toLocaleLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) || [])
        .filter(term => term.length > 1 && !CONTEXT_STOP_WORDS.has(term)));
}

function extractionStateContext(world, messages) {
    world = withholdCopiedStatusPanelRecords(world).result;
    const conversation = formatExtractionMessages(messages).toLocaleLowerCase();
    const conversationTerms = contextTerms(conversation);
    const rankedActive = (world?.states || []).filter(isActiveState).map(item => {
        const source = latestSourceRange(item);
        const subject = String(item.subject || '');
        const mentioned = subject && conversation.includes(subject.toLocaleLowerCase());
        return { item, mentioned, sourceTo: Number(source?.to ?? -1) };
    }).sort((a, b) => Number(b.mentioned) - Number(a.mentioned) || b.sourceTo - a.sourceTo);
    const active = [...rankedActive.filter(entry => entry.mentioned), ...rankedActive.slice(0, 12)]
        .filter((entry, index, all) => all.findIndex(other => other.item === entry.item) === index)
        .slice(0, 24);
    const activeSubjects = new Set(active.map(({ item }) => String(item.subject || '').toLocaleLowerCase()));
    const entities = (world?.entities || []).filter(entity => {
        const names = [entity.name, ...(entity.aliases || [])].map(value => String(value || '').toLocaleLowerCase()).filter(Boolean);
        return names.some(name => conversation.includes(name)) || activeSubjects.has(String(entity.name || '').toLocaleLowerCase());
    }).slice(0, 30).map(entity => ({
        targetId: entity.id,
        name: entity.name,
        aliases: entity.aliases || [],
        description: String(entity.description || '').replace(/\s+/g, ' ').trim().slice(0, 600),
    }));
    const rankCanonical = (items, searchable, subjects, limit) => (items || []).map(item => {
        const source = latestSourceRange(item);
        const content = searchable(item);
        const score = [...contextTerms(content)].reduce((total, term) => total + Number(conversationTerms.has(term)), 0)
            + subjects(item).reduce((total, subject) => total + (subject && conversation.includes(String(subject).toLocaleLowerCase()) ? 6 : 0), 0);
        return { item, score, sourceTo: Number(source?.to ?? -1) };
    }).filter(entry => entry.score > 0)
        .sort((a, b) => b.score - a.score || b.sourceTo - a.sourceTo)
        .slice(0, limit)
        .map(({ item }) => item);
    const facts = rankCanonical(world?.facts,
        item => `${item.subject || ''} ${item.predicate || ''} ${item.value || ''}`,
        item => [item.subject], 18).map(canonicalFactReference);
    const relationships = rankCanonical(world?.relationships,
        item => `${item.from || ''} ${item.to || ''} ${item.kind || ''} ${item.status || ''} ${item.dynamic || ''}`,
        item => [item.from, item.to], 12).map(item => ({
        targetId: item.id,
        from: item.from,
        to: item.to,
        kind: item.kind,
        status: item.status,
        dynamic: String(item.dynamic || '').replace(/\s+/g, ' ').trim().slice(0, 180),
    }));
    const threadCandidates = (world?.threads || []).map(item => {
        const source = latestSourceRange(item);
        const searchable = `${item.title || ''} ${item.detail || ''} ${(item.participants || []).join(' ')}`;
        const score = [...contextTerms(searchable)].reduce((total, term) => total + Number(conversationTerms.has(term)), 0);
        return { item, score, sourceTo: Number(source?.to ?? -1) };
    }).sort((a, b) => b.score - a.score || b.sourceTo - a.sourceTo);
    const matchedThreads = threadCandidates.filter(entry => entry.score > 0).slice(0, 8);
    const activeThreads = matchedThreads
        .filter((entry, index, all) => all.findIndex(other => other.item === entry.item) === index)
        .slice(0, 12)
        .map(({ item }) => ({
            targetId: item.id,
            title: item.title,
            detail: String(item.detail || '').replace(/\s+/g, ' ').trim().slice(0, 240),
            evidenceScope: 'Historical observation, not current status',
        }));
    const backgrounds = rankCanonical(world?.backgrounds,
        item => `${item.topic || ''} ${item.summary || ''} ${(item.participants || []).join(' ')}`,
        item => item.participants || [], 16).map(item => ({
        targetId: item.id,
        topic: item.topic,
        summary: String(item.summary || '').replace(/\s+/g, ' ').trim().slice(0, 320),
        evidenceScope: 'Historical observation, not current status',
        certainty: item.certainty,
    }));
    const snapshot = Object.fromEntries(Object.entries({
        canonicalEntities: entities,
        activeStates: active.map(({ item }) => ({
            targetId: item.id,
            subject: item.subject,
            attribute: item.attribute,
            value: item.value,
            scope: item.scope,
        })),
        knownFacts: facts,
        canonicalRelationships: relationships,
        knownThreads: activeThreads,
        knownBackgrounds: backgrounds,
    }).filter(([, records]) => records.length));
    if (!Object.keys(snapshot).length) return '';
    return `KNOWN CONTINUITY RECORDS (facts categorized as "character belief" are subjective, not established facts):\n${JSON.stringify(snapshot)}\nUse targetId for updates, omit unchanged records, and preserve canonical identity fields.`;
}

function extractionTemporalContext(world, chatKey) {
    const anchors = temporalContext(world, chatKey);
    if (!anchors.length) return '';
    return `TEMPORAL ANCHORS:\n${JSON.stringify(anchors)}\nUse only these anchors; never infer elapsed time from message or extraction order.`;
}

function renderStructuredTaskPrompt(template, defaultTemplate, values, schemaExample, usesStructuredSchema, required = []) {
    const source = String(template ?? defaultTemplate);
    const usesFormatPlaceholder = source.includes('{{format}}');
    const format = formatStructuredResponseGuide(schemaExample, usesStructuredSchema);
    return renderPromptTemplate(source, {
        ...values,
        format,
        // Preserve custom legacy templates that explicitly use {{schema}}.
        schema: schemaExample,
    }, [usesFormatPlaceholder ? 'format' : 'schema', ...required]);
}

export function buildDigestPrompts(messages, world, { settings, chatKey, attributionContext, usesStructuredSchema }) {
    const output = planExtractionOutput(messages, settings.extractionOutputTokens);
    const detail = settings.detail;
    const detailInstruction = detail === 'light'
        ? 'Capture only details likely to matter again.'
        : detail === 'detailed'
            ? 'Capture subtle recurring details, conditions, relationships, routines, rules, resources, and small changes as well as major developments, using whatever categories fit this scenario.'
            : 'Capture major developments and useful recurring or persistent details without recording filler.';
    const taskTemplate = `${rewriteDigestNarrativeInstructions(settings.extractionTaskTemplate ?? DEFAULT_EXTRACTION_TASK_TEMPLATE)}\n\n${DIGEST_AUTHOR_PLAN_RULE}\n\n${EXTRACTION_OUTPUT_CHECK}\n\n${output.guidance}`;
    const taskValues = {
        detail: detailInstruction,
        messages: formatExtractionMessages(messages, attributionContext),
        active_states: extractionStateContext(world, messages),
        temporal_context: extractionTemporalContext(world, chatKey),
    };
    const requiredPayloads = ['messages', 'active_states', 'temporal_context'];
    const prompt = renderStructuredTaskPrompt(taskTemplate, DEFAULT_EXTRACTION_TASK_TEMPLATE, taskValues, DIGEST_EXTRACTION_FIELD_GUIDE, usesStructuredSchema, requiredPayloads);
    const fallbackPrompt = usesStructuredSchema
        ? renderStructuredTaskPrompt(taskTemplate, DEFAULT_EXTRACTION_TASK_TEMPLATE, taskValues, DIGEST_EXTRACTION_FIELD_GUIDE, false, requiredPayloads)
        : prompt;
    return {
        prompt,
        fallbackPrompt,
        systemPrompt: buildExtractionSystemPrompt(settings.extractionSystemPrompt, settings.jbEnabled, settings.jbPrompt),
        usesStructuredSchema,
        responseTokens: output.responseTokens,
    };
}

export function splitDetachedMessages(messages) {
    if (messages.length < 2) return null;
    const weights = messages.map(message => Math.max(1, String(message.text || '').length));
    const total = weights.reduce((sum, value) => sum + value, 0);
    let running = 0;
    let boundary = 1;
    let difference = Number.POSITIVE_INFINITY;
    for (let index = 1; index < messages.length; index++) {
        running += weights[index - 1];
        const candidate = Math.abs(total - running * 2);
        if (candidate < difference) {
            difference = candidate;
            boundary = index;
        }
    }
    return [messages.slice(0, boundary), messages.slice(boundary)];
}
