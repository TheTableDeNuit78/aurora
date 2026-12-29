/**
 * What the player's relay already converted, kept so that a jump inside it
 * restarts nothing (5-LECTEUR-GESTES-F5). Hugo, 22 Dec 2026 at 09:18:
 * « convertisseur son, image, avant c'est de 10 secondes ».
 *
 * Until then each jump, ten seconds included, started ffmpeg again: the
 * provider asked three more times, its film read again from the keyframe
 * before the jump. Here ffmpeg goes on: its fragments are kept, a little
 * ahead of the element and a little behind, and a jump that lands in them is
 * answered at once with the bytes ffmpeg would have written for it
 * (`audio-relay-kept-boxes.ts`). A jump outside starts ffmpeg again, as
 * before. The element, its clock, its subtitles: nothing changes for them.
 *
 * 5-REPRISE-RELAYEE-IMAGE-CLE-F3: a run may start on the keyframe before the
 * second asked (`fromKeyframe`). Its header waits for its first picture, which
 * comes with it (`delay_moov`), and leaves with the element's 0 on it.
 */
import type { ServerResponse } from 'node:http';
import type { AudioRelaySounds } from './audio-relay-args';
import { type Mp4Box, Mp4BoxSplitter } from './audio-relay-hls-boxes';
import {
    type KeptFragment,
    type KeptHeader,
    readKeptFragment,
    readKeptHeader,
    rebasedMoof,
    restartedMoov,
    sayStart,
} from './audio-relay-kept-boxes';
import type { RelayProcess } from './audio-relay.server';

const MEGABYTE = 1024 * 1024;

/**
 * How far ffmpeg may run ahead of what the element took, and how much is kept
 * behind it: the first of the seconds or the bytes reached. Six presses of →
 * in a row land 60 s further. The element holds some ten seconds more than it
 * shows, so a jump back of ten seconds lands some twenty behind what it took.
 */
export interface RelayKeptLimits {
    readonly aheadSeconds: number;
    readonly aheadBytes: number;
    readonly behindSeconds: number;
    readonly behindBytes: number;
}

export const RELAY_KEPT_LIMITS: RelayKeptLimits = {
    aheadSeconds: 60,
    aheadBytes: 64 * MEGABYTE,
    behindSeconds: 90,
    behindBytes: 80 * MEGABYTE,
};

/**
 * How long ffmpeg outlives the element's request: a jump closes the one
 * before it asks again, 400 ms after the last key of a burst
 * (`AUDIO_RELAY_JUMP_SETTLE_MS`). The player closing its relay stops it at
 * once, and so does a burst gone past what is kept (`holds`); this is for a
 * reader gone without a word (a phone).
 */
export const RELAY_KEPT_GRACE_MS = 2000;
/** The same once ffmpeg ended: no connection held, only memory. */
export const RELAY_KEPT_ENDED_MS = 10 * 60 * 1000;

/** Once ffmpeg ended, a jump this close to its end asks the film again. */
const ENDED_MARGIN_SECONDS = 2;
/** Clocks are rounded to their ticks. */
const EPSILON_SECONDS = 0.001;

interface Piece {
    readonly bytes: Buffer;
    /** A fragment's header: the clocks a jump brings back are in it. */
    readonly moof: boolean;
    /** On a `moof` that could be read. */
    readonly fragment: KeptFragment | null;
    /** The element's second it is at: its fragment's, or the last one's. */
    readonly seconds: number;
}

/** The element's request being answered. */
interface Reader {
    readonly response: ServerResponse;
    /** Each track's ticks to take off; null: ffmpeg's own bytes. */
    readonly bases: ReadonlyMap<number, number> | null;
    blocked: boolean;
}

/** One ffmpeg of the player and what it wrote. */
export class KeptRelayRun {
    private readonly splitter = new Mp4BoxSplitter();
    /** What is kept, in order; the first is the run's `dropped`-th. */
    private pieces: Piece[] = [];
    private dropped = 0;
    private ftyp: Buffer | null = null;
    private header: KeptHeader | null = null;
    private reader: Reader | null = null;
    /** The place, among all the run's pieces, of the next one to send. */
    private cursor = 0;
    private aheadBytes = 0;
    private behindBytes = 0;
    /** The element's seconds: what was sent, and what was converted. */
    private sentSeconds = 0;
    private endSeconds = 0;
    /** Where the last fragment converted starts. */
    private lastSeconds = 0;
    /** The first second given with its sound: 0, or its keyframe's, before. */
    private firstSeconds = 0;
    /** Its keyframe is not read yet: nothing is sent. */
    private waitsForKeyframe: boolean;
    /** Bytes that are no MP4 box: handed over as they come, never again. */
    private raw = false;
    private ended = false;
    private stopped = false;
    private grace: ReturnType<typeof setTimeout> | null = null;

