import { DOCUMENT } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    ElementRef,
    EmbeddedViewRef,
    TemplateRef,
    ViewContainerRef,
    computed,
    inject,
    input,
    viewChild,
} from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { formatTime } from '../player-controls/controls-format.utils';
import { noteMiniOut } from '../web-player-view/film-in-sight';
import { playerRemoteIn } from '../player-controls/player-remote';
import { AppAway } from './app-away';
import { MiniFloat } from './inline-player-mini-float';
import {
    MINI_DESKTOP_CORNERS,
    MiniCorner,
    MiniDesktopBox,
    MiniRect,
    miniDesktopRect,
    resizeMiniDesktopBox,
} from './mini-player-desktop-box';
import { MINI_PARKING_CLASS, MiniPlayerService } from './mini-player.service';

/** Under this, a mouse that moved still clicks. */
const DRAG_SLOP = 4;
/** mini.html:123 — the words sit 10 px above the guide they name. */
const LABEL_GAP = 10;

const CORNER_KEYS: Record<MiniCorner, string> = {
    'top-left': 'PORTALS.MINI_DESKTOP.CORNER_TOP_LEFT',
    'top-right': 'PORTALS.MINI_DESKTOP.CORNER_TOP_RIGHT',
    'bottom-left': 'PORTALS.MINI_DESKTOP.CORNER_BOTTOM_LEFT',
    'bottom-right': 'PORTALS.MINI_DESKTOP.CORNER_BOTTOM_RIGHT',
};

interface MiniDesktopGesture {
    readonly kind: 'drag' | 'resize';
    readonly pointerId: number;
    readonly x: number;
    readonly y: number;
    /** Where the mini's top left corner was, and its kept box. */
    readonly left: number;
    readonly top: number;
    readonly box: MiniDesktopBox;
    moved: boolean;
}

export interface MiniDesktopGuide {
    readonly corner: MiniCorner;
    readonly rect: MiniRect;
}

/** « 58:12 / 2:05:00 »; nothing before a duration is known. */
export function miniDesktopTime(
    time: { current: number; duration: number } | null
): string {
    return time
        ? `${formatTime(time.current)} / ${formatTime(time.duration)}`
        : '';
}

/**
 * The grip faces the area's middle (mini.html:128: top right while the mini
 * goes bottom left), on the picture's top: pulled toward the middle, the
 * mini grows, its own corner staying where it is.
 */
export function miniDesktopGripSide(corner: MiniCorner): 'left' | 'right' {
    return corner === 'top-left' || corner === 'bottom-left' ? 'right' : 'left';
}

/**
 * 4b-1 — what lies over the PC's mini-player (`notes/maquettes-validees/
 * mini.html`, frame 1, l. 86-98 and 125-139): the « Direct » pill of a
 * channel, the size grip, the shade, the title and its line, the thin bar,
 * then the row under the picture — pause, the time, « Agrandir », close.
 * Held by its picture, the mini follows the mouse while four dashed guides
 * show the corners it can settle in, the nearest one aimed at and named
 * (« lâche ici : en bas à gauche »); let go, it settles there. The guides
 * live in `.mini-parking`, beside the player: the lifted mini (`scale`)
 * would carry them with it.
 */
@Component({
    selector: 'app-inline-player-mini-desktop',
    templateUrl: './inline-player-mini-desktop.component.html',
    styleUrl: './inline-player-mini-desktop.component.scss',
    imports: [TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        class: 'mini-desk',
        'data-testid': 'mini-desktop',
        '(pointerdown)': 'onPointerDown($event)',
        '(pointermove)': 'onPointerMove($event)',
        '(pointerup)': 'onPointerUp($event)',
        '(pointercancel)': 'onPointerUp($event)',
        '(lostpointercapture)': 'onPointerUp($event)',
    },
})
export class InlinePlayerMiniDesktopComponent {
    readonly paused = input(false);
    /** 0 → 1: the film's reading, or the programme's for a channel. */
    readonly progress = input(0);
    /** Seconds, for « 58:12 / 2:05:00 »; null: no time shown. */
    readonly time = input<{ current: number; duration: number } | null>(null);
    readonly title = input('');
    /** Under the title: the episode, the year, or the channel's name. */
    readonly line = input<string | null>(null);
    /** A channel of Direct: the pill (mini.html:127). */
    readonly live = input(false);
    /** A channel without its guide: neither bar nor time. */
    readonly showProgress = input(true);

