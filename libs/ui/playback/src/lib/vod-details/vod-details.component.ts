import {
    Component,
    computed,
    inject,
    input,
    output,
    ChangeDetectionStrategy,
} from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    AgeRatingChipComponent,
    CastCrewRowComponent,
    DetailActionButtonComponent,
    DetailActionsTemplateDirective,
    DetailCreditsComponent,
    DetailCreditsTemplateDirective,
    DetailIconButtonComponent,
    DetailMetaTemplateDirective,
    DetailTagsTemplateDirective,
    DetailTitleSuffixTemplateDirective,
    MetaChipComponent,
    PortalDetailShellComponent,
    SheetPrefetchDirective,
    SimilarRailComponent,
    DETAIL_SIMILAR_SOURCE,
    mergeSimilarRailItems,
    type TrailerDialogData,
    TrailerDialogService,
    VOD_DISK_ACTION,
    VodDiskActionsService,
    VodMoreMenuComponent,
    scrollToCastCrewRow,
    type SimilarRailItem,
} from '@iptvnator/ui/components';
import { Router } from '@angular/router';
import {
    ResolvedPortalPlayback,
    TmdbEnrichedCastMember,
    VodDetailsItem,
    getVodNumericId,
    normalizeVodDetails,
    youtubeEmbedUrl,
} from '@iptvnator/shared/interfaces';
import {
    CrossPortalSimilarItem,
    CrossPortalSimilarService,
    DownloadsService,
    SettingsStore,
    injectTranslationTick,
} from '@iptvnator/services';
import { VOD_DETAILS_MENU_ACTION } from './vod-details-presentation';
import { createVodDetailsHeroState } from './vod-details-hero.state';
import {
    buildVodActorRoute,
    findSimilarByRailKey,
} from './vod-details-navigation.util';
import { PortalInlinePlayerComponent } from '../portal-inline-player/portal-inline-player.component';
import { createVodLocalDownloadState } from './vod-download-state.util';
import { createVodFavoritePulse } from './vod-favorite-pulse';
import { createVodSimilarInPortals } from './vod-similar-in-portals.state';
import { vodTmdbMatch } from './vod-tmdb-match.util';
import type { HearPlayerTime } from '../playback-history/player-time-update';

/**
 * Unified VOD details component for both Xtream and Stalker portals.
 *
 * Uses discriminated union (VodDetailsItem) for type-safe handling.
 * All actions are emitted as outputs - parent components handle
 * store-specific operations (play, favorites, downloads).
 *
 * @example
 * ```html
 * <app-vod-details
 *   [item]="vodItem"
 *   [isFavorite]="isFavorite()"
 *   [playbackPosition]="position()"
 *   (playClicked)="onPlay($event)"
 *   (resumeClicked)="onResume($event)"
 *   (favoriteToggled)="onToggleFavorite($event)"
 * />
 * ```
 */
