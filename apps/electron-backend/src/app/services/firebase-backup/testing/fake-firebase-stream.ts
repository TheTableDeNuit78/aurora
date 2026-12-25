/**
 * 3R-FIREBASE-ECOUTE-DIRECT: the fake Firebase's event streams. A relay in
 * front of `startFakeFirebase` (which keeps answering every REST request,
 * untouched): a GET asking for `text/event-stream` is answered as the
 * Realtime Database does — the token checked by a plain read, then a `put`
 * of the whole place, then a `put` or `patch` after each write that touches
 * it, a `keep-alive` meanwhile. It counts the streams and keeps their paths
 * (never a token). Give its `config` to both clients of a PC.
 *
 * One relay per PC is possible (each its own counts — what each PC read):
 * every relay in front of the same fake hears the writes of all of them
 * (never a write made on the fake directly).
 *
 * 3R-FIREBASE-COURSE-DEUX-PC: a relay can hold its PC's writes at its door
 * (`holdWrites`, then `releaseWrites`): a send that left before another PC's
 * arrives after it, as on a slow network — the race, played by two PCs.
 */
import {
    createServer,
    type IncomingMessage,
    type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FirebaseProjectConfig } from '../firebase-rest-client';
import type { FakeFirebase } from './fake-firebase';

/** What a PC that listens holds open: one stream per useful branch. */
export const LISTENED_STREAMS = 9;

export interface FakeFirebaseStream {
    /** The relay's addresses (database, sign-in, tokens). */
    readonly config: FirebaseProjectConfig;
    readonly port: number;
    /** Each stream asked for, in order: its path, never its token. */
    readonly streamPaths: readonly string[];
    /** Each plain read (a GET that is not a stream): its path. */
    readonly plainReads: readonly string[];
    /** The streams open now. */
    readonly openStreams: number;
    /** Every open stream ended by the server (a cut). */
    dropStreams(): void;
    /** Every open stream told `auth_revoked`, then ended. */
    revokeStreams(): void;
    /**
     * From now on, every write to the database (PUT, PATCH, DELETE) waits at
     * this relay, unsent, until `releaseWrites`. Reads and streams pass.
     */
    holdWrites(): void;
    /** The writes held go on to the fake; the next ones pass again. */
    releaseWrites(): void;
    /** The writes waiting at the door now. */
    readonly heldWrites: number;
    /**
     * Each write to the database this relay passed on and the fake took, in
     * order: the places it touched (`users/u1/favorites/a`), never a token.
     */
    readonly writtenPaths: readonly (readonly string[])[];
    /** The held writes released first. */
    close(): Promise<void>;
}

export interface FakeFirebaseStreamOptions {
    readonly port?: number;
    /** Firebase says it every 30 s or so. */
    readonly keepAliveMs?: number;
}

interface Listener {
    readonly path: readonly string[];
    readonly token: string;
    readonly res: ServerResponse;
    chain: Promise<void>;
}

interface Answer {
    readonly status: number;
    readonly type: string;
    readonly body: string;
}

type Write = readonly [readonly string[], unknown];

const JSON_SUFFIX = '.json';

/** Every stream open in front of a fake, whichever relay holds it. */
const everyStream = new WeakMap<FakeFirebase, Set<Listener>>();

