import { DatePipe } from '@angular/common';
import {
    afterRenderEffect,
    ChangeDetectionStrategy,
    Component,
    computed,
    ElementRef,
    inject,
    input,
    linkedSignal,
    output,
    Signal,
    viewChildren,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { NetworkAbsences } from '@iptvnator/services';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { channelInitials } from '@iptvnator/shared/m3u-utils';
import { LogoLoadedDirective } from '@iptvnator/pipes';
import { TranslatePipe } from '@ngx-translate/core';
import { TimelineRenderBlock } from '../epg-timeline/epg-timeline-render.util';
import {
    buildGuideRowBlocks,
    EPG_GUIDE_BLOCK_GAP_PX,
    EPG_GUIDE_ZOOM_DEFAULT,
    EpgGuideDayAxis,
    EpgGuideDensity,
    guideBlocksCutLeft,
    guideBlocksCutRight,
    guideBlocksNear,
    type GuideHeldWords,
    guideTrackWidthPx,
    guideWordsHeld,
} from './epg-guide-layout.util';
import type { EpgGuideRowStatus } from './epg-guide-rows';
import { EpgGuideCatchUp, EpgGuideChannel } from './epg-guide-source';

const sameKeys = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((key, i) => key === b[i]);

/** An opening guide says where it will be, then where it is: a hair apart. */
const nearPx = (a = NaN, b = NaN) => Object.is(a, b) || Math.abs(a - b) <= 0.5;
const sameWords = (
    a: ReadonlyMap<string, GuideHeldWords>,
    b: ReadonlyMap<string, GuideHeldWords>
) =>
    a.size === b.size &&
    [...a].every(([key, { start, end }]) => {
        const other = b.get(key);
        return nearPx(start, other?.start) && nearPx(end, other?.end);
    });

/**
 * One channel row: the sticky channel cell and the lane with positioned
 * programme cards. Layout is recomputed only when its own inputs change, so a
 * 2000-row guide re-lays-out one row per programme batch, not the grid.
 */
@Component({
    selector: 'app-epg-guide-row',
    imports: [
        DatePipe,
        LogoLoadedDirective,
        MatIconModule,
        MatTooltipModule,
        TranslatePipe,
    ],
    templateUrl: './epg-guide-row.component.html',
    styleUrl: './epg-guide-row.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        class: 'epg-guide-row',
        role: 'row',
        '[class.is-active]': 'active()',
        '[class.is-focused]': 'rowFocused()',
        '[class.is-compact]': 'density() === "compact"',
    },
})
export class EpgGuideRowComponent {
    readonly channel = input.required<EpgGuideChannel>();
    readonly programs = input<readonly EpgProgram[]>([]);
    readonly status = input<EpgGuideRowStatus>('idle');
    readonly axis = input.required<EpgGuideDayAxis>();
    readonly hourWidthPx = input(EPG_GUIDE_ZOOM_DEFAULT);
    readonly nowMs = input(0);
    readonly offsetMinutes = input(0);
    readonly catchUp = input<EpgGuideCatchUp>();
    readonly active = input(false);
    readonly density = input<EpgGuideDensity>('comfortable');
    readonly rowFocused = input(false);
    readonly focusedBlock = input<number | null>(null);
    /**
     * Where the visible lane ends. The signal itself, not its value: a scroll
     * changes it on every frame, and a row only marks its programmes again
     * when another one crosses the edge (`rightCut`).
     */
    readonly visibleEnd = input<Signal<number>>();
    /**
     * Where it starts, the signal too: the row draws what is near (`drawn`) and
     * marks what began before it (`leftCut`).
     */
    readonly visibleStart = input<Signal<number>>();
    /** Where it started when it last rested, the signal too (`held`). */
    readonly restStart = input<Signal<number>>();
    /** And where it ended then (`held`). */
    readonly restEnd = input<Signal<number>>();
    /** Whether the guide is on the page (`EpgGuideKeptDirective`), a signal too. */
    readonly shown = input<Signal<boolean>>();
    /**
     * True when this row owns the grid's single `tabindex="0"` — the shell
     * hands it to the focused row, else the playing one, else the first, so
     * Tab always reaches the grid.
     */
    readonly tabbable = input(false);

    /** Single click on the channel cell or the on-now card. */
    readonly channelActivated = output<void>();
    /** Double click: activate and close the guide. */
    readonly channelCommitted = output<void>();
    readonly detailsRequested = output<TimelineRenderBlock>();
    readonly watchRequested = output<TimelineRenderBlock>();
    /**
     * A pointer landed on a grid cell: the block's index, or `null` for the
     * channel cell. The shell moves its keyboard focus there so the roving
     * tabindex follows the mouse.
     */
    readonly focusRequested = output<number | null>();

    private readonly absences = inject(NetworkAbsences);
    /**
     * The address whose picture did not load. Kept by address, not as a
     * flag: a row given another channel shows its logo again, with nothing
     * to reset. A guide opened again asks for it once more, as a new one; so
     * does a missing network, back.
     */
    private readonly failedLogo = linkedSignal<string, string | null>({
        source: () => `${this.absences.rounds()} ${this.shown()?.()}`,
        computation: () => null,
    });
    /** The channel's logo; none if it failed to load: then its letters. */
    readonly logoAddresses = computed(() => {
        const url = this.channel().logoUrl;
        return url && url !== this.failedLogo() ? [url] : [];
    });
    /** « TF1 », « DA1 », « EU » — the Direct list's rule (`channelInitials`). */
    readonly initials = computed(() => channelInitials(this.channel().name));

