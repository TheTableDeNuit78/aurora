import {
    createServer,
    request as forwardRequest,
    type IncomingMessage,
    type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { xtreamMockServer } from '../electron-test-fixtures';

/** Delay, in ms, per Xtream `action` (`get_live_streams`, `get_series`…). */
export type XtreamActionDelays = Partial<Record<string, number>>;

/** Changes an answer in place, before it is sent on. */
export type XtreamDetailChange = (body: {
    info: Record<string, unknown>;
    /** The account itself, asked without an `action`. */
    user_info: Record<string, unknown>;
}) => void;

/** Every film of the portal: this file, sent slowly enough to be paused. */
export interface TrickledFilm {
    readonly file: Buffer;
    readonly type: string;
    readonly bytesPerSecond: number;
    /**
     * A connection that comes to this byte goes quiet, still open, until
     * {@link SlowXtreamPortal.letFilmsThrough}: only the app may close it.
     */
    readonly stopsAt?: number;
}

export interface SlowXtreamPortal {
    /** The server URL to give the account instead of the mock's. */
    readonly origin: string;
    /** Changes the delays for the requests that arrive from now on. */
    setDelays(delays: XtreamActionDelays): void;
    /**
     * Rewrites that `action`'s answers from now on, as another provider would
     * have sent them; `null` sends them again as they come.
     */
    rewrite(action: string, change: XtreamDetailChange | null): void;
    /**
     * How many requests for that `action` arrived, held or answered — counted
     * on arrival, before the delay (3B-COMPTE-NEUF-DL-E2E).
     */
    asked(action: string): number;
    /** How many connections read a {@link TrickledFilm} now. */
    filmsRead(): number;
    /** Nothing stops at {@link TrickledFilm.stopsAt} any more. */
    letFilmsThrough(): void;
    close(): Promise<void>;
}

/**
 * Forwards to the Xtream mock, holding each request for its action's delay.
 * Aurora's loading screen only shows a load that outlasts 450 ms (proposal
 * N2), and the local mock answers sooner: a slow provider is how a test
 * gets to see it.
 */
export async function startSlowXtreamPortal(
    initialDelays: XtreamActionDelays = {},
    film?: TrickledFilm
): Promise<SlowXtreamPortal> {
    let delays = { ...initialDelays };
    const changes = new Map<string, XtreamDetailChange>();
    const arrived = new Map<string, number>();
    const films = new Set<ServerResponse>();
    let stopsAt = film?.stopsAt ?? Infinity;
    const upstream = new URL(xtreamMockServer);
    const server = createServer((request, response) => {
        const url = new URL(request.url ?? '/', 'http://proxy.invalid');
        if (film && url.pathname.startsWith('/movie/')) {
            films.add(response);
            response.on('close', () => films.delete(response));
            trickle(film, request, response, () => stopsAt);
            return;
        }
        const action = url.searchParams.get('action') ?? '';
        arrived.set(action, (arrived.get(action) ?? 0) + 1);
        const change =
            url.pathname === '/player_api.php'
                ? changes.get(action)
                : undefined;
        const headers = { ...request.headers, host: upstream.host };
        // An answer to rewrite is read here: never compressed.
        if (change) delete headers['accept-encoding'];
        setTimeout(() => {
            const forwarded = forwardRequest(
                {
                    headers,
                    hostname: upstream.hostname,
                    method: request.method,
                    path: request.url,
                    port: upstream.port,
                },
                (answer) => {
                    if (!change) {
                        response.writeHead(
                            answer.statusCode ?? 502,
                            answer.headers
                        );
                        answer.pipe(response);
                        return;
                    }
                    const chunks: Buffer[] = [];
                    answer.on('data', (chunk: Buffer) => chunks.push(chunk));
                    answer.on('end', () => {
                        const body = JSON.parse(
                            Buffer.concat(chunks).toString('utf8')
                        );
                        change(body);
                        response.writeHead(200, {
                            'content-type': 'application/json',
                        });
                        response.end(JSON.stringify(body));
                    });
                }
            );
            forwarded.on('error', () => response.destroy());
            forwarded.end();
        }, delays[action] ?? 0);
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const { port } = server.address() as AddressInfo;
    return {
        origin: `http://127.0.0.1:${port}`,
        setDelays: (next) => {
            delays = { ...next };
        },
        rewrite: (action, change) => {
            if (change) changes.set(action, change);
            else changes.delete(action);
        },
        asked: (action) => arrived.get(action) ?? 0,
        filmsRead: () => films.size,
        letFilmsThrough: () => {
            stopsAt = Infinity;
        },
        close: () =>
            new Promise<void>((resolve) => {
                server.closeAllConnections();
                server.close(() => resolve());
            }),
    };
}

function trickle(
    { file, type, bytesPerSecond }: TrickledFilm,
    request: IncomingMessage,
    response: ServerResponse,
    stopsAt: () => number
): void {
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
    const start = range ? Number(range[1]) : 0;
    const last = file.length - 1;
    const end = range?.[2] ? Math.min(Number(range[2]), last) : last;
    response.writeHead(range ? 206 : 200, {
        'content-type': type,
        'accept-ranges': 'bytes',
        'content-length': end - start + 1,
        ...(range
            ? { 'content-range': `bytes ${start}-${end}/${file.length}` }
            : {}),
    });
    let sent = start;
    const tick = setInterval(() => {
        const next = Math.min(sent + bytesPerSecond / 10, end + 1);
        // One that starts past it reads the end of the file, for its index.
        if (start < stopsAt() && next > stopsAt()) return;
        response.write(file.subarray(sent, next));
        sent = next;
        if (sent <= end) return;
        clearInterval(tick);
        response.end();
    }, 100);
    response.on('close', () => clearInterval(tick));
}
