import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
} from '@angular/core';
import { EpisodeItemLayout } from './episode-item.component';

/** Rows shown while the provider has not said how many episodes there are. */
const DEFAULT_SKELETON_ROWS = 6;

/**
 * Loading placeholders for the season container's episodes, at the geometry
 * of the items they precede, so the real ones swap in without moving
 * anything. A list row is the old sheet's waiting row (fiche-serie.md § 2.9):
 * the still, « E01 »'s place and two lines, with the actions' slot reserved
 * where a narrow row puts them. A grid card is IPTVnator's: the artwork, a
 * title and meta line, two description lines. No hover state, no actions.
 * Bare mode is never anticipated — it is decided once the data is final.
 */
@Component({
    selector: 'app-episode-skeleton',
    template: `
        @for (row of rows(); track row) {
            <div
                class="episode-skeleton"
                [class.episode-skeleton--card]="layout() === 'grid'"
                data-testid="episode-skeleton"
            >
                <span class="episode-skeleton__thumb"></span>
                @if (layout() === 'list') {
                    <span class="episode-skeleton__main">
                        <span class="episode-skeleton__number"></span>
                        <span class="episode-skeleton__text">
                            <span class="episode-skeleton__line"></span>
                            <span
                                class="episode-skeleton__line episode-skeleton__line--short"
                            ></span>
                        </span>
                    </span>
                    <span class="episode-skeleton__actions"></span>
                } @else {
                    <span class="episode-skeleton__text">
                        <span class="episode-skeleton__title-row">
                            <span class="episode-skeleton__title"></span>
                            <span class="episode-skeleton__meta"></span>
                        </span>
                        <span class="episode-skeleton__line"></span>
                        <span
                            class="episode-skeleton__line episode-skeleton__line--short"
                        ></span>
                    </span>
                }
            </div>
        }
        @if (room(); as height) {
            <div class="episodes-room" [style.height.px]="height"></div>
        }
    `,
    styleUrl: './episode-skeleton.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        'aria-hidden': 'true',
        '[class.episodes-list]': "layout() === 'list'",
        '[class.episodes-grid]': "layout() === 'grid'",
    },
})
export class EpisodeSkeletonComponent {
    readonly layout = input<EpisodeItemLayout>('list');
    /** The rows to build once the episodes are known, else a default screenful. */
    readonly count = input<number | null>(null);
    /** The place of the rows not built (`season-first-rows.ts`), in px. */
    readonly room = input<number | null>(null);

    readonly rows = computed(() =>
        Array.from(
            { length: this.count() || DEFAULT_SKELETON_ROWS },
            (_, index) => index
        )
    );
}
