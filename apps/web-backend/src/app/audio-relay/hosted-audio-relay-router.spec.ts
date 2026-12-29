import {
    createServer,
    request,
    type IncomingMessage,
    type Server,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import type {
    AudioRelayOpenResult,
    HostedAudioRelayAnswer,
} from '@iptvnator/shared/interfaces';
import { createHostedAudioRelayRouter } from './hosted-audio-relay-router';
import type { AudioRelayAsk, AudioRelayLink } from './parent-audio-relay-link';

const CODE = '746918';
const AUTH = { Authorization: `Bearer ${CODE}` };
const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWx';
const FILM = 'http://provider.example/series/u/p/7.mkv';

function listen(server: Server): Promise<number> {
    return new Promise((resolve) =>
        server.listen(0, '127.0.0.1', () =>
            resolve((server.address() as AddressInfo).port)
        )
    );
}

function close(server: Server): Promise<void> {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(() => resolve()));
}

/** The PC's loopback relay: what it was asked, and the bytes of a film. */
async function fakeRelay() {
    const asked: { method: string; url: string }[] = [];
    const letGo: string[] = [];
    let holdOpen = false;
    const server = createServer((req, res) => {
        asked.push({ method: `${req.method}`, url: `${req.url}` });
        res.on('close', () => {
            if (!res.writableEnded) letGo.push(`${req.url}`);
        });
        res.writeHead(200, {
            'Content-Type': 'video/mp4',
            'Cache-Control': 'no-store',
            'Accept-Ranges': 'none',
            'X-Relay-Secret': 'never-passed',
        });
        if (req.method === 'HEAD') return void res.end();
        res.write('ftyp-film');
        if (!holdOpen) res.end();
    });
    const port = await listen(server);
    return {
        server,
        asked,
        letGo,
        url: (token: string) => `http://127.0.0.1:${port}/audio-relay/${token}`,
        hold: () => (holdOpen = true),
    };
}

function fakeLink(
    answer: (ask: AudioRelayAsk) => HostedAudioRelayAnswer | null
) {
    const asks: AudioRelayAsk[] = [];
    const link: AudioRelayLink = {
        ask: jest.fn(async (ask: AudioRelayAsk) => {
            asks.push(ask);
            return answer(ask);
        }),
    };
    return { link, asks };
}

const opened = (result: AudioRelayOpenResult): HostedAudioRelayAnswer => ({
    id: 1,
    kind: 'open',
    result,
});

