import { enrichedCast, fullCast } from '@iptvnator/shared/tmdb/credits';
import { extractTmdbCertifications } from '@iptvnator/shared/tmdb/certifications';
import { pickTrailerKey } from '@iptvnator/shared/tmdb/trailer';

import {
    Component,
    computed,
    effect,
    inject,
    input,
    output,
    signal,
    untracked,
    ChangeDetectionStrategy,
} from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    tmdbBackdropUrl,
    tmdbPosterUrl,
    injectTranslationTick,
} from '@iptvnator/services';
import {
    Channel,
    ResolvedPortalPlayback,
    youtubeEmbedUrl,
} from '@iptvnator/shared/interfaces';
import {
    AgeRatingChipComponent,
    CastCrewRowComponent,
    DetailActionButtonComponent,
    DetailActionsTemplateDirective,
    DetailCreditsComponent,
    DetailCreditsTemplateDirective,
    DetailTagsTemplateDirective,
    DetailTitleSuffixTemplateDirective,
    MetaChipComponent,
    PortalDetailShellComponent,
    TrailerDialogService,
    castMembersFromNames,
} from '@iptvnator/ui/components';
import { durationChipLabel, sheetHeading } from '@iptvnator/portal/shared/util';
import { PortalInlinePlayerComponent } from '@iptvnator/ui/playback';
import {
    M3uVodMetadataService,
    m3uVodEntryKey,
} from './m3u-vod-metadata.service';

/**
 * VOD detail experience for an M3U entry recognized as a movie: the same
 * two-state shell the portals use, fed by TMDB metadata instead of a portal
 * payload. Watch-first — the parent activates a channel and playback starts
 * immediately (M3U zapping semantics), with the About block below where the
 * EPG zone would be; Escape/close reveals the Browse hero.
 *
 * The shell renders provider facts (entry name, logo) instantly; the TMDB
 * lookup patches the same view asynchronously, so a missing or failed match
 * simply leaves the thin provider presentation in place — no layout jump.
 */
@Component({
    selector: 'app-m3u-vod-detail',
    providers: [M3uVodMetadataService],
    imports: [
        AgeRatingChipComponent,
        CastCrewRowComponent,
        DetailActionButtonComponent,
        DetailActionsTemplateDirective,
        DetailCreditsComponent,
        DetailCreditsTemplateDirective,
        DetailTagsTemplateDirective,
        DetailTitleSuffixTemplateDirective,
        MetaChipComponent,
        PortalDetailShellComponent,
        PortalInlinePlayerComponent,
        TranslatePipe,
    ],
    templateUrl: './m3u-vod-detail.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
    styleUrls: ['./m3u-vod-detail.component.scss'],
})
export class M3uVodDetailComponent {
    private readonly metadata = inject(M3uVodMetadataService);
    private readonly translate = inject(TranslateService);
    private readonly snackBar = inject(MatSnackBar);
    private readonly trailerDialog = inject(TrailerDialogService);
    /** Read by the worded labels below, so a language switch re-words them. */
    private readonly languageTick = injectTranslationTick();

    readonly channel = input.required<Channel>();
    /** Parent-owned playback payload (headers/DRM already resolved). */
    readonly playback = input<ResolvedPortalPlayback | null>(null);
    readonly playbackSessionKey = input.required<string>();
    /** M3U's shared persisted volume (localStorage `volume`). */
    readonly volume = input(1);
    /**
     * A player is about to be mounted for the current channel. The host owns
     * the persisted volume and re-reads it per channel, but Browse → Play
     * remounts the engine without a channel change, and the engines only
     * WRITE their own adjustments to the shared bus — so without this the
     * remount would restore the volume from before the user touched it.
     */
    readonly playbackStarted = output<void>();

    /** Player closed by the user — Browse until Play or the next channel. */
    private readonly playerDismissed = signal(false);

    constructor() {
        effect(() => {
            const channel = this.channel();
            untracked(() => {
                this.playerDismissed.set(false);
                this.metadata.load(channel);
            });
        });
    }

    readonly tmdb = computed(() => this.metadata.state().details);
    readonly certifications = computed(() => {
        const details = this.tmdb();
        return details ? extractTmdbCertifications(details, 'movie') : [];
    });

    /**
     * What the hero decides its layout for, once per entry. Keyed like the
     * TMDB lookup, by id AND name: entries sharing an id differ by name, and
     * the next one may have a backdrop where this one had none.
     */
    readonly heroKey = computed(() => `m3u:${m3uVodEntryKey(this.channel())}`);

