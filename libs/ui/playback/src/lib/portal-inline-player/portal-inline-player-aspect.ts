/**
 * The shape of the sheet player's box (H26-5-4): the image's own, read from
 * the `<video>` the web engines render into, so a 2.39:1 film fills its
 * stage instead of sitting letterboxed in a 16:9 box.
 */

/** Before the image says its shape, and for engines without a `<video>`. */
export const DEFAULT_INLINE_PLAYER_ASPECT = 16 / 9;
/** A narrower image keeps a 4:3 box, so the control bar keeps its width. */
export const MIN_INLINE_PLAYER_ASPECT = 4 / 3;

/** The box's ratio for a `width` × `height` image; null while unknown. */
export function inlinePlayerAspect(
    width: number,
    height: number
): number | null {
    if (
        !Number.isFinite(width) ||
        !Number.isFinite(height) ||
        width <= 0 ||
        height <= 0
    ) {
        return null;
    }
    // Three decimals: a sub-pixel change of the stream does not move the box.
    return (
        Math.round(Math.max(width / height, MIN_INLINE_PLAYER_ASPECT) * 1000) /
        1000
    );
}

/**
 * Reports the shape of the image any `<video>` under `element` shows, now and
 * whenever it changes (`loadedmetadata`, `resize`: neither bubbles, so they
 * are caught on the way down). A source change keeps the last shape until the
 * next image says its own: the box does not jump between two episodes.
 * Returns the stop callback.
 */
export function observeVideoAspect(
    element: HTMLElement,
    onAspect: (aspect: number) => void
): () => void {
    const read = (video: HTMLVideoElement) => {
        const aspect = inlinePlayerAspect(video.videoWidth, video.videoHeight);
        if (aspect !== null) {
            onAspect(aspect);
        }
    };
    const onEvent = (event: Event) => {
        if (event.target instanceof HTMLVideoElement) {
            read(event.target);
        }
    };
    element.addEventListener('loadedmetadata', onEvent, true);
    element.addEventListener('resize', onEvent, true);
    for (const video of Array.from(element.querySelectorAll('video'))) {
        read(video);
    }
    return () => {
        element.removeEventListener('loadedmetadata', onEvent, true);
        element.removeEventListener('resize', onEvent, true);
    };
}
