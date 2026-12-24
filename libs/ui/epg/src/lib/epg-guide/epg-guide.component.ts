import {
    CdkVirtualScrollViewport,
    ScrollingModule,
} from '@angular/cdk/scrolling';
import { DatePipe } from '@angular/common';
import {
    afterNextRender,
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    computed,
    DestroyRef,
    effect,
    ElementRef,
    HostListener,
    inject,
    Injector,
    input,
    OnDestroy,
    OnInit,
    output,
    signal,
    untracked,
    viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { normalizeDateLocale } from '@iptvnator/pipes';
import { SettingsStore, injectTranslationTick } from '@iptvnator/services';
import { EpgProgram, epgProviderClockMs } from '@iptvnator/shared/interfaces';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { EpgDateNavigationDirection } from '../epg-date';
import { TimelineRenderBlock } from '../epg-timeline/epg-timeline-render.util';
import {
    injectEpgGuideDialogs,
    searchHitMatchesRow,
} from './epg-guide-dialog.controller';
import { EpgGuideFocusController } from './epg-guide-focus.controller';
import { EpgGuideKeyboardController } from './epg-guide-keyboard.controller';
import {
    EPG_GUIDE_CHANNEL_COLUMN_PX,
    EpgGuideDensity,
    EpgGuideSpan,
} from './epg-guide-layout.util';
import { EpgGuideProgramsService } from './epg-guide-programs.service';
import type { EpgGuideRowStatus } from './epg-guide-rows';
import { EpgGuideRowComponent } from './epg-guide-row.component';
import { EpgGuideCountPipe } from './epg-guide-count.pipe';
import { createEpgGuideRowActivation } from './epg-guide-row-activation';
import { EpgGuideSearchController } from './epg-guide-search.controller';
import {
    EPG_GUIDE_SOURCE,
    EpgGuideChannel,
    EpgGuideSearchHit,
} from './epg-guide-source';
import { EpgGuideToolbarComponent } from './epg-guide-toolbar.component';
import { EpgGuideViewState } from './epg-guide-view-state';
import {
    EpgGuideViewportController,
    essai,
} from './epg-guide-viewport.controller';

/**
 * Multi-channel programme guide. Reads everything from `EPG_GUIDE_SOURCE`;
 * owns the rows, the keyboard focus and the viewport, and delegates the view
 * state (day, span, density, filters, clock) and the programme dialogs to
 * their own controllers. Rows are virtualised; the channel column and the
 * ruler are sticky.
 */
@Component({
    selector: 'app-epg-guide',
    imports: [
        DatePipe,
        EpgGuideCountPipe,
        MatButtonModule,
        MatIconModule,
        ScrollingModule,
        TranslatePipe,
        EpgGuideRowComponent,
        EpgGuideToolbarComponent,
    ],
    providers: [EpgGuideProgramsService],
    templateUrl: './epg-guide.component.html',
    styleUrl: './epg-guide.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EpgGuideComponent implements OnInit, OnDestroy {
    private readonly source = inject(EPG_GUIDE_SOURCE);
    private readonly programsService = inject(EpgGuideProgramsService);
    private readonly settingsStore = inject(SettingsStore);
    private readonly dialog = inject(MatDialog);
    private readonly translate = inject(TranslateService);
    private readonly destroyRef = inject(DestroyRef);
    private readonly injector = inject(Injector);
    private readonly changeDetector = inject(ChangeDetectorRef);
    private readonly hostElement = inject<ElementRef<HTMLElement>>(ElementRef);

    /** Idea 57: the programme it opens on, instead of now. */
    readonly arrival = input<EpgGuideSearchHit | null>(null);
    readonly close = output<void>();
    /**
     * Fired after `source.activate()` for hosts that want to observe a
     * switch made from the guide (analytics, for one); the M3U
     * host reacts through the store instead and leaves it unbound.
     */
    readonly channelActivated = output<string>();
    private readonly rowActivation = createEpgGuideRowActivation(
        this.source,
        () => this.rows(),
        (id) => this.channelActivated.emit(id),
        () => {
            if (!this.destroyRef.destroyed) this.close.emit();
        }
    );

    readonly viewport = viewChild<CdkVirtualScrollViewport>('viewport');

    /** Day, span, density, filters, clock and the derived day geometry. */
    readonly view = new EpgGuideViewState(!this.source.deferredCoverage);
    readonly spanHours = this.view.spanHours;
    readonly zoom = this.view.zoom;
    readonly density = this.view.density;
    readonly onlyWithEpg = this.view.onlyWithEpg;
    readonly filter = this.view.filter;
    readonly rowHeightPx = this.view.rowHeightPx;
    /** The rows around those on screen: drawn once the first image is there. */
    readonly nearRows = signal(true);

    private readonly languageTick = injectTranslationTick();
    readonly currentLocale = computed(() => {
        this.languageTick();
        return normalizeDateLocale(
            this.translate.currentLang || this.translate.defaultLang
        );
    });
    readonly offsetMinutes = this.settingsStore.resolvedEpgOffsetMinutes;
    readonly scopes = this.source.scopes;
    readonly scopeId = this.source.scopeId;
    readonly activeChannelId = this.source.activeChannelId;
    readonly coverageFilterAvailable = computed(
        () =>
            this.source.deferredCoverage ||
            this.programsService.coverageLoaded()
    );
    readonly coverageStatus = computed(() =>
        this.source.deferredCoverage
            ? this.programsService.coverageStatus()
            : 'idle'
    );
    private readonly search = new EpgGuideSearchController(
        this.source.searchPrograms?.bind(this.source)
    );
    readonly searchEnabled = this.search.enabled;
    readonly searchQuery = this.search.query;
    readonly searchResults = this.search.results;
    readonly searchProgress = this.search.progress;
    readonly searchStatus = this.search.status;
    readonly searchPanelVisible = this.search.panelVisible;
    readonly catchUp = this.source.catchUp;
    readonly channelColumnPx = EPG_GUIDE_CHANNEL_COLUMN_PX;

    readonly totalCount = computed(() => this.source.channels().length);
    readonly rows = computed(() =>
        this.view.filterRows(
            this.source.channels(),
            (channelId) => this.programsService.isCovered(channelId),
            this.source.numberByDisplayedOrder
        )
    );
    readonly activeRowIndex = computed(() => {
        const activeId = this.activeChannelId();
        return activeId === null
            ? -1
            : this.rows().findIndex((channel) => channel.id === activeId);
    });

    private readonly keyboard = new EpgGuideKeyboardController({
        rowCount: () => this.rows().length,
        blockCount: (row) => this.blocksFor(row).length,
        activeRow: () => this.activeRowIndex(),
        isBlocked: () => this.dialog.openDialogs.length > 0,
        isOwnedTarget: (target) => this.ownsTarget(target),
        play: (row) => this.commitRow(this.rows()[row]),
        details: (row, block) =>
            this.openDetails(this.rows()[row], this.blocksFor(row)[block]),
        revealFocus: () => this.viewportController.revealFocus(this.focus()),
        jumpNow: () => this.jumpNow(),
        stepDay: (direction) => this.stepDay(direction),
        close: () => this.close.emit(),
        dismiss: () => this.dialogs.closeSheet(),
    });
    readonly focus = this.keyboard.focus;
    /**
     * The row that carries the grid's single `tabindex="0"`: the focused one,
     * else the playing one, else the first — so Tab always reaches the grid,
     * and lands where the keyboard left off. A focus left behind by a filter
     * that dropped its row falls back too, or nothing would be tabbable.
     */
    readonly tabbableRow = computed(() => {
        const fallback = Math.max(0, this.activeRowIndex());
        const row = this.focus()?.row ?? fallback;
        return row < this.rows().length ? row : fallback;
    });

    private readonly viewportController = new EpgGuideViewportController({
        guideElement: () => this.hostElement.nativeElement,
        viewport: () => this.viewport(),
        rows: () => this.rows(),
        rowHeightPx: () => this.rowHeightPx(),
        channelColumnPx: () => this.channelColumnPx,
        blocksFor: (row) => this.blocksFor(row),
        activeRow: () => this.activeRowIndex(),
        arrivalRow: () => {
            const hit = this.arrival();
            return hit ? this.dialogs.rowOf(hit) : -1;
        },
        openingLeftPx: () => this.openingLeftPx(),
        ensureLoaded: (channels) => this.programsService.ensureLoaded(channels),
        setScrollLeft: (left) => this.view.scrollLeft.set(left),
        setLaneWidth: (px) =>
            this.changeZoom(() => this.view.laneWidthPx.set(px)),
        drawNearRows: (drawn) => this.nearRows.set(drawn),
        afterRender: (callback) => this.afterNextGuideRender(callback),
    });

    private readonly focusController = new EpgGuideFocusController({
        focus: this.focus,
        rows: this.rows,
        blocksFor: (row) => this.blocksFor(row),
        trackProgrammes: (id) => this.programsFor(id),
        statusFor: (id) => this.statusFor(id),
        restoreFocus: (focus, deferDomFocus) =>
            this.viewportController.restoreFocus(focus, deferDomFocus),
        focusRow: (row) => this.viewportController.focusRovingTargetOnRow(row),
    });

    private readonly dialogs = injectEpgGuideDialogs({
        rows: () => this.rows(),
        offsetMinutes: () => this.offsetMinutes(),
        focusRow: (rowIndex) => this.revealRow(rowIndex),
        activate: (channel) => this.activateRow(channel, true),
        catchUp: () => this.catchUp,
        isChannelVisible: this.source.isChannelVisible?.bind(this.source),
        schedule: (row) => this.programsFor(row.id),
    });

    constructor() {
        this.keyboard.watchTooltips(this.destroyRef, (e) => this.onKeydown(e));
        effect(() => {
            const axis = this.view.axis();
            const offset = this.offsetMinutes();
            const now = this.source.programsExpireAt ? this.view.nowMs() : null;
            untracked(() => {
                this.programsService.setWindow(
                    epgProviderClockMs(axis.startMs, offset),
                    epgProviderClockMs(axis.endMs, offset)
                );
                this.viewportController.loadRenderedRange();
                if (now !== null)
                    this.programsService.refreshExpiredCoverage(now);
            });
        });
        effect(() => this.focusController.observeProgrammes());
        effect(() => {
            this.source.revision?.();
            const rows = this.rows();
            untracked(() => {
                this.focusController.reconcileRows(rows);
                this.viewportController.loadRenderedRange();
            });
        });
        if (this.source.revision) {
            effect(() => {
                this.source.revision?.();
                untracked(() => {
                    this.dialogs.checkVisibility();
                    this.search.setQuery(this.search.query());
                });
            });
        }
        this.viewportController.follow(this.destroyRef, () => this.arrive());
    }

    /**
     * Run `callback` after the next render. The callers register from CDK
     * and RxJS callbacks, outside any template event: zone.js used to follow
     * those with a tick, but without it registering a render hook schedules
     * no render, so the guide also marks itself for one.
     */
    private afterNextGuideRender(callback: () => void): void {
        afterNextRender(callback, { injector: this.injector });
        this.changeDetector.markForCheck();
    }

    /** The day it opens on, before its first render asks for programmes. */
    ngOnInit(): void {
        if (essai() > 0 && this.arrival()) this.openingLeftPx();
    }

    ngOnDestroy(): void {
        this.dialogs.close();
        this.view.destroy();
        this.search.destroy();
    }

    /**
     * The grid's keys are handled at the document, so the focused cell needs no
     * listener of its own — but it must own the DOM focus, or a screen reader
     * would still announce whatever the user tabbed from. The roving
     * `tabindex="0"` moves with the signal, so the element to focus only exists
     * after the next render — after N's smooth jump, once its row is rendered.
     */
    @HostListener('document:keydown', ['$event'])
    onKeydown(event: KeyboardEvent): void {
        if (!this.keyboard.handle(event)) return;
        event.preventDefault();
        this.viewportController.focusRovingTargetOnRow(this.tabbableRow());
    }

    readonly trackRow = (_index: number, channel: EpgGuideChannel): string =>
        this.source.numberByDisplayedOrder
            ? channel.id
            : `${channel.number}:${channel.id}`;

    programsFor(channelId: string): readonly EpgProgram[] {
        return this.programsService.programsFor(channelId);
    }

    statusFor(channelId: string): EpgGuideRowStatus {
        return this.programsService.statusFor(channelId);
    }

    focusedBlockFor(row: number): number | null {
        return this.focusController.blockFor(row);
    }

    /** Pointer focus: the roving tabindex follows the mouse, without scrolling. */
    focusCell(row: number, block: number | null): void {
        const focused = this.focus();
        if (focused?.row === row && focused.block === block) return;
        this.focus.set({ row, block });
    }

    stepDay(direction: EpgDateNavigationDirection): void {
        this.view.stepDay(direction);
        this.focus.set(null);
    }

    jumpNow(animate = true): void {
        this.view.goToToday();
        this.viewportController.scrollToNow(this.view.nowLeftPx(), animate);
    }

    /** The first view: now, or the programme asked for and its sheet. */
    private arrive(): void {
        const hit = this.arrival();
        if (!hit) return this.jumpNow(false);
        this.viewportController.scrollToNow(this.openingLeftPx(), false);
        this.dialogs.openSearchResult(hit);
    }

    /** Where the lane opens: on the programme asked for, its day, else on now. */
    private openingLeftPx(): number | null {
        const hit = this.arrival();
        return hit
            ? this.view.goToProgramme(hit.program, this.offsetMinutes())
            : this.view.nowLeftPx();
    }

    setScope(scopeId: string): void {
        this.source.setScope(scopeId);
        this.focus.set(null);
        // Another list: the old offset would show unrelated channels.
        this.viewportController.placeNewList();
        // Scope-local hits cannot outlive the scope that owns their row IDs.
        // C65 A (2): the one field keeps its words, so the search drops its
        // old hits and runs again in the new scope instead of emptying.
        if (!this.source.searchAcrossScopes)
            this.search.setQuery(this.search.query());
    }

    setOnlyWithEpg(value: boolean): void {
        this.view.onlyWithEpg.set(value);
        this.programsService.setCoverageRequested(value);
        this.viewportController.showNewList();
    }

    setDensity(value: EpgGuideDensity): void {
        this.view.density.set(value);
    }

    /** C65 A (1): « 1 h », « 2 h 30 » or « 5 h » fills the lane. */
    setSpan(hours: EpgGuideSpan): void {
        this.changeZoom(() => this.view.spanHours.set(hours));
    }

    /**
     * Apply a span or lane change, keeping « now » in place while the lane
     * shows it, else the lane's middle (`guideScrollLeftAcrossZoom`).
     */
    private changeZoom(change: () => void): void {
        const from = this.view.zoomFrame();
        change();
        this.viewportController.keepTimeAcrossZoom(from, this.view.zoomFrame());
    }

    /**
     * The focus is not cleared here: `reconcileFocus` moves it to the filtered
     * row's new index, or drops it when the filter hid that channel.
     */
    setFilter(value: string): void {
        const { length } = this.rows();
        this.view.filter.set(value);
        // A letter more that hides no channel: the rows stay.
        if (this.rows().length !== length)
            this.viewportController.showNewList();
    }

    onSearchQueryChange(query: string): void {
        this.search.setQuery(query);
    }

    /**
     * C65 A (2): the one field's words filter the channels too, so they often
     * hide the very channel a hit belongs to. Then the field empties first —
     * the list comes back at that row — and the hit opens with it, focused; a
     * channel the words do not hide is left as it is.
     */
    openSearchResult(hit: EpgGuideSearchHit): void {
        if (this.hiddenByField(hit)) {
            this.clearField(hit);
            if (essai() < 1) {
                this.afterNextGuideRender(() =>
                    this.dialogs.openSearchResult(hit)
                );
                return;
            }
        }
        this.dialogs.openSearchResult(hit);
    }

    /**
     * C65 A (2): the one field holds both words — empty them together. The
     * whole list opens on the channel of `hit`, when there is one.
     */
    clearField(hit?: EpgGuideSearchHit): void {
        this.view.filter.set('');
        this.search.setQuery('');
        this.viewportController.showNewList(hit && this.dialogs.rowOf(hit));
    }

    private hiddenByField(hit: EpgGuideSearchHit): boolean {
        if (hit.channelId === null || !this.filter().trim()) return false;
        const owns = (row: EpgGuideChannel) => searchHitMatchesRow(hit, row);
        return (
            !this.rows().some(owns) &&
            this.view
                .filterRows(
                    this.source.channels(),
                    (channelId) => this.programsService.isCovered(channelId),
                    false,
                    ''
                )
                .some(owns)
        );
    }

    searchHitStartMs(hit: EpgGuideSearchHit): number {
        return this.dialogs.searchHitStartMs(hit);
    }

    openDetails(
        channel: EpgGuideChannel | undefined,
        item: TimelineRenderBlock | undefined
    ): void {
        this.dialogs.openDetails(channel, item);
    }

    watch(channel: EpgGuideChannel, item: TimelineRenderBlock): void {
        this.dialogs.watch(channel, item);
    }

    activateRow(channel: EpgGuideChannel | undefined, watchLive = false): void {
        this.rowActivation.activate(channel, watchLive);
    }

    /** C65 A (4): tuning a channel closes the sheet beside the image. */
    commitRow(channel: EpgGuideChannel | undefined): void {
        this.dialogs.closeSheet();
        this.rowActivation.commit(channel);
    }

    /** A click on a row: it plays, the guide stays open. */
    pointerRow(channel: EpgGuideChannel): void {
        this.dialogs.closeSheet();
        this.rowActivation.pointer(channel);
    }

    /** A double-click on a row: it plays and the guide closes. */
    pointerCommitRow(channel: EpgGuideChannel): void {
        this.dialogs.closeSheet();
        this.rowActivation.pointerCommit(channel);
    }

    /**
     * Whether a key aimed at `target` belongs to the guide. The listener is on
     * the document, so anything focused elsewhere — the docked player, the
     * header — keeps its own keys; only the guide's own subtree and an
     * unfocused page are ours. `document.body` is the target right after the
     * `G` shortcut opened the guide, and a synthetic event carries no target
     * at all.
     */
    private ownsTarget(target: EventTarget | null): boolean {
        if (target === null) return true;
        if (!(target instanceof Node)) return false;
        return (
            target === document.body ||
            target === document.documentElement ||
            this.hostElement.nativeElement.contains(target)
        );
    }

    private revealRow(rowIndex: number): void {
        this.focus.set({ row: rowIndex, block: null });
        this.viewportController.revealFocus(this.focus());
    }

    private blocksFor(row: number): TimelineRenderBlock[] {
        const channel = this.rows()[row];
        const catchUp = this.catchUp;
        return channel
            ? this.view.blocksFor(
                  this.programsService.programsFor(channel.id),
                  this.offsetMinutes(),
                  catchUp && ((program) => catchUp.canWatch(channel, program))
              )
            : [];
    }
}
