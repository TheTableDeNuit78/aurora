import { signal } from '@angular/core';
import type { MiniPlayerObstacles } from '@iptvnator/ui/components/mini-player-keep-clear';
import { isCutInPause } from '../player-controls/web-video-cut-in-pause';
import type { MiniPlayerBox } from './mini-player-box';
import {
    MiniArea,
    MiniCorner,
    MiniDesktopBox,
    clampMiniDesktopBox,
    clearMiniDesktopRect,
    defaultMiniDesktopBox,
    miniDesktopRect,
    nearestMiniCorner,
    readMiniArea,
    readMiniDesktopBox,
    saveMiniDesktopBox,
} from './mini-player-desktop-box';
import { watchMiniObstacles } from './mini-player-obstacle-watch';

/**
 * Whether a picture left by its page goes on in the mini: it plays or waits
 * in pause. Not one still opening, failed, or a film that is over — a live
 * channel never is: its stream may stop and start again.
 */
export function goesOnSmall(
    video: HTMLVideoElement | null | undefined,
    live: boolean
): boolean {
    return (
        !!video &&
        (!video.error || isCutInPause(video)) &&
        video.readyState >= 2 &&
        (live || !video.ended)
    );
}

/**
 * 4b-1 — the PC's mini, where it is (`notes/maquettes-validees/mini.html`,
 * frame 1): its corner and width, kept between two sessions; while it is
 * held by its picture, where the mouse has it and the corner aimed at; while
 * its grip is held, its width. `MiniPlayerService` owns one; it draws the
 * mini at the box this hands it (`place`).
 */
export class MiniDesktopPlace {
    private readonly keptSignal = signal<MiniDesktopBox | null>(null, {
        equal: (a, b) =>
            a === b ||
            (!!a && !!b && a.corner === b.corner && a.width === b.width),
    });
    private readonly aimSignal = signal<MiniCorner | null>(null);
    private readonly gestureSignal = signal<'drag' | 'resize' | null>(null);

    /** The area as the gesture under way read it; null out of a gesture. */
    private heldArea: MiniArea | null = null;

    /** Ends the watch on what it must never cover, while it is small. */
    private unwatch: (() => void) | null = null;

    /** Its corner and width; null out of the PC's mini. */
    readonly kept = this.keptSignal.asReadonly();
    /** While it is held: the corner it would settle in. */
    readonly aim = this.aimSignal.asReadonly();
    /** Under the mouse: lifted (`drag`), or sized (`resize`). */
    readonly gesture = this.gestureSignal.asReadonly();

    constructor(
        private readonly doc: Document,
        private readonly storage: () => Storage | null,
        /** Draws the mini there (the service's box). */
        private readonly place: (box: MiniPlayerBox) => void,
        /** Only the mini moves: never a player in its page. */
        private readonly small: () => boolean,
        /** What it must never cover, while it shows. */
        private readonly obstacles: MiniPlayerObstacles
    ) {}

    /** Made small: the corner and width kept last time, or bottom right. */
    open(): void {
        this.set(
            readMiniDesktopBox(this.storage()) ??
                defaultMiniDesktopBox(readMiniArea(this.doc))
        );
        this.unwatch?.();
        this.unwatch = watchMiniObstacles(this.doc, this.obstacles, () => {
            // Never under the mouse: it settles clear of them (`drop`).
            if (this.gestureSignal() === null) {
                this.refit();
            }
        });
    }

    /** Gone. */
    clear(): void {
        this.keptSignal.set(null);
        this.stop();
    }

    /**
     * Back in its page: a gesture under way is over, without a place to
     * keep, and nothing is kept clear any more.
     */
    stop(): void {
        this.letGo();
        this.unwatch?.();
        this.unwatch = null;
    }

    /**
     * The area under the app's top bar. While the mouse holds the mini, read
     * once for the whole gesture: each move asked the page for it again.
     */
    area(): MiniArea {
        return this.gestureSignal() === null
            ? readMiniArea(this.doc)
            : (this.heldArea ??= readMiniArea(this.doc));
    }

    /** The window changed: the same corner, the width that still fits. */
    refit(): boolean {
        this.heldArea = null;
        const kept = this.keptSignal();
        if (!kept || !this.small()) {
            return false;
        }
        this.set(kept);
        return true;
    }

    /**
     * Held by its picture: it follows the mouse (`x`, `y`, its top left
     * corner, never out of the window); the nearest corner is aimed at.
     */
    drag(x: number, y: number): void {
        const kept = this.keptSignal();
        if (!kept || !this.small()) {
            return;
        }
        this.gestureSignal.set('drag');
        const area = this.area();
        const rect = miniDesktopRect(kept.corner, kept.width, area);
        const right = area.width - rect.width;
        const bottom = area.top + area.height - rect.height;
        const held = {
            x: Math.min(Math.max(0, x), Math.max(0, right)),
            y: Math.min(Math.max(0, y), Math.max(0, bottom)),
            width: rect.width,
            height: rect.height,
        };
        this.place({ x: held.x, y: held.y, width: held.width });
        this.aimSignal.set(nearestMiniCorner(held, area));
    }

    /** Let go: it settles in the corner aimed at, kept for the next time. */
    drop(): void {
        const kept = this.keptSignal();
        const corner = this.aimSignal();
        this.letGo();
        if (!kept) {
            return;
        }
        this.set({ corner: corner ?? kept.corner, width: kept.width });
        this.save();
    }

    /** Its grip: a new width, its corner kept (saved at the end, `save`). */
    resize(box: MiniDesktopBox, save = false): void {
        if (!this.keptSignal() || !this.small()) {
            return;
        }
        if (save) {
            this.letGo();
            this.set(box);
            this.save();
        } else {
            this.gestureSignal.set('resize');
            this.set(box);
        }
    }

    /** Out of the mouse's hands. */
    private letGo(): void {
        this.aimSignal.set(null);
        this.gestureSignal.set(null);
        this.heldArea = null;
    }

    private set(box: MiniDesktopBox): void {
        const area = this.area();
        const placed = clampMiniDesktopBox(box, area);
        const rect = clearMiniDesktopRect(
            miniDesktopRect(placed.corner, placed.width, area),
            this.obstacles
                .elements()
                .map((element) => element.getBoundingClientRect()),
            area
        );
        this.keptSignal.set(placed);
        this.place({ x: rect.x, y: rect.y, width: rect.width });
    }

    private save(): void {
        const kept = this.keptSignal();
        if (kept) {
            saveMiniDesktopBox(this.storage(), kept);
        }
    }
}
