/**
 * 3R-ENLEVER-NE-REPONDENT-PAS-F4 (Hugo, 18 Dec 2026 at 23:19: « tous les trucs
 * en lien avec masquer ceux qui ne répondent pas […] faudrait l'enlever »): the
 * app checks, marks and hides no title any more, and what it kept for that on
 * this device goes too — the ⚠ titles of each account, when they were asked
 * again, the two switches, the end of its own asks, and what the phone last
 * agreed on with its PC. The first launch clears them, the next ones find
 * nothing. Loaded once the app is up (`main.ts`): never on the launch path.
 */
export const MUTED_TITLES_KEY_PREFIXES: readonly string[] = [
    'aurora-muted-titles-',
    'aurora-muted-recheck:',
    'aurora-muted-sync:',
    'aurora-catalog-hide-muted-',
    'aurora-live-asked-',
    'aurora-live-own-ask-end-',
];

/** Deletes those keys; how many there were. Never throws. */
export function forgetMutedTitles(storage: Storage): number {
    try {
        const left: string[] = [];
        for (let index = 0; index < storage.length; index++) {
            const key = storage.key(index);
            if (
                key !== null &&
                MUTED_TITLES_KEY_PREFIXES.some((prefix) =>
                    key.startsWith(prefix)
                )
            )
                left.push(key);
        }
        for (const key of left) storage.removeItem(key);
        return left.length;
    } catch {
        return 0; // A storage that refuses: the next launch tries again.
    }
}
