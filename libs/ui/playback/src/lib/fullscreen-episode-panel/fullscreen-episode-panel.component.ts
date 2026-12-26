import { DOCUMENT } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    afterRenderEffect,
    computed,
    effect,
    inject,
    input,
    linkedSignal,
    output,
    signal,
    untracked,
    viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslateModule } from '@ngx-translate/core';
import { afterTheImage } from '@iptvnator/pipes';
import { SeasonTabsComponent } from '@iptvnator/ui/components';
import type {
    FullscreenEpisodePanelItem,
    FullscreenEpisodePanelSeason,
} from './fullscreen-episode-panel.util';

/** The rows one image builds while the panel is closed. */
const LOT = 12;

/**
 * Body of the fullscreen side panel during series playback: the season tabs
 * of the detail page on top, the selected season's episodes underneath.
 *
 * Purely presentational. The inline player stamps it into the panel through
 * `FULLSCREEN_CHANNEL_PANEL`, builds the seasons and relays a click to the
 * host's inline episode flow — the same path the Up Next rail uses, so an
 * episode chosen here keeps fullscreen exactly like a "next episode" does.
 * A season tab click is relayed too, so a host that fetches seasons lazily
 * (Stalker VOD series) or enriches them on demand (TMDB stills) runs the
 * same hook the detail page's tabs run.
 *
 * The selected tab follows the playing episode's season and resets to it
 * whenever playback moves to another season; a tab the user picks holds
 * until then. Opening the panel scrolls the playing row into view.
 *
 * Closed, it builds its rows a few per image, at rest. Opened before the end,
 * it builds all those left at once: nobody scrolls a hidden list, and one
 * still growing under the wheel jumps.
 */