    /**
     * The heading beside « (2021) », as the Xtream sheet's: TMDB's title in
     * the entry name's place, the provider's « FR - » apart.
     */
    private readonly heading = computed(() =>
        sheetHeading(
            this.channel().name,
            this.year(),
            null,
            null,
            this.tmdb()?.title
        )
    );
    readonly title = computed(
        () => this.heading().title ?? this.channel().name
    );
    /** The provider's name under TMDB's title: the `h1`'s hint, or null. */
    readonly titleHint = computed(() => this.heading().providerTitle ?? null);
    /** The provider's language, the first chip; null without one. */
    readonly language = computed(() => this.heading().language);
    readonly overview = computed(() => this.tmdb()?.overview?.trim() ?? '');
    readonly posterUrl = computed(
        () =>
            tmdbPosterUrl(this.tmdb()?.poster_path) ??
            this.channel().tvg?.logo?.trim() ??
            undefined
    );
    readonly backdropUrl = computed(
        () => tmdbBackdropUrl(this.tmdb()?.backdrop_path) ?? undefined
    );
    readonly year = computed(() => {
        const releaseDate = this.tmdb()?.release_date ?? '';
        return /^\d{4}/.test(releaseDate) ? releaseDate.slice(0, 4) : '';
    });
    readonly genres = computed(() =>
        (this.tmdb()?.genres ?? [])
            .map((genre) => genre.name)
            .filter(Boolean)
            .join(', ')
    );
    /** The old sheet's « 1 h 52 » chip. */
    readonly runtimeLabel = computed(() => {
        this.languageTick();
        const label = durationChipLabel((this.tmdb()?.runtime ?? 0) * 60);
        return label ? this.translate.instant(label.key, label.params) : '';
    });
    readonly kindLabel = computed(() => {
        this.languageTick();
        return this.translate.instant('WORKSPACE.DASHBOARD.TYPE_MOVIE');
    });
    readonly rating = computed(() => {
        const details = this.tmdb();
        const average = details?.vote_average ?? 0;
        const count = details?.vote_count ?? 0;
        return average > 0 && count > 0
            ? (Math.round(average * 10) / 10).toFixed(1)
            : '';
    });
    readonly cast = computed(() => {
        const credits = this.tmdb()?.credits;
        return credits ? enrichedCast(fullCast(credits)) : [];
    });
    readonly directorNames = computed(() =>
        (this.tmdb()?.credits?.crew ?? [])
            .filter((member) => member.job === 'Director')
            .map((member) => member.name)
    );
    readonly directorMembers = computed(() =>
        castMembersFromNames(this.directorNames())
    );
    readonly castNames = computed(() =>
        this.cast().map((member) => member.name)
    );

    /** TMDB supplies the trailer: an M3U entry carries none. */
    readonly trailerEmbedUrl = computed(() =>
        youtubeEmbedUrl(pickTrailerKey(this.tmdb() ?? {}))
    );

    /** The trailer, or YouTube's search for it. */
    openTrailer(): void {
        this.trailerDialog.show({
            embedUrl: this.trailerEmbedUrl(),
            title: this.title(),
            year: this.year(),
        });
    }

    scrollToCast(): void {
        document
            .getElementById('detail-cast-crew')
            ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    /**
     * The playback payload handed to the player. Its OBJECT IDENTITY is the
     * source-application key downstream (`createWebPlayerApplicationState`
     * mints a new source revision for any new payload, which recreates the
     * player and re-applies the source), so it must depend on the parent's
     * payload alone. Reading TMDB signals here would restart the movie a
     * couple of seconds in, the moment enrichment resolves — metadata belongs
     * in the About/hero presentation, never in the source identity.
     *
     * The parent already determines VOD playback independently of metadata.
     */
    readonly inlinePlayback = computed<ResolvedPortalPlayback | null>(() => {
        if (this.playerDismissed()) {
            return null;
        }
        return this.playback();
    });
    readonly playbackActive = computed(() => this.inlinePlayback() !== null);
    readonly canPlayInline = computed(() => this.playback() !== null);

    closeInlinePlayback(): void {
        this.playerDismissed.set(true);
    }

    startPlayback(): void {
        this.playbackStarted.emit();
        this.playerDismissed.set(false);
    }

    /** The player's « copy the link » is answered, as on every other sheet. */
    showCopyNotification(): void {
        this.snackBar.open(
            this.translate.instant('PORTALS.STREAM_URL_COPIED'),
            undefined,
            { duration: 2000 }
        );
    }
}
