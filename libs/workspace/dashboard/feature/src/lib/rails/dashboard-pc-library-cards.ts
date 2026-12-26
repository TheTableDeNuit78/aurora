import { computed, type Injector, signal, type Signal } from '@angular/core';
import {
    getPortalPlaybackProgressPercent,
    isPortalPlaybackInProgress,
    pcLibraryPosition,
    pcLibraryTitles,
    type PcLibraryTitle,
} from '@iptvnator/portal/shared/util';
import {
    PcLibraryService,
    PcLibraryTmdbService,
    pcLibraryTmdbTitle,
    type PcLibraryTmdbTitle,
} from '@iptvnator/services/pc-library';
import type { PcLibraryFile } from '@iptvnator/shared/interfaces';
import { PC_LIBRARY_LINK } from './dashboard-pc-film-cards';
import type { DashboardRailCard } from './dashboard-rail.component';
import { RAIL_ITEM_LIMIT } from './dashboard-rail.utils';

/** A film he is in the middle of, or any episode of a series he follows. */
const startedAt = ({ kind, place }: PcLibraryFile): number =>
    place &&
    (kind === 'episode' || isPortalPlaybackInProgress(pcLibraryPosition(place)))
        ? place.at
        : 0;

/** When it came on the disk, or was last watched. */
function lastMoved(title: PcLibraryTitle): number {
    const moved = (last: number, file: PcLibraryFile) =>
        Math.max(last, file.modifiedAt, startedAt(file));
    return title.kind === 'film'
        ? moved(0, title.file)
        : title.seasons.reduce(
              (last, { episodes }) => episodes.reduce(moved, last),
              0
          );
}

/** A film or a series each: the last one watched or added first. */
function lastMovedTitles(files: readonly PcLibraryFile[]): PcLibraryTitle[] {
    const { films, series } = pcLibraryTitles(files);
    return [...films, ...series]
        .map((title) => ({ at: lastMoved(title), title }))
        .sort((a, b) => b.at - a.at)
        .slice(0, RAIL_ITEM_LIMIT)
        .map(({ title }) => title);
}

/** `poster` is asked only without a picture beside the film's file. */
function pcLibraryCard(
    title: PcLibraryTitle,
    poster: (title: PcLibraryTmdbTitle) => string | null
): DashboardRailCard {
    const { key, kind } = title;
    return {
        id: `pc-library:${key}`,
        title: title.title,
        imageUrl:
            title.posterUrl ?? poster(pcLibraryTmdbTitle(title)) ?? undefined,
        icon: kind === 'film' ? 'movie' : 'tv',
        contentType: kind === 'film' ? 'movie' : 'series',
        link: [...PC_LIBRARY_LINK, key],
        watchProgress:
            title.kind === 'film' && startedAt(title.file)
                ? getPortalPlaybackProgressPercent(
                      pcLibraryPosition(title.file.place)
                  )
                : null,
    };
}

export interface PcLibraryRow {
    readonly cards: Signal<DashboardRailCard[]>;
    /** Asks the PC again; false when it did not answer. Never throws. */
    readonly read: () => Promise<boolean>;
}

/** Of `injectPcLibraryCards`, which fetches this file on the phone alone. */
export function pcLibraryRow(injector: Injector): PcLibraryRow {
    const library = injector.get(PcLibraryService);
    const tmdb = injector.get(PcLibraryTmdbService);
    // What it said last holds the row until this page has asked it.
    const there = signal(true);
    // The whole disk is sorted once a list, not at each poster that comes.
    const titles = computed(() =>
        there() ? lastMovedTitles(library.contents()?.files ?? []) : []
    );
    return {
        cards: computed(() =>
            titles().map((title) =>
                pcLibraryCard(title, (asked) => tmdb.poster(asked))
            )
        ),
        read: async () => {
            const answered = await library.load();
            there.set(answered);
            return answered;
        },
    };
}
