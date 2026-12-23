import { computed, type Signal } from '@angular/core';
import {
    channelsToldApartByCountry,
    type TitleCountries,
} from '@iptvnator/shared/interfaces';
import {
    type GridChannelTile,
    gridChannelName,
    gridChannelTile,
    type GridChannelTileSource,
} from './grid-channel-tile';

/** What Direct's tiles and rows read of each channel (`grid-list`). */
export interface GridChannelTiles {
    /**
     * Per item, shown title, account's countries and category's name (a new
     * account list, language or category name reads afresh), as the grid's
     * card labels.
     */
    tile(item: GridChannelTileSource, title: string): GridChannelTile;
    /**
     * A tile's name (axe « label-content-name-mismatch », WCAG 2.5.3, 20 Nov
     * 2026): the words it shows, in their order — the framed country, the
     * number, the name, its « 4K », what it really sent when it was watched
     * (idea 50) —, then its programme. A voice user names a tile by what is
     * written on it; the name alone left the number out.
     */
    tileLabel(
        item: GridChannelTileSource,
        title: string,
        programme: string | null | undefined,
        seen?: string | null
    ): string;
    /**
     * A row's name, as {@link tileLabel}: the words it shows in their order —
     * the number, the framed country, the name (the old `.chNum` before
     * `TitreMedia`), its « 4K », what it really sent —, then its programme.
     */
    rowLabel(
        item: GridChannelTileSource,
        title: string,
        programme: string | null | undefined,
        seen?: string | null
    ): string;
}

function spoken(
    parts: readonly (string | null | undefined)[],
    programme: string | null | undefined
): string {
    const shown = parts.filter((part) => !!part).join(' ');
    return programme ? `${shown}, ${programme}` : shown;
}

/** The badge after the name, as it is written. */
const ultraHd = (shown: GridChannelTile) => (shown.ultraHd ? '4K' : null);

/**
 * The account's channels, on Direct (D798, `trailing-country.util.ts` of
 * `@iptvnator/shared/interfaces`): the country at the end of a tile's or a
 * row's name is written only where it tells two of them apart, in full in
 * `language`. A null `scope` (every other grid): the names stay as the
 * provider wrote them. `categoryNames` (the page's, by `String(category_id)`)
 * gives each channel its category, for « 4K »; none, no badge.
 */
export function createGridChannelTiles(
    scope: Signal<readonly object[] | null>,
    language: Signal<string>,
    categoryNames: () => ReadonlyMap<string, string> | null = () => null
): GridChannelTiles {
    // Worked out once per account list, not per language.
    const apart = computed(() => {
        const channels = scope();
        if (!channels) return null;
        return channelsToldApartByCountry(
            (function* () {
                for (const item of channels) {
                    yield gridChannelName(item as GridChannelTileSource);
                }
            })()
        );
    });
    const countries = computed<TitleCountries | null>(() => {
        const told = apart();
        return told ? { apart: told, language: language() } : null;
    });
    const cache = new WeakMap<
        object,
        {
            readonly title: string;
            readonly countries: TitleCountries | null;
            readonly categoryName: string | null;
            readonly tile: GridChannelTile;
        }
    >();
    const tile = (
        item: GridChannelTileSource,
        title: string
    ): GridChannelTile => {
        const current = countries();
        const category = item.category_id;
        const categoryName =
            category == null
                ? null
                : (categoryNames()?.get(String(category)) ?? null);
        const cached = cache.get(item);
        if (
            cached?.title === title &&
            cached.countries === current &&
            cached.categoryName === categoryName
        ) {
            return cached.tile;
        }
        const made = gridChannelTile(item, title, current, categoryName);
        cache.set(item, {
            title,
            countries: current,
            categoryName,
            tile: made,
        });
        return made;
    };
    return {
        tile,
        tileLabel(item, title, programme, seen) {
            const shown = tile(item, title);
            return spoken(
                [shown.prefix, shown.number, shown.name, ultraHd(shown), seen],
                programme
            );
        },
        rowLabel(item, title, programme, seen) {
            const shown = tile(item, title);
            return spoken(
                [shown.number, shown.prefix, shown.name, ultraHd(shown), seen],
                programme
            );
        },
    };
}
