/**
 * YouTube's « not here »: 101, 150 and 151, the owner keeps the video to
 * YouTube, or blocks it in this country (the frame does not say which); 152
 * and 153, YouTube does not take the page's name; 2 and 100, a wrong address
 * and a removed video. Only 5, a playback error, stays in the frame.
 */
const NOT_IN_A_PAGE: readonly unknown[] = [2, 100, 101, 150, 151, 152, 153];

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

/** What YouTube finds for these words: the other trailers of a blocked one. */
export function youtubeSearchUrl(words: string): string {
    return `https://www.youtube.com/results?search_query=${encodeURIComponent(words)}`;
}

/** What the frame says: an event, and what it is about. */
interface Said {
    readonly event?: unknown;
    readonly info?: unknown;
}

const isRefusal = ({ event, info }: Said) =>
    event === 'onError' && NOT_IN_A_PAGE.includes(info);

/** YouTube's state 0: the video is over, its other videos on the screen. */
const isEnd = ({ event, info }: Said) =>
    (event === 'onStateChange' && info === 0) ||
    (event === 'infoDelivery' &&
        (info as { playerState?: unknown } | null)?.playerState === 0);

/** Calls `refused` once, when YouTube says the video does not play here. */
export function onTrailerRefused(
    frame: HTMLIFrameElement,
    embedUrl: string,
    refused: () => void
): () => void {
    return onceSaid(frame, embedUrl, isRefusal, refused);
}

/** Calls `over` once: the video played to its end, or never will here. */
export function onTrailerOver(
    frame: HTMLIFrameElement,
    embedUrl: string,
    over: () => void
): () => void {
    return onceSaid(
        frame,
        embedUrl,
        (said) => isEnd(said) || isRefusal(said),
        over
    );
}

/**
 * Calls `heard` once, at the first word of the frame that `counts`. It speaks
 * to the page that said « listening », as soon as its player is there, and
 * then says again an error it already had: the page asks until it is answered.
 * Returns what stops it.
 */
function onceSaid(
    frame: HTMLIFrameElement,
    embedUrl: string,
    counts: (said: Said) => boolean,
    heard: () => void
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
        if (said && counts(said)) {
            stop();
            heard();
        }
    };
    const stop = () => {
        clearInterval(asking);
        window.removeEventListener('message', hear);
    };
    window.addEventListener('message', hear);
    return stop;
}

function parse(data: unknown): Said | null {
    try {
        return JSON.parse(String(data));
    } catch {
        return null;
    }
}
