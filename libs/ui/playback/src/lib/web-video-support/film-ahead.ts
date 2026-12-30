import { ElementRef, inject, Injectable, Injector } from '@angular/core';
import {
    PlaybackSourceKind,
    resolvePlaybackUrlSourceKind,
} from '@iptvnator/playback/util';
import { DownloadsService, hostedAudioRelayBridge } from '@iptvnator/services';
import {
    isLocalFilmUrl,
    phoneFilmAddress,
    phoneListsSounds,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { readAudioRelayBridge } from '../html-video-player/html-video-audio-relay-bridge';
import { relayBeforeLoad } from '../html-video-player/html-video-audio-relay-start';
import {
    listsOwnAudioTracks,
    rememberedFilmAudio,
} from '../html-video-player/html-video-audio-relay-tracks';
import {
    headersOf,
    isAndroidsToOpen,
    isToCount,
} from '../phone-player/phone-films';
import { ElectronStreamHeadersService } from '../web-player-view/electron-stream-headers.service';
import { PlayingStreamsService } from '../web-player-view/playing-streams.service';
import { createWebPlayerChannel } from '../web-player-view/web-player-playback-state';
import { FilmLeft, readsAsItIs } from './film-left';
import {
    clearNativeVideoSources,
    resolveNativeSourceMimeType,
    setNativeVideoSource,
} from './web-video-native-source.util';

/** A click that opened no player: its film is dropped, its place with it. */
export const FILM_KEPT_MS = 3_000;
/** The most a start waits for its film's request to leave (`FilmAhead.start`). */
export const REQUEST_LEAVES_MS = 50;

/** What a film says while it opens, its resume's jump too, for its player. */
const OPENING_EVENTS = [
    'loadstart',
    'durationchange',
    'loadedmetadata',
    'seeking',
    'seeked',
    'loadeddata',
    'canplay',
    'canplaythrough',
] as const;

interface FilmAsked {
    readonly url: string;
    /** The second it resumes at; 0: its start. */
    readonly start: number;
    readonly video: HTMLVideoElement;
    /** Said before its player was there, in order. */
    readonly said: string[];
    /** Its request left, or it was dropped: nothing more to wait for. */
    readonly gone: Promise<void>;
    /** The newest start that waits for it still wants its player. */
    stands: () => boolean;
    /** Asked by a press: ends the place it is counted for ({@link press}). */
    readonly held: (() => void) | null;
    /** Nothing more is heard here, nor dropped by itself. */
    readonly leave: () => void;
}

/**
 * 5-EPISODE-LANCE-PAGE-CALCULEE-AVANT-LA-VIDEO-F4: a click on an episode drew
 * the whole player first, and Chromium asks for a film only once that drawing
 * ends (35 ms later at least, measured 26 Dec 2026). Its `<video>` is made and
 * loaded in the click itself, and the player drawn next takes that very
 * element: one request, never two. Chromium sends that request once the task
 * that asked ends: drawn in it, the player still held it back 35 to 40 ms
 * (GitHub run 52227966883), so it is drawn in a later one ({@link start}).
 *
 * Only while nothing else of this app reads: a download holds its place of
 * the account until it is paused, another player as long as it is there, and
 * the two would meet. The film this one takes the place of is let go of first,
 * in the same click ({@link FilmLeft}). Refused before its player came, the
 * film is asked again as always: only that answer is said (the rule of
 * `HlsListAhead`).
 */
@Injectable({ providedIn: 'root' })
export class FilmAhead {
    /** Read at the click alone: a player that takes nothing needs none of it. */
    private readonly injector = inject(Injector);
    private asked: FilmAsked | null = null;
    /** Given to a player in this very task: its film is not asked again. */
    private readonly given = new WeakSet<HTMLVideoElement>();
    /** The element of the newest film a player reads by itself. */
    private reads: HTMLVideoElement | null = null;
    /** What it read, let go of for the film asked, until its player goes. */
    private left: FilmLeft | null = null;

    /** A page that will ask: the first film of the session too has no header to wait for. */
    prepare(): void {
        this.injector.get(ElectronStreamHeadersService).prepare();
    }

    /**
     * The film of this click, asked before anything is drawn: `draw` shows
     * its player once its request is on its way ({@link REQUEST_LEAVES_MS} at
     * most), if the start still `stands`. Its page left meanwhile, or its
     * player closed, the film goes at once, its place with it, unless a newer
     * start waits for that same one. Nothing to ask ahead: drawn at once.
     * `replaced`: the address the player of this page reads, which goes for
     * this film; it goes on where it was if its next one never comes.
     */
    start(
        playback: ResolvedPortalPlayback,
        stands: () => boolean,
        draw: () => void,
        replaced?: string
    ): Promise<void> | void {
        const asked = this.ask(playback, stands, { replaced });
        if (!asked) {
            // Its player goes with what is drawn.
            this.left = null;
            return draw();
        }
        return asked.gone.then(() => {
            if (stands()) return draw();
            if (this.asked === asked && !asked.stands()) this.giveBack();
            if (!this.asked) this.putBack();
        });
    }

    /**
     * 5-ACCUEIL-LIRE-UN-FILM-DE-LA-VITRINE-129MS-F4: the film the click of
     * this button starts, asked as the button goes down; that {@link start}
     * takes it on its way. `free`, read last, takes its place on the account:
     * it counts as read by this app from here on, or the sheet that opens
     * meanwhile would ask the provider, and take it for somebody else's.
     * The function it returns lets it go, unless a start waits for it;
     * `null`: nothing was asked.
     */
    press(
        playback: ResolvedPortalPlayback,
        free: () => boolean
    ): (() => void) | null {
        let down = true;
        const asked = this.ask(playback, () => down, { free });
        if (!asked) return null;
        return () => {
            down = false;
            if (this.asked === asked && !asked.stands()) this.giveBack();
        };
    }

    /** `null`: its player asks for it, as always. */
    private ask(
        playback: ResolvedPortalPlayback,
        stands: () => boolean,
        { free, replaced }: { free?: () => boolean; replaced?: string }
    ): FilmAsked | null {
        const { streamUrl: url, startTime: start = 0, audioCodec } = playback;
        // Clicked twice while its player loads: on its way already.
        if (this.asked?.url === url && this.asked.start === start) {
            this.asked.stands = stands;
            return this.asked;
        }
        this.giveBack();
        // Let go of by another page's click.
        if (this.left?.url !== replaced) this.putBack();
        if (!this.canAsk(playback, replaced)) return null;
        const video = document.createElement('video');
        // As its player will know them: never the Cookie a portal adds.
        const headers = headersOf(createWebPlayerChannel(playback).http);
        const film = { ...playback, url, headers };
        if (mayStartInRelay(playback, video) || isAndroidsToOpen(film, video))
            return null;
        // Its sounds first: only its player knows the one wanted.
        if (phoneListsSounds(url, audioCodec ?? null)) return null;
        // Counted first: Android's player may be the one to open it.
        if (isToCount(url)) return null;
        if (free && !free()) return null;
        const streams = this.injector.get(PlayingStreamsService);
        const held = free ? streams.beginAhead(url) : null;
        if (!this.left && replaced && readsAsItIs(this.reads, replaced))
            this.left = new FilmLeft(this.reads, replaced);

        const said: string[] = [];
        let go!: () => void;
        const gone = new Promise<void>((resolve) => (go = resolve));
        const patience = setTimeout(go, REQUEST_LEAVES_MS);
        // At its second before its player plays it: no moment of its start is
        // heard, and the bytes of that second come first.
        const hear = ({ type }: Event): void => {
            said.push(type);
            // The first of them, `loadstart`: Chromium has sent its request.
            go();
            if (type === 'loadedmetadata' && start > 0)
                video.currentTime = start;
        };
        // Refused: it took no place.
        const fail = (): void => {
            if (!this.drop() || !held) return;
            streams.refused(url);
            held();
        };
        const timer = setTimeout(() => {
            this.giveBack();
            this.putBack();
        }, FILM_KEPT_MS);
        for (const event of OPENING_EVENTS) video.addEventListener(event, hear);
        // In the capture phase: a `<source>` says its failure on itself.
        video.addEventListener('error', fail, true);
        this.asked = {
            url,
            start,
            video,
            said,
            gone,
            stands,
            held,
            leave: () => {
                go();
                clearTimeout(patience);
                clearTimeout(timer);
                for (const event of OPENING_EVENTS)
                    video.removeEventListener(event, hear);
                video.removeEventListener('error', fail, true);
            },
        };
        // Never `autoplay` here: a click that opens no player stays silent.
        video.preload = 'auto';
        // As its player asks for it: the phone app reads some for the page.
        const address = phoneFilmAddress(url, audioCodec ?? null);
        setNativeVideoSource(video, address, resolveNativeSourceMimeType(url));
        video.load();
        return this.asked;
    }

    /**
     * The film asked for `url`, put in the place of the player's `own` element
     * with all it carries; `own` itself: none, the player asks for it. What
     * Angular binds on `own` stays there: the two are set here.
     */
    take(
        url: string,
        own: ElementRef<HTMLVideoElement>,
        sharedControls: boolean
    ): ElementRef<HTMLVideoElement> {
        const asked = this.asked;
        if (asked?.url !== url) {
            this.giveBack();
            return own;
        }
        this.asked = null;
        asked.leave();
        const { video, said, held } = asked;
        // Its player says so itself from here on, and takes that place up; one
        // closed before it could never does.
        if (held) setTimeout(held, FILM_KEPT_MS);
        for (const { name, value } of Array.from(own.nativeElement.attributes))
            video.setAttribute(name, value);
        video.controls = !sharedControls;
        if (sharedControls) video.setAttribute('disableremoteplayback', '');
        // Its `autoplay` is there now: Chromium goes on loading it whole.
        video.removeAttribute('preload');
        own.nativeElement.replaceWith(video);
        this.given.add(video);
        const source = video.firstElementChild;
        // Said again once the player listens, before anything newer: it is
        // drawn in this same task. Its film gone meanwhile, nothing was said.
        void Promise.resolve().then(() => {
            this.given.delete(video);
            if (source?.parentNode !== video) return;
            for (const event of said) video.dispatchEvent(new Event(event));
        });
        return new ElementRef(video);
    }

    /** What played in `video` goes; the film just given to it stays. */
    clear(video: HTMLVideoElement): void {
        if (!this.given.has(video)) clearNativeVideoSources(video);
    }

    /** `url` in `video`: given with it ({@link take}), it is on its way there. */
    load(video: HTMLVideoElement, url: string, mimeType?: string): void {
        this.reads = video;
        if (this.given.has(video)) return;
        setNativeVideoSource(video, url, mimeType);
        video.load();
    }

    /** The player of `video` goes. */
    gone(video: HTMLVideoElement): void {
        if (this.reads === video) this.reads = null;
        if (this.left?.video === video) this.left = null;
    }

    private canAsk(
        playback: ResolvedPortalPlayback,
        replaced?: string
    ): boolean {
        const url = playback.streamUrl;
        return (
            !playback.isLive &&
            !playback.localFile &&
            !isLocalFilmUrl(url) &&
            resolvePlaybackUrlSourceKind(url) === PlaybackSourceKind.Native &&
            this.readsNothingBut(replaced) &&
            !this.injector
                .get(DownloadsService)
                .downloads()
                .some(({ status }) => status === 'downloading') &&
            this.injector
                .get(ElectronStreamHeadersService)
                .needsNothing(playback)
        );
    }

    /** This app reads nothing, or `replaced` alone, which can be let go of here. */
    private readsNothingBut(replaced: string | undefined): boolean {
        const playing = this.injector.get(PlayingStreamsService).playingUrls();
        if (!playing.length) return true;
        if (playing.length > 1 || playing[0] !== replaced) return false;
        return !!this.left || readsAsItIs(this.reads, replaced);
    }

    /** The film let go of goes on: its next one never came. */
    private putBack(): void {
        const left = this.left;
        this.left = null;
        left?.putBack();
    }

    /**
     * No player took it: its provider counts the stream a while more, as one a
     * player closed, and « Compte plein » must know it for ours.
     */
    private giveBack(): void {
        const asked = this.drop();
        if (asked?.held) asked.held();
        else if (asked)
            this.injector.get(PlayingStreamsService).begin(asked.url)();
    }

    /** Emptied, then loaded empty: Chromium keeps the connection otherwise. */
    private drop(): FilmAsked | null {
        const asked = this.asked;
        if (!asked) return null;
        this.asked = null;
        asked.leave();
        clearNativeVideoSources(asked.video);
        asked.video.load();
        return asked;
    }
}

/** For a page that asks: ready for the first film of the session. */
export function injectFilmAhead(): FilmAhead {
    const ahead = inject(FilmAhead);
    ahead.prepare();
    return ahead;
}

/**
 * The sound relay may take the film before its file loads (`openBeforeLoad`):
 * asked here, the file would be read for nothing. On a phone, only its player
 * knows the sound wanted for it (C423 B).
 */
function mayStartInRelay(
    film: ResolvedPortalPlayback,
    video: HTMLVideoElement
): boolean {
    if (!(readAudioRelayBridge() ?? hostedAudioRelayBridge())) return false;
    if (!listsOwnAudioTracks(video)) return true;
    const { streamUrl: url, audioCodec, videoNalLengthSize } = film;
    return !!relayBeforeLoad(
        { url, audioCodec, videoNalLengthSize },
        video,
        rememberedFilmAudio(url),
        null
    );
}
