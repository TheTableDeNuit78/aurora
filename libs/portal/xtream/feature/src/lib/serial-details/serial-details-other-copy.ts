import { DestroyRef, inject, Injector } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
import {
    applyApiMetadata,
    providerVodMetadataOf,
    VodMultiSourceController,
    VodSourceDiscoveryService,
    VodSourceResolverService,
    type SeriesCopy,
} from '@iptvnator/portal/shared/data-access';
import type { XtreamPlaylistData } from '@iptvnator/portal/xtream/data-access';
import { NetworkStatusService, SettingsStore } from '@iptvnator/services';
import {
    extractYear,
    releaseTagYear,
    type ResolvedPortalPlayback,
    type VodSourceCandidate,
    type XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import { sheetEpisodes } from '@iptvnator/shared/interfaces/replaced-titles';
import type { StartWanted } from '../account-full/account-full-check.service';
import { SheetCategoryNamesService } from '../sheet-category-names.service';
import { tellSourceSwitch } from '../source-switch-told';
import { currentSourceRow } from '../vod-details/vod-multi-source-current-row';
import type { VodMultiSourceSwitchNotice } from '../vod-details/vod-multi-source-notice';
import {
    runFailover,
    switchToSource,
    type SwitchOutcome,
} from '../vod-details/vod-multi-source-session';
import type { XtreamSerieDetailsView } from './serial-details-playback.service';

/** The same episode in another copy of its series. */
export interface EpisodeOfCopy {
    /** That copy, among the sources. */
    readonly sourceId: string;
    /** The account it is read from. */
    readonly playlist: XtreamPlaylistData;
    readonly seriesId: number;
    readonly episode: XtreamSerieEpisode;
    readonly streamUrl: string;
}

/** What the series' page lends: what it shows, and its own start. */
interface OtherCopyPage {
    readonly playlist: () => XtreamPlaylistData | null | undefined;
    readonly series: () => XtreamSerieDetailsView | null;
    /** This visit of the page: another series is another one. */
    readonly visit: () => unknown;
    /** Starts the episode from this copy, or from the open series: null. */
    readonly start: (
        episode: XtreamSerieEpisode,
        copy: EpisodeOfCopy | null,
        at: number,
        wanted: StartWanted
    ) => Promise<void> | void;
}

/** The copies of the series this visit of the page shows. */
interface CopiesOfVisit {
    readonly visit: unknown;
    /** The open series itself: a source like the others once one took over. */
    readonly own: VodSourceCandidate;
    asked: Promise<VodSourceCandidate[]> | null;
    others: readonly VodSourceCandidate[];
    /** What their accounts said of them: the next episode asks nothing. */
    readonly sheets: Map<string, SeriesCopy>;
    /** The ones asked and still on their way. */
    readonly asking: Map<string, Promise<SeriesCopy | null>>;
    /** The copy that took over and played: the next episodes come from it. */
    kept: VodSourceCandidate | null;
}

interface PlayingEpisode {
    readonly playback: ResolvedPortalPlayback;
    readonly episode: XtreamSerieEpisode;
    readonly copy: EpisodeOfCopy | null;
}

/**
 * A start still without a picture after this long looks for the other copies
 * (this device's own lists: no provider is asked), so that the player knows
 * whether one would follow. A start that goes well never pays for it.
 */
export const LOOK_FOR_COPIES_AFTER_MS = 2_000;

/**
 * « Changer de source tout seul » for a series (Hugo, 31 Dec 2026 at 19:12):
 * an episode that does not play, or falls, goes on in the closest other copy
 * of its series, at the same second — the films' own rules
 * (`VodMultiSourceController`, `runFailover`). The page stays on the series he
 * opened: its place, its episodes seen and its history are written there.
 */
export class SerialDetailsOtherCopy {
    /** Its services come at the first failure: a page that plays pays none. */
    private readonly injector = inject(Injector);
    private readonly settings = inject(SettingsStore);
    /** One per episode he starts: each copy is tried once for it. */
    private controller = new VodMultiSourceController();
    private copies: CopiesOfVisit | null = null;
    private playing: PlayingEpisode | null = null;
    /** Bumped by whatever makes a search or a switch under way too old. */
    private turn = 0;
    /** The turn whose switch starts an episode now: not a start of his. */
    private switching: number | null = null;
    /** Where the episode was when it failed, until something plays. */
    private failedAt: number | null = null;
    private lookTimer: ReturnType<typeof setTimeout> | null = null;

    constructor(private readonly page: OtherCopyPage) {
        inject(DestroyRef).onDestroy(() => this.closed());
    }

    /** Asked by a player that receives nothing: it waits less for a copy. */
    readonly follows = (): boolean =>
        this.isOn() && this.controller.pickFailoverTarget() !== null;

    /**
     * The episode is cut and about to start again. Should it not, the copy
     * that follows starts sooner: its page is asked now, never its stream,
     * which would take the account's place.
     */
    readonly askNextAhead = async (): Promise<void> => {
        const { playing, turn } = this;
        if (!playing || !this.mayChange(playing.playback)) return;
        await this.look();
        if (turn !== this.turn || !this.copies) return;
        const next = this.controller.pickFailoverTarget();
        if (next) await this.sheetOf(next, this.copies);
    };

    /** He starts an episode: what was going on stops. */
    leave(): void {
        this.turn += 1;
        this.failedAt = null;
        this.stopLooking();
    }

    /** The player closes, or the page: « Annuler » opens none again. */
    closed(): void {
        this.leave();
        this.playing = null;
    }

    /** This episode in the copy that took over, if one did and has it. */
    kept(episode: XtreamSerieEpisode): EpisodeOfCopy | null {
        const { copies } = this;
        if (!copies?.kept || !this.isOn() || copies.visit !== this.page.visit())
            return null;
        const sheet = copies.sheets.get(copies.kept.id);
        return sheet ? this.episodeIn(copies.kept, sheet, episode) : null;
    }

    /** The player takes this episode, from this copy or the open series. */
    plays(
        playback: ResolvedPortalPlayback,
        episode: XtreamSerieEpisode,
        copy: EpisodeOfCopy | null
    ): void {
        this.stopLooking();
        this.failedAt = null;
        this.playing = { playback, episode, copy };
        // His own start tries every copy again; a switch, the ones left.
        if (this.switching !== this.turn)
            this.controller = new VodMultiSourceController();
        if (playback.localFile || !this.isOn()) return;
        const copies = this.copiesShown();
        if (!copies) return;
        this.controller.setSources([copies.own, ...copies.others]);
        this.controller.markPlaying(copy?.sourceId ?? copies.own.id);
        this.controller.setResumeSeconds(playback.startTime ?? 0);
        this.lookTimer = setTimeout(
            () => void this.look(),
            LOOK_FOR_COPIES_AFTER_MS
        );
    }

    /** Its first picture: the copy it comes from keeps the next episodes. */
    pictureCame(playback: ResolvedPortalPlayback): void {
        const { copies, playing } = this;
        if (playing?.playback !== playback) return;
        this.stopLooking();
        if (copies && !playback.localFile)
            copies.kept = playing.copy
                ? this.controller.findSource(playing.copy.sourceId)
                : null;
    }

    /** Where the episode is, once the player has gone to its place. */
    reached(seconds: number): void {
        // « Réessayer » plays it again meanwhile: nothing has to follow.
        if (this.failedAt !== null && Math.abs(seconds - this.failedAt) >= 1)
            this.leave();
        this.controller.setResumeSeconds(seconds);
    }

    /** It did not start, or fell: the closest copy left goes on. */
    async failed(playback: ResolvedPortalPlayback | null): Promise<void> {
        const { playing } = this;
        if (
            !playback ||
            playing?.playback !== playback ||
            !this.mayChange(playback)
        )
            return;
        this.leave();
        const { turn, controller } = this;
        const isCurrent = () => turn === this.turn;
        this.failedAt = controller.getResumeSeconds();
        await this.look();
        if (!isCurrent()) return;

        const from = controller.findSource(controller.activeSourceId() ?? '');
        let notice: VodMultiSourceSwitchNotice | null = null;
        const switched = await runFailover(controller, (target) =>
            this.switchTo(
                target,
                playing.episode,
                // « Compte plein » never opens for a copy nobody asked for.
                { still: isCurrent, unasked: true },
                (said) => {
                    notice = said;
                }
            )
        );
        if (!switched || !notice || !from) return;
        const now = this.playing;
        tellSourceSwitch(
            this.injector.get(MatSnackBar),
            this.injector.get(TranslateService),
            notice,
            () => {
                if (this.playing === now) this.goBack(from, playing.episode);
            }
        );
    }

    /** « Annuler »: the source before, which keeps the next episodes. */
    private goBack(
        source: VodSourceCandidate,
        episode: XtreamSerieEpisode
    ): void {
        this.leave();
        const { turn } = this;
        if (this.copies) this.copies.kept = null;
        void this.switchTo(source, episode, {
            still: () => turn === this.turn,
        });
    }

    private switchTo(
        target: VodSourceCandidate,
        episode: XtreamSerieEpisode,
        wanted: StartWanted,
        setNotice: (notice: VodMultiSourceSwitchNotice) => void = () =>
            undefined
    ): Promise<SwitchOutcome> {
        const { controller } = this;
        return switchToSource<EpisodeOfCopy | null>(target, {
            controller,
            isCurrent: wanted.still,
            setNotice,
            resolve: (source) => this.fileOf(source, episode),
            startPlayback: async (copy) => {
                const before = this.playing;
                this.switching = this.turn;
                try {
                    await this.page.start(
                        episode,
                        copy,
                        Math.floor(controller.getResumeSeconds()),
                        wanted
                    );
                } finally {
                    this.switching = null;
                }
                // « Compte plein » refused: nothing started.
                return this.playing !== before;
            },
            setPreviousSource: () => undefined,
            publish: () => undefined,
        });
    }

    /** The episode's file in this source; null: it has none to play. */
    private async fileOf(
        source: VodSourceCandidate,
        episode: XtreamSerieEpisode
    ): Promise<{
        playback: EpisodeOfCopy | null;
        candidate: VodSourceCandidate;
    } | null> {
        const { copies } = this;
        if (!copies) return null;
        if (source.id === copies.own.id)
            return { playback: null, candidate: source };
        const sheet = await this.sheetOf(source, copies);
        if (!sheet || !sameSeries(this.page.series()?.info, sheet.info))
            return null;
        const copy = this.episodeIn(source, sheet, episode);
        return (
            copy && {
                playback: copy,
                candidate: applyApiMetadata(
                    source,
                    providerVodMetadataOf({
                        info: copy.episode.info,
                        movie_data: copy.episode,
                    })
                ),
            }
        );
    }

    /** Its page, asked once; an account that said nothing is asked again. */
    private async sheetOf(
        source: VodSourceCandidate,
        { sheets, asking, own }: CopiesOfVisit
    ): Promise<SeriesCopy | null> {
        const known = sheets.get(source.id);
        // The open series is on the page already.
        if (known || source.id === own.id) return known ?? null;
        const asked =
            asking.get(source.id) ??
            this.injector.get(VodSourceResolverService).series(source);
        asking.set(source.id, asked);
        const sheet = await asked;
        asking.delete(source.id);
        if (sheet) sheets.set(source.id, sheet);
        return sheet;
    }

    /** By its season and number, never by guess: two under one number, none. */
    private episodeIn(
        source: VodSourceCandidate,
        sheet: SeriesCopy,
        episode: XtreamSerieEpisode
    ): EpisodeOfCopy | null {
        const season = Number(episode.season);
        const number = Number(episode.episode_num);
        const here = sheetEpisodes(this.page.series()?.episodes).byNumber;
        if (here.get(`${season}:${number}`) !== Number(episode.id)) return null;
        const file = sheet.episodeAt(season, number);
        return (
            file && {
                ...file,
                sourceId: source.id,
                playlist: sheet.playlist,
                seriesId: source.contentId,
            }
        );
    }

    private copiesShown(): CopiesOfVisit | null {
        const playlist = this.page.playlist();
        const series = this.page.series();
        if (!playlist || !series) return null;
        const visit = this.page.visit();
        if (this.copies?.visit === visit) return this.copies;
        const title = series.info?.name ?? '';
        this.copies = {
            visit,
            own: currentSourceRow({
                playlistId: playlist.id,
                playlistName: playlist.name,
                contentId: Number(series.series_id),
                title,
                year:
                    extractYear(series.info?.releaseDate) ??
                    releaseTagYear(title),
                // It may say its language, when its title does not.
                categoryName: this.injector
                    .get(SheetCategoryNamesService)
                    .name('series', series.info?.category_id),
            }),
            asked: null,
            others: [],
            sheets: new Map(),
            asking: new Map(),
            kept: null,
        };
        return this.copies;
    }

    /** Once per visit, in this device's own lists. */
    private async look(): Promise<void> {
        const copies = this.copiesShown();
        if (!copies) return;
        const { own } = copies;
        copies.asked ??= this.injector
            .get(VodSourceDiscoveryService)
            .discover({
                kind: 'series',
                title: own.rawTitle,
                year: own.year,
                currentPlaylistId: own.playlistId,
                currentContentId: own.contentId,
            })
            .then(({ sources }) => sources.filter(({ id }) => id !== own.id));
        copies.others = await copies.asked;
        if (this.copies === copies)
            this.controller.setSources([own, ...copies.others]);
    }

    private mayChange(playback: ResolvedPortalPlayback): boolean {
        return (
            !playback.localFile &&
            this.isOn() &&
            // No Internet: no copy would do better, none is spent on it.
            this.injector.get(NetworkStatusService).check()
        );
    }

    private isOn(): boolean {
        return this.settings.autoFailover?.() === true;
    }

    private stopLooking(): void {
        if (this.lookTimer !== null) clearTimeout(this.lookTimer);
        this.lookTimer = null;
    }
}

/**
 * Two series can share a name (« Scrubs » of 2001 and of 2026): their sheets
 * tell, by TMDB's number, else by their first year. Silent, the name stands.
 */
export function sameSeries(
    open: Partial<XtreamSerieDetailsView['info']> | null | undefined,
    copy: Partial<XtreamSerieDetailsView['info']> | null | undefined
): boolean {
    const number = (info: typeof open) =>
        Number(info?.tmdb ?? info?.tmdb_id) || null;
    const [here, there] = [number(open), number(copy)];
    if (here && there) return here === there;
    const [from, to] = [
        extractYear(open?.releaseDate),
        extractYear(copy?.releaseDate),
    ];
    return !from || !to || Math.abs(from - to) <= 1;
}
