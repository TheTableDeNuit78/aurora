import { Injectable } from '@angular/core';
import type {
    HlsConfig,
    Loader,
    LoaderCallbacks,
    LoaderConfiguration,
    LoaderContext,
    LoaderContextType,
    PlaylistLoaderConstructor,
    PlaylistLoaderContext,
} from 'hls.js';

/** A press that started no channel: its list is dropped, stopped on its way. */
export const HLS_LIST_KEPT_MS = 3_000;

/** What became of a list, told to whoever plays its channel. */
type ListTold = (
    context: PlaylistLoaderContext,
    callbacks: LoaderCallbacks<PlaylistLoaderContext>
) => void;

interface ListAsked {
    readonly url: string;
    readonly loader: Loader<LoaderContext>;
    /** Null: refused. */
    readonly told: Promise<ListTold | null>;
}

/**
 * 5-CHAINE-LISTE-DES-L-APPUI-F5: another channel waits for its list, 150 ms at
 * Hugo's provider, before anything else of it can come (25 Dec 2026). A click
 * is told once the button is released: the list is asked as it goes down, by
 * hls.js's own loader, and hls.js finds it on its way, or there.
 *
 * Only while hls.js plays a channel, which the next one replaces: the account
 * is this app's then, and its provider lets the two meet for 7 s (measured 22
 * Dec 2026). Refused, maybe for the place that channel still held, it is asked
 * again as always once it stopped: only that answer is the channel's own.
 */
@Injectable({ providedIn: 'root' })
export class HlsListAhead {
    private playing: {
        readonly player: object;
        readonly config: HlsConfig;
    } | null = null;
    private asked: ListAsked | null = null;
    private timer: ReturnType<typeof setTimeout> | undefined;

    /**
     * hls.js plays a channel for `player`. Its own settings come with it: the
     * page that asks never loads hls.js for that.
     */
    plays(player: object, config: HlsConfig): void {
        this.playing = { player, config };
    }

    /** `player` plays nothing more; another one's channel goes on. */
    stopped(player: object): void {
        if (this.playing?.player === player) this.playing = null;
    }

    /** The button is down on the channel at `url`. */
    ask(url: string): void {
        if (!this.playing || this.asked?.url === url) return;
        this.drop();
        const { config } = this.playing;
        const loader = new config.loader(config);
        const asked: ListAsked = {
            url,
            loader,
            told: new Promise((tell) => {
                const failed = (told: ListTold | null): void => {
                    if (this.asked === asked) this.drop();
                    tell(told);
                };
                const loadPolicy = {
                    ...config.manifestLoadPolicy.default,
                    errorRetry: null,
                };
                loader.load(
                    {
                        url,
                        responseType: 'text',
                        type: 'manifest' as LoaderContextType,
                    },
                    {
                        loadPolicy,
                        timeout: loadPolicy.maxLoadTimeMs,
                        maxRetry: 0,
                        retryDelay: 0,
                        maxRetryDelay: 0,
                    },
                    {
                        onSuccess: (response, stats, _, details) =>
                            tell((context, { onSuccess }) =>
                                onSuccess(response, stats, context, details)
                            ),
                        onError: () => failed(null),
                        onTimeout: (stats, _, details) =>
                            failed((context, { onTimeout }) =>
                                onTimeout(stats, context, details)
                            ),
                    }
                );
            }),
        };
        this.asked = asked;
        this.timer = setTimeout(() => this.drop(), HLS_LIST_KEPT_MS);
    }

    /** What hls.js loads a channel's lists with: the one asked, if any. */
    loader(): PlaylistLoaderConstructor {
        const take = (url: string): ListAsked | null => this.take(url);
        return class implements Loader<PlaylistLoaderContext> {
            context: PlaylistLoaderContext | null = null;
            private loader: Loader<LoaderContext>;
            private stopped = false;

            constructor(config: HlsConfig) {
                this.loader = new config.loader(config);
            }

            get stats(): Loader<LoaderContext>['stats'] {
                return this.loader.stats;
            }

            load(
                context: PlaylistLoaderContext,
                config: LoaderConfiguration,
                callbacks: LoaderCallbacks<PlaylistLoaderContext>
            ): void {
                this.context = context;
                const own = this.loader;
                const askAsAlways = (): void => {
                    this.loader = own;
                    own.load(
                        context,
                        config,
                        callbacks as LoaderCallbacks<LoaderContext>
                    );
                };
                const asked = take(context.url);
                if (!asked) {
                    askAsAlways();
                    return;
                }
                this.loader = asked.loader;
                void asked.told.then((told) => {
                    if (this.stopped) return;
                    if (told) told(context, callbacks);
                    else askAsAlways();
                });
            }

            abort(): void {
                this.stopped = true;
                this.loader.abort();
            }

            destroy(): void {
                this.stopped = true;
                this.context = null;
                this.loader.destroy();
            }

            getCacheAge = (): number | null =>
                this.loader.getCacheAge?.() ?? null;

            getResponseHeader = (name: string): string | null =>
                this.loader.getResponseHeader?.(name) ?? null;
        };
    }

    /** hls.js has the list now, and its own time to wait for it. */
    private take(url: string): ListAsked | null {
        const asked = this.asked;
        if (asked?.url !== url) return null;
        clearTimeout(this.timer);
        this.asked = null;
        return asked;
    }

    private drop(): void {
        clearTimeout(this.timer);
        this.asked?.loader.destroy();
        this.asked = null;
    }
}
