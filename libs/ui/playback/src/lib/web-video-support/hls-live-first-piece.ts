import Hls, {
    FetchLoader,
    type FragLoadedData,
    type FragmentLoaderConstructor,
    type HlsConfig,
    type LevelDetails,
    type LevelUpdatedData,
    type LoaderCallbacks,
    type LoaderConfiguration,
    type LoaderContext,
    type LoaderStats,
} from 'hls.js';

/**
 * 5-DIRECT-IMAGE-AVANT-LE-MORCEAU-ENTIER-F5: hls.js downloads a whole piece of
 * a channel (8 to 17 s of it) before it shows one picture of it: 175 to 687 ms
 * on six of Hugo's channels (23 Dec 2026). The first piece alone is shown as it
 * comes; the next ones, already ahead of the picture, are downloaded whole as
 * usual, since hls.js still calls this way experimental. Its worker, told once,
 * hands their last picture over apart: the same pictures at the same times.
 */
export const HLS_LIVE_FIRST_PIECE: Partial<HlsConfig> = {
    progressive: true,
    // Or it would jump forward inside the piece once the piece is all there.
    startOnSegmentBoundary: true,
    // hls.js's own player of adverts, on even without any: when the list came
    // before the video was open, it starts the channel again where hls.js
    // would have, not at the place set below.
    enableInterstitialPlayback: false,
};

/** What the first picture is in, and the packets it comes by. */
const FIRST_BYTES = 256 * 1024;
const SMALL_PACKET = 32 * 1024;
const USUAL_PACKET = 128 * 1024;

/**
 * 5-DIRECT-F5: hls.js cuts a piece up 128 KB at a time, so that a first
 * picture of 140 KB waited for the 256th. Its first bytes come by small
 * packets, the others as usual.
 */
class FirstPieceLoader extends FetchLoader {
    override load(
        context: LoaderContext,
        config: LoaderConfiguration,
        callbacks: LoaderCallbacks<LoaderContext>
    ): void {
        const { onProgress, onSuccess } = callbacks;
        if (!onProgress) return super.load(context, config, callbacks);
        let held: Uint8Array[] = [];
        let size = 0;
        let given = 0;
        const give = (
            stats: LoaderStats,
            of: LoaderContext,
            details: Response | XMLHttpRequest | null
        ): void => {
            const packet = new Uint8Array(size);
            let place = 0;
            for (const bytes of held) {
                packet.set(bytes, place);
                place += bytes.byteLength;
            }
            given += size;
            held = [];
            size = 0;
            onProgress(stats, of, packet.buffer, details);
        };
        super.load(
            context,
            { ...config, highWaterMark: 1 },
            {
                ...callbacks,
                onProgress: (stats, of, data, details) => {
                    const bytes = new Uint8Array(data as ArrayBuffer);
                    held.push(bytes);
                    size += bytes.byteLength;
                    if (
                        size >=
                        (given < FIRST_BYTES ? SMALL_PACKET : USUAL_PACKET)
                    )
                        give(stats, of, details);
                },
                onSuccess: (response, stats, of, details) => {
                    if (size) give(stats, of, details);
                    onSuccess(response, stats, of, details);
                },
            }
        );
    }
}

/** Its types say any request; hls.js wants a piece only. */
export const FIRST_PIECE_LOADER =
    FirstPieceLoader as unknown as FragmentLoaderConstructor;

/**
 * Where the channel starts: the start of the piece nearest to `place`, where
 * hls.js would start. It is inside a piece, whose beginning comes first: going
 * back to it each time would show a match up to 17 s later. The nearest is as
 * often ahead, and never closer to the end of the list than two pieces.
 */
function nearestPieceStart(
    details: Pick<LevelDetails, 'fragments' | 'edge' | 'targetduration'>,
    place: number
): number {
    const last = Math.max(place, details.edge - 2 * details.targetduration);
    return details.fragments
        .map(({ start }) => start)
        .filter((start) => start <= last)
        .reduce(
            (nearest, start) =>
                Math.abs(start - place) < Math.abs(nearest - place)
                    ? start
                    : nearest,
            details.fragments[0]?.start ?? place
        );
}

/**
 * Starts the channel on a piece, and moves the video there with its first
 * bytes: hls.js does it only once the piece is all there, and until then the
 * picture would wait at 0, where nothing is held.
 */
export function showFirstPieceAsItComes(
    hls: Hls,
    video: HTMLVideoElement
): void {
    let holdBack: number | undefined;
    // Sent before hls.js picks its first piece, from this very latency.
    const startOnAPiece = (
        _event: string,
        { details }: LevelUpdatedData
    ): void => {
        hls.off(Hls.Events.LEVEL_UPDATED, startOnAPiece);
        const { liveSyncPosition: place, targetLatency } = hls;
        // A low latency channel starts on a part of a piece, a second away.
        if (!details.live || details.partList) return;
        if (place === null || targetLatency === null) return;
        holdBack = details.holdBack || undefined;
        hls.targetLatency =
            targetLatency + place - nearestPieceStart(details, place);
    };
    const goToStart = (): void => {
        // Sound and picture both: `buffered` is what the two have in common.
        if (!video.buffered.length) return;
        hls.off(Hls.Events.BUFFER_APPENDED, goToStart);
        const start = video.buffered.start(0);
        if (video.currentTime < start) video.currentTime = start;
    };
    // Before hls.js asks for the next piece.
    const usualDownloadAgain = (
        _event: string,
        { frag }: FragLoadedData
    ): void => {
        if (frag.type !== 'main' || frag.sn === 'initSegment') return;
        hls.off(Hls.Events.FRAG_LOADED, usualDownloadAgain);
        hls.config.progressive = false;
        hls.config.loader = Hls.DefaultConfig.loader;
        hls.config.fLoader = undefined;
    };
    // The channel started: after a cut, it comes back where it always did.
    const usualPlaceAgain = (): void => {
        if (!hls.hasEnoughToStart) return;
        hls.off(Hls.Events.FRAG_BUFFERED, usualPlaceAgain);
        hls.config.startOnSegmentBoundary = false;
        hls.config.liveSyncDuration = holdBack;
    };
    hls.on(Hls.Events.LEVEL_UPDATED, startOnAPiece);
    hls.on(Hls.Events.BUFFER_APPENDED, goToStart);
    hls.on(Hls.Events.FRAG_LOADED, usualDownloadAgain);
    hls.on(Hls.Events.FRAG_BUFFERED, usualPlaceAgain);
}
