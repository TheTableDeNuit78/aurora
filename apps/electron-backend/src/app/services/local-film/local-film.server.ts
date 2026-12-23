import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import {
    createServer,
    type IncomingMessage,
    type Server,
    type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname } from 'node:path';
import { pipeline } from 'node:stream/promises';

const HOST = '127.0.0.1';
const PATH_PREFIX = '/film/';
const TOKEN_BYTES = 18;

/** What the player reads of it; every other one it recognises by itself. */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
    '.m4v': 'video/mp4',
    '.mkv': 'video/x-matroska',
    '.mov': 'video/quicktime',
    '.mp4': 'video/mp4',
    '.ts': 'video/mp2t',
    '.webm': 'video/webm',
};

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
    private readonly films = new Map<string, string>();
    private server: Server | null = null;
    private port: Promise<number> | null = null;

    /** `filePath` checked by the caller. The same film keeps its address. */
    async open(filePath: string): Promise<string> {
        const port = await this.listen();
        let token = [...this.films].find(([, path]) => path === filePath)?.[0];
        if (!token) {
            token = randomBytes(TOKEN_BYTES).toString('base64url');
            this.films.set(token, filePath);
        }
        // The player picks its engine by the extension.
        const extension = extname(filePath).toLowerCase();
        return `http://${HOST}:${port}${PATH_PREFIX}${token}/film${extension}`;
    }

    shutdown(): void {
        this.films.clear();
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
        const filePath = this.filmOf(request.url);
        // Deleted or on a disk taken out since: as a film the provider lost.
        const size = filePath && (await sizeOf(filePath));
        if (!filePath || size === null) {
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
        const range = rangeOf(request.headers.range, Number(size));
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
        const { start, end } = range ?? { start: 0, end: Number(size) - 1 };
        response.writeHead(range ? 206 : 200, {
            ...headers,
            'Content-Length': end - start + 1,
            ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
        });
        if (request.method === 'HEAD' || end < start) {
            response.end();
            return;
        }
        // A jump closes the answer: the file is let go with it.
        await pipeline(createReadStream(filePath, { start, end }), response);
    }

    private filmOf(url: string | undefined): string | undefined {
        const { pathname } = new URL(url ?? '/', `http://${HOST}`);
        if (!pathname.startsWith(PATH_PREFIX)) return undefined;
        return this.films.get(pathname.slice(PATH_PREFIX.length).split('/')[0]);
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
