const releasedVideos = new WeakSet<HTMLVideoElement>();

interface WebKitPictureInPictureVideo extends HTMLVideoElement {
    readonly webkitPresentationMode?: string;
    webkitSetPresentationMode?: (mode: 'inline') => void;
}

/** Release a legacy/native video that will never be used by this host again. */
export function releaseVideoPictureInPicture(
    video: HTMLVideoElement | null | undefined
): void {
    if (!video || releasedVideos.has(video)) {
        return;
    }
    releasedVideos.add(video);
    // Vendor/native entry requests are not owned by the shared controller.
    // A pending request can enter after teardown. Keep a one-shot listener on
    // only the retired video, with no timer, document listener, or host capture.
    video.addEventListener(
        'enterpictureinpicture',
        () => exitOwnedPictureInPicture(video),
        { once: true }
    );
    exitOwnedPictureInPicture(video);
    releaseWebKitPictureInPicture(video);
}

function releaseWebKitPictureInPicture(
    video: WebKitPictureInPictureVideo
): void {
    if (typeof video.webkitSetPresentationMode !== 'function') return;
    // WebKit uses one event for inline, fullscreen, and PiP. Only consume the
    // retired-video listener when a late PiP entry actually arrives.
    const onPresentationChange = () => {
        if (video.webkitPresentationMode !== 'picture-in-picture') return;
        video.removeEventListener(
            'webkitpresentationmodechanged',
            onPresentationChange
        );
        exitWebKitPictureInPicture(video);
    };
    video.addEventListener(
        'webkitpresentationmodechanged',
        onPresentationChange
    );
    exitWebKitPictureInPicture(video);
}

function exitWebKitPictureInPicture(video: WebKitPictureInPictureVideo): void {
    try {
        if (video.webkitPresentationMode === 'picture-in-picture') {
            video.webkitSetPresentationMode?.('inline');
        }
    } catch {
        // WebKit's synchronous API can reject presentation changes at teardown.
    }
}

/**
 * 3R-FILM-PETITE-FENETRE-REPART-PAS-SEUL-F1: the video whose small window
 * waits for the next one. A cut film starts again in a new `<video>`, and
 * Chromium lets that one in without a click only while the old one is still
 * there. Closed with the old one, the window left the film's sound alone.
 */
let held: HTMLVideoElement | null = null;

/** The film starts again in a new `<video>`: its small window stays open. */
export function holdPictureInPicture(host: Element): void {
    const video = host.querySelector('video');
    if (!video || video.ownerDocument.pictureInPictureElement !== video) return;
    held = video;
    // He closes it meanwhile: nothing opens it again.
    video.addEventListener(
        'leavepictureinpicture',
        () => {
            if (held === video) held = null;
        },
        { once: true }
    );
}

/** Its small window waits for the next video: emptied, it would close it. */
export function holdsPictureInPicture(video: HTMLVideoElement): boolean {
    return video === held;
}

/** The new `<video>` has its first metadata: the window held is its own. */
export async function takeHeldPictureInPicture(
    video: HTMLVideoElement
): Promise<void> {
    const before = held;
    if (!before || before === video) return;
    held = null;
    try {
        await video.requestPictureInPicture();
        // Gone while it entered: nobody else would close it.
        if (!video.isConnected) exitOwnedPictureInPicture(video);
    } catch {
        exitOwnedPictureInPicture(before);
    }
}

/** Nothing starts again there any more: the window held closes. */
export function dropHeldPictureInPicture(): void {
    const video = held;
    held = null;
    if (video) exitOwnedPictureInPicture(video);
}

export function exitOwnedPictureInPicture(video: HTMLVideoElement): void {
    if (video === held) return;
    try {
        const ownerDocument = video.ownerDocument;
        if (
            ownerDocument.pictureInPictureElement !== video ||
            typeof ownerDocument.exitPictureInPicture !== 'function'
        ) {
            return;
        }
        void Promise.resolve(ownerDocument.exitPictureInPicture()).then(
            () => undefined,
            () => undefined
        );
    } catch {
        // PiP teardown is best-effort during target replacement.
    }
}
