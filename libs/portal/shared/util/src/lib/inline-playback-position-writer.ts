import type { Signal } from '@angular/core';
import {
    createPhoneAppFilmTeller,
    isRefusalClip,
    leastTitleSeconds,
    type PlaybackPositionData,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';

/**
 * Throttled persistence of the inline player's position.
 *
 * Extracted because Xtream and Stalker each carried their own copy of the same
 * "every timeupdate, but at most once per 15s" logic, and a resume point that
 * behaves differently per portal is exactly the kind of divergence users
 * notice.
 *
 * Beyond that throttle it holds one resume latch, because a position written
 * before the engine reaches `startTime` overwrites the point being resumed
 * from — a bug both copies had.
 *
 * And it writes the held-back position when the page itself goes away
 * (Hugo, 30 nov. 2026 : « au moment où je quitte la série ou le film, ça doit
 * bien enregistrer la dernière position ») — closing the window or quitting
 * the app tears the page down without the player ever being closed, so no
 * caller gets the chance to `flush()`: up to 15s were lost.
 *
 * And a pause is written at once: it may last, and nothing runs in an Aurora
 * killed meanwhile (a power cut) — the same 15s were lost
 * (DEFAUT-PLACE-PAUSE-PAS-ECRITE-F7).
 *
 * In the phone app, each believed second is the app's to know too: closed in
 * front of the user, the page writes nothing more (`phone-app-film.ts`).
 */

/** The player fires ~4x/second; persisting that often would hammer SQLite. */
const DEFAULT_THROTTLE_MS = 15000;

/** Engines land near, not exactly on, the requested `startTime`. */
const RESUME_TOLERANCE_SECONDS = 5;

/**
 * Playback that drifts this far from the wall clock between two updates was
 * moved by the viewer (a seek), not played: that position is written at once
 * instead of waiting out the throttle — a viewer who skips ahead and closes
 * right away expects Home to resume from there.
 */
const SEEK_JUMP_SECONDS = 5;

/** Floor between two seek- or pause-driven writes, so holding an arrow key cannot hammer SQLite either. */
const SEEK_MIN_GAP_MS = 1000;

/**
 * Page-lifecycle events after which the held-back position would be lost.
 *
 * Closing the Electron window (its own button, or the app quitting, which
 * closes every window) runs the DOM `beforeunload` once the main process's
 * `close` let it through, then `pagehide`. `beforeunload` comes first, while
 * the page can still reach the main process, so the write leaves as early as
 * possible; `pagehide` covers a teardown that skips `beforeunload` (a
 * `webContents.close()` that does not wait for it). Whichever fires first
 * writes; the second finds nothing pending.
 */
const PAGE_EXIT_EVENTS = ['beforeunload', 'pagehide'] as const;

/**
 * 3R-TEL-REPRISE-APRES-AUTRE-APPLI-F4 (Hugo, 10 Dec 2026, 03:03 and 03:08:
 * back from another app on his phone, playback was not where he left it;
 * 13:35, his choice B: write the position as soon as the page goes hidden).
 * On a phone, the page going hidden is the last event it can count on: Chrome
 * may then freeze and discard the tab — the app switcher closing it, memory —
 * with no `beforeunload` or `pagehide` (Chrome's Page Lifecycle guide), and up
 * to the throttle's 15s were lost. Heard on `window` in the capture phase, so
 * it writes before the server session, listening on `document`, sends what
 * is queued. A minimized desktop window writes once more: one SQLite write.
 */
const PAGE_HIDDEN_EVENT = 'visibilitychange';
const PAGE_HIDDEN_OPTIONS = { capture: true } as const;

export interface InlinePlaybackPositionWriterConfig {
    /** The playback currently mounted in the inline player. */
    playback: Signal<ResolvedPortalPlayback | null>;
    save: (playlistId: string, position: PlaybackPositionData) => void;
    /** Called with each persisted position, for local resume state. */
    onSaved?: (position: PlaybackPositionData) => void;
    throttleMs?: number;
}

/** What the player reports of the film: `PlayerTimeUpdate`'s, as kept. */
export interface InlinePlaybackTime {
    readonly currentTime: number;
    readonly duration: number;
    /** False in pause and while seeking; undefined: the engine cannot tell. */
    readonly playing?: boolean;
    /** 5-FILM-SON-RETENU: the sound the relay read, kept with the position. */
    readonly audioCodec?: string;
}

export interface InlinePlaybackPositionWriter {
    /**
     * @returns whether `currentTime` can be believed yet — false while the
     * engine is still on its way to `startTime`. Multi-source switching needs
     * the same answer to carry a timecode across, and one latch has to serve
     * both or the two disagree about where playback is.
     */
    handleTimeUpdate(event: InlinePlaybackTime): boolean;
    /**
     * Whether what plays is a provider's refusal clip, not the title
     * (DEFAUT-VIDEO-DE-REFUS-PLACE-PERDUE-F6): its end starts nothing.
     */
    playsRefusalClip(): boolean;
    /**
     * Writes the last believed position the throttle held back, under the key
     * it was seen with (the playback may already be cleared). Call it before
     * `reset` whenever the viewer leaves a playback — closing the player,
     * leaving the page, starting another one — or that position is lost.
     *
     * The page going away (window closed, app quit) runs it on its own.
     */
    flush(): void;
    /** Clears the throttle and the resume latch for a new playback. */
    reset(): void;
}

interface HeldPosition {
    readonly playlistId: string;
    readonly position: PlaybackPositionData;
}

export function createInlinePlaybackPositionWriter(
    config: InlinePlaybackPositionWriterConfig
): InlinePlaybackPositionWriter {
    const throttleMs = config.throttleMs ?? DEFAULT_THROTTLE_MS;
    let lastSaveTime = 0;
    /** Cleared on every start; latches once playback reaches `startTime`. */
    let resumeSettled = false;
    /** The newest believed position the throttle has not written yet. */
    let pending: HeldPosition | null = null;
    /** The previous believed update, to tell a seek from playback. */
    let lastSeen: { currentTime: number; at: number } | null = null;
    /** Where page-exit events are heard; none outside a browser. */
    const page = typeof window === 'undefined' ? null : window;
    /** Whether the page-exit listener is on `page` right now. */
    let hooked = false;
    /** The last file whose length was read is a refusal clip. */
    let refused = false;
    const phoneFilm = createPhoneAppFilmTeller();

    /**
     * Every change of `pending` goes through here, so the page-exit listener
     * is on `window` exactly while a position is held back. Nothing stays
     * hooked for good: a write, `flush()` or `reset()` unhooks it, and a
     * writer whose page forgot both is unhooked by the exit itself, right
     * after it wrote what would otherwise have been lost.
     */
    const hold = (next: HeldPosition | null) => {
        pending = next;
        const wanted = next !== null;
        if (!page || wanted === hooked) {
            return;
        }
        hooked = wanted;
        for (const type of PAGE_EXIT_EVENTS) {
            if (wanted) {
                page.addEventListener(type, writeHeld);
            } else {
                page.removeEventListener(type, writeHeld);
            }
        }
        if (wanted) {
            page.addEventListener(
                PAGE_HIDDEN_EVENT,
                writeHeldWhenHidden,
                PAGE_HIDDEN_OPTIONS
            );
        } else {
            page.removeEventListener(
                PAGE_HIDDEN_EVENT,
                writeHeldWhenHidden,
                PAGE_HIDDEN_OPTIONS
            );
        }
    };

    const write = (playlistId: string, position: PlaybackPositionData) => {
        lastSaveTime = Date.now();
        hold(null);
        phoneFilm.tell(playlistId, position, true);
        config.save(playlistId, position);
        config.onSaved?.(position);
    };

    /** The page-exit listener, and `flush()`. */
    const writeHeld = () => {
        if (pending) write(pending.playlistId, pending.position);
    };

    /**
     * The page-hidden listener: coming back to the page writes nothing. Only
     * ever on `page`, so `document` exists whenever it runs.
     */
    const writeHeldWhenHidden = () => {
        if (document.visibilityState === 'hidden') writeHeld();
    };

    return {
        handleTimeUpdate(event) {
            const playback = config.playback();
            // Without contentInfo there is no key to store the position under.
            // The latch never ran, so the answer is whatever it already was —
            // not a fresh "no".
            if (!playback?.contentInfo) {
                return resumeSettled;
            }

            // Before the latch, which a file shorter than `startTime` opens.
            // What is held back stays: a restart after a cut can bring the
            // clip while the place before it is not written yet.
            if (event.duration > 0) {
                refused = isRefusalClip(
                    event.duration,
                    leastTitleSeconds(playback)
                );
            }
            if (refused) {
                return false;
            }

            // A resuming engine can emit timeupdates at ~0 before it finishes
            // seeking to startTime. Writing one would overwrite the very
            // position being resumed from — which a source switch then
            // inherits, restarting the film from the beginning.
            //
            // This is a one-shot latch, not a filter: once playback has
            // reached the resume point the guard is done, so a deliberate seek
            // backwards is still saved normally.
            if (!resumeSettled) {
                const startTime = playback.startTime ?? 0;
                // A shorter cut can never reach a position carried into it,
                // and latching on that would suppress every save this session.
                const reachable =
                    !(event.duration > 0) || startTime < event.duration;
                if (
                    reachable &&
                    startTime > 0 &&
                    event.currentTime < startTime - RESUME_TOLERANCE_SECONDS
                ) {
                    return false;
                }
                resumeSettled = true;
            }

            const now = Date.now();
            const seeked =
                lastSeen !== null &&
                Math.abs(
                    event.currentTime -
                        lastSeen.currentTime -
                        (now - lastSeen.at) / 1000
                ) > SEEK_JUMP_SECONDS;
            lastSeen = { currentTime: event.currentTime, at: now };

            const position: PlaybackPositionData = {
                ...playback.contentInfo,
                positionSeconds: Math.floor(event.currentTime),
                durationSeconds: Math.floor(event.duration),
                ...(event.audioCodec ? { audioCodec: event.audioCodec } : {}),
            };
            const playlistId = playback.contentInfo.playlistId;

            const due =
                now - lastSaveTime > throttleMs ||
                ((seeked || event.playing === false) &&
                    now - lastSaveTime >= SEEK_MIN_GAP_MS);
            if (!due) {
                phoneFilm.tell(playlistId, position);
                hold({ playlistId, position });
                return true;
            }

            write(playlistId, position);
            return true;
        },

        playsRefusalClip: () => refused,

        flush() {
            writeHeld();
        },

        reset() {
            lastSaveTime = 0;
            resumeSettled = false;
            refused = false;
            hold(null);
            lastSeen = null;
            phoneFilm.forget();
        },
    };
}
