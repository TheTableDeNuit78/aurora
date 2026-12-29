import { computed, effect, inject } from '@angular/core';
import type { PortalCatalogGridFavorites } from '@iptvnator/portal/shared/util';
import {
    type LiveLineRow,
    liveTwinKeyOf,
    XtreamLiveVersionsService,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import type { PlayerLiveVersion } from '@iptvnator/ui/playback';
import type { LiveVersionChoice } from './live-version-menu.component';

type GridRow = Record<string, unknown>;
const asLine = (row: object) => row as LiveLineRow;

/**
 * Direct's screen around its lines, one per channel (idea 44): what the tiles
 * and the player say of a channel's versions, and its star. The store makes
 * the lines (`liveLines`); this hands it the stars, which it cannot see.
 */
export function injectLiveChannelVersions(
    favorites: PortalCatalogGridFavorites,
    tiles: () => readonly GridRow[]
) {
    const store = inject(XtreamStore);
    const versions = inject(XtreamLiveVersionsService);

    effect(() => {
        versions.setStarred(new Set(Array.from(favorites.ids() ?? [], Number)));
    });

    return {
        /** « FHD » on a tile, null for a channel with a single version. */
        qualityOf: (item: object) => store.liveLines().qualityOf(asLine(item)),
        /**
         * The tiles' stars: a line has its sister's. Favorites keeps the
         * exact version starred.
         */
        starredIds: computed(() => {
            const ids = favorites.ids();
            if (!ids?.size) return ids;
            const lines = store.liveLines();
            const shown = new Set(ids);
            for (const tile of tiles()) {
                const { xtream_id } = lines.starredOf(asLine(tile));
                if (ids.has(String(xtream_id)))
                    shown.add(String(tile['xtream_id']));
            }
            return shown.size === ids.size ? ids : shown;
        }),
        /** A tile's star pressed: the version that has it gives it back. */
        toggleStar: (item: object) =>
            favorites.toggle(
                store.liveLines().starredOf(asLine(item)) as unknown as GridRow
            ),
        /**
         * The channels the header counts « avec le guide »: a line without
         * one shows its sister's.
         */
        guided: <T extends object>(rows: readonly T[]): readonly T[] => {
            const lines = store.liveLines();
            if (!lines.oneLine()) return rows;
            return rows.map(
                (row) => (lines.guideLenderOf(asLine(row)) as T | null) ?? row
            );
        },
        choose: (row: LiveLineRow) => versions.choose(row),
        /**
         * The version the player's « Version » picked on `line`. Its list has
         * one row per name, the account's first: under the name of what plays,
         * or of its line, it is that very row, not its copy.
         */
        choiceOf(
            line: LiveLineRow,
            playing: LiveLineRow,
            id: number
        ): LiveVersionChoice | null {
            const picked = store
                .liveLines()
                .optionsOf(line)
                .find(({ row }) => row.xtream_id === id)?.row;
            if (!picked) return null;
            const name = liveTwinKeyOf(picked);
            const known = [playing, line].find(
                (row) => liveTwinKeyOf(row) === name
            );
            return { line, row: known ?? picked };
        },
        /** The player's versions of `item`, the one playing marked. */
        playerVersions(
            item: LiveLineRow,
            playing: LiveLineRow
        ): readonly PlayerLiveVersion[] {
            const name = liveTwinKeyOf(playing);
            return store
                .liveLines()
                .optionsOf(item)
                .map((option) => ({
                    id: option.row.xtream_id,
                    quality: option.quality,
                    name: option.name,
                    selected: liveTwinKeyOf(option.row) === name,
                }));
        },
    };
}
