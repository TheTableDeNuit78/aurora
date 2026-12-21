import { computed, inject } from '@angular/core';
import { SettingsStore } from '@iptvnator/services';
import type { CoverSize } from '@iptvnator/shared/interfaces';

/** One button of the old size pill, and the little cover drawn in it. */
export interface CatalogCoverSizeOption {
    readonly value: CoverSize;
    /** Its tooltip and accessible name. */
    readonly labelKey: string;
    /** The drawn cover, in px: as tall as the old one, two thirds as wide. */
    readonly height: number;
    readonly width: number;
}

/**
 * The old toolbar's four sizes, smallest first (`notes/ecrans-ancien/films.md`
 * § 1 and § 2.2 point 6): 8 × 5, 11 × 7, 13 × 9 and 16 × 11 px.
 */
export const CATALOG_COVER_SIZES: readonly CatalogCoverSizeOption[] = [
    {
        value: 'xsmall',
        labelKey: 'WORKSPACE.SHOWCASE_TOOLBAR.SIZE_XSMALL',
        height: 8,
        width: 5,
    },
    {
        value: 'small',
        labelKey: 'WORKSPACE.SHOWCASE_TOOLBAR.SIZE_SMALL',
        height: 11,
        width: 7,
    },
    {
        value: 'medium',
        labelKey: 'WORKSPACE.SHOWCASE_TOOLBAR.SIZE_MEDIUM',
        height: 13,
        width: 9,
    },
    {
        value: 'large',
        labelKey: 'WORKSPACE.SHOWCASE_TOOLBAR.SIZE_LARGE',
        height: 16,
        width: 11,
    },
];

/**
 * The old size pill (C61 2 B, Hugo, 18 Nov 2026 at 12:55): IPTVnator's own
 * cover-size setting, the one Settings shows — the old size was global too
 * (« Elle se change aussi dans la barre de Films, Séries et Direct »), so the
 * pill and Settings never disagree. Called in the page's injection context.
 */
export function createCatalogCoverSizes() {
    const settings = inject(SettingsStore);
    const current = computed<CoverSize>(
        () => settings.coverSize?.() ?? 'medium'
    );
    return {
        options: CATALOG_COVER_SIZES,
        current,
        set(size: CoverSize): void {
            if (current() === size) return;
            // The store shows the size at once and saves it; a failed save
            // is its own to report (`storageFailure`), not an unhandled one.
            settings
                .updateSettings({ coverSize: size })
                .catch((error) =>
                    console.warn(
                        '[CategoryContentView] Cover size not saved',
                        error
                    )
                );
        },
    };
}
