import { computed, inject, type Signal, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { injectTranslationTick, SettingsStore } from '@iptvnator/services';
import type { CoverSize } from '@iptvnator/shared/interfaces';

/**
 * The app's language, for the country Direct writes in full at the end of a
 * channel's name where it tells two apart (« TF1 (Belgique) », D798): read
 * again on a language switch, English before any is set.
 */
export function injectLiveLanguage(): Signal<string> {
    const translate = inject(TranslateService);
    const tick = injectTranslationTick();
    return computed(() => {
        tick();
        return translate.currentLang || translate.defaultLang || 'en';
    });
}

/** The two ways Direct lays its channels out: tiles, or one row each. */
export type LiveTilesView = 'grid' | 'list';

/**
 * Direct's own key, as the old `storageId="live"` (`direct.md:34-35`), under
 * the prefix Films and Series keep theirs (`aurora-catalog-view-vod`, `…-series`).
 */
export const LIVE_TILES_VIEW_STORAGE_KEY = 'aurora-catalog-view-live';

function readView(): LiveTilesView {
    try {
        return localStorage.getItem(LIVE_TILES_VIEW_STORAGE_KEY) === 'list'
            ? 'list'
            : 'grid';
    } catch {
        return 'grid';
    }
}

/**
 * The old Direct toolbar's grid / list switch (`direct.md` § 6 point 5): the
 * tiles by default (`defaultView="grid"`, `LivePage.tsx:121`), the choice
 * kept for Direct apart from Films and Series. Called in the page's
 * injection context.
 */
export function createLiveTilesView() {
    const view = signal<LiveTilesView>(readView());
    return {
        view: view.asReadonly(),
        set(next: LiveTilesView): void {
            if (view() === next) return;
            view.set(next);
            try {
                localStorage.setItem(LIVE_TILES_VIEW_STORAGE_KEY, next);
            } catch {
                // A storage that refuses keeps it for the session only.
            }
        },
    };
}

/** One button of the old size pill, and the little cover drawn in it. */
export interface LiveTileSizeOption {
    readonly value: CoverSize;
    /** Its tooltip and accessible name. */
    readonly labelKey: string;
    /** The drawn cover, in px: as tall as the old one, two thirds as wide. */
    readonly height: number;
    readonly width: number;
}

/**
 * The old pill's four sizes, smallest first (`direct.md` § 6 point 6): 8 × 5,
 * 11 × 7, 13 × 9 and 16 × 11 px — Films' pill, the same words. On Direct the
 * size sets the tiles' least width, 320px × 0.65 / 0.8 / 1 / 1.22
 * (`grid-list-tiles.scss`).
 */
export const LIVE_TILE_SIZES: readonly LiveTileSizeOption[] = [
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
 * The size is IPTVnator's cover-size setting, the one Settings and Films'
 * pill show: the old size was global too (« Elle se change aussi dans la
 * barre de Films, Séries et Direct »). Called in an injection context.
 */
export function createLiveTileSizes() {
    const settings = inject(SettingsStore);
    const current = computed<CoverSize>(
        () => settings.coverSize?.() ?? 'medium'
    );
    return {
        options: LIVE_TILE_SIZES,
        current,
        set(size: CoverSize): void {
            if (current() === size) return;
            // The store shows the size at once and saves it; a failed save
            // is its own to report (`storageFailure`), not an unhandled one.
            settings
                .updateSettings({ coverSize: size })
                .catch((error) =>
                    console.warn('[LiveTiles] Cover size not saved', error)
                );
        },
    };
}
