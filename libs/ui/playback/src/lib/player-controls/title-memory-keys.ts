/**
 * The parts of a `createPlaybackSessionKey` key (`<length>:<part>|…`), or
 * null for any other string.
 */
export function sessionKeyParts(key: string): string[] | null {
    const parts: string[] = [];
    let index = 0;
    while (index < key.length) {
        const colon = key.indexOf(':', index);
        const length = Number(key.slice(index, colon));
        if (colon < 0 || !Number.isInteger(length) || length < 0) {
            return null;
        }
        parts.push(key.slice(colon + 1, colon + 1 + length));
        index = colon + 1 + length;
        if (index < key.length) {
            if (key[index] !== '|') {
                return null;
            }
            index++;
        }
    }
    return parts;
}

/**
 * Where a title's choices live. The episodes of a series share theirs — the
 * English track picked on one episode plays the next one in English —,
 * except the subtitle delay, which belongs to one file.
 */
export function titleMemoryKeys(sessionKey: string): {
    title: string;
    file: string;
} {
    const parts = sessionKeyParts(sessionKey);
    if (parts?.[0] === 'episode' && parts[3]) {
        return { title: `series|${parts[1]}|${parts[3]}`, file: sessionKey };
    }
    return { title: sessionKey, file: sessionKey };
}