    constructor(
        private readonly child: RelayProcess,
        private readonly start: number,
        private readonly sounds: AudioRelaySounds,
        private readonly headers: Record<string, string>,
        /** No request came back in time: ffmpeg is to be stopped. */
        private readonly onAbandoned: () => void,
        private readonly limits: RelayKeptLimits = RELAY_KEPT_LIMITS,
        /** The second asked, to start on the keyframe before; null: exact. */
        private readonly near: number | null = null
    ) {
        this.waitsForKeyframe = near !== null;
        child.stdout?.on('data', (chunk: Buffer) => this.take(chunk));
    }

    /** The request answered now; null: the element let go of it. */
    get response(): ServerResponse | null {
        return this.reader?.response ?? null;
    }

    /** The request that started this ffmpeg: its bytes as it writes them. */
    answer(response: ServerResponse): void {
        this.attach(response, null);
    }

    /**
     * Whether the second asked is in what is kept. Another choice of sounds
     * needs another ffmpeg.
     */
    holds(start: number, sounds: AudioRelaySounds): boolean {
        return this.placeOf(start, sounds) !== null;
    }

    /** True when it is: `response` gets it, and ffmpeg goes on. */
    answerJump(
        start: number,
        sounds: AudioRelaySounds,
        response: ServerResponse
    ): boolean {
        const at = this.placeOf(start, sounds);
        if (at === null || !this.header || !this.ftyp) return false;
        const bases = this.basesAt(at);
        const moov = restartedMoov(this.header, bases, start - this.start);
        sayStart(moov, start);
        this.moveTo(at);
        this.attach(response, bases);
        response.writeHead(200, this.headers);
        response.write(this.ftyp);
        response.write(moov);
        this.pump();
        return true;
    }

    /** ffmpeg ended, by itself or stopped: what is kept is all there is. */
    finish(): void {
        if (this.ended || this.stopped) return;
        this.ended = true;
        this.waitsForKeyframe = false;
        const rest = this.splitter.rest();
        if (rest.length > 0 && !this.raw) this.keep(rest);
        this.pump();
    }

    /** The relay closes, or another ffmpeg takes over: nothing is kept. */
    stop(): void {
        if (this.stopped) return;
        this.stopped = true;
        if (this.grace !== null) clearTimeout(this.grace);
        this.grace = null;
        this.pieces = [];
        // A paused pipe would hold its process's end back.
        this.child.stdout?.resume();
        const response = this.reader?.response;
        this.reader = null;
        if (!response || response.destroyed) return;
        if (!response.headersSent) response.writeHead(502);
        response.end();
    }

    private attach(
        response: ServerResponse,
        bases: ReadonlyMap<number, number> | null
    ): void {
        if (this.grace !== null) clearTimeout(this.grace);
        this.grace = null;
        const before = this.reader?.response;
        const reader: Reader = { response, bases, blocked: false };
        this.reader = reader;
        // A request the element left open: one reader at a time.
        if (before && !before.destroyed) before.end();
        response.on('drain', () => {
            reader.blocked = false;
            if (this.reader === reader) this.pump();
        });
        response.once('close', () => {
            if (this.reader !== reader) return;
            this.reader = null;
            if (!this.stopped) this.waitForJump();
        });
    }

    private waitForJump(): void {
        const { ended } = this;
        this.grace = setTimeout(
            () => {
                // ffmpeg ended while this waited: only memory waits now.
                if (this.ended && !ended) return this.waitForJump();
                this.stop();
                this.onAbandoned();
            },
            ended ? RELAY_KEPT_ENDED_MS : RELAY_KEPT_GRACE_MS
        );
    }

    private take(chunk: Buffer): void {
        // Ended before its pipe was empty: its request is closed already.
        if (this.stopped || this.ended) return;
        if (this.raw) this.keep(chunk);
        else this.takeBoxes(chunk);
        this.pump();
    }

    private takeBoxes(chunk: Buffer): void {
        let boxes: Mp4Box[];
        try {
            boxes = this.splitter.push(chunk);
        } catch {
            // Not what ffmpeg writes: the element judges it, as before.
            this.raw = true;
            this.waitsForKeyframe = false;
            this.keep(this.splitter.rest());
            return;
        }
        for (const { type, bytes } of boxes) {
            if (type === 'ftyp') this.ftyp = bytes;
            if (type === 'moov') this.header = readKeptHeader(bytes);
            const fragment =
                type === 'moof' && this.header
                    ? readKeptFragment(bytes, this.header)
                    : null;
            // One fragment unread, and the clocks after it are not known.
            if (type === 'moof' && !fragment) this.header = null;
            this.keep(bytes, type === 'moof', fragment);
            if (type === 'moof' && this.waitsForKeyframe)
                this.startOnKeyframe(fragment);
        }
    }

