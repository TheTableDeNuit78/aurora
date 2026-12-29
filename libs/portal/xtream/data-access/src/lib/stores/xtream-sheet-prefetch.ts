import { inject, Injectable } from '@angular/core';
import {
    PHONE_CALM,
    TmdbAiringService,
    TmdbEnrichmentService,
} from '@iptvnator/services';
import { createLogger } from '@iptvnator/portal/shared/util/logger';
import {
    getXtreamVodInfo,
    type TmdbEnrichedCastMember,
    type XtreamSerieDetails,
    type XtreamVodDetails,
} from '@iptvnator/shared/interfaces';
import { pickCreators } from '@iptvnator/shared/tmdb';
import { XTREAM_DATA_SOURCE } from '../data-sources/xtream-data-source.interface';
import { XtreamApiService } from '../services/xtream-api.service';
import { QUIET_DETAIL_REQUEST as QUIET } from './xtream-detail-ask';
import { stripXtreamSerieInfoPlaceholders } from './xtream-detail-metadata';
import { XtreamCategoryRowsAhead } from './xtream-category-rows-ahead';
import { xtreamDetailsAnswerKey } from './xtream-details-request-guard';
import {
    XTREAM_SHEET_AHEAD_FRESH_MS,
    XtreamKeptSheets,
} from './xtream-kept-sheets';
import { XtreamPositionsAhead } from './xtream-positions-ahead';
import { createSheetAheadStores } from './xtream-sheet-ahead-stores';
import { createSheetPrefetchQueue } from './xtream-sheet-prefetch-queue';
import { vodInfoForEnrichment } from './xtream-tmdb-kept-merges';
import { XtreamStore } from './xtream.store';

type Kind = 'vod' | 'series';
type Item = { [key: string]: unknown };
type VodHelpers = typeof import('./xtream-details-request');

/** How many seasons TMDB was found without one session keeps (C145 d2). */
export const SEASONS_MISSING_KEPT = 200;

/** How many sheets TMDB found nothing for ahead are kept (H26 4-2). */
export const SHEETS_FOUND_NOTHING_KEPT = 200;

/** The account a sheet asked ahead is asked with. */
export interface SheetAheadCredentials {
    readonly serverUrl: string;
    readonly username: string;
    readonly password: string;
    readonly userAgent?: string;
}

/**
 * Where a sheet is asked ahead (C145 d2): its playlist, its account, and
 * whether what comes back still belongs — for an Xtream workspace's cards,
 * while that playlist stays open; for a card of the home page, the global
 * collections or the global search (its own playlist, named by the card),
 * always: the sheet is kept under its playlist, whichever is open.
 */
export interface SheetAheadSource {
    readonly playlistId: string;
    readonly credentials: SheetAheadCredentials;
    readonly isCurrent: () => boolean;
}

/** A playlist's account as its opening asks with it. */
export function sheetAheadCredentials(playlist: {
    readonly serverUrl: string;
    readonly username: string;
    readonly password: string;
    readonly userAgent?: string | null;
}): SheetAheadCredentials {
    return {
        serverUrl: playlist.serverUrl,
        username: playlist.username,
        password: playlist.password,
        userAgent: playlist.userAgent?.trim() || undefined,
    };
}

/** What TMDB is still to be asked for a sheet; null: nothing. */
type TmdbPass = (() => Promise<void>) | null;

/**
 * C145 d2 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
 * ect » — « au survol (0,15 s), le détail ET TMDB, pris sur le disque s'ils y
 * sont, sinon demandés, 2 à la fois au plus, et tout de suite à l'appui du
 * bouton »): a film's or a series' sheet asked before its card is clicked —
 * the provider's answer, then its TMDB merge (a series' opening season too),
 * kept apart until it opens. An opening meanwhile waits for it instead of
 * asking again (`XtreamKeptSheets.askingAhead`).
 */
