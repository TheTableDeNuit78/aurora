/**
 * The two ends of a relayed film — its head, and the table at its other end —
 * as `audio-relay-source.ts` keeps them in memory, and as
 * `audio-relay-films.ts` keeps them on the disk.
 */
import { FilmElsewhere } from './audio-relay-elsewhere';

/** Kept of each end of a film, at most: an MP4's table takes a few MB. */
export const RELAY_SOURCE_END_BYTES = 8 * 1024 * 1024;
/** Of a film's head, on the disk: what the listing reads of it at most. */
export const RELAY_FILM_HEAD_BYTES = 1024 * 1024;

/** One run of bytes of the film, without a hole. */
class KeptSpan {
    private chunks: Buffer[] = [];
    private from = 0;
    private end = 0;

    /** `anchored`: from the film's first byte, or not at all. */
    constructor(private readonly anchored: boolean) {}

    add(at: number, chunk: Buffer): void {
        const follows = at <= this.end && at + chunk.length > this.end;
        if (this.end === this.from || (!follows && !this.anchored)) {
            if (this.anchored && at !== 0) return;
            // Already inside what is kept: nothing new.
            if (at >= this.from && at + chunk.length <= this.end) return;
            this.chunks = [];
            this.from = this.end = at;
        } else if (!follows) return;
        const room = RELAY_SOURCE_END_BYTES - (this.end - this.from);
        const fresh = chunk.subarray(this.end - at).subarray(0, room);
        if (fresh.length === 0) return;
        this.chunks.push(fresh);
        this.end += fresh.length;
    }

    /** It goes to the film's last byte. */
    reaches(total: number): boolean {
        return this.end === total && this.end > this.from;
    }

    /** It has reached `next`, which starts further: it takes its bytes too. */
    joins(next: KeptSpan): boolean {
        if (this.from >= next.from || this.end < next.from) return false;
        for (const chunk of next.read(this.end)) this.add(this.end, chunk);
        return true;
    }

    /** What is kept from `at` on, or all; nothing when `at` is not in it. */
    read(at = this.from): Buffer[] {
        if (at < this.from || at >= this.end) return [];
        const found: Buffer[] = [];
        let place = this.from;
        for (const chunk of this.chunks) {
            const next = place + chunk.length;
            if (next > at) found.push(chunk.subarray(Math.max(0, at - place)));
            place = next;
        }
        return found;
    }
}

/** A film's two ends, as the disk keeps them. */
export interface RelayFilmEnds {
    /** The film's length. */
    readonly total: number;
    readonly type: string;
    /** From its first byte. */
    readonly head: readonly Buffer[];
    /** To its last byte; none: its table was not read. */
    readonly tail: readonly Buffer[];
}

function firstBytes(chunks: readonly Buffer[], most: number): Buffer[] {
    const first: Buffer[] = [];
    let room = most;
    for (const chunk of chunks) {
        if (room <= 0) break;
        first.push(chunk.subarray(0, room));
        room -= chunk.length;
    }
    return first;
}

/** The two ends of one film, in memory. */
export class KeptEnds {
    static from({ total, type, head, tail }: RelayFilmEnds): KeptEnds {
        const ends = new KeptEnds();
        ends.is(total);
        ends.type = type;
        const add = (start: number, chunks: readonly Buffer[]) => {
            let at = start;
            for (const chunk of chunks) {
                ends.add(at, chunk);
                at += chunk.length;
            }
        };
        add(0, head);
        add(
            tail.reduce((at, chunk) => at - chunk.length, total),
            tail
        );
        return ends;
    }

    /** The film's length, once a provider that serves ranges said it. */
    total: number | null = null;
    type = 'application/octet-stream';
    /** ffmpeg reads it at its address: a list, or a certificate not taken. */
    direct = false;
    readonly elsewhere = new FilmElsewhere();
    private head = new KeptSpan(true);
    private tail = new KeptSpan(false);
    /** On its way to the tail, from before it. */
    private beforeTail = new KeptSpan(false);

    /** `asked`: where the answer it came in starts. */
    add(at: number, chunk: Buffer, asked = at): void {
        if (this.total === null) return;
        this.head.add(at, chunk);
        const end = this.total - RELAY_SOURCE_END_BYTES;
        if (at < end) return;
        // The table goes to the last byte: a resume in the film's last seconds
        // does not take its place.
        if (!this.tail.reaches(this.total)) {
            this.tail.add(at, chunk);
            return;
        }
        // Unless the film's tags come after it, as mkvmerge writes them: ffmpeg
        // reads them as it opens the film, and the table only then. A film
        // played to its end gets there too: its last 8 MB are not kept for it.
        // Nor twice what the tail has, as the same answer goes on into it.
        if (asked < end || this.tail.read(at).length > 0) return;
        this.beforeTail.add(at, chunk);
        if (!this.beforeTail.joins(this.tail)) return;
        this.tail = this.beforeTail;
        this.beforeTail = new KeptSpan(false);
    }

    read(at: number): Buffer[] {
        if (this.total === null) return [];
        const head = this.head.read(at);
        return head.length > 0 ? head : this.tail.read(at);
    }

    /** What a later start needs of the film; null: nothing kept of it. */
    toKeep(): RelayFilmEnds | null {
        const { total, type } = this;
        const head = firstBytes(this.head.read(), RELAY_FILM_HEAD_BYTES);
        if (total === null || this.direct || head.length === 0) return null;
        const tail = this.tail.reaches(total) ? this.tail.read() : [];
        return { total, type, head, tail };
    }

    /** Another length: another file behind the same address. */
    is(total: number): boolean {
        if (this.total === total) return true;
        const first = this.total === null;
        this.total = total;
        this.head = new KeptSpan(true);
        this.tail = new KeptSpan(false);
        this.beforeTail = new KeptSpan(false);
        return first;
    }
}