async function setUp(
    answer: (ask: AudioRelayAsk) => HostedAudioRelayAnswer | null,
    options: { link?: false; maxStreams?: number } = {}
) {
    const relay = await fakeRelay();
    const { link, asks } = fakeLink(answer);
    const app = express();
    app.use(
        '/api',
        createHostedAudioRelayRouter({
            accessToken: CODE,
            link: options.link === false ? null : link,
            maxStreams: options.maxStreams,
        })
    );
    const server = createServer(app);
    const port = await listen(server);
    const origin = `http://127.0.0.1:${port}`;
    const open = (body: unknown = { url: FILM }, headers = AUTH) =>
        fetch(`${origin}/api/v1/aurora/audio-relay`, {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
    return { relay, asks, server, origin, open };
}

let servers: Server[] = [];
afterEach(async () => {
    await Promise.all(servers.map(close));
    servers = [];
});

async function started(
    answer: (ask: AudioRelayAsk) => HostedAudioRelayAnswer | null,
    options?: { link?: false; maxStreams?: number }
) {
    const value = await setUp(answer, options);
    servers.push(value.server, value.relay.server);
    return value;
}

/** A GET from another machine of the network (here 127.0.0.2). */
function getFrom(localAddress: string, url: string): Promise<number> {
    return new Promise((resolve, reject) => {
        request(url, { localAddress }, (response: IncomingMessage) => {
            response.resume();
            resolve(response.statusCode ?? 0);
        })
            .on('error', reject)
            .end();
    });
}

describe('hosted audio relay routes (C329 a, the phone reads the PC relay)', () => {
    it('opens through the PC, with the code, and gives the phone its own stream path', async () => {
        let relayUrl = '';
        const { asks, open, relay } = await started(() =>
            opened({
                ok: true,
                token: TOKEN,
                url: relayUrl,
                durationSeconds: 1319.5,
            })
        );
        relayUrl = relay.url(TOKEN);

        const response = await open({
            url: FILM,
            userAgent: 'VLC/3.0',
            referer: 42,
        });

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({
            ok: true,
            token: TOKEN,
            url: `/v1/aurora/audio-relay/stream/${TOKEN}`,
            durationSeconds: 1319.5,
        });
        expect(asks).toEqual([
            {
                kind: 'open',
                payload: {
                    url: FILM,
                    userAgent: 'VLC/3.0',
                    referer: null,
                    origin: null,
                },
            },
        ]);
    });

    it("C416 A: passes the panel's referer and origin to the PC as the phone gives them", async () => {
        const { asks, open } = await started(() =>
            opened({ ok: false, reason: 'no-audio' })
        );

        await open({
            url: FILM,
            referer: 'http://provider.example/',
            origin: 'http://provider.example',
        });

        expect(asks).toEqual([
            {
                kind: 'open',
                payload: {
                    url: FILM,
                    userAgent: null,
                    referer: 'http://provider.example/',
                    origin: 'http://provider.example',
                },
            },
        ]);
    });

    it('3R-RELAIS-IMAGE-TELEPHONE: passes convertVideo to the PC only when it is exactly true', async () => {
        const { asks, open } = await started(() =>
            opened({ ok: false, reason: 'no-audio' })
        );

        await open({ url: FILM, convertVideo: true });
        await open({ url: FILM, convertVideo: 'true' });
        await open({ url: FILM, convertVideo: 1 });
        await open({ url: FILM });

        expect(asks).toHaveLength(4);
        expect(asks[0]).toEqual({
            kind: 'open',
            payload: {
                url: FILM,
                userAgent: null,
                referer: null,
                origin: null,
                convertVideo: true,
            },
        });
        for (const ask of asks.slice(1)) {
            expect(ask.kind === 'open' && ask.payload).not.toHaveProperty(
                'convertVideo'
            );
        }
    });

    it('3R-DBZ-NAL-3-OCTETS: passes rewrapVideo to the PC only when it is exactly true', async () => {
        const { asks, open } = await started(() =>
            opened({ ok: false, reason: 'no-audio' })
        );

        await open({ url: FILM, rewrapVideo: true });
        await open({ url: FILM, rewrapVideo: 'true' });
        await open({ url: FILM, rewrapVideo: 1 });
        await open({ url: FILM });

        expect(asks).toHaveLength(4);
        expect(asks[0]).toEqual({
            kind: 'open',
            payload: {
                url: FILM,
                userAgent: null,
                referer: null,
                origin: null,
                rewrapVideo: true,
            },
        });
        for (const ask of asks.slice(1)) {
            expect(ask.kind === 'open' && ask.payload).not.toHaveProperty(
                'rewrapVideo'
            );
        }
    });

    it('asks for the access code, and a missing film is refused without asking the PC', async () => {
        const { asks, open } = await started(() => null);

        expect((await open(undefined, {} as typeof AUTH)).status).toBe(401);
        expect(
            (
                await open(undefined, {
                    Authorization: 'Bearer 000000',
                })
            ).status
        ).toBe(401);
        const missing = await open({ url: 7 });
        expect(missing.status).toBe(400);
        expect(await missing.json()).toEqual({
            ok: false,
            reason: 'invalid-url',
        });
        expect(asks).toHaveLength(0);
    });

    it.each([
        ['no PC (a server it did not start)', { link: false as const }],
        ['no answer in time', {}],
    ])(
        'says unavailable with %s: the phone plays the file as it is',
        async (_label, options) => {
            const { open } = await started(() => null, options);

            const response = await open();

            expect(response.status).toBe(503);
            expect(await response.json()).toEqual({
                ok: false,
                reason: 'unavailable',
            });
        }
    );

    it("passes the PC's refusal on as it is", async () => {
        const { open } = await started(() =>
            opened({ ok: false, reason: 'no-audio' })
        );

        const response = await open();

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({
            ok: false,
            reason: 'no-audio',
        });
    });

    it.each([
        ['another machine', 'http://192.168.1.5:5000/audio-relay/'],
        ['another path', 'http://127.0.0.1:5000/api/v1/sources/'],
        ['https', 'https://127.0.0.1:5000/audio-relay/'],
    ])(
        'never reads %s, and closes what the PC opened',
        async (_label, base) => {
            const { asks, open } = await started((ask) =>
                ask.kind === 'open'
                    ? opened({ ok: true, token: TOKEN, url: base + TOKEN })
                    : { id: 2, kind: 'close' }
            );

            expect((await open()).status).toBe(503);
            expect(asks[1]).toEqual({ kind: 'close', token: TOKEN });
        }
    );

    it('streams the PC relay to the phone without a code header, its start passed only when it is a time', async () => {
        let relayUrl = '';
        const { open, origin, relay } = await started(() =>
            opened({ ok: true, token: TOKEN, url: relayUrl })
        );
        relayUrl = relay.url(TOKEN);
        await open();
        const stream = `${origin}/api/v1/aurora/audio-relay/stream/${TOKEN}`;

        const film = await fetch(`${stream}?start=12.5`);
        expect(film.status).toBe(200);
        expect(film.headers.get('content-type')).toBe('video/mp4');
        expect(film.headers.get('cache-control')).toBe('no-store');
        expect(film.headers.get('accept-ranges')).toBe('none');
        expect(film.headers.get('x-relay-secret')).toBeNull();
        expect(await film.text()).toBe('ftyp-film');
        for (const start of ['-3', 'abc', 'Infinity'])
            await (await fetch(`${stream}?start=${start}`)).text();
        const head = await fetch(stream, { method: 'HEAD' });
        expect(head.status).toBe(200);
        // Idea 17: one of its subtitle pictures; no other file.
        const picture = await fetch(`${stream}/subtitle/7.png`);
        expect(picture.status).toBe(200);
        await picture.text();
        for (const name of ['7.jpg', 'x.png', '1234567890.png', '..%2F7.png'])
            expect((await fetch(`${stream}/subtitle/${name}`)).status).toBe(
                404
            );

        expect(relay.asked).toEqual([
            { method: 'GET', url: `/audio-relay/${TOKEN}?start=12.5` },
            { method: 'GET', url: `/audio-relay/${TOKEN}` },
            { method: 'GET', url: `/audio-relay/${TOKEN}` },
            { method: 'GET', url: `/audio-relay/${TOKEN}` },
            { method: 'HEAD', url: `/audio-relay/${TOKEN}` },
            { method: 'GET', url: `/audio-relay/${TOKEN}/subtitle/7.png` },
        ]);
    });

    it('C416 A: passes the sound track the phone chose, only when it is digits', async () => {
        let relayUrl = '';
        const { open, origin, relay } = await started(() =>
            opened({ ok: true, token: TOKEN, url: relayUrl })
        );
        relayUrl = relay.url(TOKEN);
        await open();
        const stream = `${origin}/api/v1/aurora/audio-relay/stream/${TOKEN}`;

        await (await fetch(`${stream}?start=40&audio=1`)).text();
        await (await fetch(`${stream}?audio=12`)).text();
        for (const audio of ['-1', '1.5', '100', 'en', '0:a'])
            await (await fetch(`${stream}?audio=${audio}`)).text();

        expect(relay.asked.map((asked) => asked.url)).toEqual([
            `/audio-relay/${TOKEN}?start=40&audio=1`,
            `/audio-relay/${TOKEN}?audio=12`,
            `/audio-relay/${TOKEN}`,
            `/audio-relay/${TOKEN}`,
            `/audio-relay/${TOKEN}`,
            `/audio-relay/${TOKEN}`,
            `/audio-relay/${TOKEN}`,
        ]);
    });

    it("C416 A: gives the phone the film's sounds the PC named at the opening", async () => {
        let relayUrl = '';
        const sounds = [
            { index: 0, language: 'fre', title: 'VFF' },
            { index: 1, language: 'eng', title: '' },
        ];
        const { open, relay } = await started(() =>
            opened({
                ok: true,
                token: TOKEN,
                url: relayUrl,
                audioTracks: sounds,
            })
        );
        relayUrl = relay.url(TOKEN);

        expect(await (await open()).json()).toEqual({
            ok: true,
            token: TOKEN,
            url: `/v1/aurora/audio-relay/stream/${TOKEN}`,
            audioTracks: sounds,
        });
    });

    it.each([
        [
            'two read',
            [
                { index: 0, language: 'fre', title: '' },
                { index: 3, language: 'eng', title: 'SDH' },
            ],
            {},
        ],
        ['none read: an empty list', [], {}],
        [
            'only picture ones (3R-MENU-SOUS-TITRES-EN-IMAGE-DIT-AUCUN-F4)',
            [],
            { pictureSubtitlesOnly: true as const },
        ],
    ])(
        "3R-TEL-SOUS-TITRES-EMBLEE-F5: gives the phone the film's subtitles the PC read at the opening — %s",
        async (_label, subtitles, pictures) => {
            let relayUrl = '';
            const { open, relay } = await started(() =>
                opened({
                    ok: true,
                    token: TOKEN,
                    url: relayUrl,
                    subtitleTracks: subtitles,
                    ...pictures,
                    audioCodecs: ['ac3', 'aac'],
                })
            );
            relayUrl = relay.url(TOKEN);

            expect(await (await open()).json()).toEqual({
                ok: true,
                token: TOKEN,
                url: `/v1/aurora/audio-relay/stream/${TOKEN}`,
                subtitleTracks: subtitles,
                ...pictures,
                // 5-TEL-FILM-SON-RETENU: its sounds' codecs too.
                audioCodecs: ['ac3', 'aac'],
            });
        }
    );

    it('3R-TEL-SOUS-TITRES-EMBLEE-F5: says nothing of subtitles the PC did not read', async () => {
        let relayUrl = '';
        const { open, relay } = await started(() =>
            opened({ ok: true, token: TOKEN, url: relayUrl })
        );
        relayUrl = relay.url(TOKEN);

        expect(await (await open()).json()).not.toHaveProperty(
            'subtitleTracks'
        );
    });

    it("C416 A: lists a film's sounds through the PC, with the code, opening no stream", async () => {
        const sounds = {
            audioTracks: [
                { index: 0, language: 'fre', title: 'VFF' },
                { index: 1, language: 'eng', title: '' },
            ],
        };
        const { asks, origin } = await started((ask) =>
            ask.kind === 'tracks'
                ? { id: 3, kind: 'tracks', tracks: sounds }
                : null
        );
        const list = (body: unknown, headers: Record<string, string> = AUTH) =>
            fetch(`${origin}/api/v1/aurora/audio-relay/tracks`, {
                method: 'POST',
                headers: { ...headers, 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            });

        const listed = await list({ url: FILM, userAgent: 'VLC/3.0' });
        expect(listed.status).toBe(200);
        expect(listed.headers.get('cache-control')).toBe('no-store');
        expect(await listed.json()).toEqual(sounds);
        expect(asks).toEqual([
            {
                kind: 'tracks',
                payload: {
                    url: FILM,
                    userAgent: 'VLC/3.0',
                    referer: null,
                    origin: null,
                },
            },
        ]);

        expect((await list({ url: FILM }, {})).status).toBe(401);
        expect((await list({ url: 7 })).status).toBe(400);
        expect(asks).toHaveLength(1);
    });

    it.each([
        ['no PC (a server it did not start)', { link: false as const }],
        ['no answer in time', {}],
    ])(
        'C416 A: lists nothing with %s: the menu keeps its one line',
        async (_label, options) => {
            const { origin } = await started(() => null, options);

            const listed = await fetch(
                `${origin}/api/v1/aurora/audio-relay/tracks`,
                {
                    method: 'POST',
                    headers: { ...AUTH, 'Content-Type': 'application/json' },
                    body: JSON.stringify({ url: FILM }),
                }
            );

            expect(listed.status).toBe(200);
            expect(await listed.json()).toBeNull();
        }
    );

    it('gives the film to the phone that opened it only, and nothing for an unknown token', async () => {
        let relayUrl = '';
        const { open, origin, relay } = await started(() =>
            opened({ ok: true, token: TOKEN, url: relayUrl })
        );
        relayUrl = relay.url(TOKEN);
        await open();
        const stream = `${origin}/api/v1/aurora/audio-relay/stream/`;

        for (const path of [TOKEN, `${TOKEN}/subtitle/7.png`])
            expect(await getFrom('127.0.0.2', stream + path)).toBe(404);
        expect((await fetch(stream + 'UnknownTokenUnknown')).status).toBe(404);
        expect(relay.asked).toHaveLength(0);
    });

    it('stops reading the PC relay when the phone lets go (its ffmpeg stops)', async () => {
        let relayUrl = '';
        const { open, origin, relay } = await started(() =>
            opened({ ok: true, token: TOKEN, url: relayUrl })
        );
        relayUrl = relay.url(TOKEN);
        relay.hold();
        await open();
        const controller = new AbortController();
        const film = await fetch(
            `${origin}/api/v1/aurora/audio-relay/stream/${TOKEN}`,
            { signal: controller.signal }
        );
        const reader = film.body?.getReader();
        if (!reader) throw new Error('The film came without a body.');
        await reader.read();

        controller.abort();
        await new Promise((resolve) => setTimeout(resolve, 100));

        expect(relay.letGo).toEqual([`/audio-relay/${TOKEN}`]);
    });

    it('closes on request, with the code; the stream is gone after', async () => {
        let relayUrl = '';
        const { asks, open, origin, relay } = await started((ask) =>
            ask.kind === 'open'
                ? opened({ ok: true, token: TOKEN, url: relayUrl })
                : { id: 2, kind: 'close' }
        );
        relayUrl = relay.url(TOKEN);
        await open();
        const path = `${origin}/api/v1/aurora/audio-relay/${TOKEN}`;

        expect((await fetch(path, { method: 'DELETE' })).status).toBe(401);
        expect(
            (await fetch(path, { method: 'DELETE', headers: AUTH })).status
        ).toBe(204);

        expect(asks[1]).toEqual({ kind: 'close', token: TOKEN });
        expect(
            (await fetch(`${origin}/api/v1/aurora/audio-relay/stream/${TOKEN}`))
                .status
        ).toBe(404);
    });

    it("reads the film's subtitles since `after`, with the code, for a known token only", async () => {
        const update = {
            tracks: [{ index: 0, language: 'fre', title: '' }],
            cues: [
                { track: 0, startSeconds: 1, endSeconds: 2, text: 'Bonjour' },
            ],
            next: 1,
        };
        let relayUrl = '';
        const { asks, open, origin, relay } = await started((ask) =>
            ask.kind === 'open'
                ? opened({ ok: true, token: TOKEN, url: relayUrl })
                : { id: 2, kind: 'subtitles', update }
        );
        relayUrl = relay.url(TOKEN);
        await open();
        const path = `${origin}/api/v1/aurora/audio-relay/`;

        expect((await fetch(`${path}${TOKEN}/subtitles?after=4`)).status).toBe(
            401
        );
        const read = await fetch(`${path}${TOKEN}/subtitles?after=4`, {
            headers: AUTH,
        });
        expect(await read.json()).toEqual(update);
        expect(asks[1]).toEqual({ kind: 'subtitles', token: TOKEN, after: 4 });
        expect(
            (
                await fetch(`${path}UnknownTokenUnknown/subtitles`, {
                    headers: AUTH,
                })
            ).status
        ).toBe(404);
    });

    it('keeps the newest streams only, closing the oldest on the PC', async () => {
        let count = 0;
        let base = '';
        const { asks, open, origin, relay } = await started(
            (ask) =>
                ask.kind === 'open'
                    ? opened({
                          ok: true,
                          token: `TokenNumber${++count}`,
                          url: `${base}TokenNumber${count}`,
                      })
                    : { id: 9, kind: 'close' },
            { maxStreams: 2 }
        );
        base = relay.url('');

        await open();
        await open();
        await open();

        expect(asks).toContainEqual({ kind: 'close', token: 'TokenNumber1' });
        const stream = `${origin}/api/v1/aurora/audio-relay/stream/`;
        expect((await fetch(stream + 'TokenNumber1')).status).toBe(404);
        expect((await fetch(stream + 'TokenNumber3')).status).toBe(200);
    }, 10_000);
});