@Component({
    selector: 'app-vod-details',
    templateUrl: './vod-details.component.html',
    styleUrls: ['../styles/detail-view.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [VodDiskActionsService],
    imports: [
        AgeRatingChipComponent,
        CastCrewRowComponent,
        DetailActionButtonComponent,
        DetailActionsTemplateDirective,
        DetailCreditsComponent,
        DetailCreditsTemplateDirective,
        DetailIconButtonComponent,
        DetailMetaTemplateDirective,
        DetailTagsTemplateDirective,
        DetailTitleSuffixTemplateDirective,
        MetaChipComponent,
        PortalDetailShellComponent,
        SheetPrefetchDirective,
        SimilarRailComponent,
        VodMoreMenuComponent,
        PortalInlinePlayerComponent,
        TranslatePipe,
    ],
})
export class VodDetailsComponent {
    // ============ Inputs ============

    /** VOD item with discriminated union type */
    readonly item = input.required<VodDetailsItem>();
    readonly playbackSessionKey = input.required<string>();

    /** Whether this item is in favorites (managed by parent) */
    readonly isFavorite = input<boolean>(false);

    /** Playback position in seconds for resume feature (managed by parent) */
    readonly playbackPosition = input<number | null>(null);
    /** Duration the saved position was recorded against, for "N min left". */
    readonly playbackDurationSeconds = input<number | null>(null);
    /** Playlist name shown in the "Movie · source" eyebrow. */
    readonly sourceLabel = input<string | null>(null);

    /** Inline playback payload for embedded players (managed by parent) */
    readonly inlinePlayback = input<ResolvedPortalPlayback | null>(null);

    /** Provider detail handoff hides local/download presentation only. */
    readonly providerOnly = input(false);

    /** The host's verdict on the position row (≥90% or marked by hand). */
    readonly isWatched = input(false);

    /** A watched write is in flight; the toggle waits for it. */
    readonly watchedToggleBusy = input(false);

    /** The host has the stored row in hand (`playbackPosition` is not a placeholder). */
    readonly watchedToggleReady = input(true);

    /**
     * A Play/Resume is still resolving with the portal: nothing plays yet,
     * but the player about to start would overwrite a row written now.
     */
    readonly playbackStartPending = input(false);

    // ============ Outputs ============

    /** Emitted when play button is clicked */
    readonly playClicked = output<VodDetailsItem>();

    /** Emitted when resume button is clicked (includes position) */
    readonly resumeClicked = output<{
        item: VodDetailsItem;
        positionSeconds: number;
    }>();

    /** Emitted when favorite toggle is clicked */
    readonly favoriteToggled = output<{
        item: VodDetailsItem;
        isFavorite: boolean;
    }>();

    /** Emitted when the manual watched toggle is clicked (desired state) */
    readonly watchedToggled = output<{
        item: VodDetailsItem;
        watched: boolean;
    }>();

    /** Emitted when back button is clicked */
    readonly backClicked = output<void>();

    /** Emitted when download is requested (parent handles URL construction) */
    readonly downloadRequested = output<VodDetailsItem>();

    /** The host's: each second of the film played here. */
    readonly hearInlineTime = input<HearPlayerTime | null>(null);

    /** Emitted when the inline player should be closed */
    readonly inlinePlaybackClosed = output<void>();

    /** Emitted when the stream url is copied */
    readonly streamUrlCopied = output<void>();

    /** "Reset progress": the host clears the saved position. */
    readonly resetProgressRequested = output<VodDetailsItem>();

    // ============ Services ============

    private readonly downloadsService = inject(DownloadsService);

    private readonly crossPortalSimilar = inject(CrossPortalSimilarService);
    private readonly router = inject(Router);
    private readonly settingsStore = inject(SettingsStore);
    private readonly translate = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();
    private readonly trailerDialog = inject(TrailerDialogService);

    // ============ Computed State ============

    /** Whether running in Electron (downloads available) */
    readonly isElectron = computed(() => this.downloadsService.isAvailable());

    /** Normalized metadata for display */
    readonly normalizedMeta = computed(() => normalizeVodDetails(this.item()));
    readonly tmdbMatch = computed(() =>
        vodTmdbMatch(this.item(), this.normalizedMeta().title)
    );

    readonly trailerEmbedUrl = computed(() =>
        youtubeEmbedUrl(this.normalizedMeta().youtubeTrailer)
    );
    /** Provider + playlist + id: the hero keys its one-time layout decision on it. */
    readonly contentKey = computed(
        () =>
            `${this.item().type}:${this.item().playlistId}:${getVodNumericId(this.item())}`
    );
    /** Settings → Playback → Play trailers in details background. */
    readonly trailerBackdropUrl = computed(() =>
        this.settingsStore.detailTrailerBackdrop?.() === true
            ? this.trailerEmbedUrl()
            : null
    );

    /**
     * TMDB recommendations found in the user's OTHER portals (batched DB
     * match, Electron only). Loaded async — the section appears when
     * resolved; staleness-guarded against item changes in flight.
     * Deduplicated on read: one card per catalog row.
     */
    readonly similarInPortals = createVodSimilarInPortals(
        this.normalizedMeta,
        this.crossPortalSimilar
    );

    openSimilarInPortals(item: CrossPortalSimilarItem): void {
        void this.router.navigate(this.crossPortalSimilar.buildLink(item));
    }

    /**
     * Whether there's a playback position to resume from. A watched movie
     * shows Play, not "Resume 1:32:00" from its final seconds.
     */
    readonly hasPlaybackPosition = computed(
        () => (this.playbackPosition() ?? 0) > 0 && !this.isWatched()
    );

    private readonly localDownload = createVodLocalDownloadState({
        downloadsService: this.downloadsService,
        item: this.item,
        providerOnly: this.providerOnly,
    });
    readonly isDownloaded = this.localDownload.isDownloaded;
    readonly isDownloading = this.localDownload.isDownloading;
    readonly isPausedDownload = this.localDownload.isPausedDownload;

    /** A file on the disk makes « Lire » play it. */
    readonly isOfflinePrimary = this.isDownloaded;

    // ============ Hero presentation ============

    readonly hero = createVodDetailsHeroState({
        meta: this.normalizedMeta,
        sourceLabel: this.sourceLabel,
        playbackPosition: this.playbackPosition,
        playbackDurationSeconds: this.playbackDurationSeconds,
        hasPlaybackPosition: this.hasPlaybackPosition,
        isWatched: this.isWatched,
        playbackStartPending: this.playbackStartPending,
        isOfflinePrimary: this.isOfflinePrimary,
        similarInPortals: this.similarInPortals,
        translate: this.translate,
        language: this.languageTick,
    });

    /** « Retélécharger » and « Supprimer du disque » (S2-15, C118 F4, F5). */
    private readonly disk = inject(VodDiskActionsService);
    /** The hero's rows, then the disk's while the file is on the disk. */
    readonly menuSections = computed(() => [
        ...this.hero.menuSections(),
        this.disk.section(),
    ]);

    constructor() {
        this.disk.bind({
            target: computed(() => {
                const item = this.item();
                const vodId = getVodNumericId(item);
                return !this.providerOnly() && Number.isSafeInteger(vodId)
                    ? { vodId, playlistId: item.playlistId }
                    : null;
            }),
            title: computed(() => this.normalizedMeta().title ?? ''),
        });
    }

    runMenuAction(actionId: string): void {
        switch (actionId) {
            case VOD_DISK_ACTION.Redownload:
            case VOD_DISK_ACTION.Remove:
                void this.disk.run(actionId);
                return;
            case VOD_DETAILS_MENU_ACTION.StartOver:
                this.onPlay();
                return;
            case VOD_DETAILS_MENU_ACTION.ResetProgress:
                this.resetProgressRequested.emit(this.item());
                return;
        }
    }

    /**
     * The pointer rests on the trailer's button (5-BANDE-ANNONCE-DES-LE-SURVOL-F3).
     * Pressed at once, nothing is prepared: the modal's own player starts by itself.
     */
    prepareTrailer(): void {
        const trailer = this.trailer();
        if (trailer) this.trailerDialog.prepare(trailer);
    }

    openTrailer(): void {
        const trailer = this.trailer();
        if (trailer) this.trailerDialog.open(trailer);
    }

    private trailer(): TrailerDialogData | null {
        const embedUrl = this.trailerEmbedUrl();
        if (!embedUrl) return null;
        return { embedUrl, title: this.normalizedMeta().title ?? '' };
    }

    readonly scrollToCast = scrollToCastCrewRow;

    private readonly localSimilar = inject(DETAIL_SIMILAR_SOURCE, {
        optional: true,
    });
    readonly similarRailItems = computed(() =>
        mergeSimilarRailItems(
            this.localSimilar?.items() ?? [],
            this.hero.similarRailItems()
        )
    );

    openSimilarRailItem(item: SimilarRailItem): void {
        const match = findSimilarByRailKey(this.similarInPortals(), item.key);
        if (match) {
            this.localSimilar?.rememberOrigin();
            this.openSimilarInPortals(match);
        } else {
            this.localSimilar?.open(item);
        }
    }

    // ============ Actions ============

    /** Handle play button click */
    onPlay(): void {
        this.playClicked.emit(this.item());
    }

    async onPrimaryAction(): Promise<void> {
        if (this.isDownloaded()) {
            await this.playFromLocal();
            return;
        }

        this.onProviderAction();
    }

    onProviderAction(): void {
        if (this.hasPlaybackPosition()) {
            this.onResume();
            return;
        }

        this.onPlay();
    }

    /** Handle resume button click */
    onResume(): void {
        const pos = this.playbackPosition();
        if (pos && pos > 0) {
            this.resumeClicked.emit({
                item: this.item(),
                positionSeconds: pos,
            });
        }
    }

    /**
     * The manual watched toggle stays off while playback owns the row: the
     * player persists its position every ~15 s and would overwrite a
     * just-written full-progress row, silently flipping the movie back.
     */
    readonly canToggleWatched = computed(
        () =>
            !this.watchedToggleBusy() &&
            this.watchedToggleReady() &&
            !this.playbackStartPending() &&
            this.inlinePlayback() === null
    );

    toggleWatched(): void {
        if (!this.canToggleWatched()) {
            return;
        }
        this.watchedToggled.emit({
            item: this.item(),
            watched: !this.isWatched(),
        });
    }

    private readonly favoriteBeat = createVodFavoritePulse();
    readonly favoritePulse = this.favoriteBeat.active;

    /** Handle favorite toggle - emits the desired new state */
    toggleFavorite(): void {
        this.favoriteToggled.emit({
            item: this.item(),
            isFavorite: !this.isFavorite(),
        });
        this.favoriteBeat.beat();
    }

    /** Handle back navigation - emit event for parent to handle */
    openActor(member: TmdbEnrichedCastMember): void {
        const commands = buildVodActorRoute(this.item(), member);
        if (commands) {
            void this.router.navigate(commands);
        }
    }

    goBack(): void {
        this.backClicked.emit();
    }

    /** Handle download request */
    onDownload(): void {
        this.downloadRequested.emit(this.item());
    }

    /** Resume the paused download of this VOD */
    resumePausedDownload(): Promise<void> {
        return this.localDownload.resumePausedDownload();
    }

    closeInlinePlayback(): void {
        this.inlinePlaybackClosed.emit();
    }

    onStreamUrlCopied(): void {
        this.streamUrlCopied.emit();
    }

    /** Play from local downloaded file */
    playFromLocal(): Promise<void> {
        return this.localDownload.playFromLocal();
    }
}
