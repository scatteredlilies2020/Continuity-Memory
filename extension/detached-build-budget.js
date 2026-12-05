// A detached job holds every request variant and recursive split fallback.
// Keep the regular in-tab, one-chunk-at-a-time path for large catch-ups.
export const MAX_DETACHED_BUILD_CHUNKS = 32;
export const MAX_DETACHED_BUILD_BYTES = 16 * 1024 * 1024;

// Upper bound for plain JSON-compatible request data, with no giant
// intermediate JSON string. A UTF-16 code unit can take at most six bytes
// on the wire (a JSON escape); count repeated references as JSON would.
export function remainingDetachedBytes(value, remaining = MAX_DETACHED_BUILD_BYTES) {
    if (typeof value === 'string') return remaining - value.length * 6 - 2;
    if (value === null || typeof value !== 'object') return remaining - 32;
    remaining -= 2;
    if (Array.isArray(value)) {
        for (const item of value) {
            remaining = remainingDetachedBytes(item, remaining - 1);
            if (remaining < 0) break;
        }
    } else {
        for (const key of Object.keys(value)) {
            remaining = remainingDetachedBytes(value[key], remaining - key.length * 6 - 4);
            if (remaining < 0) break;
        }
    }
    return remaining;
}

// Explicit builds can pack more than the conservative in-tab initiation path
// without changing the wire cap. Measure one prepared task at a time.
export function remainingPinnedBytes(value, remaining = MAX_DETACHED_BUILD_BYTES) {
    return remaining - new TextEncoder().encode(JSON.stringify(value) ?? '').byteLength;
}

// When the oldest section can't fit with its fallback tree, try a shallower
// tree, then shorter contiguous source sections. Never clip a source message.
export async function fitFirstPinnedTask(chunk, prepare, split) {
    const pending = [];
    for (let current = chunk; current;) {
        for (const depth of [Infinity, 1, 0]) {
            if (current.messages.length === 1 && depth !== Infinity) break;
            const result = await prepare(current, depth);
            if (result) return { ...result, chunk: current, pending };
        }
        const parts = await split(current);
        if (!parts) break;
        pending.unshift(parts[1]);
        current = parts[0];
    }
    return null;
}
