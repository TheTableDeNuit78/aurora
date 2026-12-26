/**
 * 5-REPRISE-RELAYEE-PISTES-RELUES-F4 — what a relayed film's next resume needs,
 * kept on this PC once the film is closed.
 *
 * Opening a relay lists the film's tracks first, with an ffmpeg of its own: a
 * whole answer of the provider before the player even has an address to read.
 * Then the film's ffmpeg asks for its table, then for its place. On Hugo's
 * provider, on 26 Dec 2026, an episode resumed at 8:54 asked for its video 551
 * and 397 ms after the click, the three other videos 22 to 67. Neither the
 * tracks nor the two ends of a film ever change: kept here, a resume asks the
 * provider for its place alone.
 *
 * For a resume only: from 0, the head kept would play before a provider that
 * lets nobody in is heard of. A resume waits for its place, and hears it.
 *
 * One file per film, named by a digest of its address, which carries the
 * account's password and is written nowhere.
 */
import { createHash } from 'node:crypto';
import {
    mkdir,
    readdir,
    readFile,
    rename,
    stat,
    unlink,
    utimes,
    writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { isRawTs } from './audio-relay-args';
import type { RelayFilmEnds } from './audio-relay-ends';
import type { AudioRelayInspection } from './audio-relay-listing';
import type { RelaySources } from './audio-relay-source';

/** Films kept at most, and their bytes: the last one read goes last. */
export const RELAY_FILMS_KEPT = 30;
export const RELAY_FILMS_BYTES = 64 * 1024 * 1024;
/**
 * When a relayed film's ends go to the disk: once its start is over, and not
 * only when it closes — the app may be closed on it.
 */
export const RELAY_FILM_KEEP_MS = 15_000;

/** Another shape of the file: the ones before are read no more. */
const VERSION = 1;
/** Ours only: a file somebody else put there is neither read nor erased. */
const KEPT_FILE = /^[0-9a-f]{64}(?:\.part)?$/;
/** The length of what the file says of itself, before all. */
const SIZE_BYTES = 4;

export interface KeptRelayFilm {
    readonly inspection: AudioRelayInspection;
    readonly ends: RelayFilmEnds;
}

/** What the file says of itself; its two ends follow, one after the other. */
interface Said {
    readonly version: number;
    readonly inspection: AudioRelayInspection;
    readonly total: number;
    readonly type: string;
    readonly head: number;
    readonly tail: number;
}

function bytesOf(chunks: readonly Buffer[]): number {
    return chunks.reduce((sum, chunk) => sum + chunk.length, 0);
}

export class AudioRelayFilms {
    /** One write at a time, and a read after them. */
    private writing: Promise<void> = Promise.resolve();

    constructor(
        private readonly folder: () => string,
        private readonly most = RELAY_FILMS_KEPT,
        private readonly mostBytes = RELAY_FILMS_BYTES
    ) {}

    /** Null: nothing kept, or nothing that can be read. */
    async read(url: string): Promise<KeptRelayFilm | null> {
        await this.writing;
        const file = this.fileOf(url);
        try {
            const film = parse(await readFile(file));
            const now = new Date();
            if (film) void utimes(file, now, now).catch(() => undefined);
            return film;
        } catch {
            return null;
        }
    }

    /** Never throws: a film not kept is listed again, as before. */
    keep(url: string, film: KeptRelayFilm): Promise<void> {
        return this.next(() => this.write(this.fileOf(url), film));
    }

    forget(url: string): Promise<void> {
        return this.next(() => unlink(this.fileOf(url)));
    }

    private next(work: () => Promise<void>): Promise<void> {
        this.writing = this.writing.then(work).catch(() => undefined);
        return this.writing;
    }

    private fileOf(url: string): string {
        const name = createHash('sha256').update(url).digest('hex');
        return join(this.folder(), name);
    }

    private async write(file: string, film: KeptRelayFilm): Promise<void> {
        const { head, tail, total, type } = await withItsTable(file, film.ends);
        const said: Said = {
            version: VERSION,
            inspection: film.inspection,
            total,
            type,
            head: bytesOf(head),
            tail: bytesOf(tail),
        };
        const words = Buffer.from(JSON.stringify(said));
        const size = Buffer.alloc(SIZE_BYTES);
        size.writeUInt32LE(words.length);
        await mkdir(this.folder(), { recursive: true });
        // Whole or absent: a cut write never leaves half a film's end.
        await writeFile(`${file}.part`, [size, words, ...head, ...tail]);
        await rename(`${file}.part`, file);
        await this.letGoOfTheOldest();
    }

    private async letGoOfTheOldest(): Promise<void> {
        const folder = this.folder();
        const names = await readdir(folder);
        const films = await Promise.all(
            names
                .filter((name) => KEPT_FILE.test(name))
                .map(async (name) => {
                    const file = join(folder, name);
                    const { mtimeMs, size } = await stat(file);
                    return { file, mtimeMs, size };
                })
        );
        films.sort((a, b) => b.mtimeMs - a.mtimeMs);
        let bytes = 0;
        for (const [place, { file, size }] of films.entries()) {
            bytes += size;
            if (place >= this.most || bytes > this.mostBytes)
                await unlink(file);
        }
    }
}

/** A film open now, and how much of its ends is on the disk already. */
interface OpenFilm {
    readonly url: string;
    readonly inspection: AudioRelayInspection;
    readonly timer: ReturnType<typeof setTimeout>;
    bytes: number;
}

/** A relay server's films, from the disk to its memory and back. */
export class RelayFilmMemory {
    /** By the token of each. */
    private readonly open = new Map<string, OpenFilm>();

    /** Without both, nothing is written, nor found. */
    constructor(
        private readonly films: AudioRelayFilms | undefined,
        private readonly sources: RelaySources | undefined
    ) {}

    /** The listing of a film relayed before, its two ends back in memory. */
    async recall(url: string): Promise<AudioRelayInspection | null> {
        const film = await this.films?.read(url);
        if (!film || !this.sources) return null;
        this.sources.restore(url, film.ends);
        return film.inspection;
    }

    /** A film just opened: its listing and its ends go to the disk. */
    remember(
        token: string,
        url: string,
        inspection: AudioRelayInspection
    ): void {
        if (!this.films) return;
        // Its length was refused this time only: listed again, it may be read.
        if (isRawTs(url) && inspection.durationSeconds === null) return;
        const timer = setTimeout(() => this.keep(token), RELAY_FILM_KEEP_MS);
        timer.unref?.();
        this.open.set(token, { url, inspection, timer, bytes: 0 });
    }

    /** It closes: kept once more, before the server lets go of its ends. */
    close(token: string): void {
        this.keep(token);
        clearTimeout(this.open.get(token)?.timer);
        this.open.delete(token);
    }

    forget(url: string): void {
        void this.films?.forget(url);
    }

    private keep(token: string): void {
        const film = this.open.get(token);
        const ends = film && this.sources?.kept(film.url);
        if (!film || !ends) return;
        const bytes = bytesOf(ends.head) + bytesOf(ends.tail);
        // Written already: a jump may have read its table since.
        if (bytes === film.bytes) return;
        film.bytes = bytes;
        void this.films?.keep(film.url, { inspection: film.inspection, ends });
    }
}

/**
 * A film played from 0 has not read its table, or only the tags after it: the
 * longer end kept before stays, as long as the film has the same length.
 */
async function withItsTable(
    file: string,
    ends: RelayFilmEnds
): Promise<RelayFilmEnds> {
    const before = await readFile(file)
        .then(parse)
        .catch(() => null);
    return before?.ends.total === ends.total &&
        bytesOf(before.ends.tail) > bytesOf(ends.tail)
        ? { ...ends, tail: before.ends.tail }
        : ends;
}

/** Throws, or gives null, on a file that is not a whole one of ours. */
function parse(bytes: Buffer): KeptRelayFilm | null {
    const from = SIZE_BYTES + bytes.readUInt32LE(0);
    const said = JSON.parse(bytes.toString('utf8', SIZE_BYTES, from)) as Said;
    const tailAt = from + said.head;
    if (said.version !== VERSION || bytes.length !== tailAt + said.tail)
        return null;
    return {
        inspection: said.inspection,
        ends: {
            total: said.total,
            type: said.type,
            head: [bytes.subarray(from, tailAt)],
            tail: said.tail > 0 ? [bytes.subarray(tailAt)] : [],
        },
    };
}
