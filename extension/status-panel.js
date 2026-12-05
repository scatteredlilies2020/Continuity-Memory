// Require a distinctive panel signature, not an individual word, delimiter,
// length, or general key/value syntax. Names, codes and normal RP prose are valid.
export function isCopiedStatusPanel(value) {
    if (typeof value !== 'string') return false;
    const heading = /\bpsyche\**\s*[:=]/iu.exec(value);
    if (!heading) return false;
    const labels = new Set(Array.from(
        value.slice(heading.index + heading[0].length)
            .matchAll(/(?:\||\r?\n)\s*(?:[-*+]\s+)?\**\s*(id|ego|superego)\s*\**\s*:/giu),
        match => match[1].toLowerCase(),
    ));
    return labels.size >= 2;
}

const RECORD_FIELDS = Object.freeze({
    entities: ['description'],
    facts: ['value'],
    states: ['value', 'previous'],
    relationships: ['dynamic'],
    events: ['summary', 'consequences'],
    threads: ['detail'],
    backgrounds: ['summary'],
});
const PROSE_FIELDS = [...new Set(Object.values(RECORD_FIELDS).flat())];

export function recordHasCopiedStatusPanel(record) {
    if (!record || record.correctionId) return false;
    return PROSE_FIELDS.some(field => isCopiedStatusPanel(record[field]));
}

export function withholdCopiedStatusPanelRecords(result) {
    let clean = result;
    let withheld = 0;
    for (const [category, fields] of Object.entries(RECORD_FIELDS)) {
        if (!Array.isArray(result?.[category])) continue;
        const kept = result[category].filter(record => record?.correctionId
            || !fields.some(field => isCopiedStatusPanel(record?.[field])));
        if (kept.length === result[category].length) continue;
        if (clean === result) clean = { ...result };
        clean[category] = kept;
        withheld += result[category].length - kept.length;
    }
    return { result: clean, withheld };
}
