import {
    clearNativeVideoSources,
    resolveNativeSourceMimeType,
    setNativeVideoSource,
} from './web-video-native-source.util';

/** What an element says of a film it let go of. */
const LEAVING_EVENTS = [
    'abort',
    'emptied',
    'timeupdate',
    'durationchange',
    'ratechange',
    'pause',
    'progress',
    'suspend',
    'stalled',
    'waiting',
] as const;
/** What its lists of sounds and subtitles say, emptied with it. */
const LIST_EVENTS = ['addtrack', 'removetrack', 'change'] as const;

/**
 * 5-EPISODE-VOISIN-DEMANDE-APRES-LE-DESSIN-F2: the film a player reads, let go
 * of in the click that asks for the next one (`FilmAhead`): its connection
 * closes first, as when its player goes. That player stays until the next is
 * drawn, and hears nothing of it: the 0 of an emptied element would be kept as
 * where the episode was left, its speed and its sounds as chosen anew.
 */
export class FilmLeft {
    private readonly at: number;
    private readonly rate: number;
    private readonly played: boolean;
    private readonly speak: () => void;

    constructor(
        readonly video: HTMLVideoElement,
        readonly url: string
    ) {
        this.at = video.currentTime;
        this.rate = video.playbackRate;
        this.played = !video.paused && !video.ended;
        this.speak = hush(video);
        clearNativeVideoSources(video);
        video.load();
    }

    /**
     * The next one never came: its player goes on from where it was. Told
     * last at its metadata too: there, a player takes a resumed film to the
     * second it opened at, and that one would be kept as his place.
     */
    putBack(): void {
        const { video, url } = this;
        this.speak();
        if (!video.isConnected) return;
        setNativeVideoSource(video, url, resolveNativeSourceMimeType(url));
        video.load();
        const goBack = (): void => {
            video.currentTime = this.at;
        };
        goBack();
        video.addEventListener('loadedmetadata', goBack, { once: true });
        video.playbackRate = this.rate;
        if (this.played) void video.play()?.catch(() => undefined);
    }
}

/** `video` reads `url` itself: no sound relay, no engine in between. */
export function readsAsItIs(
    video: HTMLVideoElement | null,
    url: string
): video is HTMLVideoElement {
    return (
        !!video?.isConnected &&
        video.firstElementChild?.getAttribute('src') === url
    );
}

/** In the capture phase: before each listener of its player. */
function hush(video: HTMLVideoElement): () => void {
    const stop = (event: Event): void => event.stopImmediatePropagation();
    const { textTracks, audioTracks } = video as HTMLVideoElement & {
        readonly audioTracks?: EventTarget;
    };
    const lists = [textTracks, audioTracks];
    for (const event of LEAVING_EVENTS)
        video.addEventListener(event, stop, true);
    for (const list of lists)
        for (const event of LIST_EVENTS)
            list?.addEventListener?.(event, stop, true);
    return () => {
        for (const event of LEAVING_EVENTS)
            video.removeEventListener(event, stop, true);
        for (const list of lists)
            for (const event of LIST_EVENTS)
                list?.removeEventListener?.(event, stop, true);
    };
}