    private readonly service = inject(MiniPlayerService);
    private readonly document = inject(DOCUMENT);
    private readonly host: HTMLElement = inject(ElementRef).nativeElement;
    // Not `#guides`: in the template it would hide the `guides()` signal.
    private readonly guidesTemplate =
        viewChild.required<TemplateRef<unknown>>('guidesTemplate');
    private readonly guidesAnchor = viewChild.required('guidesAnchor', {
        read: ViewContainerRef,
    });
    private guidesView: EmbeddedViewRef<unknown> | null = null;
    private gesture: MiniDesktopGesture | null = null;
    private readonly translate = inject(TranslateService);
    /** 4b-1 b — the mini out of the app, while Aurora is away. */
    private float: MiniFloat | null = null;

    readonly timeText = computed(() => miniDesktopTime(this.time()));
    readonly gripSide = computed(() =>
        miniDesktopGripSide(this.service.pc.kept()?.corner ?? 'bottom-right')
    );
    readonly aim = this.service.pc.aim;
    /** The four corners the mini can settle in, at its size, while held. */
    readonly guides = computed<readonly MiniDesktopGuide[]>(() => {
        const box = this.service.pc.kept();
        if (!box || this.service.pc.gesture() !== 'drag') {
            return [];
        }
        const area = this.service.pc.area();
        return MINI_DESKTOP_CORNERS.map((corner) => ({
            corner,
            rect: miniDesktopRect(corner, box.width, area),
        }));
    });
    /** « lâche ici : … », over the aimed guide (under it if no room). */
    readonly label = computed(() => {
        const aim = this.aim();
        const guide = this.guides().find((one) => one.corner === aim);
        if (!aim || !guide) {
            return null;
        }
        const left = aim === 'top-left' || aim === 'bottom-left';
        const view = this.document.defaultView;
        const width = view?.innerWidth ?? 0;
        return {
            corner: CORNER_KEYS[aim],
            bottom: guide.rect.y - LABEL_GAP,
            left: left ? guide.rect.x : null,
            right: left ? null : width - guide.rect.x - guide.rect.width,
        };
    });

    constructor() {
        // 4b-1 b — Aurora away (reduced, or another window in front): the
        // mini goes out of the app, over the other windows (frame 2); back
        // in front, it comes back in. Electron only (its little window).
        const electron = this.document.defaultView?.electron;
        const away =
            electron?.setMiniFloatOnTop && electron.focusAppWindow
                ? new AppAway(this.document, (gone) =>
                      gone ? this.openFloat() : this.closeFloat()
                  )
                : null;
        inject(DestroyRef).onDestroy(() => {
            this.hideGuides();
            away?.destroy();
            this.closeFloat();
        });
    }

    expand(): void {
        this.service.expand();
    }

    close(): void {
        this.service.close();
    }

    toggle(): void {
        this.service.togglePlay();
    }

    onPointerDown(event: PointerEvent): void {
        const target = event.target as Element | null;
        const onGrip = !!target?.closest?.('[data-testid="mini-resize"]');
        const box = this.service.pc.kept();
        const placed = this.service.box();
        if (
            event.button !== 0 ||
            !box ||
            !placed ||
            this.gesture ||
            (!onGrip && target?.closest?.('button, .mini-desk__row'))
        ) {
            return;
        }
        this.gesture = {
            kind: onGrip ? 'resize' : 'drag',
            pointerId: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            left: placed.x,
            top: placed.y,
            box,
            moved: false,
        };
        try {
            this.host.setPointerCapture?.(event.pointerId);
        } catch {
            // A pointer the browser no longer knows: the gesture goes on.
        }
        event.preventDefault();
    }

    onPointerMove(event: PointerEvent): void {
        const gesture = this.gesture;
        if (!gesture || event.pointerId !== gesture.pointerId) {
            return;
        }
        const dx = event.clientX - gesture.x;
        const dy = event.clientY - gesture.y;
        if (!gesture.moved && Math.hypot(dx, dy) < DRAG_SLOP) {
            return;
        }
        gesture.moved = true;
        if (gesture.kind === 'drag') {
            this.service.pc.drag(gesture.left + dx, gesture.top + dy);
            this.showGuides();
        } else {
            this.service.pc.resize(
                resizeMiniDesktopBox(
                    gesture.box,
                    dx,
                    dy,
                    this.service.pc.area()
                )
            );
        }
    }

