/**
 * What Hugo's devices say to each other while he uses them (the mobile app,
 * 5.1): what each one plays, the streams it just let go, who it saw on an
 * account this evening. His phone had it from his PC's own server, which its
 * app no longer goes by: « Compte plein » there took the film he had just
 * closed on his PC for somebody else's.
 *
 * One place per device, `users/<uid>/live/<device>/said`, written over at each
 * change: never a list that grows, never one of the backup's branches. Sealed:
 * a stream's address holds its account's password. Its times are Firebase's
 * (`backup-clock.ts`); each device reads them on its own clock.
 *
 * And « Continuer ici » (idea 174): the phone writes `<PC>/ask`, the PC closes
 * its film and writes it at `<PC>/given`, sealed.
 */
import {
    AURORA_PLAYING_MAX_STREAMS,
    parseAuroraElsewhereStops,
    parseAuroraOthersSeen,
    parseAuroraPlayingUrls,
    type AuroraElsewhereStop,
    type AuroraOthersSeen,
    type PhoneAppFilm,
} from '@iptvnator/shared/interfaces';
import {
    parseAuroraPlayingFilm,
    parseTakenPcFilm,
    type AuroraPlayingFilm,
} from '@iptvnator/shared/interfaces/aurora-playing-film';
import {
    backupClearTimer,
    backupSetTimer,
    type BackupClearTimer,
    type BackupSetTimer,
} from './backup-streams';
import { firebaseKey } from './firebase-key';

/** Under `users/<uid>`; a change of his password leaves it as it is. */
export const BACKUP_LIVE_BRANCH = 'live';
const SAID = 'said';
const ASK = 'ask';
const GIVEN = 'given';
/** `<device>/said`, for `heardChange` and `placesOf`. */
export const BACKUP_LIVE_DEPTH = 2;

/** What he does goes by several changes: one write for them all. */
export const LIVE_SAY_MS = 1_000;
/** Said again this often while it plays… */
export const LIVE_RENEW_MS = 60_000;
/** …so one silent for longer was cut without a word: it plays no more. */
export const LIVE_PLAYING_MS = 150_000;

/** The phone waits this long for the film it asked for… */
export const LIVE_TAKE_MS = 8_000;
/** …so an ask older than this is not answered: nobody waits any more. */
export const LIVE_ASK_MS = 10_000;

/** What a device says, its times by its own clock. */
export interface LiveSaid {
    /** A PC; else a phone, or his tablet. */
    readonly pc: boolean;
    /** The streams it reads now. */
    readonly playing: readonly string[];
    /** Of those, what holds no place: cut for somebody else, or refused. */
    readonly without: readonly string[];
    readonly stopped: readonly AuroraElsewhereStop[];
    /** The places the provider took back from it a moment ago. */
    readonly losses: readonly AuroraElsewhereStop[];
    readonly seen: readonly AuroraOthersSeen[];
    readonly film: AuroraPlayingFilm | null;
}

/** What another device said, on this one's clock. */
export interface LiveHeard extends LiveSaid {
    /** Its name under the branch. */
    readonly device: string;
    /** Until when it plays, if nothing more is heard of it. */
    readonly playsUntil: number;
}

/** Where a device says it, by its name under the branch: sealed for it too. */
export const livePlaceOf = (device: string): string =>
    `${BACKUP_LIVE_BRANCH}/${device}/${SAID}`;

/** {@link livePlaceOf} of this device, by its own name. */
export const livePlace = (deviceId: string): string =>
    livePlaceOf(firebaseKey(deviceId));

/** The device a place of the branch is of, when another said it; else null. */
export function liveDeviceOf(
    [device, slot]: readonly string[],
    deviceId: string
): string | null {
    return slot === SAID && device !== firebaseKey(deviceId) ? device : null;
}

/** Where a PC is asked for its film, by its name under the branch. */
export const liveAskOf = (device: string): string =>
    `${BACKUP_LIVE_BRANCH}/${device}/${ASK}`;

/** Where it gives it: sealed for that place. */
export const liveGivenOf = (device: string): string =>
    `${BACKUP_LIVE_BRANCH}/${device}/${GIVEN}`;

/** This device is asked for its film there. */
export const isLiveAsk = (
    [device, slot]: readonly string[],
    deviceId: string
): boolean => slot === ASK && device === firebaseKey(deviceId);

/** Who asks, and when by Firebase's clock: that ask alone. */
export interface LiveAsk {
    readonly by: string;
    readonly at: number;
}

/** The answer to one ask. */
interface LiveGiven {
    readonly to: string;
    readonly ask: number;
    /** `null`: it plays none any more. */
    readonly film: PhoneAppFilm | null;
}

/** Its time is 0 when it had not played yet, whatever the clock. */
const filmMoved = (
    film: PhoneAppFilm | null,
    byMs: number
): PhoneAppFilm | null =>
    film && film.at > 0 ? { ...film, at: film.at + byMs } : film;

export const liveGiven = (
    { by, at }: LiveAsk,
    film: PhoneAppFilm | null,
    clockOffsetMs: number
): LiveGiven => ({ to: by, ask: at, film: filmMoved(film, clockOffsetMs) });

/** What was given for that ask, on this clock; `undefined`: for another. */
export function filmGiven(
    value: unknown,
    { by, at }: LiveAsk,
    clockOffsetMs: number
): PhoneAppFilm | null | undefined {
    const given = value as Partial<LiveGiven> | null;
    if (given?.to !== by || given.ask !== at) return undefined;
    return filmMoved(parseTakenPcFilm(given.film), -clockOffsetMs);
}

