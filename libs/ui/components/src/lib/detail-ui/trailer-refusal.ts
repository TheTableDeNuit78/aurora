/**
 * YouTube's « not here »: 101, 150 and 151, the owner keeps the video to
 * YouTube; 152 and 153, YouTube does not take the page's name. The others (2
 * a wrong address, 5 a playback error, 100 a removed video) would fail there
 * too, and YouTube says so in its own frame.
 */
const ONLY_ON_YOUTUBE: readonly unknown[] = [101, 150, 151, 152, 153];

/** The pace of YouTube's own script (`www-widgetapi.js`). */
const ASK_EVERY_MS = 250;

/** The trailer's address, for a frame that answers the page (`enablejsapi`). */
export function answeringEmbedUrl(embedUrl: string, origin: string): string {
    const url = new URL(embedUrl);
    url.searchParams.set('enablejsapi', '1');
    url.searchParams.set('origin', origin);
    return url.toString();
}

/** The same video on YouTube itself. */
export function youtubeWatchUrl(embedUrl: string): string {
    const videoId = new URL(embedUrl).pathname.split('/').pop() ?? '';
    return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
}

/**
 * Calls `refused` once, when YouTube says the video may only play there. The
 * frame speaks to the page that said « listening », as soon as its player is
 * there, and then says again an error it already had: the page asks until it
 * is answered. Returns what stops it.
 */
export function onTrailerRefused(
    frame: HTMLIFrameElement,
    embedUrl: string,
    refused: () => void
): () => void {
    const youtube = new URL(embedUrl).origin;
    const asking = setInterval(
        () =>
            frame.contentWindow?.postMessage(
                JSON.stringify({ event: 'listening' }),
                '*'
            ),
        ASK_EVERY_MS
    );
    const hear = (message: MessageEvent) => {
        if (
            message.origin !== youtube ||
            message.source !== frame.contentWindow
        ) {
            return;
        }
        clearInterval(asking);
        const said = parse(message.data);
        if (said?.event === 'onError' && ONLY_ON_YOUTUBE.includes(said.info)) {
            stop();
            refused();
        }
    };
    const stop = () => {
        clearInterval(asking);
        window.removeEventListener('message', hear);
    };
    window.addEventListener('message', hear);
    return stop;
}

function parse(data: unknown): { event?: unknown; info?: unknown } | null {
    try {
        return JSON.parse(String(data));
    } catch {
        return null;
    }
}
