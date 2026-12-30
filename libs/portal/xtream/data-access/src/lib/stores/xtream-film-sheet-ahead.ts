import { inject, Injectable } from '@angular/core';
import type { XtreamVodDetails } from '@iptvnator/shared/interfaces';
import { XTREAM_DATA_SOURCE } from '../data-sources/xtream-data-source.interface';
import { XtreamApiService } from '../services/xtream-api.service';
import { resolveXtreamVodPlaybackSource } from '../services/xtream-vod-playback-source';
import { xtreamDetailsAnswerKey } from './xtream-details-request-guard';
import { XtreamKeptSheets } from './xtream-kept-sheets';
import {
    sheetAheadCredentials,
    type SheetAheadCredentials,
    type SheetAheadSource,
} from './xtream-sheet-ahead-source';
import { vodInfoForEnrichment } from './xtream-tmdb-kept-merges';
import { XtreamStore } from './xtream.store';

export type VodHelpers = typeof import('./xtream-details-request');

/** A film's sheet as its opening would draw it, before it opens. */
@Injectable({ providedIn: 'root' })
export class XtreamFilmSheetAhead {
    private readonly store = inject(XtreamStore);
    private readonly api = inject(XtreamApiService);
    private readonly dataSource = inject(XTREAM_DATA_SOURCE);
    private readonly kept = inject(XtreamKeptSheets);

    /**
     * The film's detail is here, or will not come: asked in this same rest,
     * or kept. Its TMDB merge, up to 300 ms more, is not waited for
     * ({@link whole}). It waits as the asking does (`XtreamSheetPrefetch`):
     * its code, then the kept sheets read back.
     */
    async answered(playlistId: string, id: string): Promise<void> {
        await this.kept.loadVodHelpers();
        await this.kept.restored(xtreamDetailsAnswerKey('vod', playlistId, id));
        await new Promise<void>((asked) => setTimeout(asked));
        await this.kept
            .answerJustAhead('vod', playlistId, id)
            .catch(() => undefined);
    }

    /** What an opening of the film's sheet waits for (`XtreamKeptSheets.answers`). */
    async whole(playlistId: string, id: string): Promise<void> {
        await this.kept.answers.ready?.(
            xtreamDetailsAnswerKey('vod', playlistId, id)
        );
    }

    /**
     * 5-ACCUEIL-LIRE-UN-FILM-DE-LA-VITRINE-129MS-F4: the film its sheet would
     * draw, opened now, and so the one it would play: from what is kept alone,
     * nothing asked. Null: its detail is not here, or names nothing to play.
     */
    known(
        playlist: SheetAheadCredentials & { readonly id: string },
        id: string
    ): XtreamVodDetails | null {
        const helpers = this.kept.vodHelpers();
        const known = this.kept.answersAhead.peek(
            xtreamDetailsAnswerKey('vod', playlist.id, id)
        );
        if (!helpers || known === undefined) return null;
        const source = {
            playlistId: playlist.id,
            credentials: sheetAheadCredentials(playlist),
        };
        const answer = JSON.parse(known) as XtreamVodDetails;
        const { selection, sheet } = this.sheet(helpers, source, id, answer);
        const drawn = sheet.draw(selection) as unknown as XtreamVodDetails;
        return resolveXtreamVodPlaybackSource(drawn) ? drawn : null;
    }

    /** The selection an opening draws first, and its TMDB merge. */
    sheet(
        helpers: VodHelpers,
        source: Pick<SheetAheadSource, 'playlistId' | 'credentials'>,
        id: string,
        answer: XtreamVodDetails
    ) {
        const { playlistId } = source;
        // The same inputs, nothing asked (`isCurrent` false,
        // `xtream-details-request.ts:160`); the open catalog's only when it
        // is this playlist's (`:235-238`).
        const { selection } = helpers.resolveXtreamVodDetailsSelection({
            apiService: this.api,
            currentCategories: this.store.vodCategories(),
            currentCategoriesPlaylistId: this.store.vodCategoriesPlaylistId(),
            currentStreams: this.store.vodStreams(),
            currentStreamsPlaylistId: this.store.vodStreamsPlaylistId(),
            credentials: source.credentials,
            dataSource: this.dataSource,
            isCurrent: () => false,
            playlistId,
            routeCategoryId: 0,
            vodDetails: answer,
            vodId: id,
        });
        const sheet = this.kept.tmdbSheet.ahead(
            'vod',
            playlistId,
            id,
            vodInfoForEnrichment(selection)
        );
        return { selection, sheet };
    }
}