const moved = <T extends { readonly at: number }>(
    timed: readonly T[],
    byMs: number
): T[] => timed.map((one) => ({ ...one, at: one.at + byMs }));

const withTimesMoved = (said: LiveSaid, byMs: number): LiveSaid => ({
    ...said,
    stopped: moved(said.stopped, byMs),
    losses: moved(said.losses, byMs),
    seen: moved(said.seen, byMs),
});

/** As it is written: `clockOffsetMs` is `BackupClock.offsetMs`. */
export const liveToWrite = (said: LiveSaid, clockOffsetMs: number): LiveSaid =>
    withTimesMoved(said, clockOffsetMs);

/** The streams that hold a place, as stopped at that time. */
const letGo = (said: LiveSaid, at: number): AuroraElsewhereStop[] =>
    said.playing
        .filter((url) => !said.without.includes(url))
        .map((url) => ({ url, at }));

/** It plays no more since `at`: its places count as let go then. */
export const liveEnded = (said: LiveSaid, at: number): LiveSaid => ({
    ...said,
    playing: [],
    without: [],
    film: null,
    stopped: [...said.stopped, ...letGo(said, at)],
});

/**
 * What a device wrote at `at` (Firebase's clock), opened; anything that is not
 * one of ours is left out.
 */
export function heardLive(
    device: string,
    value: unknown,
    at: number,
    clock: { readonly offsetMs: number; readonly nowMs: number }
): LiveHeard {
    const raw = (value ?? {}) as Partial<Record<keyof LiveSaid, unknown>>;
    const saidAt = at - clock.offsetMs;
    const said = withTimesMoved(
        {
            pc: raw.pc === true,
            // Its players', and its downloads'.
            playing: parseAuroraPlayingUrls(raw.playing).slice(
                0,
                2 * AURORA_PLAYING_MAX_STREAMS
            ),
            without: parseAuroraPlayingUrls(raw.without),
            stopped: parseAuroraElsewhereStops(raw.stopped),
            losses: parseAuroraElsewhereStops(raw.losses),
            seen: parseAuroraOthersSeen(raw.seen),
            film: parseAuroraPlayingFilm(raw.film),
        },
        -clock.offsetMs
    );
    const playsUntil = saidAt + LIVE_PLAYING_MS;
    return {
        ...(clock.nowMs < playsUntil ? said : liveEnded(said, saidAt)),
        device,
        playsUntil,
    };
}

export interface LiveSpeakerDeps {
    /** What this device has to say now. */
    readonly said: () => LiveSaid;
    readonly write: (said: LiveSaid) => Promise<unknown>;
    readonly setTimer?: BackupSetTimer;
    readonly clearTimer?: BackupClearTimer;
}

/** It reads, or holds a film open: true for as long as it says so. */
export const livePlays = ({ playing, film }: LiveSaid): boolean =>
    playing.length > 0 || film !== null;

const saysNothing = (said: LiveSaid): boolean =>
    !livePlays(said) &&
    said.stopped.length + said.losses.length + said.seen.length === 0;

/**
 * When a device says it: a second after a change, again every minute while it
 * plays, and after a write that failed. One write at a time: a stop never
 * comes before its start. The same thing is not written twice, nor « nothing »
 * by a device that said nothing yet; told again, it does not put the minute
 * off: the others would take it for cut.
 */
export class LiveSpeaker {
    private told: string | null = null;
    /** A change to say. */
    private soon: unknown = null;
    /** The same thing to say again. */
    private minute: unknown = null;
    private turn: Promise<void> = Promise.resolve();
    private over = false;
    private readonly setTimer: BackupSetTimer;
    private readonly clearTimer: BackupClearTimer;

    constructor(private readonly deps: LiveSpeakerDeps) {
        this.setTimer = deps.setTimer ?? backupSetTimer;
        this.clearTimer = deps.clearTimer ?? backupClearTimer;
    }

    changed(): void {
        if (this.over || this.soon !== null) return;
        this.soon = this.setTimer(() => {
            this.soon = null;
            void this.say(false);
        }, LIVE_SAY_MS);
    }

    /** He leaves: said now, not in a second. Never rejects. */
    now(): Promise<void> {
        this.forget('soon');
        return this.say(false);
    }

    /** Final; a write under way ends. */
    stop(): void {
        this.over = true;
        this.forget('soon');
        this.forget('minute');
    }

    /** @param again the same thing too: the others believe it for a while. */
    private say(again: boolean): Promise<void> {
        this.turn = this.turn.then(async () => {
            if (this.over) return;
            const said = this.deps.said();
            const text = JSON.stringify(said);
            const known =
                this.told === null
                    ? saysNothing(said)
                    : this.told === text && !again;
            let failed = false;
            if (!known) {
                this.forget('minute');
                try {
                    await this.deps.write(said);
                    this.told = text;
                } catch {
                    // No network: what is true a minute later is said then.
                    failed = true;
                }
            }
            if (failed || livePlays(said)) this.inAMinute();
        });
        return this.turn;
    }

    private inAMinute(): void {
        if (this.over || this.minute !== null) return;
        this.minute = this.setTimer(() => {
            this.minute = null;
            void this.say(true);
        }, LIVE_RENEW_MS);
    }

    private forget(timer: 'soon' | 'minute'): void {
        if (this[timer] !== null) this.clearTimer(this[timer]);
        this[timer] = null;
    }
}
