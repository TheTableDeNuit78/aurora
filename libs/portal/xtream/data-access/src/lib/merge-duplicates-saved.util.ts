/** One key per screen: `…vod`, `…series` (the old `xh:merge:movies`). */
export const MERGE_DUPLICATES_STORAGE_PREFIX =
    'aurora-catalog-merge-duplicates-';

/** « Sans doublons » as this screen was left; off by default. */
export function mergeDuplicatesSaved(screen: 'vod' | 'series'): boolean {
    try {
        return (
            localStorage.getItem(MERGE_DUPLICATES_STORAGE_PREFIX + screen) ===
            '1'
        );
    } catch {
        return false;
    }
}