@Injectable({ providedIn: 'root' })
export class XtreamSheetPrefetch {
    private readonly store = inject(XtreamStore);
    /** Asked with `QUIET`: nobody opened the sheet, no toast if it fails. */
    private readonly api = inject(XtreamApiService);
    private readonly dataSource = inject(XTREAM_DATA_SOURCE);
    private readonly tmdb = inject(TmdbEnrichmentService);
    private readonly airing = inject(TmdbAiringService);
    private readonly kept = inject(XtreamKeptSheets);
    private readonly positionsAhead = inject(XtreamPositionsAhead);
    private readonly categoriesAhead = inject(XtreamCategoryRowsAhead);
    private readonly phoneCalm = inject(PHONE_CALM);
    private readonly logger = createLogger('XtreamSheetPrefetch');
    private readonly queue = createSheetPrefetchQueue();
    private readonly withStore = createSheetAheadStores(
        (playlistId, seriesId) =>
            this.store.seriesRowsAhead(playlistId, seriesId)
    );
    /**
     * `<sheet>|<season>`: a season TMDB answered without, asked once ahead
     * — not again at every hover (its opening still asks it, as before).
     */
    private readonly seasonsMissing = new Set<string>();
    /**
     * H26 4-2 (Hugo, 26 Nov 2026 at 23:48, « Avengers Endgame Encore »): a
     * sheet whose TMDB pass ahead merged nothing — TMDB has not got it, or did
     * not answer —, and when. Nothing kept to draw, its press right after the
     * hover planned the pass again, and its opening waited for that pass (a
     * cached miss read back, 33 to 103 ms) behind the list's head: grey
     * lines, then the sheet, its title gliding. Not asked again ahead for
     * `XTREAM_SHEET_AHEAD_FRESH_MS`, as its provider answer; past it, asked
     * again — a failure then may not be one now. Its opening still asks TMDB
     * itself, as before.
     */
    private readonly foundNothing = new Map<string, number>();

    /**
     * H26 4-7 (27 Nov 2026): the film sheet's own code — the step that draws
     * the provider's answer —, loaded at idle by the account's space
     * (`xtream-feature.routes.ts`): a first click fetches no script, even
     * without a hover before it (`aurora-sheet-code-warm.e2e.ts`). Asks the
     * provider nothing. With it, the code of the position read a hover makes
     * since H26 4-R9, where the source ships it apart: that read, started by
     * the hover just before a first click, fetched it between the click and
     * the address in the web build (R3-web-avant, 30 Nov 2026). Reads no
     * position.
     */
    warmSheetCode(): Promise<unknown> {
        return Promise.all([
            this.kept.loadVodHelpers(),
            this.dataSource.warmPlaybackPositions?.(),
        ]);
    }

    /**
     * See `PortalSheetPrefetch.prefetch`: a card of the Xtream workspace
     * open now; never throws, shows nothing.
     */
    prefetch(
        target: {
            readonly kind: Kind;
            readonly id: string | number;
            readonly categoryId?: string | number;
            readonly playlistId?: string;
        },
        urgent: boolean
    ): void {
        const playlist = this.store.currentPlaylist();
        const playlistId = playlist?.id;
        if (
            !playlist ||
            !playlistId ||
            (target.playlistId !== undefined &&
                target.playlistId !== playlistId)
        )
            return;
        this.prefetchFrom(
            {
                playlistId,
                credentials: sheetAheadCredentials(playlist),
                isCurrent: () =>
                    this.store.currentPlaylist()?.id === playlistId,
            },
            target,
            urgent
        );
    }

    /**
     * A card's sheet asked ahead from `source` — the open workspace's
     * playlist, or the one a card of the home page names (C145 d2).
     */
    prefetchFrom(
        source: SheetAheadSource,
        target: { readonly kind: Kind; readonly id: string | number },
        urgent: boolean
    ): void {
        if (target.kind !== 'vod' && target.kind !== 'series') return;
        // The sheet's category line (`XtreamCategoryRowsAhead`): a local read,
        // outside the queue — a sheet whole already still wants it.
        this.categoriesAhead.readAhead(source.playlistId, target.kind);
        const id = String(target.id);
        // The phone hot or short of battery (the mobile app, 3.22): only what
        // is read on the spot. Pressed or not: a finger that scrolls presses
        // a card too. The sheet asks for itself as it opens.
        if (this.phoneCalm()) {
            if (target.kind === 'vod')
                this.readPositionAhead(source.playlistId, id);
            return;
        }
        const key = xtreamDetailsAnswerKey(target.kind, source.playlistId, id);
        const run =
            target.kind === 'vod'
                ? () => this.film(key, source, id)
                : () => this.series(key, source, id);
        this.queue.push(
            key,
            () =>
                run().catch((error) =>
                    this.logger.debug('Sheet not asked ahead', error)
                ),
            urgent
        );
    }

    /**
     * The sheet's provider answer: the one kept, opened or asked ahead, else
     * asked now; then, when `merge` plans one, its TMDB pass. An opening
     * meanwhile waits for them (`askingAhead`) — only while something is
     * asked: a sheet whole already is drawn at once, as before.
     */
    private async ask<T>(
        key: string,
        source: SheetAheadSource,
        request: () => Promise<T>,
        merge: (answer: T) => TmdbPass | Promise<TmdbPass>
    ): Promise<void> {
        await this.kept.restored(key);
        const { isCurrent } = source;
        if (!isCurrent()) return;
        const plan = (answer: T | null) =>
            answer !== null && this.tmdb.isEnabled() && isCurrent()
                ? merge(answer)
                : null;
        const known = this.kept.answersAhead.peek(key);
        if (known !== undefined) {
            const pass = await plan(JSON.parse(known) as T);
            if (!pass) return;
            const whole = pass();
            this.kept.askingAhead(key, Promise.resolve(), whole);
            return whole;
        }
        const answered = request().then((answer) => {
            if (!isCurrent()) return null;
            const text = JSON.stringify(answer);
            // An opening meanwhile kept its own: never over it.
            if (
                text !== undefined &&
                this.kept.answersAhead.peek(key) === undefined
            )
                this.kept.keepAnswerAhead(key, text);
            return answer;
        });
        const whole = answered.then(plan).then((pass) => pass?.());
        this.kept.askingAhead(key, answered, whole);
        await whole;
    }

