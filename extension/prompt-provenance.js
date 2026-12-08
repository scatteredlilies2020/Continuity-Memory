// Presentation only: preserve stable IDs in storage, exports, and diagnostics.
// Resolve known source references to short, unambiguous message ranges in prompts.
export function compactPromptProvenance(prompt, world, chatKey) {
    const capsules = world?.capsules || [];
    const keys = [...new Set(capsules.map(item => item.chatKey).filter(Boolean))].sort();
    const labels = new Map(keys.map((key, index) => [key, key === chatKey ? 'this chat' : `chat ${index + 1}`]));
    if (chatKey) labels.set(chatKey, 'this chat');
    const replacements = new Map();
    for (const capsule of capsules) {
        const id = capsule.temporal?.anchorId || capsule.temporalAnchorId;
        if (id && Number.isInteger(capsule.from) && Number.isInteger(capsule.to)) {
            replacements.set(id, `${labels.get(capsule.chatKey) || 'source'} messages ${capsule.from}–${capsule.to}`);
        }
    }
    for (const [key, label] of labels) replacements.set(key, label);
    // Longest first prevents a shorter key corrupting another known identifier.
    const identifiers = [...replacements.keys()].sort((a, b) => b.length - a.length);
    if (!identifiers.length) return prompt;
    const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const patterns = identifiers.map(id => escape(id) + (labels.has(id) ? '(?= messages [0-9])' : '(?![\\w-])'));
    const resolved = String(prompt).replace(new RegExp(patterns.join('|'), 'g'), value => replacements.get(value));
    // A supporting row cites the range it was observed in. When its Digest
    // anchor resolves to that same range, "relative to" only repeats it.
    return resolved.replace(/\[Historical observation — ([^\]\n]*)\]/gu, (match, inner) => {
        const stated = new Set();
        const parts = inner.split('; ').filter(part => {
            const reference = /^relative to (.+)$/u.exec(part);
            if (!reference) {
                stated.add(part);
                return true;
            }
            return !reference[1].split(' … ').every(label => stated.has(label));
        });
        return parts.length === inner.split('; ').length ? match : `[Historical observation — ${parts.join('; ')}]`;
    });
}