    /**
     * The first picture is read: the header kept becomes the one of a stream
     * whose 0 is that picture, and says its second. A film without a picture,
     * or a header not read: ffmpeg's own, whose 0 is `start`.
     *
     * A film without a list of its keyframes (MPEG-TS) is entered between two
     * of them: its first picture comes after the second asked, its sound is
     * there before. The 0 is then that second, as exact: nothing is skipped.
     */
    private startOnKeyframe(fragment: KeptFragment | null): void {
        this.waitsForKeyframe = false;
        const { header, near } = this;
        const main = fragment?.main;
        if (!header || !main?.sync || near === null) return;
        const at = this.pieces.findIndex(({ bytes }) => bytes === header.moov);
        const late = main.start > EPSILON_SECONDS;
        const first = late ? near - this.start : main.start;
        const moov = restartedMoov(header, new Map(), first);
        if (at < 0 || !sayStart(moov, this.start + first)) return;
        this.aheadBytes += moov.length - header.moov.length;
        this.pieces[at] = { ...this.pieces[at], bytes: moov };
        this.firstSeconds = first;
    }

    private keep(
        bytes: Buffer,
        moof = false,
        fragment: KeptFragment | null = null
    ): void {
        const seconds = fragment?.main?.start ?? this.lastSeconds;
        this.lastSeconds = seconds;
        this.endSeconds = fragment?.main?.end ?? this.endSeconds;
        this.pieces.push({ bytes, moof, fragment, seconds });
        this.aheadBytes += bytes.length;
    }

    /** Sends what the element takes, drops what is too old, paces ffmpeg. */
    private pump(): void {
        const reader = this.waitsForKeyframe ? null : this.reader;
        const end = () => this.dropped + this.pieces.length;
        while (reader && !reader.blocked && this.cursor < end()) {
            const piece = this.pieces[this.cursor - this.dropped];
            const { bytes } = piece;
            if (!reader.response.headersSent)
                reader.response.writeHead(200, this.headers);
            reader.blocked = !reader.response.write(
                piece.moof && reader.bases
                    ? rebasedMoof(bytes, reader.bases)
                    : bytes
            );
            this.cursor += 1;
            this.aheadBytes -= bytes.length;
            this.behindBytes += bytes.length;
            this.sentSeconds = piece.seconds;
        }
        this.dropOld();
        if (this.ended) {
            if (reader && this.cursor === end()) this.close(reader.response);
            return;
        }
        const { aheadBytes, aheadSeconds } = this.limits;
        const full =
            this.aheadBytes >= aheadBytes ||
            this.endSeconds - this.sentSeconds >= aheadSeconds;
        if (full) this.child.stdout?.pause();
        else this.child.stdout?.resume();
    }

    /** All is sent. No status before the first byte: a 502 when none came. */
    private close(response: ServerResponse): void {
        if (response.destroyed || response.writableEnded) return;
        if (!response.headersSent) response.writeHead(502);
        response.end();
    }

    private dropOld(): void {
        const { behindBytes, behindSeconds } = this.limits;
        let count = 0;
        while (this.dropped + count < this.cursor) {
            const { bytes, seconds } = this.pieces[count];
            // Without a header read, nothing kept can be served again.
            const old =
                !this.header || this.sentSeconds - seconds > behindSeconds;
            if (!old && this.behindBytes <= behindBytes) break;
            this.behindBytes -= bytes.length;
            count += 1;
        }
        if (count === 0) return;
        this.pieces.splice(0, count);
        this.dropped += count;
    }

    /** Where the last keyframe shown at that second or before is kept. */
    private placeOf(start: number, sounds: AudioRelaySounds): number | null {
        if (this.stopped || sounds !== this.sounds) return null;
        const seconds = start - this.start;
        const last = this.ended
            ? this.endSeconds - ENDED_MARGIN_SECONDS
            : this.endSeconds;
        if (!this.header || this.waitsForKeyframe) return null;
        if (seconds < this.firstSeconds - EPSILON_SECONDS || seconds > last)
            return null;
        for (let i = this.pieces.length - 1; i >= 0; i--) {
            const main = this.pieces[i].fragment?.main;
            if (main?.sync && main.start <= seconds + EPSILON_SECONDS)
                return i + this.dropped;
        }
        return null;
    }

    /** Each track's first tick from the fragment at `at` on. */
    private basesAt(at: number): ReadonlyMap<number, number> {
        const bases = new Map<number, number>();
        for (let i = at - this.dropped; i < this.pieces.length; i++) {
            this.pieces[i].fragment?.ticks.forEach(({ from }, track) => {
                if (!bases.has(track)) bases.set(track, from);
            });
        }
        // A track with nothing converted yet from there on: where it stopped.
        for (let i = at - this.dropped - 1; i >= 0; i--) {
            this.pieces[i].fragment?.ticks.forEach(({ to }, track) => {
                if (!bases.has(track)) bases.set(track, to);
            });
        }
        return bases;
    }

    /** The next piece sent is the `at`-th: what is ahead and behind again. */
    private moveTo(at: number): void {
        this.cursor = at;
        const sum = (pieces: readonly Piece[]) =>
            pieces.reduce((bytes, piece) => bytes + piece.bytes.length, 0);
        this.behindBytes = sum(this.pieces.slice(0, at - this.dropped));
        this.aheadBytes = sum(this.pieces.slice(at - this.dropped));
        this.sentSeconds = this.pieces[at - this.dropped].seconds;
    }
}
