import { CHRONICLE_COMPRESSION_RATIO, chronicleSize, chronicleTokenTarget } from './chronicle.js?auto-capacity=1';

// Bounded parents are short by construction, whatever the model does. Two
// short passes replace one open-ended "write a narrative, aim for 30%":
//   1. select at most `bullets` points of at most `bulletWords` words each;
//   2. write at most `narrativeWords` words from those points.
// Both results are trimmed mechanically when a model runs long, so no reply
// depends on the model's diligence and none has to be repeated for length.
export function boundedParentPlan(records, settings = {}) {
    const source = chronicleSize(records);
    // The same planning target the compression guide gives the model.
    const target = Math.max(128, Math.min(2000, Math.floor(chronicleTokenTarget(settings) / 4), Math.ceil(source * CHRONICLE_COMPRESSION_RATIO)));
    // Roughly 1.35 tokens per word of English prose; leave room for punctuation and names.
    const narrativeWords = Math.max(80, Math.round(target * 0.8 / 1.35));
    const bulletWords = 22;
    // The notes carry about half the narrative's length.
    const bullets = Math.max(4, Math.min(32, Math.round(narrativeWords * 0.5 / bulletWords)));
    return { source, target, narrativeWords, bulletWords, bullets };
}

function limitWords(text, maximum) {
    const words = String(text || '').split(/\s+/u).filter(Boolean);
    return words.length <= maximum ? words.join(' ') : words.slice(0, maximum).join(' ');
}

// Turns any reply into at most `bullets` short lines. Lists are used as
// written; unlisted prose is split into sentences. When there are too many
// points, evenly spaced ones are kept so the first, the last and the whole
// time span survive.
export function boundedOutline(raw, { bullets, bulletWords } = {}) {
    const count = Math.max(1, Math.round(Number(bullets) || 1));
    const words = Math.max(4, Math.round(Number(bulletWords) || 22));
    const lines = String(raw ?? '')
        .replace(/```[a-z]*\r?\n?/giu, '')
        .split(/\r?\n/u)
        .map(line => line.replace(/^(?:[-*•·–—]+|\d+[.)]|#+)\s*/u, '').trim())
        .filter(line => line && !/^(?:notes|summary|outline|key points)\s*:?$/iu.test(line));
    const points = lines.length > 1 ? lines : String(raw ?? '').split(/(?<=[.!?])\s+/u).map(sentence => sentence.trim()).filter(Boolean);
    let kept = points.map(point => limitWords(point, words)).filter(Boolean);
    if (kept.length > count) {
        kept = Array.from({ length: count }, (_, index) => kept[Math.round(index * (kept.length - 1) / (count - 1))]);
    }
    return kept;
}

// Keeps whole sentences up to a little over the limit. Only a reply with no
// sentence end at all is cut at a word boundary.
export function boundedNarrative(raw, narrativeWords) {
    const maximum = Math.max(40, Math.round(Number(narrativeWords) || 80));
    const text = String(raw ?? '').replace(/\s+/gu, ' ').trim();
    if (!text) return '';
    const words = text.split(' ');
    if (words.length <= maximum) return text;
    const room = words.slice(0, Math.ceil(maximum * 1.1)).join(' ');
    const sentenceEnd = Math.max(room.lastIndexOf('.'), room.lastIndexOf('!'), room.lastIndexOf('?'));
    return sentenceEnd >= Math.floor(maximum * 0.6) ? room.slice(0, sentenceEnd + 1) : `${words.slice(0, maximum).join(' ')}.`;
}

export function boundedStoryTime(records = []) {
    const first = String(records[0]?.storyTime || '').trim();
    const last = String(records.at(-1)?.storyTime || '').trim();
    return first && last && first !== last ? `${first} → ${last}` : (last || first);
}

export const BOUNDED_PARENT_SYSTEM = 'You compress chronological memory entries for later story continuation. Accuracy matters more than completeness: keep causes, outcomes, decisions, who knows what, promises, threats and unresolved matters; drop scene-setting, repeated reactions and minor beats. Never invent. Never copy sentences; rewrite briefly. Follow the requested form and length exactly.';

export function boundedSelectPrompt(nodes, { bullets, bulletWords }) {
    return `From these chronological memory entries, select the points needed to continue the story.
Return at most ${bullets} lines, each at most ${bulletWords} words, in chronological order, each line starting with "- ".
Keep causes, outcomes, decisions, changes in what people know, promises, threats and unresolved matters. Leave out scene-setting and repeated reactions.
No heading and no other text.

${nodes}`;
}

export function boundedWritePrompt(outline, { narrativeWords }) {
    return `Write one continuous narrative of at most ${narrativeWords} words from these notes, in the same order.
Start with the time frame. Third person, past tense. Keep every cause, outcome and knowledge boundary that the notes state; add nothing.
No heading, no list, no commentary.

${outline.map(line => `- ${line}`).join('\n')}`;
}