    onPointerUp(event: PointerEvent): void {
        const gesture = this.gesture;
        if (!gesture || event.pointerId !== gesture.pointerId) {
            return;
        }
        this.gesture = null;
        this.hideGuides();
        if (!gesture.moved) {
            return;
        }
        if (gesture.kind === 'drag') {
            this.service.pc.drop();
        } else {
            const box = this.service.pc.kept();
            if (box) {
                this.service.pc.resize(box, true);
            }
        }
    }

    /**
     * 4b-1 b — the little window over the other windows: the same mini, its
     * picture copied from the `<video>` that goes on playing in Aurora.
     */
    private openFloat(): void {
        const view = this.document.defaultView;
        const electron = view?.electron;
        if (!view || !electron || (this.float && !this.float.closed)) {
            return;
        }
        const text = (key: string): string => this.translate.instant(key);
        const style = view.getComputedStyle(this.host);
        // Idea 2: the big player's commands, whichever it is by then.
        const remote = () => playerRemoteIn(this.service.element);
        this.float = MiniFloat.open({
            opener: view,
            video: () => this.service.element?.querySelector('video') ?? null,
            read: () => ({
                title: this.title(),
                line: this.line(),
                live: this.live(),
                showProgress: this.showProgress(),
                progress: this.progress(),
                time: this.timeText(),
                canSeek: remote()?.canSeek() ?? false,
                next: remote()?.next() ?? null,
                subtitles: remote()?.subtitles() ?? null,
            }),
            texts: {
                live: text('WORKSPACE.DASHBOARD.TYPE_LIVE'),
                play: text('EMBEDDED_MPV.PLAYER.PLAY'),
                pause: text('EMBEDDED_MPV.PLAYER.PAUSE'),
                mute: text('EMBEDDED_MPV.PLAYER.MUTE'),
                unmute: text('EMBEDDED_MPV.PLAYER.UNMUTE'),
                onTop: text('PORTALS.MINI_FLOAT.ALWAYS_ON_TOP'),
                openApp: text('PORTALS.MINI_FLOAT.OPEN_APP'),
                close: text('PORTALS.CLOSE_PLAYER'),
                back: text('EMBEDDED_MPV.PLAYER.BACK_10_SECONDS'),
                forward: text('EMBEDDED_MPV.PLAYER.FORWARD_10_SECONDS'),
                nextEpisode: text('EMBEDDED_MPV.PLAYER.NEXT_EPISODE'),
                nextChannel: text('PORTALS.MINI_FLOAT.NEXT_CHANNEL'),
                subtitles: text('EMBEDDED_MPV.PLAYER.SUBTITLES'),
            },
            actions: {
                togglePlay: () => this.service.togglePlay(),
                close: () => this.service.close(),
                openApp: () => void electron.focusAppWindow?.(),
                pin: (onTop) =>
                    electron.setMiniFloatOnTop?.(onTop) ??
                    Promise.resolve(false),
                seekBy: (seconds) => remote()?.seekBy(seconds),
                next: () => remote()?.playNext(),
                toggleSubtitles: () => remote()?.toggleSubtitles(),
            },
            onPointer: electron.onMiniFloatPointer ?? null,
            progressColor: style.getPropertyValue('--pc-progress'),
            fontFamily: style.fontFamily,
        });
        noteMiniOut(this.float);
    }

    private closeFloat(): void {
        const float = this.float;
        this.float = null;
        noteMiniOut(null);
        float?.close();
    }

    /** The guides' nodes into the parking, under the mini (drawn first). */
    private showGuides(): void {
        if (this.guidesView) {
            return;
        }
        const parking = this.host.closest(`.${MINI_PARKING_CLASS}`);
        if (!parking) {
            return;
        }
        const view = this.guidesAnchor().createEmbeddedView(
            this.guidesTemplate()
        );
        view.detectChanges();
        const first = parking.firstChild;
        for (const node of view.rootNodes as Node[]) {
            parking.insertBefore(node, first);
        }
        this.guidesView = view;
    }

    private hideGuides(): void {
        const view = this.guidesView;
        this.guidesView = null;
        if (view) {
            for (const node of view.rootNodes as ChildNode[]) {
                node.remove();
            }
            view.destroy();
        }
    }
}
