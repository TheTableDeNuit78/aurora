import { FocusMonitor } from '@angular/cdk/a11y';
import {
    afterNextRender,
    computed,
    DestroyRef,
    effect,
    ElementRef,
    inject,
    Injectable,
    Injector,
    RendererFactory2,
    Signal,
    signal,
    untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { afterTheImage } from '@iptvnator/pipes';
import {
    EpgPreferencesService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import {
    focusIfFocusLost,
    isTypingInInput,
    WorkspaceHeaderAction,
    WorkspaceHeaderContextService,
} from '@iptvnator/portal/shared/util';
import { whenIdle } from '@iptvnator/portal/xtream/data-access';
import { phoneUpright } from '@iptvnator/ui/components';
import {
    type EpgGuideSearchHit,
    EpgProgrammeDialogService,
    holdEpgGuideStyles,
    persistEpgGuideDockCollapsed,
    restoreEpgGuideDockCollapsed,
} from '@iptvnator/ui/epg';
import { XtreamEpgGuideSourceService } from './xtream-epg-guide-source.service';

const ACTION = 'xtream-epg-guide';
/** Well after the click on a channel: its first image comes first. */
const READY_AFTER_MS = 2000;

@Injectable()
export class XtreamLiveGuideService {
    private readonly source = inject(XtreamEpgGuideSourceService);
    private readonly programmes = inject(EpgProgrammeDialogService);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly preferences = inject(EpgPreferencesService);
    private readonly header = inject(WorkspaceHeaderContextService);
    private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
    private readonly injector = inject(Injector);
    private readonly destroyRef = inject(DestroyRef);
    private readonly focusMonitor = inject(FocusMonitor);
    private readonly headerSlot = this.header.openActionSlot(this.destroyRef);
    private readonly playing = signal<Signal<boolean> | null>(null);
    private returnFocus: HTMLElement | null = null;

    readonly isOpen = signal(false);
    /** Until its first image is there: the player's unseen controls wait. */
    readonly opening = signal(false);
    /** Idea 57: the programme it opened on; none when opened by hand. */
    readonly arrival = signal<EpgGuideSearchHit | null>(null);
    private readonly awaited = signal<{
        readonly hit: EpgGuideSearchHit;
        readonly isItsChannel: () => boolean;
    } | null>(null);
    readonly collapsed = signal(restoreEpgGuideDockCollapsed());
    private readonly enabled = computed(
        () => this.runtime.supportsProviderEpg && this.preferences.enabled()
    );
    private readonly playlistId = computed(() => this.source.playlist()?.id);
    readonly available = computed(
        () => this.enabled() && !!this.playing()?.() && !!this.playlistId()
    );
    /**
     * The account a closed guide stays built for; none once nothing plays, nor
     * behind the mini player, where each page opened would have it work again.
     */
    readonly keptFor = computed(() =>
        this.available() && this.source.isLive()
            ? (this.playlistId() ?? null)
            : null
    );

    /** What the guide opens on is read: it is built, off the page. */
    readonly built = signal(false);

    constructor() {
        effect((onCleanup) => {
            const playlistId = this.playlistId();
            if (!playlistId || !this.enabled()) return;
            const action: WorkspaceHeaderAction = {
                id: ACTION,
                owner: { provider: 'xtreams', playlistId, section: 'live' },
                icon: 'grid_view',
                tooltipKey: 'TOP_MENU.OPEN_EPG_GUIDE',
                ariaLabelKey: 'TOP_MENU.OPEN_EPG_GUIDE',
                active: this.isOpen,
                disabled: () => !this.available(),
                hidesContextPanel: this.isOpen,
                run: () => {
                    if (this.header.action() === action) this.toggle();
                },
            };
            this.headerSlot.set(action);
            onCleanup(() =>
                untracked(() => {
                    this.headerSlot.set(null);
                    this.close();
                })
            );
        });
        effect(() => {
            if (!this.available()) untracked(() => this.close());
        });
        effect(() => {
            const awaited = this.awaited();
            if (!awaited || !this.available() || !awaited.isItsChannel())
                return;
            untracked(() => {
                this.awaited.set(null);
                this.open();
                this.arrival.set(this.isOpen() ? awaited.hit : null);
            });
        });
        this.destroyRef.onDestroy(() => this.source.close());
        this.makeReady();
    }

    bind(playing: Signal<boolean>): void {
        this.playing.set(playing);
    }

    open(): void {
        if (
            this.destroyRef.destroyed ||
            this.isOpen() ||
            !this.available() ||
            this.blocked()
        )
            return;
        const focused = document.activeElement;
        this.returnFocus =
            focused instanceof HTMLElement && focused !== document.body
                ? focused
                : null;
        this.source.open();
        this.opening.set(true);
        afterTheImage(window, () => this.opening.set(false));
        this.isOpen.set(true);
        afterNextRender(
            () =>
                this.element.nativeElement
                    .querySelector<HTMLElement>('.epg-guide-host')
                    ?.focus(),
            { injector: this.injector }
        );
    }

    /**
     * On a programme found on « À la télé », once its channel has its place:
     * an account's first start asks the provider before anything plays, and
     * there is no guide over nothing. Another channel, a refusal: no guide.
     */
    openAt(hit: EpgGuideSearchHit, isItsChannel: () => boolean): void {
        this.awaited.set({ hit, isItsChannel });
    }

    close(): void {
        if (!this.isOpen()) return;
        const focused = document.activeElement;
        const dialogClosed = this.programmes.ownedAfterClosed(focused);
        const restoreFocus =
            !!dialogClosed ||
            (focused instanceof Element &&
                !!focused.closest(
                    '.epg-guide-host, app-epg-guide-now-playing'
                ));
        this.isOpen.set(false);
        this.arrival.set(null);
        this.source.close();
        if (restoreFocus && !this.destroyRef.destroyed) {
            const previous = this.returnFocus;
            const workspace = this.element.nativeElement.closest<HTMLElement>(
                'main.workspace-content'
            );
            const handoff = () => {
                if (this.destroyRef.destroyed || this.isOpen()) return;
                focusIfFocusLost(previous, this.focusMonitor);
                focusIfFocusLost(
                    document.querySelector<HTMLElement>(
                        `[data-test-id="${ACTION}"]`
                    ),
                    this.focusMonitor
                );
                focusIfFocusLost(workspace, this.focusMonitor);
            };
            if (dialogClosed)
                dialogClosed
                    .pipe(takeUntilDestroyed(this.destroyRef))
                    .subscribe(() => queueMicrotask(handoff));
            else afterNextRender(handoff, { injector: this.injector });
        }
    }

    toggle(): void {
        if (this.isOpen()) this.close();
        else this.open();
    }

    setCollapsed(collapsed: boolean): void {
        this.collapsed.set(collapsed);
        persistEpgGuideDockCollapsed(collapsed);
    }

    handleKey(event: KeyboardEvent): void {
        const escapeDock =
            event.key === 'Escape' &&
            this.isOpen() &&
            event.target instanceof Element &&
            this.element.nativeElement.contains(event.target) &&
            !!event.target.closest('app-epg-guide-now-playing');
        if (
            event.defaultPrevented ||
            event.ctrlKey ||
            event.metaKey ||
            event.altKey ||
            isTypingInInput(event) ||
            (!escapeDock && event.key.toLowerCase() !== 'g') ||
            (!this.isOpen() && !this.available()) ||
            this.blocked() ||
            event
                .composedPath()
                .some(
                    (target) =>
                        target instanceof Element &&
                        target.matches('.cdk-overlay-pane')
                )
        )
            return;
        if (escapeDock) this.close();
        else if (!event.repeat) this.toggle();
        event.preventDefault();
    }

    closeOnFullscreen(): void {
        if (document.fullscreenElement) this.close();
    }

    /** What its opening needs, done while nobody waits. No guide on a phone. */
    private makeReady(): void {
        const phone = phoneUpright();
        const renderers = inject(RendererFactory2);
        const whenQuiet = (task: () => void): (() => void) => {
            const wait = setTimeout(
                () =>
                    whenIdle(() => {
                        if (!this.destroyRef.destroyed) task();
                    }),
                READY_AFTER_MS
            );
            return () => clearTimeout(wait);
        };
        // 5-GUIDE-FEUILLES-DE-DIRECT-F7: its style sheets come in and stay as
        // long as Direct does, so neither its opening nor its closing restyles
        // the page for them.
        let held = false;
        effect((onCleanup) => {
            if (held || phone() || !this.available()) return;
            const hold = () => {
                if (held) return;
                held = true;
                this.destroyRef.onDestroy(holdEpgGuideStyles(renderers));
            };
            onCleanup(whenQuiet(hold));
        });
        // 5-GUIDE-EMISSIONS-LUES-AU-SURVOL-F5: its rows, with what this PC
        // knows of them; none behind the mini player. One that fails is read
        // at the opening, as before.
        effect((onCleanup) => {
            this.source.opensOn();
            if (phone() || !this.keptFor() || this.isOpen()) return;
            let isDue = true;
            const build = () => {
                if (!isDue || this.destroyRef.destroyed || this.built()) return;
                const f3 = globalThis as unknown as Record<string, unknown>;
                const video = document.querySelector('video');
                const lost = () =>
                    video?.getVideoPlaybackQuality().droppedVideoFrames ?? 0;
                const before = lost();
                const start = performance.now();
                let last = start;
                let worst = 0;
                const image = () => {
                    const now = performance.now();
                    worst = Math.max(worst, now - last);
                    last = now;
                    if (now - start < 800) requestAnimationFrame(image);
                    else {
                        f3['__f3Pire'] = worst;
                        f3['__f3Perdues'] = lost() - before;
                    }
                };
                requestAnimationFrame(image);
                if (f3['__f3Temoin']) return;
                f3['__f3Bati'] = 1;
                this.source.holdRows();
                this.built.set(true);
            };
            const cancel = whenQuiet(
                () =>
                    void this.source
                        .readAhead()
                        .catch(() => undefined)
                        .then(() => whenIdle(build))
            );
            onCleanup(() => {
                isDue = false;
                cancel();
            });
        });
        effect(() => {
            if (!this.keptFor()) this.built.set(false);
        });
    }

    private blocked(): boolean {
        return (
            !!document.fullscreenElement ||
            !!this.element.nativeElement.closest('[inert]') ||
            !!document.querySelector(
                '.cdk-overlay-pane [role="dialog"], .cdk-overlay-pane [role="menu"]'
            )
        );
    }
}
