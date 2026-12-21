import {
    DestroyRef,
    effect,
    inject,
    signal,
    untracked,
    type Signal,
} from '@angular/core';
import {
    PORTAL_PLAYBACK_POSITIONS,
    getPortalPlaybackProgressPercent,
    isPortalPlaybackInProgress,
    isPortalPlaybackWatched,
} from '@iptvnator/portal/shared/util';
import type { DownloadItem } from '@iptvnator/services';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import type { DownloadLibraryEntity } from '../download-library.viewmodel';

/**
 * « Où vous en êtes » (C66 2 B, Hugo, 18 Nov 2026 at 12:55): how far the same
 * film or episode was watched in streaming — same source, same number, and
 * the same series for an episode —, else « pas encore vu ». A TV archive has
 * no position (they are kept for films and episodes only): its cell stays
 * empty, as does every cell while its source's positions are unread or could
 * not be read — never « pas encore vu » on a guess.
 */
export type LibraryProgress =
    | { readonly state: 'unseen' }
    | { readonly state: 'watched' }
    | {
          readonly state: 'started';
          /** 1 to 89, the bar's width. */
          readonly percent: number;
          /** What is left, rounded to the minute; null without a duration. */
          readonly minutesLeft: number | null;
      }
    | {
          /**
           * Where a series is, never how many of its episodes were watched
           * (C90 A, Hugo, 20 Nov 2026 at 04:11: « Même dire j'ai regardé
           * combien de films, etc. J'en veux plus »): the episode last
           * watched without being finished, else the first not watched yet.
           * Every file watched is `watched`; none watched nor started,
           * `unseen`.
           */
          readonly state: 'series';
          readonly mark: 'started' | 'next';
          readonly episode: number;
          /** Only when the series' files span more than one season. */
          readonly season: number | null;
      };

/** One source's positions, by the identity a download shares with them. */
export type LibraryPositionIndex = ReadonlyMap<string, PlaybackPositionData>;

function vodKey(id: number): string {
    return `vod:${id}`;
}

function episodeKey(seriesId: number, id: number): string {
    return `episode:${seriesId}:${id}`;
}

export function indexLibraryPositions(
    rows: readonly PlaybackPositionData[]
): LibraryPositionIndex {
    const index = new Map<string, PlaybackPositionData>();
    for (const row of rows) {
        if (row.contentType === 'vod') {
            index.set(vodKey(row.contentXtreamId), row);
        } else if (
            row.contentType === 'episode' &&
            row.seriesXtreamId !== undefined &&
            row.seriesXtreamId !== null
        ) {
            index.set(episodeKey(row.seriesXtreamId, row.contentXtreamId), row);
        }
    }
    return index;
}

/**
 * The position of this very download in its source's index: undefined when
 * the source is unread, null when nothing matches. An episode without its
 * series cannot be matched for sure: undefined, the cell stays empty.
 */
function positionOf(
    item: DownloadItem,
    sources: ReadonlyMap<string, LibraryPositionIndex>
): PlaybackPositionData | null | undefined {
    const index = sources.get(item.playlistId);
    if (!index) return undefined;
    if (item.contentType === 'vod') {
        return index.get(vodKey(item.xtreamId)) ?? null;
    }
    if (item.contentType === 'episode' && item.seriesXtreamId != null) {
        return (
            index.get(episodeKey(item.seriesXtreamId, item.xtreamId)) ?? null
        );
    }
    return undefined;
}

function itemProgress(position: PlaybackPositionData | null): LibraryProgress {
    if (isPortalPlaybackWatched(position)) return { state: 'watched' };
    if (position && isPortalPlaybackInProgress(position)) {
        const duration = position.durationSeconds ?? 0;
        const left =
            duration > 0
                ? Math.max(
                      1,
                      Math.round((duration - position.positionSeconds) / 60)
                  )
                : null;
        return {
            state: 'started',
            percent: Math.max(1, getPortalPlaybackProgressPercent(position)),
            minutesLeft: left,
        };
    }
    return { state: 'unseen' };
}

function updatedAtOf(position: PlaybackPositionData): number {
    const time = position.updatedAt ? Date.parse(position.updatedAt) : NaN;
    return Number.isFinite(time) ? time : 0;
}

export function libraryProgressOf(
    entity: DownloadLibraryEntity,
    sources: ReadonlyMap<string, LibraryPositionIndex>
): LibraryProgress | null {
    if (entity.kind === 'catchup') return null;
    if (entity.kind !== 'series') {
        const position = positionOf(entity.item, sources);
        return position === undefined ? null : itemProgress(position);
    }
    const notWatched: DownloadItem[] = [];
    let started: { item: DownloadItem; at: number } | null = null;
    for (const member of entity.members) {
        const position = positionOf(member, sources);
        if (position === undefined) return null;
        if (isPortalPlaybackWatched(position)) continue;
        notWatched.push(member);
        if (position && isPortalPlaybackInProgress(position)) {
            const at = updatedAtOf(position);
            if (!started || at > started.at) started = { item: member, at };
        }
    }
    if (notWatched.length === 0) return { state: 'watched' };
    if (!started && notWatched.length === entity.members.length) {
        return { state: 'unseen' };
    }
    const at = started?.item ?? firstInOrder(notWatched);
    const seasons = new Set(entity.members.map((m) => m.seasonNumber));
    return {
        state: 'series',
        mark: started ? 'started' : 'next',
        episode: at.episodeNumber ?? 0,
        season: seasons.size > 1 ? (at.seasonNumber ?? null) : null,
    };
}

/** The first of these files in season, then episode, order. */
function firstInOrder(items: readonly DownloadItem[]): DownloadItem {
    return items.reduce((first, item) => {
        const bySeason = (item.seasonNumber ?? 0) - (first.seasonNumber ?? 0);
        if (bySeason !== 0) return bySeason < 0 ? item : first;
        return (item.episodeNumber ?? 0) < (first.episodeNumber ?? 0)
            ? item
            : first;
    });
}

/**
 * Reads the positions of each source the library shows, once per source and
 * per visit of the page (the page is rebuilt when one comes back to it). A
 * source whose read fails stays out of the map: its cells stay empty.
 */
export function injectLibraryPositions(
    entities: Signal<readonly DownloadLibraryEntity[]>
): Signal<ReadonlyMap<string, LibraryPositionIndex>> {
    const store = inject(PORTAL_PLAYBACK_POSITIONS, { optional: true });
    const loaded = signal<ReadonlyMap<string, LibraryPositionIndex>>(new Map());
    const asked = new Set<string>();
    let destroyed = false;
    inject(DestroyRef).onDestroy(() => (destroyed = true));

    effect(() => {
        const ids = new Set<string>();
        for (const entity of entities()) {
            if (entity.kind === 'series') {
                for (const member of entity.members) ids.add(member.playlistId);
            } else if (entity.kind !== 'catchup') {
                ids.add(entity.item.playlistId);
            }
        }
        untracked(() => {
            if (!store) return;
            for (const id of ids) {
                if (asked.has(id)) continue;
                asked.add(id);
                store
                    .getAllPlaybackPositions(id)
                    .then((rows) => {
                        if (destroyed) return;
                        loaded.update((previous) =>
                            new Map(previous).set(
                                id,
                                indexLibraryPositions(rows)
                            )
                        );
                    })
                    .catch(() => undefined);
            }
        });
    });
    return loaded.asReadonly();
}
