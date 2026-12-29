import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, stat, type FileHandle } from 'node:fs/promises';
import {
    createServer,
    type IncomingMessage,
    type Server,
    type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { getPartialDownloadPath } from '../../events/database/download-file-path';
import { noteFilmWatched } from './film-watched';

const HOST = '127.0.0.1';
const PATH_PREFIX = '/film/';
const TOKEN_BYTES = 18;
const CHUNK_BYTES = 256 * 1024;
/** How often a film still coming is looked at for its next bytes. */
const NEXT_BYTES_EVERY_MS = 200;

/** What the player reads of it; every other one it recognises by itself. */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
    '.m4v': 'video/mp4',
    '.mkv': 'video/x-matroska',
    '.mov': 'video/quicktime',
    '.mp4': 'video/mp4',
    '.ts': 'video/mp2t',
    '.webm': 'video/webm',
    // « Mes fichiers »: the picture beside a film.
    '.jpeg': 'image/jpeg',
    '.jpg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
};

/** The last bytes of a film still coming, fetched ahead of the others. */
export interface FilmEnd {
    readonly bytes: Buffer;
    /** The place of the first one. */
    readonly from: number;
}

/** Idea 131: a film whose download still runs. */
export interface ComingFilm {
    /** Its whole size, as the provider said it. */
    readonly size: number;
    /** What the player looks up there, when it is not in its first bytes. */
    readonly end: FilmEnd | null;
    /** `false` once it is cancelled, or begun again from its first byte. */
    readonly same: () => boolean;
}

interface LocalFilm {
    path: string;
    coming: ComingFilm | null;
}

interface ByteRange {
    start: number;
    end: number;
}

/**
 * Idea 130: a downloaded film plays in the app's own player through an
 * address like the provider's — the player, the sound relay and the film's
 * subtitles take it as they are. Heard on this PC alone, one address per
 * film, which nobody can guess, and nothing else of the disk behind it.
 */
export class LocalFilmServer {
    private readonly films = new Map<string, LocalFilm>();
    /** By path: « Mes fichiers » asks for a thousand posters at once. */
    private readonly tokens = new Map<string, string>();
    private server: Server | null = null;
    private port: Promise<number> | null = null;

    /**
     * `filePath` checked by the caller. The same film keeps its address, from
     * its first bytes (`coming`) to the finished file.
     */
    async open(
        filePath: string,
        coming: ComingFilm | null = null
    ): Promise<string> {
        const port = await this.listen();
        const token =
            this.tokens.get(filePath) ??
            randomBytes(TOKEN_BYTES).toString('base64url');
        this.tokens.set(filePath, token);
        this.films.set(token, { coming, path: filePath });
        // The player picks its engine by the extension.
        const extension = extname(filePath).toLowerCase();
        return `http://${HOST}:${port}${PATH_PREFIX}${token}/film${extension}`;
    }

    /**
     * Idea 145: moved to another folder while it plays, or found again, the
     * film keeps its address: the player's next jump reads the new place.
     */
    follow(from: string, to: string): void {
        for (const [token, film] of this.films) {
            if (film.path !== from) continue;
            film.path = to;
            this.tokens.set(to, token);
        }
        this.tokens.delete(from);
    }

    shutdown(): void {
        this.films.clear();
        this.tokens.clear();
        this.server?.close();
        this.server?.closeAllConnections();
        this.server = null;
        this.port = null;
    }

    private listen(): Promise<number> {
        this.port ??= new Promise<number>((resolve, reject) => {
            const server = createServer((request, response) => {
                void this.serve(request, response).catch(() =>
                    response.destroy()
                );
            });
            server.once('error', (error) => {
                this.server = null;
                this.port = null;
                reject(error);
            });
            server.listen(0, HOST, () =>
                resolve((server.address() as AddressInfo).port)
            );
            // It never keeps the app (nor a test) from ending.
            server.unref();
            this.server = server;
        });
        return this.port;
    }

