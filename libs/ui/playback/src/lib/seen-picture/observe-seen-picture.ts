/**
 * Idea 50: what a stream really sends, read on the picture it shows — never
 * on its name. The size comes from the `<video>`; the images per second from
 * the frames themselves (`requestVideoFrameCallback`), a second or two of
 * them, then nothing runs any more. Nothing is asked of the provider.
 */
export interface SeenPicture {
    readonly width: number;
    readonly height: number;
    /** 24, 25, 30, 50, 60…; null when the frames never agree on one. */
    readonly frameRate: number | null;
}

/** The rates pictures are made at: 23.976, 29.97 and 59.94 are said rounded. */
const FRAME_RATES = [24, 25, 30, 48, 50, 60, 100, 120];
/** 24 and 25 are 4 % apart; a stream's own clock is never 1.5 % wrong. */
const RATE_TOLERANCE = 0.015;
/** Frames one reading spans; two in a row have to give the same rate. */
const FRAMES_PER_READING = 24;
/** Frames looked at before the size is said alone. */
const MAX_FRAMES = 300;
/** A longer step between two frames is a jump in the stream, not its rate. */
const LONGEST_STEP_S = 0.2;

function knownRate(rate: number): number | null {
    return (
        FRAME_RATES.find(
            (known) => Math.abs(rate / known - 1) < RATE_TOLERANCE
        ) ?? null
    );
}

const droppedFrames = (video: HTMLVideoElement): number =>
    video.getVideoPlaybackQuality?.().droppedVideoFrames ?? 0;

/**
 * The images per second of what `video` plays, by its frames' own times: a
 * slow page, another speed or a paused player change nothing to them. A
 * reading that lost frames is thrown away: it would tell half the rate.
 * Returns the stop callback.
 */
function readFrameRate(
    video: HTMLVideoElement,
    onRate: (rate: number | null) => void
): () => void {
    if (typeof video.requestVideoFrameCallback !== 'function') {
        onRate(null);
        return () => undefined;
    }
    let first: VideoFrameCallbackMetadata | null = null;
    let last: VideoFrameCallbackMetadata | null = null;
    let dropped = 0;
    let before: number | null = null;
    let framesLeft = MAX_FRAMES;
    const startAt = (frame: VideoFrameCallbackMetadata) => {
        first = frame;
        dropped = droppedFrames(video);
    };
    const onFrame = (_now: number, frame: VideoFrameCallbackMetadata): void => {
        const step = last
            ? (frame.mediaTime - last.mediaTime) /
              (frame.presentedFrames - last.presentedFrames)
            : 0;
        last = frame;
        if (!first || !(step > 0 && step < LONGEST_STEP_S)) startAt(frame);
        else {
            const frames = frame.presentedFrames - first.presentedFrames;
            if (frames >= FRAMES_PER_READING) {
                const rate =
                    droppedFrames(video) === dropped
                        ? knownRate(
                              frames / (frame.mediaTime - first.mediaTime)
                          )
                        : null;
                if (rate !== null && rate === before) return onRate(rate);
                before = rate;
                startAt(frame);
            }
        }
        if (--framesLeft === 0) return onRate(null);
        handle = video.requestVideoFrameCallback(onFrame);
    };
    let handle = video.requestVideoFrameCallback(onFrame);
    return () => video.cancelVideoFrameCallback(handle);
}

/**
 * Says once what any `<video>` under `element` shows, and again only for a
 * larger picture: a stream that starts small to start fast is not a small
 * channel. The events are caught on the way down, as `observeVideoAspect`:
 * they do not bubble. A radio, with no picture, says nothing.
 * Returns the stop callback.
 */
export function observeSeenPicture(
    element: HTMLElement,
    onSeen: (picture: SeenPicture) => void
): () => void {
    let largest = 0;
    let current: HTMLVideoElement | null = null;
    let stopReading = (): void => undefined;
    const read = (video: HTMLVideoElement) => {
        const { videoWidth: width, videoHeight: height } = video;
        if (width * height <= largest) return;
        largest = width * height;
        current = video;
        stopReading();
        stopReading = readFrameRate(video, (frameRate) =>
            onSeen({ width, height, frameRate })
        );
    };
    const onEvent = ({ type, target }: Event) => {
        if (!(target instanceof HTMLVideoElement)) return;
        // Another element took over before the first one's reading ended.
        if (type === 'playing' && current && target !== current) largest = 0;
        read(target);
    };
    element.addEventListener('playing', onEvent, true);
    element.addEventListener('resize', onEvent, true);
    for (const video of Array.from(element.querySelectorAll('video'))) {
        if (!video.paused) read(video);
    }
    return () => {
        element.removeEventListener('playing', onEvent, true);
        element.removeEventListener('resize', onEvent, true);
        stopReading();
    };
}
