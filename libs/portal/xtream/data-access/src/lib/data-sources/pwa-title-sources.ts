import { Store } from '@ngrx/store';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { SettingsStore } from '@iptvnator/services';
import {
    filmCopyOf,
    filmSourceYear,
    matchFilmSource,
    wantedFilm,
    type VodSourceCandidateRow,
} from '@iptvnator/shared/interfaces';
import { firstValueFrom } from 'rxjs';
import type { PwaCatalogStore } from './pwa-catalog-cache';
import { frenchOnlyBox, keptTitleIndexes } from './pwa-kept-title-match';
import type { PwaTitleIndex, PwaTitleRow } from './pwa-title-match';
import type { PwaXtreamDataSource } from './pwa-xtream-data-source';
import type { FilmSourcesRequest } from './xtream-data-source.interface';

/**
 * « Sources » in the phone app (the mobile app, 4.34): the other copies of the
 * film open, in his other accounts and in its own, as the PC finds them in its
 * database (`title-sources.operations.ts`, `title-sources-own-copies.ts`),
 * by the same two rules. Here, in the lists the app keeps, already indexed for
 * the Home's titles: nothing is asked of a provider. A copy in a category he
 * hid, or left out by « Show French content only », is not offered.
 */

/** What the data source lends. */
type SourcesOwner = Pick<
    PwaXtreamDataSource,
    'contentCache' | 'getPlaylist' | 'injector'
>;

export async function findKeptFilmSources(
    owner: SourcesOwner,
    store: PwaCatalogStore,
    request: FilmSourcesRequest
): Promise<VodSourceCandidateRow[]> {
    const playlists = await firstValueFrom(
        owner.injector.get(Store).select(selectAllPlaylistsMeta)
    );
    const indexes = await keptTitleIndexes(
        store,
        playlists
            .filter((playlist) => !!playlist.serverUrl && !playlist.macAddress)
            .map(({ _id, title }) => ({ id: _id, name: title ?? '' })),
        ['movie'],
        frenchOnlyBox(owner.injector.get(SettingsStore)),
        owner
    );
    return withPosters(owner, request, keptFilmSources(request, indexes));
}

/** The rows that may bear one of these names, each once. */
function named(
    { exact, base }: PwaTitleIndex,
    names: readonly string[]
): Set<PwaTitleRow> {
    const rows = new Set<PwaTitleRow>();
    for (const name of names)
        for (const row of [
            ...(exact.get(name) ?? []),
            ...(base.get(name) ?? []),
        ])
            rows.add(row);
    return rows;
}

/** One row per stream: his other accounts first, then the open film's own. */
export function keptFilmSources(
    request: FilmSourcesRequest,
    indexes: readonly PwaTitleIndex[]
): VodSourceCandidateRow[] {
    const wanted = wantedFilm(request.title, request.year);
    if (!wanted.base) return [];
    const found = new Map<string, VodSourceCandidateRow>();
    const add = (
        index: PwaTitleIndex,
        row: PwaTitleRow,
        matchConfidence: VodSourceCandidateRow['matchConfidence'],
        year: number | null
    ) => {
        const key = `${index.playlistId}:${row.xtreamId}`;
        const category = index.categoryNames.get(row.categoryId);
        const names = category === undefined ? [] : [category];
        const known = found.get(key);
        found.set(
            key,
            known
                ? // One stream, in several categories.
                  {
                      ...known,
                      categoryNames: [
                          ...new Set([
                              ...(known.categoryNames ?? []),
                              ...names,
                          ]),
                      ],
                  }
                : {
                      playlistId: index.playlistId,
                      playlistName: index.playlistName,
                      categoryId: row.categoryId,
                      xtreamId: row.xtreamId,
                      title: row.title,
                      posterUrl: null,
                      matchConfidence,
                      year,
                      categoryNames: names,
                  }
        );
    };
    const isOwn = ({ playlistId }: PwaTitleIndex) =>
        playlistId === request.currentPlaylistId;
    for (const index of [
        ...indexes.filter((other) => !isOwn(other)),
        ...indexes.filter(isOwn),
    ]) {
        const own = isOwn(index);
        for (const row of named(index, [wanted.exact, wanted.base])) {
            // Its own account gives the copy he pinned; the others, below.
            if (own && row.xtreamId !== request.keepContentId) continue;
            const match = matchFilmSource(row.title, wanted);
            if (match) add(index, row, match.confidence, match.year);
        }
        if (own)
            for (const row of ownCopies(index, request, wanted.base))
                add(index, row, 'exact', filmSourceYear(row.title));
    }
    return [...found.values()];
}

/** Idea 118: only the picture's quality may tell them from the open film. */
function ownCopies(
    index: PwaTitleIndex,
    { title, currentContentId }: FilmSourcesRequest,
    base: string
): PwaTitleRow[] {
    if (!currentContentId) return [];
    const copyOf = (row: Pick<PwaTitleRow, 'title' | 'categoryId'>) =>
        filmCopyOf(row.title, index.categoryNames.get(row.categoryId));
    const keys = new Set<string>();
    for (const row of openFilm(index, currentContentId, base) ?? [
        // In none of the lists shown (a hidden category): by its sheet's name.
        { title, categoryId: NaN },
    ]) {
        const film = copyOf(row);
        if (film) keys.add(film.key);
    }
    // The name of a copy's key is the one its rows are indexed by.
    const names = [...keys].map((key) => key.split('|')[1]);
    return [...named(index, names)].filter(
        (row) =>
            row.xtreamId !== currentContentId &&
            keys.has(copyOf(row)?.key ?? '')
    );
}

/** The open film's rows: under the sheet's name mostly, else wherever. */
function openFilm(
    index: PwaTitleIndex,
    contentId: number,
    base: string
): PwaTitleRow[] | null {
    const isOpen = (row: PwaTitleRow) => row.xtreamId === contentId;
    const rows = [...named(index, [base])].filter(isOpen);
    if (rows.length > 0) return rows;
    for (const same of index.exact.values())
        for (const row of same) if (isOpen(row)) rows.push(row);
    return rows.length > 0 ? rows : null;
}

/** The index keeps no poster: the session's list has them, or the film's own. */
function withPosters(
    { contentCache }: SourcesOwner,
    { currentPlaylistId, currentContentId }: FilmSourcesRequest,
    sources: VodSourceCandidateRow[]
): VodSourceCandidateRow[] {
    if (sources.length === 0) return sources;
    const wanted = new Set(
        sources
            .filter((source) => source.playlistId === currentPlaylistId)
            .map((source) => source.xtreamId)
    );
    if (currentContentId) wanted.add(currentContentId);
    const posters = new Map<number, string>();
    for (const item of contentCache.get(`${currentPlaylistId}-movie-content`) ??
        []) {
        const { xtream_id: id, poster_url: poster } = item as {
            xtream_id?: number;
            poster_url?: string;
        };
        if (id !== undefined && poster && wanted.has(id))
            posters.set(id, poster);
    }
    const film = currentContentId ? posters.get(currentContentId) : undefined;
    return sources.map((source) => ({
        ...source,
        posterUrl:
            (source.playlistId === currentPlaylistId
                ? posters.get(source.xtreamId)
                : undefined) ??
            film ??
            null,
    }));
}
