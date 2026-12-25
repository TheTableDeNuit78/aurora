import { computed, inject, signal, type Signal } from '@angular/core';
import {
    getPortalPlaybackProgressPercent,
    isPortalPlaybackInProgress,
    pcLibraryPosition,
    pcLibraryTitles,
    type PcLibraryTitle,
} from '@iptvnator/portal/shared/util';
import {
    PcLibraryPhone,
    PcLibraryService,
    PcLibraryTmdbService,
    type PcLibraryTmdbTitle,
} from '@iptvnator/services/pc-library';
import type { PcLibraryFile } from '@iptvnator/shared/interfaces';
import { keepReadFromPc } from './dashboard-pc-reads';
import type { DashboardRailCard } from './dashboard-rail.component';
import { RAIL_ITEM_LIMIT } from './dashboard-rail.utils';

/** The whole list; a title's sheet is right under it. */
export const PC_LIBRARY_LINK = ['/workspace', 'downloads', 'files'];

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
    const { key, kind, tmdbId, year } = title;
    return {
        id: `pc-library:${key}`,
        title: title.title,
        imageUrl:
            title.posterUrl ??
            poster({ kind, key, title: title.title, year, tmdbId }) ??
            undefined,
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

/**
 * The phone's row « Mes fichiers » (Hugo, 25 Dec 2026 at 16:49): the films and
 * series of its PC's disks, watched without the account's place. It goes when
 * the PC stops answering (16:08: « seulement quand il detecte que le pc est
 * allume »). None on the PC, whose Downloads have their tab.
 */
export function injectPcLibraryCards(): Signal<DashboardRailCard[]> {
    const library = inject(PcLibraryService);
    const phone = inject(PcLibraryPhone);
    if (!phone.bridge()) return signal([]);
    const tmdb = inject(PcLibraryTmdbService);
    // What it said last holds the row until this page has asked it.
    const there = signal(true);
    keepReadFromPc({
        read: async () => {
            const answered = await library.load();
            there.set(answered);
            return answered;
        },
        onChecked: phone.onChecked,
    });
    // The whole disk is sorted once a list, not at each poster that comes.
    const titles = computed(() =>
        there() ? lastMovedTitles(library.contents()?.files ?? []) : []
    );
    return computed(() =>
        titles().map((title) =>
            pcLibraryCard(title, (asked) => tmdb.poster(asked))
        )
    );
}