const event = (name: string, data: unknown): string =>
    `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;

/** `/users/u1/favorites.json` → `['users', 'u1', 'favorites']`. */
function segments(pathname: string): string[] {
    return pathname
        .slice(0, -JSON_SUFFIX.length)
        .split('/')
        .filter((segment) => segment !== '')
        .map((segment) => decodeURIComponent(segment));
}

const startsWith = (path: readonly string[], head: readonly string[]) =>
    head.length <= path.length && head.every((part, i) => path[i] === part);

async function bodyOf(req: IncomingMessage): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks);
}

export async function startFakeFirebaseStream(
    fake: FakeFirebase,
    options: FakeFirebaseStreamOptions = {}
): Promise<FakeFirebaseStream> {
    const target = `http://127.0.0.1:${fake.port}`;
    const listeners = new Set<Listener>();
    const all = everyStream.get(fake) ?? new Set<Listener>();
    everyStream.set(fake, all);
    const streamPaths: string[] = [];
    const plainReads: string[] = [];
    /** Closed (`holdWrites`): the writes wait for it to open. */
    let door: { readonly opened: Promise<void>; open(): void } | null = null;
    let heldWrites = 0;
    const writtenPaths: string[][] = [];
    const releaseWrites = (): void => {
        const was = door;
        door = null;
        was?.open();
    };

    const forward = async (
        method: string,
        url: string,
        type: string | undefined,
        body?: Buffer
    ): Promise<Answer> => {
        const response = await fetch(`${target}${url}`, {
            method,
            headers: type === undefined ? {} : { 'content-type': type },
            body:
                body === undefined || body.length === 0
                    ? undefined
                    : body.toString('utf8'),
        });
        return {
            status: response.status,
            type: response.headers.get('content-type') ?? 'application/json',
            body: await response.text(),
        };
    };

    const end = (listener: Listener): void => {
        listeners.delete(listener);
        all.delete(listener);
        listener.res.end();
    };

    /** What one write changed under a listener's place, as Firebase says it. */
    const tell = async (
        listener: Listener,
        writes: readonly Write[],
        patch: boolean
    ): Promise<void> => {
        const inside: Record<string, unknown> = {};
        let whole = false;
        for (const [path, value] of writes) {
            if (startsWith(path, listener.path)) {
                const rest = path.slice(listener.path.length);
                if (rest.length === 0) whole = true;
                else inside[rest.join('/')] = value;
            } else if (startsWith(listener.path, path)) whole = true;
        }
        const keys = Object.keys(inside);
        if (whole) {
            const url = `/${listener.path.map(encodeURIComponent).join('/')}${JSON_SUFFIX}?auth=${encodeURIComponent(listener.token)}`;
            const read = await forward('GET', url, undefined);
            if (read.status !== 200) {
                listener.res.write(event('auth_revoked', 'token expired'));
                listener.res.end();
                return;
            }
            listener.res.write(
                event('put', { path: '/', data: JSON.parse(read.body) })
            );
        } else if (!patch && keys.length === 1)
            listener.res.write(
                event('put', { path: `/${keys[0]}`, data: inside[keys[0]] })
            );
        else if (keys.length > 0)
            listener.res.write(event('patch', { path: '/', data: inside }));
    };

    /** Every stream told; the places the write touched, for `writtenPaths`. */
    const written = (
        method: string,
        pathname: string,
        text: string
    ): string[] => {
        const base = segments(pathname);
        const body: unknown = text === '' ? null : JSON.parse(text);
        const writes: Write[] =
            method === 'PATCH' && body !== null && typeof body === 'object'
                ? Object.keys(body).map((key): Write => [
                      base.concat(key.split('/').filter((s) => s !== '')),
                      (body as Record<string, unknown>)[key],
                  ])
                : [[base, method === 'DELETE' ? null : body]];
        for (const listener of all)
            listener.chain = listener.chain
                .then(() => tell(listener, writes, method === 'PATCH'))
                .catch(() => void listener.res.destroy());
        return writes.map(([path]) => path.join('/'));
    };

    const listen = async (
        req: IncomingMessage,
        res: ServerResponse,
        url: URL
    ): Promise<void> => {
        const path = segments(url.pathname);
        streamPaths.push(path.join('/'));
        // The token, the place and the rules: what a plain read says.
        const read = await forward(
            'GET',
            `${url.pathname}${url.search}`,
            undefined
        );
        if (read.status !== 200) {
            res.writeHead(read.status, { 'content-type': read.type });
            res.end(read.body);
            return;
        }
        res.writeHead(200, {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-cache',
        });
        res.write(event('put', { path: '/', data: JSON.parse(read.body) }));
        const listener: Listener = {
            path,
            token: url.searchParams.get('auth') ?? '',
            res,
            chain: Promise.resolve(),
        };
        listeners.add(listener);
        all.add(listener);
        // Ended by any relay, or the client gone: forgotten.
        res.on('close', () => {
            listeners.delete(listener);
            all.delete(listener);
        });
    };

    const handle = async (
        req: IncomingMessage,
        res: ServerResponse
    ): Promise<void> => {
        const method = req.method ?? 'GET';
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        const database = url.pathname.endsWith(JSON_SUFFIX);
        const accept = String(req.headers['accept'] ?? '');
        if (
            database &&
            method === 'GET' &&
            accept.includes('text/event-stream')
        )
            return listen(req, res, url);
        if (database && method === 'GET')
            plainReads.push(segments(url.pathname).join('/'));
        const body = await bodyOf(req);
        const type = req.headers['content-type'];
        const write = ['PUT', 'PATCH', 'DELETE'].indexOf(method) >= 0;
        const waitFor = door;
        if (database && write && waitFor !== null) {
            heldWrites += 1;
            try {
                await waitFor.opened;
            } finally {
                heldWrites -= 1;
            }
        }
        const answer = await forward(method, req.url ?? '/', type, body);
        res.writeHead(answer.status, { 'content-type': answer.type });
        res.end(answer.body);
        if (database && write && answer.status >= 200 && answer.status < 300)
            writtenPaths.push(
                written(method, url.pathname, body.toString('utf8'))
            );
    };

    const server = createServer((req, res) => {
        // The fake unreachable (offline): this one too — the socket cut.
        handle(req, res).catch(() => req.socket.destroy());
    });
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(options.port ?? 0, '127.0.0.1', () => resolve());
    });
    const port = (server.address() as AddressInfo).port;
    const origin = `http://127.0.0.1:${port}`;
    const moved = (address: string | undefined) =>
        address === undefined ? undefined : address.replace(target, origin);
    const keepAlive = setInterval(() => {
        for (const listener of listeners)
            listener.res.write(event('keep-alive', null));
    }, options.keepAliveMs ?? 30_000);
    keepAlive.unref();

    return {
        config: {
            apiKey: fake.config.apiKey,
            databaseUrl: origin,
            identityUrl: moved(fake.config.identityUrl),
            tokenUrl: moved(fake.config.tokenUrl),
        },
        port,
        streamPaths,
        plainReads,
        get openStreams() {
            return listeners.size;
        },
        dropStreams: () => {
            for (const listener of Array.from(listeners)) end(listener);
        },
        revokeStreams: () => {
            for (const listener of Array.from(listeners)) {
                listener.res.write(event('auth_revoked', 'token expired'));
                end(listener);
            }
        },
        holdWrites: () => {
            if (door !== null) return;
            let open: () => void = () => undefined;
            const opened = new Promise<void>((resolve) => {
                open = resolve;
            });
            door = { opened, open: () => open() };
        },
        releaseWrites,
        get heldWrites() {
            return heldWrites;
        },
        writtenPaths,
        close: async () => {
            releaseWrites();
            clearInterval(keepAlive);
            for (const listener of Array.from(listeners)) end(listener);
            server.closeAllConnections();
            await new Promise<void>((resolve) => server.close(() => resolve()));
        },
    };
}
