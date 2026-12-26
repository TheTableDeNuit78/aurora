import { DatePipe } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    HostBinding,
    input,
    linkedSignal,
    output,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { TranslatePipe } from '@ngx-translate/core';
import { guideNowBadgeCoversTick } from '../epg-guide/epg-guide-layout.util';
import { areProgramsSame } from '../epg-program.utils';
import {
    TimelineBlock,
    TimelineDayDivider,
    TimelineRenderBlock,
    TimelineRenderGroup,
    TimelineRenderItem,
    TimelineTick,
} from './epg-timeline.utils';

const VERTICAL_TITLE_SCRIPT =
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}]/u;

interface PopoverState {
    /** The render item it describes. */
    readonly key: string;
    readonly title: string;
    readonly desc: string | null;
    readonly startMs: number;
    readonly stopMs: number;
    readonly durationMin: number;
    readonly left: number;
    readonly top: number;
}

/** The button goes down on a programme, wherever a click plays it. */
export interface TimelineBlockPress {
    readonly event: PointerEvent;
    readonly block: TimelineBlock;
}

/**
 * The scrolling ribbon canvas: ticks, day dividers, programme blocks (with
 * width-adaptive content tiers), short-run group chips, the live playhead, and
 * the hover/focus popover that reveals truncated programme names.
 */
@Component({
    selector: 'app-epg-timeline-track',
    templateUrl: './epg-timeline-track.component.html',
    styleUrl: './epg-timeline-track.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [DatePipe, MatIcon, TranslatePipe],
})
export class EpgTimelineTrackComponent {
    readonly items = input<TimelineRenderItem[]>([]);
    readonly ticks = input<TimelineTick[]>([]);
    readonly dividers = input<TimelineDayDivider[]>([]);
    readonly scale = input(1);
    readonly trackWidthPx = input(0);
    readonly playheadLeftPx = input(0);
    readonly nowLabel = input('');
    readonly selectedKey = input<string | null>(null);
    readonly activeProgram = input<EpgProgram | null>(null);
    readonly currentLocale = input('en');

    readonly blockPress = output<TimelineBlockPress>();
    readonly blockClick = output<TimelineBlock>();
    readonly watchClick = output<TimelineBlock>();
    readonly infoClick = output<TimelineBlock>();
    readonly groupExpand = output<TimelineRenderGroup>();

    /**
     * Cleared when its block leaves the rendered items: the ribbon window can
     * remove a focused block on scroll, and a removed node fires no
     * `focusout`, so the tooltip would stay on a programme no longer shown.
     */
    readonly popover = linkedSignal<TimelineRenderItem[], PopoverState | null>({
        source: this.items,
        computation: (items, previous) => {
            const shown = previous?.value;
            return shown && items.some((item) => item.key === shown.key)
                ? shown
                : null;
        },
    });

    @HostBinding('style.width.px') get hostWidth(): number {
        return this.trackWidthPx();
    }

    readonly activeKey = computed(() => {
        const active = this.activeProgram();
        if (!active) {
            return null;
        }
        const match = this.items().find(
            (item): item is TimelineRenderBlock =>
                item.kind === 'block' &&
                areProgramsSame(item.block.program, active)
        );
        return match?.key ?? null;
    });

    /** The hours the now badge lies over, as in the Guide TV: their words step aside. */
    readonly coveredTicks = computed<ReadonlySet<number>>(() => {
        const nowPx = this.playheadLeftPx();
        const scale = this.scale();
        return new Set(
            this.ticks()
                .filter((tick) =>
                    guideNowBadgeCoversTick(nowPx, tick.offsetMin * scale)
                )
                .map((tick) => tick.ms)
        );
    });

    isSelected(item: TimelineRenderBlock): boolean {
        return this.selectedKey() === item.block.key;
    }

    isPlaying(item: TimelineRenderBlock): boolean {
        return this.activeKey() === item.key;
    }

    /** The programme on the screen: the one played from the archive, or the live one. */
    isWatched(item: TimelineRenderBlock): boolean {
        return this.activeProgram()
            ? this.isPlaying(item)
            : item.block.when === 'now';
    }

    hasVerticalTitleScript(title: string): boolean {
        return VERTICAL_TITLE_SCRIPT.test(title);
    }

    /**
     * Emit block activation for keyboard Enter only when the block itself is
     * focused. Enter on a nested watch/info button bubbles here too — ignore it
     * so keyboard users get the button's own action, matching mouse clicks
     * (which `stopPropagation()` on those buttons).
     */
    onBlockActivate(event: Event, block: TimelineBlock): void {
        if (event.target === event.currentTarget) {
            this.blockClick.emit(block);
        }
    }

    /** « i » only opens its details: all the rest of the block plays it. */
    onBlockPress(event: PointerEvent, block: TimelineBlock): void {
        if ((event.target as Element).closest('.epg-timeline__info')) return;
        this.blockPress.emit({ event, block });
    }

    onBlockEnter(item: TimelineRenderBlock, event: Event): void {
        if (item.tier === 'wide') {
            this.popover.set(null);
            return;
        }
        const target = event.currentTarget as HTMLElement | null;
        if (!target) {
            return;
        }
        const rect = target.getBoundingClientRect();
        const width = 248;
        const estHeight = 132;
        // The EPG panel sits at the bottom of the screen, so flip the popover
        // above the block when there isn't room for it below.
        const below = rect.bottom + 8;
        const flipAbove = below + estHeight > window.innerHeight;
        this.popover.set({
            key: item.key,
            title: item.block.program.title,
            desc: item.block.program.desc,
            startMs: item.block.startMs,
            stopMs: item.block.stopMs,
            durationMin: Math.round(item.block.durationMin),
            left: Math.max(
                12,
                Math.min(
                    window.innerWidth - width - 12,
                    rect.left + rect.width / 2 - width / 2
                )
            ),
            top: flipAbove ? Math.max(12, rect.top - estHeight - 8) : below,
        });
    }

    onBlockLeave(): void {
        this.popover.set(null);
    }
}