    private async serve(
        request: IncomingMessage,
        response: ServerResponse
    ): Promise<void> {
        const film = this.filmOf(request.url);
        const filePath = film?.path ?? '';
        const whole = film ? await sizeOf(filePath) : null;
        // Nothing of it is kept in memory once it is whole on the disk.
        if (film && whole !== null) film.coming = null;
        const coming =
            film?.coming?.same() &&
            whole === null &&
            (await sizeOf(getPartialDownloadPath(filePath))) !== null
                ? film.coming
                : null;
        // Deleted or on a disk taken out since: as a film the provider lost.
        const size = whole ?? coming?.size ?? null;
        if (size === null) {
            response.writeHead(404).end();
            return;
        }
        if (request.method === 'OPTIONS') {
            // mpegts.js jumps with a `Range`, which the page may ask leave for.
            response
                .writeHead(204, {
                    'Access-Control-Allow-Headers': 'Range',
                    'Access-Control-Allow-Methods': 'GET, HEAD',
                    'Access-Control-Allow-Origin': '*',
                })
                .end();
            return;
        }
        if (request.method !== 'GET' && request.method !== 'HEAD') {
            response.writeHead(405, { Allow: 'GET, HEAD, OPTIONS' }).end();
            return;
        }
        const range = rangeOf(request.headers.range, size);
        const headers = {
            'Accept-Ranges': 'bytes',
            // mpegts.js reads a `.ts` from the page, of another origin.
            'Access-Control-Allow-Origin': '*',
            // Already on the disk: never copied into the page's cache.
            'Cache-Control': 'no-store',
            'Content-Type':
                CONTENT_TYPES[extname(filePath).toLowerCase()] ??
                'application/octet-stream',
        };
        if (range === 'beyond') {
            response
                .writeHead(416, {
                    ...headers,
                    'Content-Range': `bytes */${size}`,
                })
                .end();
            return;
        }
        const { start, end } = range ?? { start: 0, end: size - 1 };
        response.writeHead(range ? 206 : 200, {
            ...headers,
            'Content-Length': end - start + 1,
            ...(range
                ? { 'Content-Range': `bytes ${start}-${end}/${size}` }
                : {}),
        });
        if (request.method === 'HEAD' || end < start) {
            response.end();
            return;
        }
        if (coming) {
            // Its size is said at once, even where nothing has come yet.
            response.flushHeaders();
            const read = () => !response.destroyed;
            const letGo = noteFilmWatched(filePath);
            try {
                await pipeline(
                    bytesAsTheyCome(filePath, coming, { start, end }, read),
                    response
                );
            } finally {
                letGo();
            }
            return;
        }
        // A jump closes the answer: the file is let go with it.
        await pipeline(createReadStream(filePath, { start, end }), response);
    }

    private filmOf(url: string | undefined): LocalFilm | undefined {
        const { pathname } = new URL(url ?? '/', `http://${HOST}`);
        if (!pathname.startsWith(PATH_PREFIX)) return undefined;
        return this.films.get(pathname.slice(PATH_PREFIX.length).split('/')[0]);
    }
}

/** The app's own: an address it gave holds until the app ends. */
export const localFilms = new LocalFilmServer();

/**
 * What is on the disk, then the rest as the download writes it. The file stays
 * open: finished, it takes its own name under the player, which reads on. Cut
 * rather than mixed when it is taken away, or begun again. `read`: the player
 * is still there — a download on pause would be looked at for nothing.
 */
async function* bytesAsTheyCome(
    filePath: string,
    coming: ComingFilm,
    { start, end }: ByteRange,
    read: () => boolean
): AsyncGenerator<Buffer> {
    const partialPath = getPartialDownloadPath(filePath);
    const file = await open(partialPath, 'r');
    try {
        let at = start;
        let written = true;
        while (at <= end && read()) {
            // Shorter than what was already read: written again from its start.
            const shrunk = at > start && (await file.stat()).size < at;
            if (shrunk || !coming.same()) throw new Error('Not this film now');
            if (coming.end && at >= coming.end.from) {
                const { bytes, from } = coming.end;
                yield bytes.subarray(at - from, end + 1 - from);
                return;
            }
            const chunk = Buffer.allocUnsafe(
                Math.min(CHUNK_BYTES, end - at + 1)
            );
            const { bytesRead } = await file.read(chunk, 0, chunk.length, at);
            if (bytesRead > 0) {
                at += bytesRead;
                yield chunk.subarray(0, bytesRead);
                continue;
            }
            // Finished shorter than said, or taken away: nothing more comes.
            if (!written) throw new Error('The film ends here');
            // Looked at before the last read: its end is never missed.
            written = await isStillAt(partialPath, file);
            if (written) await wait(NEXT_BYTES_EVERY_MS);
        }
    } finally {
        await file.close();
    }
}

/** Whether the download still writes the file opened here, under that name. */
async function isStillAt(path: string, file: FileHandle): Promise<boolean> {
    try {
        const [named, opened] = await Promise.all([
            stat(path, { bigint: true }),
            file.stat({ bigint: true }),
        ]);
        return named.ino === opened.ino;
    } catch {
        return false;
    }
}

async function sizeOf(filePath: string): Promise<number | null> {
    try {
        const file = await stat(filePath);
        return file.isFile() ? file.size : null;
    } catch {
        return null;
    }
}

/**
 * The bytes asked for, `null` for the whole film: no `Range`, or one this
 * server does not serve (several at once), which HTTP lets it ignore.
 */
function rangeOf(
    header: string | undefined,
    size: number
): ByteRange | 'beyond' | null {
    const asked = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '');
    if (!asked || (!asked[1] && !asked[2])) return null;
    const last = size - 1;
    if (!asked[1]) {
        const length = Math.min(Number(asked[2]), size);
        return length > 0 ? { start: size - length, end: last } : 'beyond';
    }
    const start = Number(asked[1]);
    const end = asked[2] ? Math.min(Number(asked[2]), last) : last;
    if (start > last) return 'beyond';
    return end < start ? null : { start, end };
}
