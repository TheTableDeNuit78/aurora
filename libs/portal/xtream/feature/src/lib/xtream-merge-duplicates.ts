import { computed, Signal } from '@angular/core';
import type { PortalCatalogMergeDuplicates } from '@iptvnator/portal/shared/util';

/** One key per screen: `…vod`, `…series` (the old `xh:merge:movies`). */
export const MERGE_DUPLICATES_STORAGE_PREFIX =
    'aurora-catalog-merge-duplicates-';

type MergeScreen = 'vod' | 'series';

/** What « Sans doublons » needs of the Xtream store. */
export interface XtreamMergeDuplicatesStore {
    selectedContentType: Signal<string>;
    mergeDuplicates: Signal<Readonly<Record<MergeScreen, boolean>>>;
    setMergeDuplicates(type: MergeScreen, value: boolean): void;
}

const screenOf = (type: string): MergeScreen | null =>
    type === 'vod' || type === 'series' ? type : null;

function readSaved(screen: MergeScreen): boolean {
    try {
        return (
            localStorage.getItem(MERGE_DUPLICATES_STORAGE_PREFIX + screen) ===
            '1'
        );
    } catch {
        return false;
    }
}

/**
 * The old toolbar's « Sans doublons » on Xtream's Films and Series (C61 2 B,
 * Hugo, 18 Nov 2026 at 12:55; `films.md` § 2.2 point 9): off by default,
 * kept for each screen as the old one was, in the storage IPTVnator keeps its
 * sort in. The store merges the rows; `restore` reads the saved choice back
 * on each catalog entry.
 */
export function createXtreamMergeDuplicates(
    store: XtreamMergeDuplicatesStore
): PortalCatalogMergeDuplicates & { restore(): void } {
    const screen = computed(() => screenOf(store.selectedContentType()));
    return {
        supported: computed(() => screen() !== null),
        enabled: computed(() => {
            const shown = screen();
            return shown !== null && store.mergeDuplicates()[shown];
        }),
        setEnabled(value: boolean): void {
            const shown = screen();
            if (!shown) return;
            store.setMergeDuplicates(shown, value);
            try {
                localStorage.setItem(
                    MERGE_DUPLICATES_STORAGE_PREFIX + shown,
                    value ? '1' : '0'
                );
            } catch {
                // A storage that refuses keeps it for the session only.
            }
        },
        restore(): void {
            store.setMergeDuplicates('vod', readSaved('vod'));
            store.setMergeDuplicates('series', readSaved('series'));
        },
    };
}
