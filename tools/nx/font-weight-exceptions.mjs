/**
 * Aurora (C444 a, 9 Dec 2026): the off-scale weights judged one by one and
 * kept, listed in `font-weight-exceptions.json` with their reason and their
 * count per file and value. A listed weight passes only while the file holds
 * exactly that many: one more (a new off-scale weight) is reported with the
 * others of its file, and an entry the workspace no longer matches is
 * reported too, so the list shrinks with the code and never hides a new one.
 */

function keyOf(file, value) {
    return `${file}|${String(value)}`;
}

/**
 * @param {Array<{ file: string, value: unknown }>} findings
 * @param {{ entries: Array<{ file: string, value: string, count: number, reason: string }> }} exceptions
 * @returns {{ kept: typeof findings, stale: string[] }}
 */
export function applyWeightExceptions(findings, exceptions) {
    const listed = new Map();
    for (const entry of exceptions.entries) {
        const key = keyOf(entry.file, entry.value);
        if (listed.has(key)) {
            throw new Error(
                `font-weight-exceptions.json lists ${entry.file} ${entry.value} twice: one entry with its count.`
            );
        }
        if (!Number.isInteger(entry.count) || entry.count < 1) {
            throw new Error(
                `font-weight-exceptions.json: ${entry.file} ${entry.value} needs a count of 1 or more.`
            );
        }
        if (!entry.reason || !entry.reason.trim()) {
            throw new Error(
                `font-weight-exceptions.json: ${entry.file} ${entry.value} needs its reason.`
            );
        }
        listed.set(key, { ...entry, found: 0 });
    }
    const groups = new Map();
    for (const finding of findings) {
        const key = keyOf(finding.file, finding.value);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(finding);
    }
    const kept = [];
    for (const [key, group] of groups) {
        const entry = listed.get(key);
        if (entry) entry.found = group.length;
        if (!entry || group.length !== entry.count) kept.push(...group);
    }
    const stale = [];
    for (const entry of listed.values()) {
        if (entry.found === entry.count) continue;
        stale.push(
            `${entry.file}: font-weight-exceptions.json keeps ${entry.count} × ${entry.value}, the file has ${entry.found}. Update the entry's count (or remove it) once each weight is judged.`
        );
    }
    return { kept, stale };
}
