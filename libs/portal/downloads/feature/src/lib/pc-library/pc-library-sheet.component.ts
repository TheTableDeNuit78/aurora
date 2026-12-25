import { Location } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    linkedSignal,
    signal,
    untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    pcLibraryEpisodeCode,
    pcLibraryTitles,
    pcLibraryUpNext,
} from '@iptvnator/portal/shared/util';
import {
    CrossPortalSimilarService,
    injectByteSizeText,
} from '@iptvnator/services';
import {
    PcLibraryService,
    PcLibraryTmdbService,
    pcLibraryTmdbTitle,
    type PcLibraryTmdbTitle,
} from '@iptvnator/services/pc-library';
import type { PcLibraryFile } from '@iptvnator/shared/interfaces';
import {
    CastCrewRowComponent,
    DetailActionButtonComponent,
    DetailActionsTemplateDirective,
    DetailCreditsComponent,
    DetailMetaTemplateDirective,
    DetailTagsTemplateDirective,
    MetaChipComponent,
    PortalDetailShellComponent,
    scrollToCastCrewRow,
    SeasonTabsComponent,
    VodMoreMenuComponent,
} from '@iptvnator/ui/components';
import { PortalInlinePlayerComponent } from '@iptvnator/ui/playback';
import {
    boundedOfflinePeople,
    cameFromTheApp,
    offlineDurationLabel,
    offlinePeopleAsCast,
    offlineRatingLabel,
} from '../offline-detail/download-offline-detail.presentation';
import { playOfflineOnArrival } from '../offline-detail/download-offline-playback.service';
import {
    type PcLibraryBetter,
    pcLibraryQuality,
    pcLibraryWanted,
} from './pc-library-better-quality';
import { PcLibraryBetterQualityService } from './pc-library-better-quality.service';
import { PcLibraryPlaybackService } from './pc-library-playback.service';
import { PcLibrarySagaRowComponent } from './pc-library-saga-row.component';
import {
    pcLibraryEpisodeRow,
    type PcLibraryEpisodeRow,
    pcLibraryFileMenu,
    pcLibraryLength,
    pcLibraryPrimaryAction,
    pcLibraryProgress,
} from './pc-library-sheet.presentation';

/** Past it, the sheet no longer keeps the place of what TMDB may bring. */
const TMDB_AWAITED_MS = 4000;

/**
 * A film or a series of « Mes fichiers » (Hugo, 25 Dec 2026 at 16:08): what
 * its files say, completed by TMDB, and played here where it was left. On the
 * phone, the same sheet, without what only the PC does.
 */
