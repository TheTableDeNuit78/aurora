import { NgTemplateOutlet } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
    signal,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressSpinner } from '@angular/material/progress-spinner';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    episodeFileBytes,
    getPortalPlaybackProgressPercent,
    isPortalPlaybackInProgress,
    isPortalPlaybackWatched,
} from '@iptvnator/portal/shared/util';
import {
    PlaybackPositionData,
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import { episodeOwnName } from '@iptvnator/shared/m3u-utils';
import { PosterTwins } from '../content-hero/poster-twins.service';
import { episodeTimeLabel, formatEpisodeAirDate } from './episode-meta.util';
import {
    EPISODE_DOWNLOAD_ACTIONS,
    SeasonDownloadPresenter,
} from './season-download-presenter';
import { resolveEpisodeInfo } from './season-watch-toggle.util';

export type EpisodeItemLayout = 'list' | 'grid';

/**
 * One episode of the selected season, as a list row or a grid card.
 *
 * The whole item is one stretched button: a click or Enter plays (resuming
 * from the saved position), Tab lands on it and reveals the actions through
 * `:focus-within`. The actions — mark watched, download, "…" — sit in a
 * reserved slot above that button, so showing them never moves the text.
 * Watched episodes carry a check on the thumbnail and muted text, started
 * ones a progress bar and the time left; there is no bar on a watched one.
 * A season without any stills or plots renders `bare` rows: no thumbnail,
 * no description, the check or a 72px bar inline after the meta.
 */
@Component({
    selector: 'app-episode-item',
    templateUrl: './episode-item.component.html',
    // The phone's sheet after the PC's: its rules win on a phone held upright.
    styleUrls: ['./episode-item.component.scss', './episode-item.phone.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        MatIcon,
        MatMenuModule,
        MatProgressSpinner,
        MatTooltip,
        NgTemplateOutlet,
        TranslatePipe,
    ],
    host: {
        class: 'episode-item',
        '[class.episode-list-item]': "layout() === 'list'",
        '[class.episode-card]': "layout() === 'grid'",
        '[class.episode-item--bare]': 'bare()',
        '[class.episode-item--watched]': 'watched()',
        '[class.episode-item--in-progress]': 'inProgress()',
        '[class.episode-item--current]': 'current()',
        '[class.episode-item--launching]': 'launching()',
        '[class.episode-item--playing]': 'playing()',
        '[attr.data-episode-id]': 'episode().id',
    },
})
export class EpisodeItemComponent {
    private readonly translate = inject(TranslateService);
    private readonly twins = inject(PosterTwins);
    readonly downloadPresenter = inject(SeasonDownloadPresenter);

    readonly episode = input.required<XtreamSerieEpisode>();
    readonly layout = input<EpisodeItemLayout>('list');
    readonly position = input<PlaybackPositionData | undefined>(undefined);
    /** Distinct per-episode still available; otherwise a dimmed fallback. */
    readonly showStill = input(true);
    readonly launching = input(false);
    /** Playing inline. */
    readonly playing = input(false);
    /** The "now playing / continue" row of the season. */
    readonly current = input(false);
    /**
     * The season has neither stills nor plots: a 44px row without a
     * thumbnail or description, the watched check or progress inline.
     */
    readonly bare = input(false);
    /**
     * The series' name as its provider writes it (« NF - Lost in Space »):
     * the row's title drops it, with the code that repeats the number.
     */
    readonly seriesTitle = input<string | null | undefined>('');
    /** While the sheet's search lists every season: « S02E04 » (idea 23). */
    readonly searchSeason = input<number | null>(null);
    /**
     * The series' poster. A list row without its own still shows it, sharp,
     * as the old sheet's `ep.cover ?? poster` (fiche-serie.md:70-71); a grid
     * card keeps IPTVnator's look.
     */
    readonly posterUrl = input<string | null | undefined>(null);

    /** C228 d: the page can send this episode to the TV (« ⋯ » menu). */
    readonly canCast = input(false);

    /**
     * A phone held upright (the season's question, asked once for all its
     * rows): the row has « ⋯ » only, as its mock-up, and « Marquer comme vu »
     * moves into that menu (C393 b, Hugo, 7 Dec 2026 at 21:07).
     */
    readonly phone = input(false);

    readonly played = output<void>();
    readonly restartRequested = output<void>();
    /** « Sur la télé »: this episode, then the next ones (C228 d). */
    readonly castRequested = output<void>();
    readonly watchedToggled = output<void>();
    /** Its details: « ⋯ », which takes the focus back once they close. */
    readonly infoRequested = output<HTMLElement>();

    readonly info = computed(() => resolveEpisodeInfo(this.episode()));
    readonly watched = computed(() => isPortalPlaybackWatched(this.position()));
    readonly inProgress = computed(() =>
        isPortalPlaybackInProgress(this.position())
    );
    /** Bar only for a started, unfinished episode. */
    readonly progressPercent = computed(() =>
        this.watched() ? 0 : getPortalPlaybackProgressPercent(this.position())
    );
    readonly timeLabel = computed(() =>
        episodeTimeLabel(this.info(), this.position())
    );
    /**
     * « E01 »: a row's number as the old sheet wrote it; « S02E04 » while a
     * search lists every season (idea 23).
     */
    readonly episodeCode = computed(() => {
        const code = `E${String(this.episode().episode_num ?? '').padStart(2, '0')}`;
        const season = this.searchSeason();
        return season === null
            ? code
            : `S${String(season).padStart(2, '0')}${code}`;
    });
    /**
     * The episode's own name beside « E01 »: « NF - Lost in Space - S01E02 -
     * Diamonds » → « Diamonds »; '' when the title only repeated the series
     * and the number — the row then writes « Épisode 2 ». Defect #27 (21 Nov
     * 2026, « NF - Lost in Space - S01E01 » beside « E01 »), after the old
     * sheet (fiche-serie.md:74-75, D821). In a flat collection the season is
     * only a grouping key: a « S09E01 » there says what « E01 » does not.
     */
    readonly ownName = computed(() => {
        const episode = this.episode();
        return episodeOwnName(
            episode.title,
            this.seriesTitle(),
            episode.seasonUnknown ? null : episode.season,
            episode.episode_num
        );
    });
    /**
     * The old sheet's « À SUIVRE » over a row's title: the season's episode
     * to go on with, while it is neither starting nor playing.
     */
    readonly upNext = computed(
        () =>
            this.layout() === 'list' &&
            this.current() &&
            !this.playing() &&
            !this.launching()
    );
    /**
     * Downloaded and playable here. Said in the meta, as on Aurora's series
     * sheet: the download action that also shows it only appears on hover.
     */
    readonly onDisk = computed(
        () =>
            this.downloadPresenter.presentationVisible() &&
            this.downloadPresenter.rowFor(this.episode()).presentation
                .action === EPISODE_DOWNLOAD_ACTIONS.Play
    );

    /** Idea 133: « environ 1,4 Go », on the download button's tooltip. */
    readonly downloadSize = computed(
        () =>
            this.downloadPresenter.sizeText?.(
                episodeFileBytes(this.episode())
            ) ?? null
    );

    /**
     * What the row writes of its file: « Sur le disque », or on the phone
     * (idea 143) « Sur ton PC » and how far it is on its way there.
     */
    readonly fileMark = computed(() => {
        if (this.onDisk())
            return {
                key: 'DOWNLOADS.ON_DISK',
                percent: null,
                testId: 'episode-on-disk',
            };
        const state = this.downloadPresenter.pc.of(this.episode())?.state;
        return state ? { ...state, testId: 'episode-on-pc' } : null;
    });

    /** Images that failed to load: the next one is tried, then the number. */
    private readonly failedStills = signal<ReadonlySet<string>>(new Set());
    readonly stillUrl = computed(() => {
        const failed = this.failedStills();
        const own = this.info()?.movie_image;
        // The poster is asked as the sheet's head asks it: already there.
        const candidates =
            this.layout() === 'list'
                ? [own, ...this.twins.cardAddresses(this.posterUrl())]
                : [own];
        return (
            candidates.find(
                (url): url is string => !!url && !failed.has(url)
            ) ?? null
        );
    });
    /** « 04 »: a list row's still when there is no image at all. */
    readonly stillNumber = computed(() =>
        String(this.episode().episode_num ?? '').padStart(2, '0')
    );

    /** Read on every check: follows a language switch with the pipes. */
    airDate(): string {
        return formatEpisodeAirDate(
            this.info()?.releasedate,
            this.translate.currentLang || this.translate.defaultLang
        );
    }

    onStillError(url: string): void {
        this.failedStills.update((failed) => new Set(failed).add(url));
    }

    /**
     * 3R-EPISODE-FOCUS-CLAVIER (seen in the exe, 8 Dec 2026): Chromium
     * focuses a clicked `<button>`, and the row's target sits outside the
     * player, so a mouse click left it holding the keyboard — → did not
     * seek and Space played the episode again instead of pausing it. A
     * pointer click drops that focus once it has played, as the player's
     * own controls do (ui/playback `pointer-focus-release.ts`); Enter or
     * Space from the keyboard (an empty `pointerType`) keeps it, so Tab
     * goes on from the row. A legacy click without a pointer type is left
     * alone.
     */
    play(event?: MouseEvent): void {
        if (!this.launching()) {
            this.played.emit();
        }
        const pointerType = (event as Partial<PointerEvent> | undefined)
            ?.pointerType;
        const target = event?.currentTarget;
        if (
            typeof pointerType === 'string' &&
            pointerType !== '' &&
            target instanceof HTMLElement
        ) {
            target.blur();
        }
    }
}