    private async film(
        key: string,
        source: SheetAheadSource,
        id: string
    ): Promise<void> {
        this.readPositionAhead(source.playlistId, id);
        // A kept film answer implies the film sheet's code (xtream-kept-sheets.ts).
        const helpers = await this.kept.loadVodHelpers();
        await this.ask<XtreamVodDetails>(
            key,
            source,
            () => this.api.getVodInfo(source.credentials, id, QUIET),
            (answer) => this.filmPass(key, helpers, source, id, answer)
        );
    }

    /**
     * H26 4-R9: the film's stored position, read at every hover — even when
     * its sheet is whole already —, for the sheet's first frame
     * (`XtreamPositionsAhead`). The row read before stays meanwhile: an older
     * row only sizes the bar, where none moves the column. One local read,
     * nothing asked of the provider; a failure keeps nothing.
     */
    private readPositionAhead(playlistId: string, id: string): void {
        const vodId = Number(id);
        if (!Number.isInteger(vodId)) return;
        Promise.resolve()
            .then(() =>
                this.dataSource.getPlaybackPosition(playlistId, vodId, 'vod')
            )
            .then(
                (row) =>
                    this.positionsAhead.keep(playlistId, vodId, row ?? null),
                (error) => this.logger.debug('Position not read ahead', error)
            );
    }

    /**
     * The film's TMDB pass, or null when its sheet is merged already or TMDB
     * found nothing for it a moment ago (H26 4-2).
     */
    private filmPass(
        key: string,
        helpers: VodHelpers,
        source: SheetAheadSource,
        id: string,
        answer: XtreamVodDetails
    ): (() => Promise<void>) | null {
        if (this.foundNothingLately(key)) return null;
        const { playlistId } = source;
        // The selection an opening draws first: the same inputs, nothing asked
        // (`isCurrent` false, `xtream-details-request.ts:160`); the open
        // catalog's only when it is this playlist's (`:235-238`).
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
        const drawn = sheet.draw(selection);
        if (drawn !== selection) {
            this.askSaga(source, drawn);
            return null;
        }
        return async () => {
            const { enrichVodSelectionWithTmdb } =
                await import('./xtream-tmdb-enrichment');
            await this.withStore(source, selection, (store) =>
                enrichVodSelectionWithTmdb(
                    store,
                    this.tmdb,
                    id,
                    source.isCurrent,
                    sheet.memory
                )
            );
            const merged = sheet.draw(selection);
            if (merged === selection) this.keepNothing(key, source);
            else this.askSaga(source, merged);
        };
    }

    /**
     * 5-FICHES-SAGA-AVANT-LE-CLIC-F4: a merged film's saga, asked before its
     * sheet opens instead of once it is drawn. The opening never waits for it.
     */
    private askSaga(source: SheetAheadSource, drawn: unknown): void {
        if (!source.isCurrent()) return;
        this.tmdb.askSagaAhead(
            getXtreamVodInfo(drawn as XtreamVodDetails)?.tmdb_collection
        );
    }

    private async series(
        key: string,
        source: SheetAheadSource,
        id: string
    ): Promise<void> {
        // Idea 9's line: once the show is merged, beside its season; a sheet
        // with nothing left to merge asks it after.
        let lineAsked = false;
        const askLine = () => {
            lineAsked = true;
            this.askAiring(key, source, id);
        };
        const rows = this.positionsAhead.readSeries(this.store, source, id);
        await this.ask<XtreamSerieDetails>(
            key,
            source,
            () => this.api.getSeriesInfo(source.credentials, id, QUIET),
            (answer) => this.seriesPass(key, source, id, answer, rows, askLine)
        );
        if (!lineAsked) this.askAiring(key, source, id);
    }

    /** The sheet an opening draws: `showSeriesDetails` of the store. */
    private seriesSheet(
        playlistId: string,
        id: string,
        answer: XtreamSerieDetails
    ) {
        const info = stripXtreamSerieInfoPlaceholders(answer?.info);
        const item: Item = { ...answer, info, series_id: id };
        const sheet = this.kept.tmdbSheet.ahead(
            'series',
            playlistId,
            id,
            info && !Array.isArray(info) ? info : null
        );
        return { item, sheet };
    }

