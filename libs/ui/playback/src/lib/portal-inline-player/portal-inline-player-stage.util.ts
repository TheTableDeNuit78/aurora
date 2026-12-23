import { MINI_PARKING_CLASS } from './mini-player-parking';

/** Narrowest useful "Up Next" rail; below this the stage stays centered. */
export const UP_NEXT_RAIL_MIN_WIDTH = 320;
/** Keep in sync with `.player-shell__rail`'s `max-width` in the stylesheet. */
export const UP_NEXT_RAIL_MAX_WIDTH = 440;
/** Keep in sync with `.player-shell__viewport--with-rail` in the stylesheet. */
const RAIL_STAGE_PADDING = 12;
const RAIL_STAGE_GAP = 18;

export interface StageSize {
    width: number;
    height: number;
}

/**
 * Width the rail would actually get: the stage minus its docked-mode
 * padding, the 16:9 player sized to the remaining height, and the flex gap.
 * Computed for the docked layout even while centered, so the gate answers
 * "would the rail fit?" rather than "is there slack right now?".
 */
export function upNextRailAvailableWidth(size: StageSize | null): number {
    if (!size || size.height <= 0) {
        return 0;
    }

    const innerWidth = size.width - RAIL_STAGE_PADDING * 2;
    const innerHeight = size.height - RAIL_STAGE_PADDING * 2;
    return innerWidth - (innerHeight * 16) / 9 - RAIL_STAGE_GAP;
}

/**
 * The rail's width: what a 16:9 player leaves it, up to its maximum — the
 * width it always had. An image wider than 16:9 (H26-5-4) takes the room
 * left of the rail, never the rail's own.
 */
export function upNextRailWidth(size: StageSize | null): number {
    return Math.min(
        UP_NEXT_RAIL_MAX_WIDTH,
        Math.max(0, upNextRailAvailableWidth(size))
    );
}

/**
 * Reports the element's border-box size, now and through a ResizeObserver,
 * and returns the disconnect callback. Measuring the border box (not the
 * content box) keeps the value stable when the rail modifier toggles the
 * stage's own padding, so the rail gate cannot oscillate around its threshold.
 *
 * Now, because the observer speaks once the image is laid out: what it says
 * is drawn on the next one, and an episode showed large and alone for one
 * image before « Up Next » came beside it
 * (5-EPISODE-COLONNE-SUIVANTS-1RE-IMAGE-F7). For the same reason the mini's
 * size, away from its page, is not said: the rail waits there, hidden
 * (`portal-inline-player-mini-desktop.scss`), and is back with the player.
 */
export function observeStageSize(
    element: HTMLElement,
    onStageSize: (size: StageSize) => void
): () => void {
    let said: StageSize | null = null;
    const onSize = (size: StageSize) => {
        // The observer's first word repeats the size said now, and a player
        // back from the mini has the one it left: nothing to redraw.
        if (
            (said?.width === size.width && said.height === size.height) ||
            element.closest(`.${MINI_PARKING_CLASS}`)
        ) {
            return;
        }
        said = size;
        onStageSize(size);
    };
    const { width, height } = element.getBoundingClientRect();
    if (width > 0 && height > 0) {
        onSize({ width, height });
    }
    const observer = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) {
            return;
        }

        // `borderBoxSize` is the padding-independent measurement; the
        // `contentRect` fallback covers engines that omit it.
        const borderBox = entry.borderBoxSize?.[0];
        onSize(
            borderBox
                ? { width: borderBox.inlineSize, height: borderBox.blockSize }
                : {
                      width: entry.contentRect.width,
                      height: entry.contentRect.height,
                  }
        );
    });
    observer.observe(element);
    return () => observer.disconnect();
}
