/**
 * 3R-FIREBASE-ECOUTE-DIRECT: the Realtime Database's event stream, read
 * with a fake `fetch` (never a request to Firebase).
 */
import {
    EventStreamParser,
    FirebaseStreamClient,
} from './firebase-stream-client';
import type { FirebaseStreamEnd } from './firebase-stream-client';
import type { FirebaseSession } from './firebase-rest-client';

const CONFIG = {
    apiKey: 'test-api-key',
    databaseUrl: 'https://aurora-test-default-rtdb.example.app/',
};
const SESSION: FirebaseSession = {
    uid: 'u1',
    email: 'hugo@example.test',
    idToken: 'id/token+1',
    refreshToken: 'refresh-1',
    expiresAt: Date.now() + 3_600_000,
};

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

/** A body whose chunks the essay sends, then ends (or not). */
function body() {
    let control: ReadableStreamDefaultController<Uint8Array> | null = null;
    const seen = { cancelled: false };
    const stream = new ReadableStream<Uint8Array>({
        start: (c) => {
            control = c;
        },
        cancel: () => {
            seen.cancelled = true;
        },
    });
    return {
        stream,
        seen,
        send: (text: string) => control?.enqueue(bytes(text)),
        end: () => control?.close(),
    };
}

const tick = async (): Promise<void> => {
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
};

function open(reply: (url: string, init: RequestInit) => Promise<Response>) {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetch = jest.fn((url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init: init ?? {} });
        return reply(String(url), init ?? {});
    }) as unknown as typeof globalThis.fetch;
    const client = new FirebaseStreamClient(CONFIG, { fetch });
    const events: [string, string][] = [];
    const ends: FirebaseStreamEnd[] = [];
    const stream = client.open(SESSION, ['users', 'u1', 'favorites'], {
        onEvent: (event, data) => events.push([event, data]),
        onEnd: (end) => ends.push(end),
    });
    return { client, calls, events, ends, stream };
}

const sse = (stream: ReadableStream<Uint8Array>): Response =>
    new Response(stream, {
        status: 200,
        headers: { 'content-type': 'text/event-stream; charset=utf-8' },
    });

describe('EventStreamParser', () => {
    const parse = (chunks: string[]): [string, string][] => {
        const seen: [string, string][] = [];
        const parser = new EventStreamParser((event, data) =>
            seen.push([event, data])
        );
        for (const chunk of chunks) parser.push(bytes(chunk));
        return seen;
    };

    it('reads put, patch and keep-alive, as Firebase sends them', () => {
        expect(
            parse([
                'event: put\ndata: {"path":"/","data":{"a":1}}\n\n',
                'event: keep-alive\ndata: null\n\n',
                'event: patch\ndata: {"path":"/a","data":{"b":2}}\n\n',
            ])
        ).toEqual([
            ['put', '{"path":"/","data":{"a":1}}'],
            ['keep-alive', 'null'],
            ['patch', '{"path":"/a","data":{"b":2}}'],
        ]);
    });

    it('an event cut anywhere between chunks, byte by byte, is read whole', () => {
        const text =
            'event: put\r\ndata: {"path":"/x","data":"é€😀"}\r\n\r\nevent: cancel\rdata: null\r\r';
        const raw = bytes(text);
        const seen: [string, string][] = [];
        const parser = new EventStreamParser((event, data) =>
            seen.push([event, data])
        );
        for (const byte of raw) parser.push(new Uint8Array([byte]));
        expect(seen).toEqual([
            ['put', '{"path":"/x","data":"é€😀"}'],
            ['cancel', 'null'],
        ]);
    });

    it('several data lines join; comments and events without data are dropped', () => {
        expect(
            parse([
                ': a comment\n',
                'event: put\ndata: {"path":"/",\ndata:"data":1}\n\n',
                'event: lonely\n\n',
                'data: plain\n\n',
            ])
        ).toEqual([
            ['put', '{"path":"/",\n"data":1}'],
            ['message', 'plain'],
        ]);
    });
});

