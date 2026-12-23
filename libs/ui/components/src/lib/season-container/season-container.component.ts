import {
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    OnInit,
    computed,
    inject,
    input,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatIcon } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { type SeasonEpisodeDownloadAdapter } from '@iptvnator/portal/shared/data-access';
import {
    createLogger,
    isPortalPlaybackInProgress,
    isPortalPlaybackWatched,
} from '@iptvnator/portal/shared/util';
import {
    PlaybackPositionData,
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import { DetailSectionHeaderComponent } from '../detail-ui/detail-section-header.component';
import { ExpandableTextComponent } from '../expandable-text/expandable-text.component';
import { MiniPlayerKeepClearDirective } from '../mini-player-keep-clear/mini-player-keep-clear.directive';
import {
    EPISODE_INFO_PLAY,
    EpisodeInfoDialogComponent,
    buildEpisodeInfoDialogData,
} from './episode-info-dialog.component';
import { EpisodeItemComponent } from './episode-item.component';
import { createEpisodeSearchState } from './episode-search.state';
import {
    type EpisodeMetaState,
    hasDistinctStills,
    resolveEpisodeMetaState,
    usableStillUrl,
} from './episode-meta-state.util';
import { EpisodeSkeletonComponent } from './episode-skeleton.component';
import { createCappedMetadataWait } from './metadata-wait.state';
import {
    type SeasonAutoSelectState,
    createSeasonAutoSelectState,
    findSeasonOfEpisode,
} from './season-auto-select.state';
import { repeatsSeriesDescription } from './season-description.util';
import { farEpisode } from './season-far-episode';
import { phoneUpright } from './phone-upright';
import { SeasonDownloadPresenter } from './season-download-presenter';
import { createSeasonFadeState } from './season-fade.state';
import {
    type SeasonCountLoadState,
    SeasonTabsComponent,
    usesSeasonMenu,
} from './season-tabs.component';
import { SeasonWatchPresenter } from './season-watch-presenter';
import {
    type SeasonContainerPlaybackToggleRequest,
    type SeasonContainerSeasonPlaybackToggleRequest,
    type SeasonContainerSeriesPlaybackToggleRequest,
    buildWatchedEpisodePosition,
} from './season-watch-toggle.util';
import { dialogSize } from '../dialog-shell/dialog-size';
import {
    type EpisodeViewMode,
    readSavedEpisodeViewMode,
    saveEpisodeViewMode,
} from './episode-view-mode';

@Component({
    selector: 'app-season-container',
    templateUrl: './season-container.component.html',
    styleUrls: ['./season-container.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [SeasonDownloadPresenter, SeasonWatchPresenter],
    imports: [
        DetailSectionHeaderComponent,
        EpisodeItemComponent,
        EpisodeSkeletonComponent,
        ExpandableTextComponent,
        MatButtonModule,
        MatButtonToggleModule,
        MatIcon,
        MatTooltipModule,
        MiniPlayerKeepClearDirective,
        SeasonTabsComponent,
        TranslateModule,
    ],
})
export class SeasonContainerComponent implements OnInit {
    readonly seasonTabs = viewChild(SeasonTabsComponent);
    private readonly dialog = inject(MatDialog);
    private readonly translate = inject(TranslateService);
    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
    private readonly logger = createLogger('SeasonContainer');
    /** Auto-select + `seasonSelected` emission; wired in the constructor. */
    private readonly autoSelect: SeasonAutoSelectState;
    readonly downloadPresenter = inject(SeasonDownloadPresenter);
    readonly watchPresenter = inject(SeasonWatchPresenter);

    readonly seasons = input.required<Record<string, XtreamSerieEpisode[]>>();
    readonly seriesId = input.required<number>();
    readonly playlistId = input.required<string>();
    readonly seriesTitle = input<string>('');
    /** The hero's description: a season synopsis repeating it is not shown again. */
    readonly seriesDescription = input<string | null | undefined>(null);
    /** True while the provider's season or episode list is on its way. */
    readonly isLoading = input<boolean>(false);
    /**
     * True while the selected season's episode metadata is still being
     * fetched after the provider list (TMDB enrichment): its rows stay
     * skeletons so they do not change height when the data lands.
     */
    readonly metadataLoading = input<boolean>(false);
    /**
     * The series poster: an episode "still" that repeats it counts as none,
     * and a list row without a still of its own shows it (4.4 point 12).
     */
    readonly seriesPosterUrl = input<string | null | undefined>(null);
    readonly playbackPositions = input<Map<number, PlaybackPositionData>>(
        new Map()
    );
    readonly downloadAdapter = input<SeasonEpisodeDownloadAdapter | null>(null);
    readonly downloadsEnabled = input(true);
    // 3R-LECTEURS-P18F-2-3: `openingEpisodeId` and `activeEpisodeId` (an
    // episode opening or playing in MPV/VLC) are gone: every episode plays in
    // the app, and no host has given them since the series pages lost their
    // external sessions (42ad49271, 87d46ff1b).
    /** Episode currently playing in the inline player. */
    readonly playingEpisodeId = input<number | null>(null);
    /**
     * 3R-EPISODE-ROND-DEMARRAGE-F4 (C507 B): the episode the host is starting
     * in the app's own player — from the click until its first picture (a
     * « Compte plein » question, a Stalker link to fetch, the stream to
     * load). Its row spins in place of ▶ and takes no second click, as a
     * channel does in Direct. Never MPV/VLC: those are gone.
     */
    readonly startingEpisodeId = input<number | null>(null);
    /** Per-season descriptions (TMDB/provider), keyed by season key. */
    readonly seasonDescriptions = input<Record<string, string> | null>(null);
    /**
     * Per-season poster URLs (TMDB season poster, provider season cover),
     * keyed by season key. Never rendered here: an episode "still" that is
     * only the season cover again counts as no still.
     */
    readonly seasonPosters = input<Record<string, string> | null>(null);
    /** True while a host is persisting a season-level watched toggle. */
    readonly seasonWatchBatchRunning = input(false);
    /**
     * True while some seasons' episode lists are not loaded yet (Stalker
     * lazy-VOD): blocks the series-wide "fully watched" verdict and hides the
     * count from the series action label.
     */
    readonly hasUnloadedSeasons = input(false);
    /** Per-season load state of those lazy seasons; their menu row shows no count. */
    readonly seasonLoadStates = input<Readonly<
        Record<string, SeasonCountLoadState>
    > | null>(null);
    /**
     * The seasons whose lists are not loaded yet (Stalker lazy-VOD), so the
     * auto-selection can tell them from seasons the portal answered empty.
     */
    readonly unloadedSeasonKeys = input<readonly string[]>([]);
    /** C228 d: the host sends an episode to the TV (« Sur la télé »). */
    readonly castAvailable = input(false);

    readonly episodeClicked = output<XtreamSerieEpisode>();
    /** "Play from beginning" in an episode's menu: start at 0, not the saved position. */
    readonly episodeRestartRequested = output<XtreamSerieEpisode>();
    /** « Sur la télé » in an episode's menu: it, then the next ones. */
    readonly episodeCastRequested = output<XtreamSerieEpisode>();
    readonly playbackToggleRequested =
        output<SeasonContainerPlaybackToggleRequest>();
    readonly seasonPlaybackToggleRequested =
        output<SeasonContainerSeasonPlaybackToggleRequest>();
    readonly seriesPlaybackToggleRequested =
        output<SeasonContainerSeriesPlaybackToggleRequest>();
    readonly seasonSelected = output<string>();
    /** Another season rested on or pressed, before the click (its tabs'). */
    readonly seasonPrefetch = output<string>();
    readonly viewMode = signal<EpisodeViewMode>('list');

    readonly sortedSeasonKeys = computed(() =>
        Object.keys(this.seasons()).sort((a, b) => Number(a) - Number(b))
    );
    /** Idea 23: the episode search above the seasons. */
    readonly episodeSearch = createEpisodeSearchState(this);

    readonly episodeCounts = computed(() => {
        const counts: Record<string, number> = {};
        for (const [key, episodes] of Object.entries(this.seasons())) {
            counts[key] = episodes?.length ?? 0;
        }
        return counts;
    });

    readonly watchedCounts = computed(() => {
        const counts: Record<string, number> = {};
        for (const [key, episodes] of Object.entries(this.seasons())) {
            counts[key] = (episodes ?? []).filter((episode) =>
                this.isEpisodeWatched(episode)
            ).length;
        }
        return counts;
    });

    /** Season key of the inline-playing episode, if it is in the loaded set. */
    readonly playingSeasonKey = computed(() => {
        const episodeId = this.playingEpisodeId();
        return episodeId === null
            ? null
            : findSeasonOfEpisode(this.seasons(), episodeId);
    });

    /**
     * Selected season. Auto-resolves when the season key set changes or when
     * playback positions first arrive (priority: inline-playing episode's
     * season → most recently updated in-progress episode's season → earliest
     * season with unwatched episodes → latest season, with unhydrated
     * lazy-VOD seasons pinning the fallback to the first season); user tab
     * clicks write to it and stick until the auto-select
     * key changes. Ongoing position saves do not reset the selection — only
     * the empty→loaded transition of the positions map does, and even that
     * is ignored once this session toggled watched state itself (the flip is
     * then an echo of the local action, not an initial load).
     */
    readonly selectedSeason = signal<string | undefined>(undefined);

    readonly seasonUnknown = computed(() =>
        this.selectedSeasonEpisodes().some((episode) => episode.seasonUnknown)
    );
    /**
     * The old series sheet's seasons say their size (« Season 1 6 »): while
     * they show as tabs, the header adds no episode count of its own.
     */
    readonly seasonTabsCarryCounts = computed(
        () =>
            this.hasSeasons() &&
            !this.seasonUnknown() &&
            !usesSeasonMenu(this.sortedSeasonKeys().length, this.phone())
    );
    readonly selectedSeasonEpisodes = computed(() => {
        const selected = this.selectedSeason();
        return selected ? (this.seasons()[selected] ?? []) : [];
    });

    /** 3.35: where the series goes on, far down the season shown; else null. */
    readonly farEpisode = computed(() =>
        farEpisode({
            episodes: this.selectedSeasonEpisodes(),
            seasons: this.seasons(),
            playbackPositions: this.playbackPositions(),
            playingEpisodeId: this.playingEpisodeId(),
        })
    );

    /** The season's episodes carry distinct stills (episode-meta-state.util.ts). */
    readonly distinctStills = computed(() =>
        hasDistinctStills(this.selectedSeasonEpisodes())
    );

    private readonly stillContext = computed(() => ({
        distinctStills: this.distinctStills(),
        posterUrls: [
            this.seriesPosterUrl(),
            this.seasonPosters()?.[this.selectedSeason() ?? ''],
        ],
    }));

    /**
     * Metadata only holds rows back when none has a plot or a still of its
     * own: a season without episodes is never enriched, so its host never
     * reports it settled and it must reach the empty state. The wait is
     * also capped in time.
     */
    private readonly metadataPending = createCappedMetadataWait(
        computed(
            () =>
                this.metadataLoading() &&
                this.selectedSeasonEpisodes().length > 0
        ),
        this.selectedSeason
    );

    /**
     * Skeleton or full rows (C140 a); see `resolveEpisodeMetaState`. While
     * the same capped lookup may still bring the season's synopsis (none
     * shows yet), even described rows wait: the synopsis renders above them
     * and would push them down once on screen (defect #26, 21 Nov 2026:
     * « Lost in Space », 93px, 413ms after its rows).
     */
    readonly metaState = computed<EpisodeMetaState>(() =>
        resolveEpisodeMetaState(
            this.selectedSeasonEpisodes(),
            {
                list: this.isLoading(),
                metadata: this.metadataPending(),
                synopsis:
                    this.metadataPending() && !this.selectedSeasonDescription(),
            },
            this.stillContext()
        )
    );

    /**
     * A phone held upright shows the list only, as its mock-up, whatever this
     * device kept: no toggle (C394 b, Hugo, 7 Dec 2026 at 21:07).
     */
    readonly phone = phoneUpright();

    /** Bare rows have no grid form: the view toggle hides and lists show. */
    readonly effectiveViewMode = computed<EpisodeViewMode>(() =>
        this.metaState() === 'bare' || this.phone() ? 'list' : this.viewMode()
    );

    /**
     * The highlighted "now playing / continue" episode of the season: the
     * one playing in the app, else the most recently watched episode that
     * is not finished.
     */
    readonly currentEpisodeId = computed<number | null>(() => {
        const playing = this.playingEpisodeId();
        if (playing !== null) {
            return playing;
        }
        let best: { id: number; updatedAt: string } | null = null;
        for (const episode of this.selectedSeasonEpisodes()) {
            const position = this.getEpisodePosition(episode);
            if (!isPortalPlaybackInProgress(position)) {
                continue;
            }
            const updatedAt = position?.updatedAt ?? '';
            if (!best || updatedAt > best.updatedAt) {
                best = { id: this.getEpisodeContentId(episode), updatedAt };
            }
        }
        return best?.id ?? null;
    });

    readonly selectedSeasonDescription = computed(() => {
        const selected = this.selectedSeason();
        if (!selected) {
            return null;
        }
        const description = this.seasonDescriptions()?.[selected] ?? null;
        return description &&
            !repeatsSeriesDescription(description, this.seriesDescription())
            ? description
            : null;
    });

    constructor() {
        this.downloadPresenter.connect({
            adapter: this.downloadAdapter,
            downloadsEnabled: this.downloadsEnabled,
            isLoading: this.isLoading,
            selectedEpisodes: this.selectedSeasonEpisodes,
            selectedSeason: this.selectedSeason,
            foundEpisodes: this.episodeSearch.matches,
        });

        this.watchPresenter.connect({
            seasons: this.seasons,
            selectedSeason: this.selectedSeason,
            selectedSeasonEpisodes: this.selectedSeasonEpisodes,
            seriesId: this.seriesId,
            playlistId: this.playlistId,
            hasUnloadedSeasons: this.hasUnloadedSeasons,
            batchRunning: this.seasonWatchBatchRunning,
            playingEpisodeId: this.playingEpisodeId,
            startingEpisodeId: this.startingEpisodeId,
            isEpisodeWatched: (episode) => this.isEpisodeWatched(episode),
            emitSeasonToggle: (request) => {
                this.autoSelect.markLocalWatchedMutation();
                this.seasonPlaybackToggleRequested.emit(request);
            },
            emitSeriesToggle: (request) => {
                this.autoSelect.markLocalWatchedMutation();
                this.seriesPlaybackToggleRequested.emit(request);
            },
        });

        // Auto-select rules and the effects driving them live in
        // season-auto-select.state.ts / season-auto-select.util.ts.
        this.autoSelect = createSeasonAutoSelectState({
            selectedSeason: this.selectedSeason,
            seasons: this.seasons,
            sortedSeasonKeys: this.sortedSeasonKeys,
            playingSeasonKey: this.playingSeasonKey,
            playbackPositions: this.playbackPositions,
            positionOf: (episode) => this.getEpisodePosition(episode),
            hasUnloadedSeasons: this.hasUnloadedSeasons,
            unloadedSeasonKeys: this.unloadedSeasonKeys,
            episodeCounts: this.episodeCounts,
            watchedCounts: this.watchedCounts,
            emitSeasonSelected: (seasonKey) =>
                this.seasonSelected.emit(seasonKey),
        });

        // 4.4 point 9: the list fades in when the series changes season.
        createSeasonFadeState(this);
    }

    ngOnInit() {
        this.viewMode.set(readSavedEpisodeViewMode());
    }

    setViewMode(mode: EpisodeViewMode) {
        this.viewMode.set(mode);
        saveEpisodeViewMode(mode);
    }

    hasSeasons(): boolean {
        return this.sortedSeasonKeys().length > 0;
    }

    showSeriesEmptyState(): boolean {
        return !this.hasSeasons();
    }

    showSeasonEmptyState(): boolean {
        const selected = this.selectedSeason();
        return (
            Boolean(selected) &&
            (this.seasons()[selected as string]?.length ?? 0) === 0
        );
    }

    selectSeason(seasonKey: string) {
        this.selectedSeason.set(seasonKey);
    }

    scrollToPlayingEpisode(): void {
        const playingSeason = this.playingSeasonKey();
        if (!playingSeason) {
            return;
        }
        this.selectedSeason.set(playingSeason);
        // Wait a tick so the episode list re-renders for the new season.
        setTimeout(() => {
            const target = this.episodeRow(this.playingEpisodeId());
            target?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        });
    }

    /** 3.35: at once — a glide over a hundred rows would only be a wait. */
    scrollToEpisode(episodeId: number): void {
        this.episodeRow(episodeId)?.scrollIntoView({ block: 'center' });
    }

    private episodeRow(episodeId: number | null): Element | null {
        return this.host.nativeElement.querySelector(
            `[data-episode-id="${episodeId}"]`
        );
    }

    selectEpisode(episode: XtreamSerieEpisode) {
        this.episodeClicked.emit(episode);
    }

    restartEpisode(episode: XtreamSerieEpisode) {
        this.episodeRestartRequested.emit(episode);
    }

    /** The menu item it was asked from leaves with its menu: `opener` takes the focus back. */
    openEpisodeInfo(opener: HTMLElement, episode: XtreamSerieEpisode) {
        this.dialog
            .open(EpisodeInfoDialogComponent, {
                ...dialogSize('md'),
                data: buildEpisodeInfoDialogData(
                    episode,
                    this.episodeSearch.seasonKeyOf(episode),
                    this.seriesTitle()
                ),
                autoFocus: false,
                restoreFocus: opener,
                // At once: the menu gives the focus back to « ⋯ » as it
                // closes, and Space there would open it under the dialog.
                delayFocusTrap: false,
            })
            .afterClosed()
            .subscribe((result) => {
                if (result === EPISODE_INFO_PLAY) {
                    this.selectEpisode(episode);
                }
            });
    }

    toggleWatched(episode: XtreamSerieEpisode) {
        if (!this.playlistId()) {
            this.logger.warn('Cannot toggle watched: no playlist ID');
            return;
        }
        this.autoSelect.markLocalWatchedMutation();

        const contentXtreamId = this.getEpisodeContentId(episode);
        const currentPosition = this.getEpisodePosition(episode);

        if (isPortalPlaybackWatched(currentPosition)) {
            this.playbackToggleRequested.emit({
                contentXtreamId,
                nextPosition: null,
            });
            return;
        }

        this.playbackToggleRequested.emit({
            contentXtreamId,
            nextPosition: buildWatchedEpisodePosition({
                episode,
                seriesId: this.seriesId(),
                playlistId: this.playlistId(),
                fallbackSeasonKey: this.episodeSearch.seasonKeyOf(episode),
            }),
        });
    }

    hasUsableStill(episode: XtreamSerieEpisode): boolean {
        return usableStillUrl(episode, this.stillContext()) !== null;
    }

    isEpisodeWatched(episode: XtreamSerieEpisode): boolean {
        return isPortalPlaybackWatched(this.getEpisodePosition(episode));
    }

    isEpisodePlayingInline(episode: XtreamSerieEpisode): boolean {
        return this.playingEpisodeId() === this.getEpisodeContentId(episode);
    }

    isEpisodeStarting(episode: XtreamSerieEpisode): boolean {
        return this.startingEpisodeId() === this.getEpisodeContentId(episode);
    }

    getEpisodeContentId(episode: XtreamSerieEpisode): number {
        return Number(episode.id);
    }

    getEpisodePosition(
        episode: XtreamSerieEpisode
    ): PlaybackPositionData | undefined {
        return this.playbackPositions().get(this.getEpisodeContentId(episode));
    }
}