    /**
     * Idea 9's line asked with its sheet (C145 d2), for the TMDB id that sheet
     * draws — the one its opening asks (`serial-details.component.html:66`):
     * the line is there with the head instead of a frame after it. A sheet
     * whole already asks it too; the client answers from its memory.
     */
    private askAiring(key: string, source: SheetAheadSource, id: string): void {
        const known = this.kept.answersAhead.peek(key);
        if (
            known === undefined ||
            !this.tmdb.isEnabled() ||
            !source.isCurrent()
        )
            return;
        const { item, sheet } = this.seriesSheet(
            source.playlistId,
            id,
            JSON.parse(known) as XtreamSerieDetails
        );
        const info = sheet.drawSeries(item).item['info'] as
            | {
                  tmdb_id?: unknown;
                  tmdb_directors?: TmdbEnrichedCastMember[];
              }
            | null
            | undefined;
        const tmdbId = info?.tmdb_id;
        if (typeof tmdbId !== 'number') return;
        void this.airing
            .getAiring(tmdbId)
            .catch((error) =>
                this.logger.debug('Next episode not asked ahead', error)
            );
        // « Du même créateur » (5-FICHES-SAGA-AVANT-LE-CLIC-F4): its people,
        // the ones `SerialDetailsCreatorService` reads once the sheet opens.
        for (const creator of pickCreators(info?.tmdb_directors))
            this.tmdb.askPersonAhead(creator.id);
    }

    /**
     * The series' TMDB pass — the show, then the season its sheet opens
     * on — or null when both are kept already, that season is one TMDB has
     * not got, or the show one TMDB found nothing for a moment ago (H26 4-2).
     */
    private async seriesPass(
        key: string,
        source: SheetAheadSource,
        id: string,
        answer: XtreamSerieDetails,
        rows: ReturnType<XtreamPositionsAhead['readSeries']>,
        askLine: () => void
    ): Promise<TmdbPass> {
        // Both local, and once the provider answered: it never waits for them.
        const [helpers, positions] = await Promise.all([
            import('./xtream-tmdb-enrichment'),
            rows,
        ]);
        const { item, sheet } = this.seriesSheet(source.playlistId, id, answer);
        const drawn = sheet.drawSeries(item);
        if (drawn.seasons === null && this.foundNothingLately(key)) return null;
        // The season container's own choice (5-FICHES-SAISON-OUVERTE-AVANT-F4).
        const first = helpers.openingSeasonKey(answer?.episodes, positions);
        const missing = `${key}|${first}`;
        if (
            drawn.seasons &&
            (!first ||
                drawn.seasons.includes(first) ||
                this.seasonsMissing.has(missing))
        )
            return null;
        return async () => {
            await this.withStore(source, item, async (store) => {
                const { isCurrent } = source;
                await helpers.enrichSerialSelectionWithTmdb(
                    store,
                    this.tmdb,
                    id,
                    isCurrent,
                    sheet.memory
                );
                if (isCurrent()) askLine();
                if (sheet.drawSeries(item).seasons === null)
                    this.keepNothing(key, source);
                if (!first) return;
                await helpers.enrichSerialSeasonWithTmdb(
                    store,
                    this.tmdb,
                    first,
                    isCurrent,
                    sheet.memory
                );
                // The show merged, its season not: TMDB has not got it.
                if (
                    isCurrent() &&
                    sheet.drawSeries(item).seasons?.includes(first) === false
                )
                    this.keepMissing(missing);
            });
        };
    }

    /** A pass ahead merged nothing: kept, unless it was cut short. */
    private keepNothing(key: string, source: SheetAheadSource): void {
        if (!source.isCurrent() || !this.tmdb.isEnabled()) return;
        const at = this.foundNothing;
        at.delete(key);
        at.set(key, Date.now());
        if (at.size <= SHEETS_FOUND_NOTHING_KEPT) return;
        const oldest = at.keys().next().value;
        if (oldest !== undefined) at.delete(oldest);
    }

    private foundNothingLately(key: string): boolean {
        const at = this.foundNothing.get(key);
        if (at === undefined) return false;
        if (Date.now() - at < XTREAM_SHEET_AHEAD_FRESH_MS) return true;
        this.foundNothing.delete(key);
        return false;
    }

    private keepMissing(missing: string): void {
        this.seasonsMissing.delete(missing);
        this.seasonsMissing.add(missing);
        if (this.seasonsMissing.size <= SEASONS_MISSING_KEPT) return;
        const oldest = this.seasonsMissing.values().next().value;
        if (oldest !== undefined) this.seasonsMissing.delete(oldest);
    }
}
