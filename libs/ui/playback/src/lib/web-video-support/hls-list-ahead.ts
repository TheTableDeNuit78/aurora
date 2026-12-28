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

/**
 * A press, or a mouse at rest, that started no channel: its list is dropped,
 * stopped on its way.
 */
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
 * Asked while something plays, which the next channel replaces: the account is
 * this app's then, and its provider lets the two meet for 7 s (measured 22 Dec
 * 2026). Refused, maybe for the place it still held, it is asked again as
 * always once that stopped: only that answer is the channel's own.
 */
@Injectable({ providedIn: 'root' })
export class HlsListAhead {
    private readonly players = new Map<object, HlsConfig>();
    private asked: ListAsked | null = null;
    private timer: ReturnType<typeof setTimeout> | undefined;

    /**
     * `player` is there, and plays channels with hls.js, whatever it plays
     * now (a past programme is no list). Its own settings come with it: the
     * page that asks never loads hls.js for that.
     */
    opens(player: object, config: HlsConfig): void {
        this.players.set(player, config);
    }

    /** `player` is gone: MPV, say, would never take the list. */
    closes(player: object): void {
        this.players.delete(player);
    }

    /** The app's own player is there: MPV would take nothing asked ahead. */
    get playerThere(): boolean {
        return this.players.size > 0;
    }

    /**
     * 5-CHAINE-LISTE-DES-LE-SURVOL-F5: the mouse rests on the channel at
     * `url`. Its list is not kept longer when the mouse comes back to it: at a
     * click, it would name pieces long gone.
     */
    askAtRest(url: string): void {
        if (this.asked?.url !== url) this.ask(url);
    }

    /** The button is down on the channel at `url`: its click is coming. */
    ask(url: string): void {
        const [config] = this.players.values();
        if (!config) return;
        if (this.asked?.url === url) {
            this.keep();
            return;
        }
        this.drop();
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
        this.keep();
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

    private keep(): void {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.drop(), HLS_LIST_KEPT_MS);
    }

    private drop(): void {
        clearTimeout(this.timer);
        this.asked?.loader.destroy();
        this.asked = null;
    }
}
