/**
 * 4-30 — the « Détail technique » of a page that crashed: the error's stack
 * (or its name and message), then each `cause` under it, as Node prints them
 * (`[cause]`). Angular wraps a thrown non-Error in an error whose `cause` is
 * the value itself (`encapsulateBoundaryError`): the value shows too.
 */
const MAX_CAUSES = 4;

interface ErrorLike {
    readonly name?: unknown;
    readonly message?: unknown;
    readonly stack?: unknown;
    readonly cause?: unknown;
}

function asObject(value: unknown): ErrorLike | null {
    return typeof value === 'object' && value !== null
        ? (value as ErrorLike)
        : null;
}

function describeOne(value: unknown): string {
    const error = asObject(value);
    if (error === null) {
        return String(value);
    }
    if (typeof error.stack === 'string' && error.stack.trim() !== '') {
        return error.stack;
    }
    if (typeof error.message === 'string') {
        const name = typeof error.name === 'string' ? error.name : 'Error';
        return `${name}: ${error.message}`;
    }
    try {
        return JSON.stringify(value) ?? String(value);
    } catch {
        return String(value);
    }
}

export function pageRescueDetail(error: unknown): string {
    if (error === null || error === undefined) {
        return '';
    }
    const parts: string[] = [];
    const seen = new Set<unknown>();
    let current: unknown = error;
    while (
        current !== null &&
        current !== undefined &&
        !seen.has(current) &&
        parts.length <= MAX_CAUSES
    ) {
        seen.add(current);
        parts.push(describeOne(current));
        current = asObject(current)?.cause;
    }
    return parts.join('\n\n[cause] ');
}