describe('FirebaseStreamClient', () => {
    it('opens the place with its token and asks for the event stream', async () => {
        const b = body();
        const t = open(async () => sse(b.stream));
        await tick();

        expect(t.calls).toHaveLength(1);
        expect(t.calls[0].url).toBe(
            'https://aurora-test-default-rtdb.example.app/users/u1/favorites.json?auth=id%2Ftoken%2B1'
        );
        expect(t.calls[0].init.headers).toEqual({
            accept: 'text/event-stream',
        });
        t.stream.close();
    });

    it('hands each event, then says the server ended it (null)', async () => {
        const b = body();
        const t = open(async () => sse(b.stream));
        await tick();
        b.send('event: put\ndata: {"path":"/","data":null}\n\n');
        b.send('event: keep-al');
        b.send('ive\ndata: null\n\n');
        await tick();
        b.end();
        await tick();

        expect(t.events).toEqual([
            ['put', '{"path":"/","data":null}'],
            ['keep-alive', 'null'],
        ]);
        expect(t.ends).toEqual([null]);
    });

    it('close(): the request aborted, its body let go, no event nor end after', async () => {
        const b = body();
        let signal: AbortSignal | undefined;
        const t = open(async (_url, init) => {
            signal = init.signal ?? undefined;
            return sse(b.stream);
        });
        await tick();
        b.send('event: put\ndata: {"path":"/","data":1}\n');
        await tick();
        t.stream.close();
        await tick();

        expect(signal?.aborted).toBe(true);
        expect(b.seen.cancelled).toBe(true);
        expect(t.events).toEqual([]);
        expect(t.ends).toEqual([]);
    });

    it.each([
        [401, '{"error":"Auth token is expired"}', 'expired'],
        [401, '{"error":"Permission denied"}', 'denied'],
        [403, '{"error":"Permission denied"}', 'denied'],
        [404, 'nothing here', 'not-configured'],
        [503, '', 'server'],
    ])('HTTP %i %s: ended with %s', async (status, text, code) => {
        const t = open(async () => new Response(text, { status }));
        await tick();
        expect(t.ends).toEqual([code]);
        expect(t.events).toEqual([]);
    });

    it('no network: offline, and no address nor token in what is said', async () => {
        const t = open(async (url) => {
            throw new Error(`connect ECONNREFUSED ${url}`);
        });
        await tick();
        expect(t.ends).toEqual(['offline']);
    });

    it('an answer that is not a stream (a plain JSON read): bad-response', async () => {
        const t = open(
            async () =>
                new Response('{"a":1}', {
                    status: 200,
                    headers: { 'content-type': 'application/json' },
                })
        );
        await tick();
        expect(t.ends).toEqual(['bad-response']);
    });

    it('a database address neither https nor this PC: not-configured, nothing sent', async () => {
        const calls: string[] = [];
        const client = new FirebaseStreamClient(
            { apiKey: 'k', databaseUrl: 'http://example.com' },
            {
                fetch: (async (url: string) => {
                    calls.push(url);
                    return new Response('');
                }) as unknown as typeof fetch,
            }
        );
        const ends: FirebaseStreamEnd[] = [];
        client.open(SESSION, ['users', 'u1', 'pins'], {
            onEvent: () => undefined,
            onEnd: (end) => ends.push(end),
        });
        await tick();
        expect(ends).toEqual(['not-configured']);
        expect(calls).toEqual([]);
    });

    it('fresh keeps a session that lives on, without a request', async () => {
        const t = open(async () => new Response('', { status: 503 }));
        await tick();
        await expect(t.client.fresh(SESSION)).resolves.toBe(SESSION);
        expect(t.calls).toHaveLength(1);
    });

    it('refresh asks the token service for a new id token', async () => {
        const t = open(async (url) =>
            url.includes('/token?')
                ? new Response(
                      JSON.stringify({
                          id_token: 'id-2',
                          refresh_token: 'refresh-2',
                          expires_in: '3600',
                          user_id: 'u1',
                      }),
                      { status: 200 }
                  )
                : new Response('', { status: 503 })
        );
        await tick();
        const renewed = await t.client.refresh(SESSION);
        expect(renewed).toMatchObject({ uid: 'u1', idToken: 'id-2' });
        expect(t.calls[1].url).toContain('securetoken.googleapis.com');
    });
});