@Component({
    selector: 'app-pc-library-sheet',
    imports: [
        CastCrewRowComponent,
        DetailActionButtonComponent,
        DetailActionsTemplateDirective,
        DetailCreditsComponent,
        DetailMetaTemplateDirective,
        DetailTagsTemplateDirective,
        MatIconModule,
        MatMenuModule,
        MetaChipComponent,
        PcLibrarySagaRowComponent,
        PortalDetailShellComponent,
        PortalInlinePlayerComponent,
        SeasonTabsComponent,
        TranslatePipe,
        VodMoreMenuComponent,
    ],
    templateUrl: './pc-library-sheet.component.html',
    styleUrls: [
        '../../../../../../ui/components/src/lib/styles/detail-view.scss',
        '../offline-detail/download-offline-detail.component.scss',
        './pc-library-sheet.component.scss',
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [PcLibraryPlaybackService],
})
export class PcLibrarySheetComponent {
    private readonly library = inject(PcLibraryService);
    private readonly tmdbTitles = inject(PcLibraryTmdbService);
    private readonly betterQuality = inject(PcLibraryBetterQualityService);
    private readonly accounts = inject(CrossPortalSimilarService);
    private readonly location = inject(Location);
    private readonly router = inject(Router);
    private readonly snackBar = inject(MatSnackBar);
    private readonly translate = inject(TranslateService);
    private readonly route = inject(ActivatedRoute);
    private readonly params = toSignal(this.route.paramMap, {
        initialValue: this.route.snapshot.paramMap,
    });
    private readonly key = computed(() => this.params().get('key'));
    readonly player = inject(PcLibraryPlaybackService);
    readonly sizeText = injectByteSizeText();
    readonly scrollToCast = scrollToCastCrewRow;

    /** The disk has answered this sheet, or its PC did not. */
    private readonly answered = signal(false);
    readonly title = computed(() => {
        const key = this.key();
        const { films, series } = pcLibraryTitles(
            this.library.contents()?.files ?? []
        );
        return [...films, ...series].find((title) => title.key === key) ?? null;
    });
    /** A page nobody tells that the reading ended does not wait for it. */
    readonly loading = computed(
        () =>
            !this.title() &&
            (!this.answered() ||
                (!!this.library.contents()?.reading &&
                    this.library.can('onPcLibraryChanged')))
    );

    /** What TMDB is asked: the same while he watches, and his place moves. */
    private readonly asked = computed(
        (): PcLibraryTmdbTitle | null => {
            const title = this.title();
            return (
                title && {
                    ...pcLibraryTmdbTitle(title),
                    seasons:
                        title.kind === 'series'
                            ? title.seasons.map(({ number }) => number)
                            : undefined,
                }
            );
        },
        { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) }
    );
    private readonly page = computed(() => {
        const asked = this.asked();
        return asked && this.tmdbTitles.detail(asked);
    });
    readonly tmdb = computed(() => this.page()?.() ?? null);
    private readonly awaitedLong = signal(false);
    /** The head keeps the place of what is coming, and decides its size then. */
    readonly awaited = computed(() => {
        const asked = this.asked();
        return !!asked && !this.awaitedLong() && this.tmdbTitles.waiting(asked);
    });

    readonly name = computed(
        () => this.tmdb()?.title ?? this.title()?.title ?? ''
    );
    readonly posterUrl = computed(
        () => this.title()?.posterUrl ?? this.tmdb()?.posterUrl
    );
    readonly people = computed(() => boundedOfflinePeople(this.tmdb()?.cast));
    readonly castNames = computed(() => this.people().map(({ name }) => name));
    readonly castMembers = computed(() => offlinePeopleAsCast(this.people()));
    readonly ratingLabel = computed(() =>
        offlineRatingLabel(this.tmdb()?.rating)
    );

    readonly film = computed(() => {
        const title = this.title();
        return title?.kind === 'film' ? title.file : null;
    });
    readonly filmProgress = computed(() => {
        const film = this.film();
        return film && pcLibraryProgress(film);
    });
    readonly filmMenu = computed(() => {
        const film = this.film();
        return film ? [{ items: this.menuOf(film) }] : [];
    });
    /** Read on the disk, never from its name. */
    readonly quality = computed(() => {
        const size = this.film()?.videoSize;
        return size ? pcLibraryQuality(size) : null;
    });
    /** The same while he watches, and his place moves. */
    private readonly wanted = computed(
        () => {
            const title = this.title();
            return title?.kind === 'film'
                ? pcLibraryWanted(title, this.tmdb())
                : null;
        },
        { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) }
    );
    /** His provider's copy, once it is found: another film starts anew. */
    readonly better = linkedSignal<string | null, PcLibraryBetter | null>({
        source: this.key,
        computation: () => null,
    });
    /** TMDB's, else the file's own. */
    readonly durationLabel = computed(() => {
        const film = this.film();
        const seconds = film ? pcLibraryLength(film) : 0;
        return offlineDurationLabel(
            this.tmdb()?.durationMinutes ??
                (seconds >= 60 ? seconds / 60 : undefined)
        );
    });
    readonly canMarkWatched = computed(() =>
        this.library.can('pcLibrarySavePlace')
    );
    readonly primary = computed(() => {
        const title = this.title();
        return title && pcLibraryPrimaryAction(title, this.opensOutside());
    });

    private readonly series = computed(() => {
        const title = this.title();
        return title?.kind === 'series' ? title : null;
    });
    private readonly seriesKey = computed(() => this.series()?.key);
    /**
     * It opens on the season he goes on from, then stays where he is: the end
     * of an episode, or one marked as watched, moves no list under his mouse.
     */
    private readonly chosenSeason = linkedSignal({
        source: this.seriesKey,
        computation: () => {
            const series = untracked(this.series);
            return series ? pcLibraryUpNext(series).episode.season : undefined;
        },
    });
    readonly season = computed(() => {
        const seasons = this.series()?.seasons;
        const chosen = this.chosenSeason();
        return seasons?.find(({ number }) => number === chosen) ?? seasons?.[0];
    });
    readonly seasonKeys = computed(() =>
        (this.series()?.seasons ?? []).map(({ number }) => String(number))
    );
    readonly episodeCounts = computed(() => this.countedBy(() => true));
    /** For the check of a season he has finished; no number is shown. */
    readonly watchedCounts = computed(() =>
        this.countedBy((file) => pcLibraryProgress(file).watched)
    );
    readonly playingSeasonKey = computed(() => {
        const season = this.player.playing()?.season;
        return season === undefined ? null : String(season);
    });
    readonly episodes = computed(() =>
        (this.season()?.episodes ?? []).map((file) => this.rowOf(file))
    );
    /** Images that failed to load (no Internet): the next one is tried. */
    private readonly failedStills = signal<ReadonlySet<string>>(new Set());

    constructor() {
        void this.library.load().then(() => this.answered.set(true));
        this.player.bind({
            episodeTitle: (episode) => this.rowOf(episode).name || undefined,
            heading: this.name,
            posterUrl: this.posterUrl,
            title: this.title,
        });
        effect((onCleanup) => {
            this.key();
            untracked(() => {
                this.player.close();
                this.awaitedLong.set(false);
            });
            const timer = setTimeout(
                () => this.awaitedLong.set(true),
                TMDB_AWAITED_MS
            );
            onCleanup(() => clearTimeout(timer));
        });
        effect((onCleanup) => {
            const wanted = this.wanted();
            // TMDB's title and year first: the file's name is often wrong.
            if (!wanted || this.awaited()) return;
            let left = false;
            onCleanup(() => (left = true));
            void this.betterQuality.offer(wanted).then((better) => {
                if (!left) this.better.set(better);
            });
        });
        playOfflineOnArrival(this.primary, ({ file }) => void this.play(file));
    }

    /** Where it was left; in Windows' own player when ours cannot read it. */
    async play(file: PcLibraryFile | null, fromStart = false): Promise<void> {
        if (!file) return;
        if (!file.playsHere) {
            if (this.opensOutside()) await this.openOutside(file);
            return;
        }
        // Its season stays in sight, at the end of its last episode too.
        this.chosenSeason.set(file.season);
        if (!(await this.player.play(file, { fromStart }))) this.sayGone();
    }

    async run(action: string, file: PcLibraryFile): Promise<void> {
        if (action === 'restart') await this.play(file, true);
        if (action === 'watched') await this.toggleWatched(file);
        if (action === 'outside') await this.openOutside(file);
        if (action === 'reveal' && !(await this.library.reveal(file.id))) {
            this.sayGone();
        }
    }

    /**
     * Watched is its place at its end: what Windows' player reads tells
     * nothing. A length nobody knows is 1 s, so that its place is whole.
     */
    async toggleWatched(file: PcLibraryFile): Promise<void> {
        const minutes =
            file.kind === 'film' ? this.tmdb()?.durationMinutes : undefined;
        const durationSeconds =
            pcLibraryLength(file) || (minutes ?? 0) * 60 || 1;
        await this.library.savePlace(file.id, {
            durationSeconds,
            positionSeconds: pcLibraryProgress(file).watched
                ? 0
                : durationSeconds,
        });
    }

    /** Its sheet plays it, downloads it, and lists the other copies. */
    openBetter(better: PcLibraryBetter): void {
        void this.router.navigate(this.accounts.buildLink(better), {
            state: { returnUrl: this.router.url },
        });
    }

    menuOf(file: PcLibraryFile) {
        return pcLibraryFileMenu(file, (what) => this.library.can(what));
    }

    opensOutside(): boolean {
        return this.library.can('pcLibraryOpenOutside');
    }

    selectSeason(key: string): void {
        this.chosenSeason.set(Number(key));
    }

    /** The episode's image, else the series' poster, else none: its number. */
    stillOf({ stillUrl }: PcLibraryEpisodeRow): string | null {
        const failed = this.failedStills();
        return (
            [stillUrl, this.posterUrl()].find(
                (url): url is string => !!url && !failed.has(url)
            ) ?? null
        );
    }

    onStillError(url: string): void {
        this.failedStills.update((failed) => new Set(failed).add(url));
    }

    goBack(): void {
        if (cameFromTheApp(this.location.getState())) {
            this.location.back();
            return;
        }
        void this.router.navigateByUrl('/workspace/downloads?view=files');
    }

    private async openOutside(file: PcLibraryFile): Promise<void> {
        if (!(await this.library.openOutside(file.id))) this.sayGone();
    }

    /** Gone from the disk, or its PC does not answer: the list is read again. */
    private sayGone(): void {
        this.snackBar.open(
            this.translate.instant('DOWNLOADS.PC_FILE_SHEET.NOT_OPENED'),
            undefined,
            { duration: 4000 }
        );
        void this.library.load();
    }

    private rowOf(file: PcLibraryFile): PcLibraryEpisodeRow {
        return pcLibraryEpisodeRow(
            file,
            this.title()?.title ?? '',
            this.tmdb()?.episodes?.[pcLibraryEpisodeCode(file)]
        );
    }

    private countedBy(
        counted: (file: PcLibraryFile) => boolean
    ): Record<string, number> {
        const counts: Record<string, number> = {};
        for (const { episodes, number } of this.series()?.seasons ?? []) {
            counts[number] = episodes.filter(counted).length;
        }
        return counts;
    }
}