    readonly blocks = computed(() => {
        const catchUp = this.catchUp();
        return buildGuideRowBlocks(this.programs(), {
            axis: this.axis(),
            hourWidthPx: this.hourWidthPx(),
            nowMs: this.nowMs(),
            offsetMinutes: this.offsetMinutes(),
            canWatch:
                catchUp &&
                ((program) => catchUp.canWatch(this.channel(), program)),
        });
    });
    /** The programmes near the visible lane: a scroll draws the next ones. */
    readonly drawn = computed(
        () =>
            guideBlocksNear(
                this.blocks(),
                this.visibleStart()?.() ?? 0,
                this.visibleEnd()?.() ?? 0,
                this.focusedBlock()
            ),
        {
            equal: (a, b) =>
                a.length === b.length &&
                a.every(({ item }, i) => item === b[i].item),
        }
    );
    readonly trackWidthPx = computed(() =>
        guideTrackWidthPx(this.axis(), this.hourWidthPx())
    );
    /** The programmes begun before the visible lane (« ‹ 20:00 – 20:45 »). */
    readonly leftCut = computed(
        () =>
            guideBlocksCutLeft(
                this.blocks(),
                this.visibleStart()?.() ?? 0,
                this.visibleEnd()?.() ?? 0
            ),
        { equal: sameKeys }
    );
    /**
     * Their words, beside the channel column while the lane rests; in compact
     * rows, those of the programmes across its end too, before that end.
     */
    readonly held = computed(
        () =>
            guideWordsHeld(
                this.blocks(),
                this.restStart()?.() ?? 0,
                this.restEnd()?.() ?? 0,
                this.density()
            ),
        { equal: sameWords }
    );
    /** The programmes that go on past the visible lane (« 22:40 – 23:05 › »). */
    readonly rightCut = computed(
        () => guideBlocksCutRight(this.blocks(), this.visibleEnd()?.() ?? 0),
        { equal: sameKeys }
    );
    /**
     * The hatched band of Idée 2 (`guide-tv.html`, `.vide`): from the end of
     * the provider's last programme of the day to the end of the lane, with
     * the time it stops at (« Votre fournisseur ne donne rien après 21:30 »).
     * Only once the row is loaded, and never for a day it fills to the end.
     */
    readonly tail = computed(() => {
        if (this.status() !== 'loaded') return null;
        let last: TimelineRenderBlock | null = null;
        for (const item of this.blocks()) {
            if (!last || item.block.stopMs > last.block.stopMs) last = item;
        }
        if (!last || last.block.stopMs >= this.axis().endMs) return null;
        const leftPx = last.leftPx + last.widthPx + EPG_GUIDE_BLOCK_GAP_PX;
        const widthPx = this.trackWidthPx() - leftPx;
        return widthPx > 0
            ? { leftPx, widthPx, afterMs: last.block.stopMs }
            : null;
    });
    readonly showEmpty = computed(
        () =>
            this.status() === 'none' ||
            (this.status() === 'loaded' && this.blocks().length === 0)
    );
    /**
     * C65 A (5): a loaded row with nothing in it is the provider's answer
     * (« Votre fournisseur ne donne pas de programme pour cette chaîne »);
     * a channel without a guide key was never asked, and keeps IPTVnator's
     * words. Only a real failure says the guide could not load.
     */
    readonly emptyKey = computed(() =>
        this.status() === 'loaded'
            ? 'EPG.GUIDE.NO_PROVIDER_PROGRAMME'
            : 'EPG.GUIDE.NO_PROGRAMME_INFO_LONG'
    );
    readonly isLoading = computed(() => this.status() === 'loading');

    /** This row holds the roving `tabindex="0"` while it is focused or picked. */
    private readonly roving = computed(
        () => this.tabbable() || this.rowFocused()
    );
    readonly channelTabIndex = computed(() =>
        this.roving() && this.focusedBlock() === null ? 0 : -1
    );

    /** The cards of `drawn`, in its order. */
    private readonly cards = viewChildren<ElementRef<HTMLElement>>('card');

    constructor() {
        // On the cards, not in the template: there, each programme crossing an
        // edge had its whole row checked again, all along a scroll sideways.
        afterRenderEffect({
            write: () => {
                const drawn = this.drawn();
                const left = this.leftCut();
                const right = this.rightCut();
                this.cards().forEach(({ nativeElement: { classList } }, i) => {
                    const key = drawn[i]?.item.key ?? '';
                    classList.toggle('is-cut-left', left.includes(key));
                    classList.toggle('is-cut-right', right.includes(key));
                });
            },
        });
    }

    blockTabIndex(index: number): number {
        return this.roving() && this.focusedBlock() === index ? 0 : -1;
    }

    onLogoError(url: string): void {
        this.failedLogo.set(url);
    }

    onChannelClick(event: MouseEvent): void {
        this.focusRequested.emit(null);
        this.activateGesture(event);
    }

    onBlockClick(
        item: TimelineRenderBlock,
        index: number,
        event: MouseEvent
    ): void {
        this.focusRequested.emit(index);
        if (item.block.when === 'now') {
            this.activateGesture(event);
        } else {
            this.detailsRequested.emit(item);
        }
    }

    onBlockDoubleClick(item: TimelineRenderBlock): void {
        if (item.block.when === 'now') {
            this.commitGesture();
        }
    }

    commitGesture(): void {
        this.channelCommitted.emit();
    }

    private activateGesture(event: MouseEvent): void {
        if (event.detail > 1) return;
        this.channelActivated.emit();
    }

    onWatchClick(event: Event, item: TimelineRenderBlock): void {
        event.stopPropagation();
        this.watchRequested.emit(item);
    }
}
