import { inject, Injectable, Injector } from '@angular/core';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import {
    phoneApp,
    unambiguousCategoryLanguage,
    type VodSourceCandidate,
    type VodSourceCandidateRow,
    type VodSourceMatchKind,
} from '@iptvnator/shared/interfaces';
import { createLogger } from '@iptvnator/portal/shared/util';
import { parseTitleMetadata } from './vod-source-metadata.util';

/**
 * Finds the same movie in the user's other playlists.
 *
 * On the PC by its database, in the phone app by the lists it keeps (4.34),
 * nowhere else; deliberately lazy: it runs when a detail page opens, not as a
 * background index. Discovery returns rows the `content` table can prove
 * — title, ids, poster — and NOTHING about container, codec or audio, because
 * those columns do not exist. Everything a row shows at this stage is either a
 * hard id or a guess parsed off the title and marked as one.
 */

export interface VodSourceDiscoveryRequest {
    title: string;
    year?: number | null;
    /** The playlist being viewed; never offered back as an alternative. */
    currentPlaylistId: string;
    /**
     * One stream id inside it to keep anyway — a pin can point at another copy
     * of the film in the playlist the user is currently on, and excluding it
     * would silently ignore an explicit preference.
     */
    keepContentId?: number | null;
    /**
     * The film open in it: the copies « N'afficher que le français » hides
     * beside it there are offered too (C614 A).
     */
    currentContentId?: number | null;
}

export interface VodSourceDiscoveryResult {
    sources: VodSourceCandidate[];
    /**
     * How the set was matched. v1 matches on normalized title + year — a TMDB
     * id is not stored in the `content` table, so it cannot drive the SQL.
     */
    matchKind: VodSourceMatchKind;
}

@Injectable({ providedIn: 'root' })
export class VodSourceDiscoveryService {
    private readonly logger = createLogger('VodSourceDiscovery');
    /** Lazily, as `VodSourceResolverService` does and for its reason. */
    private readonly injector = inject(Injector);

    get isAvailable(): boolean {
        return this.hasDatabase || phoneApp() !== null;
    }

    private get hasDatabase(): boolean {
        return (
            typeof window !== 'undefined' &&
            typeof window.electron?.dbFindTitleSources === 'function'
        );
    }

    async discover(
        request: VodSourceDiscoveryRequest
    ): Promise<VodSourceDiscoveryResult> {
        const empty: VodSourceDiscoveryResult = {
            sources: [],
            matchKind: 'title-year',
        };

        if (!this.isAvailable || !request.title?.trim()) {
            return empty;
        }

        try {
            const rows = this.hasDatabase
                ? await window.electron.dbFindTitleSources({
                      title: request.title,
                      year: request.year ?? null,
                      excludePlaylistId: request.currentPlaylistId,
                      keepContentId: request.keepContentId ?? null,
                      currentContentId: request.currentContentId ?? null,
                  })
                : await this.injector
                      .get(XTREAM_DATA_SOURCE, null, { optional: true })
                      ?.findFilmSources?.(request);

            return {
                sources: (rows ?? []).map(toCandidate),
                matchKind: 'title-year',
            };
        } catch (error) {
            this.logger.warn('VOD source discovery failed:', error);
            return empty;
        }
    }
}

function toCandidate(row: VodSourceCandidateRow): VodSourceCandidate {
    // Everything inferable at this point comes from the title string, so it is
    // all `provenance: 'parsed'`. Facts arrive later, from `get_vod_info`.
    const parsed = parseTitleMetadata(row.title);

    return {
        id: `${row.playlistId}:xtream:${row.xtreamId}`,
        playlistId: row.playlistId,
        playlistName: row.playlistName,
        portalType: 'xtream',
        contentId: row.xtreamId,
        rawTitle: row.title,
        matchConfidence: row.matchConfidence,
        year: row.year,
        posterUrl: row.posterUrl,
        quality: parsed.quality,
        codec: parsed.codec,
        audio: parsed.audio,
        // A guess like everything else here: the language the stream's
        // categories agree on, standing in when the title has no prefix.
        categoryLanguage: unambiguousCategoryLanguage(row.categoryNames),
    };
}
