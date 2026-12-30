import { describeForReport } from '@iptvnator/shared/logging/describe-for-report';

type Said = Pick<Console, 'error' | 'warn'>;

/**
 * IDEE-199: the journal of errors hears the page through its console, where an
 * object arrives as « [object Object] » and an error without its place in the
 * code. The page puts them in words first, everything personal hidden; the PC
 * hides once more whatever it writes.
 *
 * Loaded after the start, on the built app alone (`main.ts`): a developer's
 * console keeps its objects.
 */
export function putErrorsInWords(said: Said): void {
    for (const method of ['error', 'warn'] as const) {
        const original = said[method];
        said[method] = (...args: unknown[]) =>
            original.call(said, inWords(args));
    }
}

/** An error that cannot be read must never become one more error. */
function inWords(args: readonly unknown[]): string {
    try {
        return describeForReport(args);
    } catch {
        return '[illisible]';
    }
}
