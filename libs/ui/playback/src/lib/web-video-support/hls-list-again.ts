import type {
    LevelDetails,
    LoaderCallbacks,
    LoaderConfiguration,
    MediaFragment,
    PlaylistLoaderConstructor,
    PlaylistLoaderContext,
} from 'hls.js';

/** A session changes a piece's folder, or what follows « ? », not its file. */
function fileOf(address = ''): string {
    return address.replace(/[?#].*$/, '').replace(/^.*\//, '');
}

/**
 * The pieces hls.js holds the list of. Null when no other list can be compared
 * with it: names that repeat, or a low latency one, whose next state hls.js
 * asks for by address.
 */
function piecesHeld(details?: LevelDetails): MediaFragment[] | null {
    if (!details || details.canBlockReload) return null;
    const files = details.fragments.map(({ relurl }) => fileOf(relurl));
    return new Set(files).size < files.length ? null : details.fragments;
}

/** The pieces a list names: the number of the first, and their addresses. */
function piecesGiven(list: string): { first: number; addresses: string[] } {
    const first = /^#EXT-X-MEDIA-SEQUENCE:\s*(\d+)/m.exec(list);
    return {
        first: Number(first?.[1] ?? 0),
        addresses: list.match(/^[^#\s].*$/gm) ?? [],
    };
}

/**
 * DEFAUT-CHAINE-REFUSEE-RECHARGEE-TROP-TOT-F3: a provider sends a channel's
 * list to an address of its own, for a session, that hls.js reads every ten
 * seconds. Refused there three times (TF1, 28 Dec 2026), the channel was loaded
 * again from its source, which answered at once: the 20 s of picture it still
 * held were thrown away, and its speed with them.
 *
 * Here the list alone is asked at the source again, and hls.js goes on with
 * what it holds. Given to it only when it goes on from the one before: another
 * numbering would put the pieces at the wrong place.
 */
export class HlsListAgain {
    /** The channel's address gives its pieces, and they go on from ours. */
    private comparable = false;
    /** Where the source sent last: hls.js keeps asking at its first address. */
    private address: string | null = null;
    private fromSource = false;

    /** `source`: the address the provider gave, before any redirect. */
    constructor(private readonly source: string) {}

    /** The next list is asked at the source, if its answer can be compared. */
    askSource(): void {
        this.fromSource = true;
    }

    /** What hls.js loads its lists with, on top of `Lists`. */
    loader(Lists: PlaylistLoaderConstructor): PlaylistLoaderConstructor {
        const follow = this.follow.bind(this);
        return class extends Lists {
            override load(
                context: PlaylistLoaderContext,
                config: LoaderConfiguration,
                callbacks: LoaderCallbacks<PlaylistLoaderContext>
            ): void {
                const { url, told } = follow(context, callbacks);
                super.load({ ...context, url }, config, told);
                // hls.js compares it with what it asks next.
                this.context = context;
            }
        };
    }

    /** Where hls.js's request really goes, and what it is told of it. */
    private follow(
        context: PlaylistLoaderContext,
        callbacks: LoaderCallbacks<PlaylistLoaderContext>
    ): { url: string; told: LoaderCallbacks<PlaylistLoaderContext> } {
        const type: string = context.type;
        // A sound or subtitles of their own.
        if (type !== 'manifest' && type !== 'level')
            return { url: context.url, told: callbacks };
        const opened = type === 'manifest';
        if (opened) this.address = null;
        const held =
            this.fromSource && this.comparable && !opened
                ? piecesHeld(context.levelOrTrack?.details)
                : null;
        this.fromSource = false;
        const url = held ? this.source : (this.address ?? context.url);
        const told: LoaderCallbacks<PlaylistLoaderContext> = {
            onSuccess: (response, stats, _asked, details) => {
                const list = String(response.data);
                // Else a list of qualities.
                if (opened) this.comparable = list.includes('#EXTINF');
                if (held && !this.goesOn(held, list)) {
                    callbacks.onError(
                        { code: 0, text: 'Another list' },
                        context,
                        details,
                        stats
                    );
                    return;
                }
                if (held) this.address = response.url || url;
                callbacks.onSuccess(response, stats, context, details);
            },
            onError: (error, _asked, details, stats) =>
                callbacks.onError(error, context, details, stats),
            onTimeout: (stats, _asked, details) =>
                callbacks.onTimeout(stats, context, details),
        };
        return { url, told };
    }

    /**
     * The same pieces under the same numbers, one at least in common, and none
     * of the last ones missing. hls.js then puts each in its place by its
     * number, but refuses the list when their folder changed: the pieces it
     * holds take their new address first.
     */
    private goesOn(held: MediaFragment[], list: string): boolean {
        const { first, addresses } = piecesGiven(list);
        const common = held.filter(({ sn }) => addresses[sn - first]);
        // Another list: the source is not asked again until the channel is
        // loaded anew.
        this.comparable =
            common.length > 0 &&
            common.every(
                ({ sn, relurl }) =>
                    fileOf(relurl) === fileOf(addresses[sn - first])
            );
        if (!this.comparable) return false;
        // Behind ours: a server a little late, whose next list will do.
        if (common[common.length - 1] !== held[held.length - 1]) return false;
        for (const piece of common) piece.relurl = addresses[piece.sn - first];
        return true;
    }
}
