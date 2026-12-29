import {
    afterRenderEffect,
    ChangeDetectionStrategy,
    Component,
    computed,
    ElementRef,
    input,
    output,
    untracked,
    viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { FailedUntilBack } from '@iptvnator/services';
import { TranslateModule } from '@ngx-translate/core';
import { episodeRowsNearPlaying } from '../fullscreen-episode-panel/episode-rows-near-playing';
import type { UpNextRailItem } from './up-next-rail.util';

/** The most of the window the stage takes (`.player-shell__viewport`): the rail is no taller. */
export const upNextRailTallest = (windowHeight: number): number =>
    Math.min(windowHeight * 0.7, 720);

/**
 * "Up Next" side rail shown next to the inline series player when the
 * theater stage is wider than 16:9 (Netflix/Plex pattern). Purely
 * presentational: the host builds the items and handles selection.
 */
@Component({
    selector: 'app-up-next-rail',
    templateUrl: './up-next-rail.component.html',
    styleUrl: './up-next-rail.component.scss',
    imports: [MatIconModule, TranslateModule],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UpNextRailComponent {
    readonly items = input.required<UpNextRailItem[]>();

    readonly episodeSelected = output<UpNextRailItem>();

    /** The rows to build now: those in sight, then the whole season. */
    protected readonly rows = episodeRowsNearPlaying(
        this.items,
        upNextRailTallest
    );

    /** Stills that failed to load; their rows fall back to the number. */
    private readonly failedStills = new FailedUntilBack();

    private readonly list = viewChild<ElementRef<HTMLElement>>('list');
    private readonly playingId = computed(
        () => this.items().find((item) => item.isPlaying)?.id ?? null
    );

    constructor() {
        // S2-8: the episodes before the playing one stay above it, so the
        // list opens on the playing row. Re-runs when the rail mounts or
        // playback moves to another episode — never on a mere progress
        // update, which would yank a list the user is scrolling back up.
        afterRenderEffect(() => {
            if (this.playingId() === null) {
                return;
            }
            untracked(() => this.scrollPlayingRowIntoView());
        });
    }

    hasStill(item: UpNextRailItem): boolean {
        return (
            item.thumbnailUrl !== null && !this.failedStills.has(`${item.id}`)
        );
    }

    onStillError(item: UpNextRailItem): void {
        this.failedStills.add(`${item.id}`);
    }

    /** « 02 », as the series sheet writes an episode's number. */
    twoDigits(episodeNumber: number): string {
        return String(episodeNumber).padStart(2, '0');
    }

    onSelect(item: UpNextRailItem): void {
        if (item.isPlaying) {
            return;
        }
        this.episodeSelected.emit(item);
    }

    /** Centers the playing row in the list when it is out of view; the
     * fullscreen episode panel does the same for its own list. */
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
