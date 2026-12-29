import type { Readable } from 'node:stream';
import type {
    AudioRelayPictureSubtitles,
    AudioRelaySubtitleCue,
} from '@iptvnator/shared/interfaces';
import { NutReader } from './audio-relay-nut';
import {
    encodePng,
    type ShownPicture,
    type SubtitlePicture,
} from './audio-relay-picture';
import { BluraySubtitleReader } from './audio-relay-picture-bluray';
import {
    type DvdSubtitleHeader,
    readDvdHeader,
    readDvdSubtitle,
} from './audio-relay-picture-dvd';

/**
 * A relayed film's picture subtitles (idea 17): the lines the player is told
 * of, and the pictures it then asks for one by one.
 *
 * A Blu-ray gives a picture's end with the next one: the line goes out at
 * once, ending {@link OPEN_SECONDS} on, then again with its true end — the
 * relay reads ahead of the film, so before it is needed.
 */

/** How long a picture whose end is not known yet is said to last. */
const OPEN_SECONDS = 10;
/** The same picture read again after a jump: the clock may round otherwise. */
const SAME_SECONDS = 0.002;
/** The most pictures kept per track, as the text lines. */
const MAX_PER_TRACK = 5000;
/**
 * The compressed pictures kept per film: 16 tracks of a Blu-ray hold hundreds
 * of megabytes. The oldest go first; a jump back reads them again.
 */
export const MAX_PICTURE_BYTES = 64 * 1024 * 1024;

interface Kept {
    readonly id: number;
    readonly track: number;
    readonly startSeconds: number;
    endSeconds: number;
    /** False while its end is a guess. */
    ended: boolean;
    /** Null once its room was given to newer ones. */
    picture: SubtitlePicture | null;
    /** Where its last line is in the log. */
    line: number;
}

export class SubtitlePictureShelf {
    private readonly tracks = new Map<number, Kept[]>();
    private readonly byId = new Map<number, Kept>();
    /** Those with their picture, the oldest first. */
    private readonly full = new Set<Kept>();
    /** Those the next one of their track may end. */
    private readonly open = new Set<Kept>();
    private bytes = 0;
    private run = 0;
    /** The lines of the log before this one were read by the player. */
    private read = 0;

    /** `log`: every line of the film, text ones too, in the order they came. */
    constructor(private readonly log: AudioRelaySubtitleCue[]) {}

    /**
     * A new ffmpeg reads from `start`: what the one before was still writing
     * no longer counts. A picture left without its end stops there — what
     * came next was never read; it opens again if this one reads it.
     */
    begin(start: number): (track: number, shown: ShownPicture) => void {
        this.run += 1;
        const run = this.run;
        for (const kept of [...this.open]) {
            if (kept.startSeconds >= start) continue;
            this.open.delete(kept);
            if (kept.endSeconds > start) this.end(kept, start, false);
        }
        return (track, shown) => {
            if (run === this.run) this.add(track, shown);
        };
    }

    /** The log was read up to `next`: those lines no longer change. */
    wasRead(next: number): void {
        this.read = Math.max(this.read, next);
    }

    /** The picture `id` as a PNG; null when it is not kept (any more). */
    async png(id: number): Promise<Buffer | null> {
        const pixels = this.byId.get(id)?.picture?.draw();
        return pixels ? encodePng(pixels) : null;
    }

    private add(track: number, shown: ShownPicture): void {
        const { startSeconds, endSeconds, picture } = shown;
        for (const kept of [...this.open]) {
            if (kept.track !== track) continue;
            if (kept.startSeconds > startSeconds - SAME_SECONDS) continue;
            this.open.delete(kept);
            this.end(kept, startSeconds, true);
        }
        if (!picture || (endSeconds !== null && endSeconds <= startSeconds))
            return;
        const kept = this.keep(track, startSeconds, picture);
        if (!kept || kept.ended) return;
        if (endSeconds === null) this.open.add(kept);
        this.end(
            kept,
            endSeconds ?? startSeconds + OPEN_SECONDS,
            endSeconds !== null
        );
    }

    private keep(
        track: number,
        startSeconds: number,
        picture: SubtitlePicture
    ): Kept | null {
        const list = this.tracks.get(track) ?? [];
        this.tracks.set(track, list);
        let kept = list.find(
            (one) => Math.abs(one.startSeconds - startSeconds) <= SAME_SECONDS
        );
        if (!kept) {
            if (list.length >= MAX_PER_TRACK) return null;
            kept = {
                id: this.byId.size + 1,
                track,
                startSeconds,
                endSeconds: startSeconds,
                ended: false,
                picture: null,
                line: -1,
            };
            list.push(kept);
            this.byId.set(kept.id, kept);
        }
        if (!kept.picture) {
            kept.picture = picture;
            this.full.add(kept);
            this.bytes += picture.bytes;
            this.makeRoom(kept);
        }
        return kept;
    }

    private makeRoom(newest: Kept): void {
        for (const kept of this.full) {
            if (this.bytes <= MAX_PICTURE_BYTES || kept === newest) return;
            this.full.delete(kept);
            this.bytes -= kept.picture?.bytes ?? 0;
            kept.picture = null;
        }
    }

    /** Its end, told to the player: in the line it has not read, or again. */
    private end(kept: Kept, endSeconds: number, ended: boolean): void {
        const { id, track, startSeconds, picture, line } = kept;
        kept.ended = ended;
        if (line >= 0 && kept.endSeconds === endSeconds) return;
        kept.endSeconds = endSeconds;
        if (line >= this.read) {
            this.log[line].endSeconds = endSeconds;
            return;
        }
        const shape = picture ?? this.log[line]?.picture;
        if (!shape) return;
        const { planeWidth, planeHeight, x, y, width, height } = shape;
        kept.line = this.log.length;
        this.log.push({
            track,
            startSeconds,
            endSeconds,
            text: '',
            picture: { id, planeWidth, planeHeight, x, y, width, height },
        });
    }
}

/**
 * Reads a picture track's pipe to its end, whatever it writes — a full pipe
 * would stop ffmpeg, and the film with it — and hands each picture to `add`.
 */
export function readPicturePipe(
    pipe: Readable,
    kind: AudioRelayPictureSubtitles,
    add: (shown: ShownPicture) => void
): void {
    const nut = new NutReader();
    // Its own: after a jump, no set before it is known.
    const bluray = new BluraySubtitleReader();
    let header: DvdSubtitleHeader | null = null;
    pipe.on('data', (chunk: Buffer) => {
        for (const { seconds, data } of nut.push(chunk)) {
            const shown =
                kind === 'bluray'
                    ? bluray.read(data, seconds)
                    : readDvdSubtitle(
                          data,
                          seconds,
                          (header ??= readDvdHeader(nut.codecData))
                      );
            if (shown) add(shown);
        }
    });
    // A broken pipe: the pictures read stay, the film goes on.
    pipe.on('error', () => undefined);
}
