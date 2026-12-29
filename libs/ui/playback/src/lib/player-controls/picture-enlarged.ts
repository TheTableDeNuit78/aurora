import { phoneApp } from '@iptvnator/shared/interfaces';
import { PLAYED_BY_ANDROID } from '../phone-player/phone-video.model';
import {
    hasPictureBars,
    measurePictureBars,
    type PictureBars,
    type PictureBarsAnswer,
    type PictureStill,
} from './picture-bars';
import { drawnOver } from './picture-drawn-over';
import { enlargedFormat, pictureRatioOf } from './picture-format';
import type { PlayerControlsCommands } from './player-controls.model';

/**
 * Idea 3: « Enlarged » cuts the bars this film has. They are measured once,
 * when it is asked for, never while the film plays by itself (C624, option C,
 * not taken). Whatever does not tell in time leaves the cut of the widest
 * film, as before.
 */

/** Past it, the press answers with the cut of the widest film. */
const PATIENCE_MS = 400;
/**
 * For the photo of a film Android plays. Android always answers, with it or
 * with nothing: a slow phone gets the right cut late, not a wrong one that
 * nothing puts right afterwards (its photo came after 1.6 to 2.7 s).
 */
const ANDROID_PATIENCE_MS = 5000;
/** The size of a still: a 1080p picture, one pixel in two. */
const STILL = { width: 960, height: 540 };
/** The shapes films and series are made in; another one was misread. */
const SHAPES = { narrowest: 1.25, widest: 2.85 };

/** The picture on the screen: its place, and what the screen leaves out. */
interface ShownPicture {
    readonly place: DOMRectReadOnly;
    /** The share of the file's height, then width, off screen on each side. */
    readonly hidden: { readonly height: number; readonly width: number };
}

/**
 * Gives `set` the format to draw for the one asked: the enlarged one waits
 * for its measure, and `set` hears nothing when there is no longer anything
 * to change. `bars` is null for the other formats, and when nothing tells.
 */
export function choosePictureFormat(
    commands: PlayerControlsCommands,
    format: string,
    set: (format: string, bars: PictureBars | null) => void = (chosen) =>
        commands.setAspectRatio(chosen)
): void {
    if (format !== 'zoom' || !commands.measurePictureBars) {
        set(format, null);
        return;
    }
    void commands.measurePictureBars().then((bars) => {
        if (bars !== 'keep') {
            set(enlargedFormat(bars), bars);
        }
    });
}

/** The bars of the picture the element shows now. */
export async function readPictureBars(
    video: HTMLVideoElement
): Promise<PictureBarsAnswer> {
    const ratio = pictureRatioOf(video);
    if (ratio === undefined) {
        return null;
    }
    const film = video.currentSrc;
    const bars = await barsOf(video, ratio);
    if (bars === 'keep' || video.currentSrc !== film) {
        return 'keep';
    }
    return bars && isFilmShape(bars, ratio) ? bars : null;
}

async function barsOf(
    video: HTMLVideoElement,
    ratio: number
): Promise<PictureBarsAnswer> {
    if (PLAYED_BY_ANDROID.has(video)) {
        return inTime(filmBars(), ANDROID_PATIENCE_MS);
    }
    const own = ownStill(video);
    return own
        ? measurePictureBars(own)
        : inTime(photographedBars(video, ratio));
}

/** A film Android plays: its photo has all of it, and nothing over it. */
async function filmBars(): Promise<PictureBarsAnswer> {
    const still = await phoneApp()?.photograph?.();
    return still ? measurePictureBars(still) : null;
}

/** Whether what is left between the bars has the shape of a film. */
function isFilmShape(bars: PictureBars, ratio: number): boolean {
    const shape = (ratio * (1 - 2 * bars.width)) / (1 - 2 * bars.height);
    return (
        !hasPictureBars(bars) ||
        (shape > SHAPES.narrowest && shape < SHAPES.widest)
    );
}

/**
 * The element's own picture. The PC app's page, opened from a file, reads a
 * film unless its provider sends it on to another address; a browser's, only a
 * channel or a film its own server gives.
 */
function ownStill(video: HTMLVideoElement): PictureStill | null {
    try {
        const canvas = document.createElement('canvas');
        canvas.width = STILL.width;
        canvas.height = STILL.height;
        const context = canvas.getContext('2d');
        if (!context) {
            return null;
        }
        context.drawImage(video, 0, 0, STILL.width, STILL.height);
        return context.getImageData(0, 0, STILL.width, STILL.height);
    } catch {
        // A film this page may show, not read.
        return null;
    }
}

/** The app's photo of its window (PC, phone), for a film the page may not read. */
async function photographedBars(
    video: HTMLVideoElement,
    ratio: number
): Promise<PictureBarsAnswer> {
    if (video.dataset['pictureFormat'] === 'zoom') {
        // Its bars are already off the screen: what it cuts stays.
        return 'keep';
    }
    const photograph =
        window.electron?.photographPicture ?? phoneApp()?.photograph;
    const shown = shownPicture(video, ratio);
    if (
        !shown ||
        typeof photograph !== 'function' ||
        // The mini out of the app plays in a window of its own.
        video.ownerDocument.defaultView !== window
    ) {
        return null;
    }
    const { left, top, right, bottom } = shown.place;
    const over = drawnOver(video, shown.place);
    const still = await photograph({
        left: left / window.innerWidth,
        top: top / window.innerHeight,
        right: right / window.innerWidth,
        bottom: bottom / window.innerHeight,
    });
    const seen = still && measurePictureBars(still, over);
    return seen
        ? {
              height: ofTheFile(seen.height, shown.hidden.height),
              width: ofTheFile(seen.width, shown.hidden.width),
          }
        : null;
}

/** A bar seen on the screen, as a share of the whole file. */
function ofTheFile(seen: number, hidden: number): number {
    // Nothing seen: whatever the screen leaves out is not known to be a bar.
    return seen === 0 ? 0 : hidden + seen * (1 - 2 * hidden);
}

/** Where the picture is, whole or filled; the stretched ones fill their box. */
function shownPicture(
    video: HTMLVideoElement,
    ratio: number
): ShownPicture | null {
    const box = video.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) {
        return null;
    }
    const screen = box.width / box.height;
    switch (video.dataset['pictureFormat']) {
        case undefined: {
            const width = Math.min(box.width, box.height * ratio);
            const height = width / ratio;
            return {
                place: new DOMRect(
                    box.left + (box.width - width) / 2,
                    box.top + (box.height - height) / 2,
                    width,
                    height
                ),
                hidden: { height: 0, width: 0 },
            };
        }
        case 'cover':
            return {
                place: box,
                hidden: {
                    height: Math.max(0, (1 - ratio / screen) / 2),
                    width: Math.max(0, (1 - screen / ratio) / 2),
                },
            };
        default:
            return { place: box, hidden: { height: 0, width: 0 } };
    }
}

function inTime(
    answer: Promise<PictureBarsAnswer>,
    patience = PATIENCE_MS
): Promise<PictureBarsAnswer> {
    return new Promise((resolve) => {
        const late = setTimeout(() => resolve(null), patience);
        void answer
            .catch(() => null)
            .then((value) => {
                clearTimeout(late);
                resolve(value);
            });
    });
}