@Component({
    selector: 'app-fullscreen-episode-panel',
    templateUrl: './fullscreen-episode-panel.component.html',
    styleUrl: './fullscreen-episode-panel.component.scss',
    imports: [
        MatIconModule,
        MatProgressSpinnerModule,
        SeasonTabsComponent,
        TranslateModule,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FullscreenEpisodePanelComponent {
    readonly seasonTabs = viewChild(SeasonTabsComponent);
    readonly seasons = input.required<FullscreenEpisodePanelSeason[]>();
    /** The panel is slid in; the playing row is brought into view on the rise. */
    readonly open = input(false);

    readonly seasonSelected = output<string>();
    /** Another season rested on or pressed, before the click (its tabs'). */
    readonly seasonPrefetch = output<string>();
    readonly episodeSelected = output<FullscreenEpisodePanelItem>();

    /**
     * Stills whose image request failed. A provider URL that 404s (or an
     * offline machine) must not leave a broken-image frame: the row falls
     * back to the number it would have had without a still.
     */
    readonly failedStills = signal<ReadonlySet<number>>(new Set());

    private readonly list = viewChild<ElementRef<HTMLElement>>('list');

    readonly seasonKeys = computed(() => this.seasons().map(({ key }) => key));
    /** `[seasonKey, episodeId]` of the playing row; primitives, so the scroll
     * effect below re-runs on a real change only, not on every rebuild of the
     * season objects a progress tick causes. */
    private readonly playingRow = computed<[string, number] | null>(() => {
        for (const season of this.seasons()) {
            const playing = season.episodes.find((e) => e.isPlaying);
            if (playing) {
                return [season.key, playing.id];
            }
        }
        return null;
    });
    readonly playingSeasonKey = computed(() => this.playingRow()?.[0] ?? null);
    private readonly playingEpisodeId = computed(
        () => this.playingRow()?.[1] ?? null
    );
    /**
     * The user's pick holds until the playing season changes, when the tab
     * jumps back to the episode on screen (autoplay into a new season).
     */
    readonly selectedSeasonKey = linkedSignal<string | null>(
        () => this.playingSeasonKey() ?? this.seasonKeys()[0] ?? null
    );
    readonly selectedSeason = computed<FullscreenEpisodePanelSeason | null>(
        () => {
            const seasons = this.seasons();
            const selected = this.selectedSeasonKey();
            return (
                seasons.find((season) => season.key === selected) ??
                seasons[0] ??
                null
            );
        }
    );
    private readonly shownSeasonKey = computed(
        () => this.selectedSeason()?.key ?? null
    );
    private readonly shownEpisodes = computed(
        () => this.selectedSeason()?.episodes.length ?? 0
    );
    /** How many of its rows are built: a season once whole stays whole. */
    private readonly built = linkedSignal<
        { season: string | null; open: boolean },
        number
    >({
        source: () => ({ season: this.shownSeasonKey(), open: this.open() }),
        computation: ({ season, open }, previous) => {
            if (open) return Infinity;
            return previous?.source.season === season ? previous.value : LOT;
        },
    });
    readonly rows = computed(() => {
        const all = this.selectedSeason()?.episodes ?? [];
        const built = this.built();
        return built < all.length ? all.slice(0, built) : all;
    });
    /**
     * Its pictures are asked for from its first opening on. `lazy` alone does
     * not wait for it: a closed panel rests just off the screen, near enough.
     */
    readonly pictures = linkedSignal<boolean, boolean>({
        source: this.open,
        computation: (open, previous) => open || previous?.value === true,
    });
    /**
     * Seasons still loading or not asked for yet: the picker's menu shows no
     * count for them, since their empty list is not a count.
     */
    readonly seasonLoadStates = computed(() => {
        const states: Record<string, 'loading' | 'unloaded'> = {};
        for (const season of this.seasons()) {
            if (season.loadState !== 'loaded') {
                states[season.key] = season.loadState;
            }
        }
        return states;
    });

    readonly episodeCounts = computed(() =>
        countBySeason(this.seasons(), (season) => season.episodes.length)
    );
    /** Season poster URLs whose image request failed; the strip then folds. */
    private readonly failedPosters = signal<ReadonlySet<string>>(new Set());
    /**
     * The season strip above the tabs: the shown season's own poster with
     * its name and episode count. Withheld for one-season series (that
     * poster is the show poster) and for a poster whose image failed.
     */
    readonly seasonStrip = computed<{
        posterUrl: string;
        seasonKey: string;
        episodeCount: number;
    } | null>(() => {
        const season = this.selectedSeason();
        const posterUrl = season?.posterUrl;
        if (
            !season ||
            !posterUrl ||
            this.seasons().length < 2 ||
            this.failedPosters().has(posterUrl)
        ) {
            return null;
        }
        return {
            posterUrl,
            seasonKey: season.key,
            episodeCount: season.episodes.length,
        };
    });
    readonly watchedCounts = computed(() =>
        countBySeason(
            this.seasons(),
            (season) =>
                season.episodes.filter((episode) => episode.watched).length
        )
    );

    constructor() {
        const view = inject(DOCUMENT).defaultView;
        effect((onCleanup) => {
            const built = this.built();
            if (!view || built >= this.shownEpisodes()) return;
            onCleanup(afterTheImage(view, () => this.built.set(built + LOT)));
        });
        // Re-runs when the panel opens, the shown season changes, or playback
        // moves to another episode — never on a mere progress update, which
        // would yank a list the user is scrolling back to the playing row.
        afterRenderEffect(() => {
            const open = this.open();
            const shown = this.shownSeasonKey();
            const playing = this.playingSeasonKey();
            this.playingEpisodeId();
            if (!open || shown === null || shown !== playing) {
                return;
            }
            untracked(() => this.scrollPlayingRowIntoView());
        });
    }

    onSeasonSelected(seasonKey: string): void {
        this.selectedSeasonKey.set(seasonKey);
        this.seasonSelected.emit(seasonKey);
    }

    /**
     * A season the portal never answered for (its request failed): the tabs
     * do not re-emit an already selected key, so the state row offers the
     * retry, which runs the host's selection hook again.
     */
    retrySeason(seasonKey: string): void {
        this.seasonSelected.emit(seasonKey);
    }

    backToPlaying(): void {
        const playing = this.playingSeasonKey();
        if (playing !== null) {
            this.selectedSeasonKey.set(playing);
        }
    }

    onStillError(item: FullscreenEpisodePanelItem): void {
        this.failedStills.update((failed) => new Set(failed).add(item.id));
    }

    onSeasonPosterError(url: string): void {
        this.failedPosters.update((failed) => new Set(failed).add(url));
    }

    hasStill(item: FullscreenEpisodePanelItem): boolean {
        return item.thumbnailUrl !== null && !this.failedStills().has(item.id);
    }

    /** « 02 », as the series sheet writes an episode's number. */
    twoDigits(episodeNumber: number): string {
        return String(episodeNumber).padStart(2, '0');
    }

    onEpisodeClick(item: FullscreenEpisodePanelItem): void {
        if (item.isPlaying) {
            return;
        }
        this.episodeSelected.emit(item);
    }

    /**
     * Centers the playing row in the list's own scroll box — unless it is
     * already fully visible, in which case the list stays where the user
     * put it. Written as `scrollTop` math rather than `scrollIntoView` so
     * nothing outside the list — the fullscreen stage, the page — is ever
     * scrolled with it.
     */
    private scrollPlayingRowIntoView(): void {
        const list = this.list()?.nativeElement;
        const row = list?.querySelector<HTMLElement>('[aria-current="true"]');
        if (!list || !row) {
            return;
        }
        const viewTop = list.scrollTop;
        const viewBottom = viewTop + list.clientHeight;
        if (
            row.offsetTop >= viewTop &&
            row.offsetTop + row.offsetHeight <= viewBottom
        ) {
            return;
        }
        list.scrollTop = Math.max(
            0,
            row.offsetTop - list.clientHeight / 2 + row.offsetHeight / 2
        );
    }
}

function countBySeason(
    seasons: readonly FullscreenEpisodePanelSeason[],
    count: (season: FullscreenEpisodePanelSeason) => number
): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const season of seasons) {
        counts[season.key] = count(season);
    }
    return counts;
}
