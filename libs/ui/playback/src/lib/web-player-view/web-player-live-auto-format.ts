import {
    afterNextRender,
    computed,
    linkedSignal,
    untracked,
    type AfterRenderRef,
    type Injector,
    type Signal,
} from '@angular/core';
import {
    type PlaybackDiagnostic,
    resolvePlaybackUrlSourceKind,
} from '@iptvnator/playback/util';
import {
    type ResolvedPortalPlayback,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import {
    forgetSoundlessFilm,
    isSoundlessFilm,
    rememberSoundlessFilm,
} from '../html-video-player/html-video-audio-relay-sound';
import type { ListedSound } from '../html-video-player/html-video-list-sound';
import { rememberNoPictureFilm } from '../html-video-player/html-video-no-picture';

interface AutoFormatState {
    readonly tried: readonly string[];
    readonly started: boolean;
    readonly pending: boolean;
    readonly useTs: boolean;
    /** The list shows its picture too, mute: better than a `.ts` that fails. */
    readonly listPlays: boolean;
}

/**
 * One source-format attempt per TS address in a mounted logical live session,
 * never an engine switch. The other versions of a channel, tried under the
 * same tile, each have their own (DEFAUT-CHAINE-MUETTE-SANS-RELEVE).
 *
 * DEFAUT-CHAINE-SON-AC3-PAR-LA-LISTE-F7: a list whose sound hls.js leaves out
 * has its attempt too, though its picture plays: the TS goes through the
 * relay, which gives the sound back.
 */
export class WebPlayerLiveAutoFormat {
    private callback?: AfterRenderRef;
    private destroyed = false;
    // Metadata refreshes reuse the transport revision. The returned ownership
    // value is opaque; URLs/headers remain solely in the canonical source input.
    private readonly origin = linkedSignal({
        source: () => this.deps.playback(),
        computation: (
            source,
            previous?: { source: ResolvedPortalPlayback | null; value: symbol }
        ) =>
            previous && sameLiveTransport(source, previous.source)
                ? previous.value
                : Symbol(),
    });
    private readonly intent = computed(() => {
        void this.deps.intent();
        void this.deps.player();
        void this.deps.autoEnabled();
        return Symbol();
    });
    // On its own, so that a metadata refresh leaves the running TS alone.
    private readonly ts = computed(() => this.deps.playback()?.liveAutoTsUrl);
    private readonly state = linkedSignal({
        source: () => ({
            key: this.deps.sessionKey(),
            origin: this.origin(),
            ts: this.ts(),
        }),
        computation: (
            source,
            previous?: {
                source: { key: string; origin: symbol; ts?: string };
                value: AutoFormatState;
            }
        ): AutoFormatState => {
            const tried =
                previous?.source.key === source.key ? previous.value.tried : [];
            // Its list was mute this session: not opened again for nothing.
            const ts = untracked(() => this.readable());
            const useTs = ts !== null && isSoundlessFilm(ts);
            return {
                tried: useTs ? [...tried, ts] : tried,
                started:
                    previous?.source.key === source.key &&
                    previous.source.ts === source.ts &&
                    previous.value.started,
                pending: false,
                useTs,
                listPlays: useTs,
            };
        },
    });
    readonly pending = computed(() => this.state().pending);
    private readonly useTs = computed(() => this.state().useTs);
    readonly playback = computed(() => {
        const playback = this.deps.playback();
        return this.useTs() && playback?.liveAutoTsUrl
            ? {
                  ...playback,
                  streamUrl: playback.liveAutoTsUrl,
                  liveAutoTsUrl: undefined,
              }
            : playback;
    });

    constructor(
        private readonly deps: {
            playback: Signal<ResolvedPortalPlayback | null>;
            sessionKey: Signal<string>;
            player: Signal<VideoPlayer>;
            intent: () => unknown;
            autoEnabled: () => boolean;
            injector: Injector;
        }
    ) {}

    started(): void {
        this.state.update((state) => ({ ...state, started: true }));
    }

    tryFallback(issue: PlaybackDiagnostic): boolean {
        const state = this.state();
        if (this.destroyed || state.started || state.pending) return false;
        const played = this.ts();
        if (played && state.useTs && state.listPlays) {
            // Tuned to again, the channel asks its list first, as always.
            forgetSoundlessFilm(played);
            return this.remount(false, state.tried);
        }
        const ts = this.readable();
        const status = issue.httpStatus;
        if (
            !ts ||
            state.tried.includes(ts) ||
            issue.code !== 'network-error' ||
            status === undefined ||
            status < 400 ||
            status > 599 ||
            // Key/license requests must never cause a format downgrade.
            (issue.hls &&
                !['manifest', 'level', 'segment'].includes(issue.hls.stage))
        )
            return false;
        return this.remount(true, [...state.tried, ts]);
    }

    /**
     * The list has a sound, and none that plays, or a picture of an old kind:
     * its TS, when it has one.
     */
    playTs({ relayed, black, oldPicture }: ListedSound): boolean {
        const { tried, pending } = this.state();
        const ts = this.readable();
        if (this.destroyed || pending || !ts || tried.includes(ts))
            return false;
        // Its engine then asks the relay at once.
        if (relayed) rememberSoundlessFilm(ts);
        if (oldPicture) rememberNoPictureFilm(ts);
        return this.remount(true, [...tried, ts], !black);
    }

    /** The TS of the channel, when « Auto » may read it. */
    private readable(): string | null {
        const source = this.deps.playback();
        const ts = source?.liveAutoTsUrl;
        return ts &&
            this.deps.autoEnabled() &&
            this.deps.sessionKey() &&
            source?.isLive === true &&
            !source.contentInfo &&
            !source.drm &&
            resolvePlaybackUrlSourceKind(source.streamUrl) === 'hls' &&
            resolvePlaybackUrlSourceKind(ts) === 'mpegts'
            ? ts
            : null;
    }

    private remount(
        useTs: boolean,
        tried: readonly string[],
        listPlays = false
    ): true {
        // Another address, which has played nothing yet.
        this.state.update((state) => ({
            ...state,
            tried,
            listPlays,
            started: false,
            pending: true,
        }));
        const origin = this.origin();
        const key = this.deps.sessionKey();
        const intent = this.intent();
        this.callback?.destroy();
        // Render an empty application first. All web transports synchronously destroy
        // their loaders in ngOnDestroy before the TS header handoff may start.
        this.callback = afterNextRender(
            () => {
                this.callback = undefined;
                if (
                    this.destroyed ||
                    origin !== this.origin() ||
                    key !== this.deps.sessionKey()
                )
                    return;
                this.state.update((current) => ({
                    ...current,
                    pending: false,
                    useTs: useTs && intent === this.intent(),
                }));
            },
            { injector: this.deps.injector }
        );
        return true;
    }

    destroy(): void {
        this.destroyed = true;
        this.callback?.destroy();
        this.callback = undefined;
    }
}

function sameLiveTransport(
    a: ResolvedPortalPlayback | null,
    b: ResolvedPortalPlayback | null
): boolean {
    if (!a || !b) return a === b;
    const headerKeys = new Set([
        ...Object.keys(a.headers ?? {}),
        ...Object.keys(b.headers ?? {}),
    ]);
    return (
        a.streamUrl === b.streamUrl &&
        a.liveAutoTsUrl === b.liveAutoTsUrl &&
        a.isLive === b.isLive &&
        a.drm === b.drm &&
        a.contentInfo === b.contentInfo &&
        a.userAgent === b.userAgent &&
        a.referer === b.referer &&
        a.origin === b.origin &&
        [...headerKeys].every((key) => a.headers?.[key] === b.headers?.[key])
    );
}
