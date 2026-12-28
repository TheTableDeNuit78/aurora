import { readAudioTracks } from './hosted-audio-relay-answers';
import { hostedAudioRelayBridge } from './hosted-audio-relay-bridge';
import {
    rejectSourceInstance,
    verifySourceInstance,
} from './source-sync/source-authorization';
import { saveBrowserSourceConnection } from './source-sync/source-browser-settings';
import {
    invalidateSourceVerification,
    prepareSourceConnection,
} from './source-sync/source-connection';

const FILM = 'http://provider.example/series/user/pass/7.mkv';
const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWx';

describe('hostedAudioRelayBridge (C329 a, the phone asks its server)', () => {
    const originalFetch = globalThis.fetch;
    const originalElectron = window.electron;
    const connection = {
        apiUrl: 'http://192.168.1.94:4334/api',
        instanceId: 'pc',
    };
    const instance = {
        service: 'iptvnator',
        apiVersion: 1,
        storage: 'server',
        instanceId: 'pc',
        capabilities: ['sources-v1'],
    };
    const answer = (status: number, body: unknown) =>
        jest.fn().mockResolvedValue({
            ok: status < 300,
            status,
            json: () => Promise.resolve(body),
        });

    beforeEach(async () => {
        Reflect.deleteProperty(window, 'electron');
        saveBrowserSourceConnection(connection, '746918');
        await prepareSourceConnection();
        verifySourceInstance(instance);
    });
    afterEach(async () => {
        localStorage.clear();
        sessionStorage.clear();
        await prepareSourceConnection();
        window.electron = originalElectron;
        globalThis.fetch = originalFetch;
    });

    it('opens through the server with the code, and gives the <video> the stream on this server', async () => {
        const fetchMock = answer(200, {
            ok: true,
            token: TOKEN,
            url: `/v1/aurora/audio-relay/stream/${TOKEN}`,
            durationSeconds: 1319.5,
        });
        globalThis.fetch = fetchMock;

        const result = await hostedAudioRelayBridge()?.openAudioRelay({
            url: FILM,
            userAgent: 'VLC/3.0',
        });

        expect(result).toEqual({
            ok: true,
            token: TOKEN,
            url: `http://192.168.1.94:4334/api/v1/aurora/audio-relay/stream/${TOKEN}`,
            durationSeconds: 1319.5,
        });
        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toBe('http://192.168.1.94:4334/api/v1/aurora/audio-relay');
        expect(init.method).toBe('POST');
        expect(init.redirect).toBe('error');
        expect(init.headers).toMatchObject({
            Authorization: 'Bearer 746918',
            'Content-Type': 'application/json',
            'X-IPTVnator-Instance-Id': 'pc',
        });
        expect(JSON.parse(init.body)).toEqual({
            url: FILM,
            userAgent: 'VLC/3.0',
            referer: null,
            origin: null,
        });
    });

    it("C416 A: gives the film's sounds the PC named at the opening, each checked", async () => {
        const sounds = [
            { index: 0, language: 'fre', title: 'VFF' },
            { index: 1, language: 'eng', title: '' },
        ];
        const opened = {
            ok: true,
            token: TOKEN,
            url: `/v1/aurora/audio-relay/stream/${TOKEN}`,
        };
        const stream = `http://192.168.1.94:4334/api/v1/aurora/audio-relay/stream/${TOKEN}`;

        globalThis.fetch = answer(200, { ...opened, audioTracks: sounds });
        await expect(
            hostedAudioRelayBridge()?.openAudioRelay({ url: FILM })
        ).resolves.toEqual({
            ok: true,
            token: TOKEN,
            url: stream,
            audioTracks: sounds,
        });

        // One sound, or one wrong entry: no choice to give.
        for (const audioTracks of [
            [sounds[0]],
            [sounds[0], { index: -1, language: 'eng', title: '' }],
            [sounds[0], { index: 1.5, language: 'eng', title: '' }],
            [sounds[0], { index: 32, language: 'eng', title: '' }],
            [sounds[0], { index: 1, language: 7, title: '' }],
            [sounds[0], { index: 1, language: 'eng' }],
            [sounds[0], null],
            'fre,eng',
        ]) {
            globalThis.fetch = answer(200, { ...opened, audioTracks });
            await expect(
                hostedAudioRelayBridge()?.openAudioRelay({ url: FILM })
            ).resolves.toEqual({ ok: true, token: TOKEN, url: stream });
        }
    });

    it('5-TEL-FILM-SON-RETENU: gives the codecs of its sounds; one wrong entry and none is trusted', async () => {
        const open = async (audioCodecs: unknown) => {
            globalThis.fetch = answer(200, {
                ok: true,
                token: TOKEN,
                url: '/v1/aurora/audio-relay/stream/' + TOKEN,
                audioCodecs,
            });
            return hostedAudioRelayBridge()?.openAudioRelay({ url: FILM });
        };

        await expect(open(['ac3', 'pcm_s16le'])).resolves.toMatchObject({
            audioCodecs: ['ac3', 'pcm_s16le'],
        });
        for (const wrong of [
            [],
            ['ac3', 7],
            ['a c3'],
            Array.from({ length: 33 }, () => 'ac3'),
            'ac3',
        ])
            await expect(open(wrong)).resolves.not.toHaveProperty(
                'audioCodecs'
            );
    });

    it('C416 A: trusts 32 sounds at most, as many as the PC names', () => {
        const sounds = (count: number) =>
            Array.from({ length: count }, (_, index) => ({
                index: index % 32,
                language: 'eng',
                title: '',
            }));

        expect(readAudioTracks(sounds(32))).toHaveLength(32);
        expect(readAudioTracks(sounds(33))).toBeNull();
        expect(readAudioTracks([])).toEqual([]);
    });

    it("C416 A: lists a film's sounds through the server with the code; anything wrong gives null", async () => {
        const sounds = {
            audioTracks: [
                { index: 0, language: 'fre', title: 'VFF' },
                { index: 1, language: 'eng', title: '' },
            ],
        };
        const fetchMock = answer(200, sounds);
        globalThis.fetch = fetchMock;

        await expect(
            hostedAudioRelayBridge()?.listAudioRelayTracks({
                url: FILM,
                userAgent: 'VLC/3.0',
            })
        ).resolves.toEqual(sounds);
        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toBe(
            'http://192.168.1.94:4334/api/v1/aurora/audio-relay/tracks'
        );
        expect(init.method).toBe('POST');
        expect(init.headers).toMatchObject({ Authorization: 'Bearer 746918' });
        expect(JSON.parse(init.body)).toEqual({
            url: FILM,
            userAgent: 'VLC/3.0',
            referer: null,
            origin: null,
        });

        for (const [status, body] of [
            [200, null],
            [200, { audioTracks: 'fre' }],
            [200, { audioTracks: [{ index: 0, language: 'fre' }] }],
            [401, sounds],
        ] as const) {
            globalThis.fetch = answer(status, body);
            await expect(
                hostedAudioRelayBridge()?.listAudioRelayTracks({ url: FILM })
            ).resolves.toBeNull();
        }
        globalThis.fetch = jest
            .fn()
            .mockRejectedValue(new TypeError('offline'));
        await expect(
            hostedAudioRelayBridge()?.listAudioRelayTracks({ url: FILM })
        ).resolves.toBeNull();
    });

    it('asks the PC to convert the picture only when the player asks it (C367 C on the phone)', async () => {
        const fetchMock = answer(200, { ok: false, reason: 'unavailable' });
        globalThis.fetch = fetchMock;
        const bridge = hostedAudioRelayBridge();

        await bridge?.openAudioRelay({ url: FILM, convertVideo: true });
        await bridge?.openAudioRelay({ url: FILM });
        await bridge?.openAudioRelay({ url: FILM, convertVideo: false });

        const [converted, copied, notAsked] = fetchMock.mock.calls.map(
            ([, init]) => init.body
        );
        expect(JSON.parse(converted)).toEqual(
            expect.objectContaining({ convertVideo: true })
        );
        expect(JSON.parse(copied)).not.toHaveProperty('convertVideo');
        expect(JSON.parse(notAsked)).not.toHaveProperty('convertVideo');
    });

    it('asks the PC to re-wrap the picture only when the player asks it (3R-DBZ-NAL-3-OCTETS on the phone)', async () => {
        const fetchMock = answer(200, { ok: false, reason: 'unavailable' });
        globalThis.fetch = fetchMock;
        const bridge = hostedAudioRelayBridge();

        await bridge?.openAudioRelay({ url: FILM, rewrapVideo: true });
        await bridge?.openAudioRelay({ url: FILM });
        await bridge?.openAudioRelay({ url: FILM, rewrapVideo: false });

        const [rewrapped, copied, notAsked] = fetchMock.mock.calls.map(
            ([, init]) => init.body
        );
        expect(JSON.parse(rewrapped)).toEqual(
            expect.objectContaining({ rewrapVideo: true })
        );
        expect(JSON.parse(rewrapped)).not.toHaveProperty('convertVideo');
        expect(JSON.parse(copied)).not.toHaveProperty('rewrapVideo');
        expect(JSON.parse(notAsked)).not.toHaveProperty('rewrapVideo');
    });

    it.each([
        [
            'a refusal of the PC',
            200,
            { ok: false, reason: 'no-audio' },
            { ok: false, reason: 'no-audio' },
        ],
        [
            'no PC',
            503,
            { ok: false, reason: 'unavailable' },
            { ok: false, reason: 'unavailable' },
        ],
        [
            'an unknown refusal',
            200,
            { ok: false, reason: 'lost' },
            { ok: false, reason: 'unavailable' },
        ],
        [
            'a stream elsewhere',
            200,
            { ok: true, token: TOKEN, url: 'http://evil.example/film' },
            { ok: false, reason: 'unavailable' },
        ],
        ['no JSON object', 200, null, { ok: false, reason: 'unavailable' }],
    ])(
        'passes %s on as a refusal: the film plays as it is',
        async (_label, status, body, expected) => {
            globalThis.fetch = answer(status, body);

            await expect(
                hostedAudioRelayBridge()?.openAudioRelay({ url: FILM })
            ).resolves.toEqual(expected);
        }
    );

    it('says unavailable when the network fails', async () => {
        globalThis.fetch = jest
            .fn()
            .mockRejectedValue(new TypeError('offline'));

        await expect(
            hostedAudioRelayBridge()?.openAudioRelay({ url: FILM })
        ).resolves.toEqual({ ok: false, reason: 'unavailable' });
    });

    it("never sends the film (the provider's credentials) to a server this device has not verified", async () => {
        const fetchMock = answer(200, { ok: false, reason: 'no-audio' });
        globalThis.fetch = fetchMock;
        const bridge = hostedAudioRelayBridge();
        invalidateSourceVerification();

        await expect(bridge?.openAudioRelay({ url: FILM })).resolves.toEqual({
            ok: false,
            reason: 'unavailable',
        });
        expect(fetchMock).not.toHaveBeenCalled();
    });

    // The mobile app, 4.51: its last ask to the PC it left, until its own
    // player has this sound (6.5).
    it('asks the PC the phone app left for a sound only once it says who it is', async () => {
        const app = globalThis as { AuroraPhone?: unknown };
        app.AuroraPhone = { tell: jest.fn() };
        try {
            await prepareSourceConnection();
            let info = { ...instance, instanceId: 'another-pc' };
            const fetchMock = jest.fn(
                async (...[url]: [string, RequestInit?]) => ({
                    ok: true,
                    status: 200,
                    json: async () =>
                        url.endsWith('/v1/instance')
                            ? info
                            : { ok: false, reason: 'no-audio' },
                })
            );
            globalThis.fetch = fetchMock as unknown as typeof fetch;
            const asked = () => fetchMock.mock.calls.map(([url]) => url);
            const who = `${connection.apiUrl}/v1/instance`;
            const relay = `${connection.apiUrl}/v1/aurora/audio-relay`;
            const bridge = hostedAudioRelayBridge();

            await expect(
                bridge?.openAudioRelay({ url: FILM })
            ).resolves.toEqual({ ok: false, reason: 'unavailable' });
            await expect(
                bridge?.listAudioRelayTracks({ url: FILM })
            ).resolves.toBeNull();
            expect(asked()).toEqual([who, who]);

            info = instance;
            fetchMock.mockClear();
            await expect(
                bridge?.openAudioRelay({ url: FILM })
            ).resolves.toEqual({ ok: false, reason: 'no-audio' });
            expect(asked()).toEqual([who, relay]);
            expect(fetchMock.mock.calls[1][1]).toMatchObject({
                method: 'POST',
                headers: { Authorization: 'Bearer 746918' },
            });
        } finally {
            delete app.AuroraPhone;
        }
    });

    it('closes and reads the subtitles with the code; a failure gives null', async () => {
        // 3R-MENU-SOUS-TITRES-EN-IMAGE-DIT-AUCUN-F4: picture ones told too.
        const update = {
            tracks: [],
            pictureSubtitlesOnly: true,
            cues: [],
            next: 2,
        };
        const fetchMock = answer(200, update);
        globalThis.fetch = fetchMock;
        const bridge = hostedAudioRelayBridge();

        await expect(
            bridge?.readAudioRelaySubtitles(TOKEN, 4.5)
        ).resolves.toEqual(update);
        await bridge?.closeAudioRelay(TOKEN);

        expect(fetchMock.mock.calls[0][0]).toBe(
            `http://192.168.1.94:4334/api/v1/aurora/audio-relay/${TOKEN}/subtitles?after=4.5`
        );
        expect(fetchMock.mock.calls[1][0]).toBe(
            `http://192.168.1.94:4334/api/v1/aurora/audio-relay/${TOKEN}`
        );
        expect(fetchMock.mock.calls[1][1]).toMatchObject({
            method: 'DELETE',
            headers: { Authorization: 'Bearer 746918' },
        });
        globalThis.fetch = answer(404, null);
        await expect(
            bridge?.readAudioRelaySubtitles(TOKEN, 0)
        ).resolves.toBeNull();
        globalThis.fetch = jest
            .fn()
            .mockRejectedValue(new TypeError('offline'));
        await expect(bridge?.closeAudioRelay(TOKEN)).resolves.toBeUndefined();
    });

    it('is null on the PC (its own relay), without a server, and while the server refuses this device', async () => {
        window.electron = {} as typeof window.electron;
        expect(hostedAudioRelayBridge()).toBeNull();
        Reflect.deleteProperty(window, 'electron');
        expect(hostedAudioRelayBridge()).not.toBeNull();

        rejectSourceInstance(401);
        expect(hostedAudioRelayBridge()).toBeNull();

        localStorage.clear();
        await prepareSourceConnection();
        expect(hostedAudioRelayBridge()).toBeNull();
    });
});
