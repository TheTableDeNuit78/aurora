/** The box a film's picture fits in, above the bar (CSS pixels). */
const BOX_WIDTH = 192;
const BOX_HEIGHT = 108;

/** A small picture of the film, and the size it shows at (idea 36). */
export interface FilmPicture {
    readonly canvas: HTMLCanvasElement;
    readonly width: number;
    readonly height: number;
}

/** Whether the video holds a frame of where it says it is. */
function hasFrame(video: HTMLVideoElement): boolean {
    return (
        video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        !video.seeking &&
        video.videoWidth > 0 &&
        video.videoHeight > 0
    );
}

/**
 * Draws the video's current frame at the film's own shape, `scale` canvas
 * pixels per CSS pixel. Null when there is no frame to draw. A film from
 * another origin taints the canvas: it still shows, and nothing reads it.
 */
export function drawFilmPicture(
    video: HTMLVideoElement,
    scale: number
): FilmPicture | null {
    if (!hasFrame(video)) {
        return null;
    }
    const fit = Math.min(
        BOX_WIDTH / video.videoWidth,
        BOX_HEIGHT / video.videoHeight
    );
    const width = Math.round(video.videoWidth * fit);
    const height = Math.round(video.videoHeight * fit);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    // Made here, it carries no component's scope: no stylesheet reaches it.
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    try {
        const context = canvas.getContext('2d');
        if (!context) {
            return null;
        }
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
    } catch {
        return null;
    }
    return { canvas, width, height };
}

/**
 * Called as a film opens, before its first frame shows. The first picture
 * drawn from a film makes the graphics card get ready, and the film that
 * played stood still for 0.3 s meanwhile: one point of it is drawn now, for
 * nobody. Never emptied here: the drawing would be dropped with it.
 */
export function prepareFilmPictures(video: HTMLVideoElement): void {
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 9;
    try {
        canvas
            .getContext('2d')
            ?.drawImage(video, 0, 0, canvas.width, canvas.height);
    } catch {
        // The film opens all the same.
    }
}

/** Gives the picture's memory back at once, without waiting for the GC. */
export function dropFilmPicture(picture: FilmPicture): void {
    picture.canvas.width = 0;
    picture.canvas.height = 0;
}
