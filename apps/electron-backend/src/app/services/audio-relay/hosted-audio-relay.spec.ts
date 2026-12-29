import { EventEmitter } from 'node:events';
import type {
    AudioRelayFilmTracks,
    AudioRelayOpenPayload,
    AudioRelayOpenResult,
} from '@iptvnator/shared/interfaces';
import type { AudioRelayServer } from './audio-relay.server';
import {
    HOSTED_AUDIO_RELAY_OWNER,
    HostedAudioRelay,
    parseHostedAudioRelayRequest,
} from './hosted-audio-relay';

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function setUp(
    open: (
        payload: AudioRelayOpenPayload,
        owner: number,
        relay: AudioRelayServer
    ) => Promise<AudioRelayOpenResult> = jest.fn().mockResolvedValue({
        ok: true,
        token: 'tok',
        url: 'http://127.0.0.1:5000/audio-relay/tok',
        durationSeconds: 2712,
    })
) {
    const relay = {
        close: jest.fn(),
        closeOwner: jest.fn(),
        readSubtitles: jest.fn().mockReturnValue(null),
    };
    const server = relay as unknown as AudioRelayServer;
    const openMock = jest.fn(open);
    const list = jest.fn<
        Promise<AudioRelayFilmTracks | null>,
        [AudioRelayOpenPayload, AudioRelayServer]
    >(() =>
        Promise.resolve({
            audioTracks: [
                { index: 0, language: 'fre', title: 'VFF' },
                { index: 1, language: 'eng', title: '' },
            ],
        })
    );
    return {
        relay,
        open: openMock,
        list,
        hosted: new HostedAudioRelay({ relay: server, open: openMock, list }),
    };
}

describe('HostedAudioRelay (C329 a, the phone asks the PC)', () => {
    it('opens with the PC player checks, under the phone owner, and answers with the id', async () => {
        const { hosted, open, relay } = setUp();

        await expect(
            hosted.answer({
                id: 7,
                kind: 'open',
                payload: {
                    url: 'http://provider.example/series/u/p/1.mkv',
                    userAgent: 'VLC/3.0',
                    referer: 42,
                },
            })
        ).resolves.toEqual({
            id: 7,
            kind: 'open',
            result: {
                ok: true,
                token: 'tok',
                url: 'http://127.0.0.1:5000/audio-relay/tok',
                durationSeconds: 2712,
            },
        });
        expect(open).toHaveBeenCalledWith(
            {
                url: 'http://provider.example/series/u/p/1.mkv',
                userAgent: 'VLC/3.0',
                referer: null,
                origin: null,
            },
            HOSTED_AUDIO_RELAY_OWNER,
            relay
        );
        // Never one of the PC pages (their webContents ids are above 0).
        expect(HOSTED_AUDIO_RELAY_OWNER).toBeLessThan(1);
    });

    it('starts the PC relay with the picture converted when the phone asks it (C367 C)', async () => {
        const { hosted, open, relay } = setUp();

        await hosted.answer({
            id: 9,
            kind: 'open',
            payload: {
                url: 'http://provider.example/series/u/p/1.mkv',
                convertVideo: true,
            },
        });

        expect(open).toHaveBeenCalledWith(
            expect.objectContaining({ convertVideo: true }),
            HOSTED_AUDIO_RELAY_OWNER,
            relay
        );
    });

    it.each([
        ["the text 'true'", 'true'],
        ['1', 1],
        ['nothing', undefined],
    ])(
        'keeps the picture copied for %s: only `true` converts, as on the PC',
        async (_label, convertVideo) => {
            const { hosted, open, relay } = setUp();

            await hosted.answer({
                id: 9,
                kind: 'open',
                payload: {
                    url: 'http://provider.example/series/u/p/1.mkv',
                    convertVideo,
                },
            });

            expect(open).toHaveBeenCalledWith(
                expect.not.objectContaining({ convertVideo: true }),
                HOSTED_AUDIO_RELAY_OWNER,
                relay
            );
            expect(open.mock.calls[0][0]).not.toHaveProperty('convertVideo');
        }
    );

    it('starts the PC relay with the picture re-wrapped when the phone asks it (3R-DBZ-NAL-3-OCTETS)', async () => {
        const { hosted, open, relay } = setUp();

        await hosted.answer({
            id: 9,
            kind: 'open',
            payload: {
                url: 'http://provider.example/series/u/p/1.mkv',
                rewrapVideo: true,
            },
        });

        expect(open).toHaveBeenCalledWith(
            expect.objectContaining({ rewrapVideo: true }),
            HOSTED_AUDIO_RELAY_OWNER,
            relay
        );
        expect(open.mock.calls[0][0]).not.toHaveProperty('convertVideo');
    });

    it.each([
        ["the text 'true'", 'true'],
        ['1', 1],
        ['nothing', undefined],
    ])(
        'keeps the picture copied for %s: only `true` re-wraps, as on the PC',
        async (_label, rewrapVideo) => {
            const { hosted, open } = setUp();

            await hosted.answer({
                id: 9,
                kind: 'open',
                payload: {
                    url: 'http://provider.example/series/u/p/1.mkv',
                    rewrapVideo,
                },
            });

            expect(open.mock.calls[0][0]).not.toHaveProperty('rewrapVideo');
        }
    );

    it('answers unavailable when the opening throws: the phone plays the file as it is', async () => {
        const { hosted } = setUp(() => Promise.reject(new Error('dns')));

        await expect(
            hosted.answer({
                id: 1,
                kind: 'open',
                payload: { url: 'http://provider.example/movie/u/p/2.mkv' },
            })
        ).resolves.toEqual({
            id: 1,
            kind: 'open',
            result: { ok: false, reason: 'unavailable' },
        });
    });

    it("lists a film's sound tracks with the PC's checks, opening no relay (C416 A)", async () => {
        const { hosted, list, open, relay } = setUp();

        await expect(
            hosted.answer({
                id: 11,
                kind: 'tracks',
                payload: {
                    url: 'http://provider.example/movie/u/p/4.mkv',
                    userAgent: 'VLC/3.0',
                    referer: 'http://provider.example/',
                    origin: 'http://provider.example',
                },
            })
        ).resolves.toEqual({
            id: 11,
            kind: 'tracks',
            tracks: {
                audioTracks: [
                    { index: 0, language: 'fre', title: 'VFF' },
                    { index: 1, language: 'eng', title: '' },
                ],
            },
        });
        expect(list).toHaveBeenCalledWith(
            {
                url: 'http://provider.example/movie/u/p/4.mkv',
                userAgent: 'VLC/3.0',
                referer: 'http://provider.example/',
                origin: 'http://provider.example',
            },
            relay
        );
        expect(open).not.toHaveBeenCalled();
    });

    it('answers no tracks when the listing throws: the menu keeps its one line', async () => {
        const { hosted, list } = setUp();
        list.mockRejectedValueOnce(new Error('dns'));

        await expect(
            hosted.answer({
                id: 12,
                kind: 'tracks',
                payload: { url: 'http://provider.example/movie/u/p/4.mkv' },
            })
        ).resolves.toEqual({ id: 12, kind: 'tracks', tracks: null });
    });

    it('answers nothing to a track listing without an address', async () => {
        const { hosted, list } = setUp();

        await expect(
            hosted.answer({ id: 13, kind: 'tracks', payload: { url: 3 } })
        ).resolves.toBeNull();
        await expect(
            hosted.answer({ id: 14, kind: 'tracks' })
        ).resolves.toBeNull();
        await expect(
            hosted.answer({ id: 15, kind: 'tracks', payload: null })
        ).resolves.toBeNull();
        expect(list).not.toHaveBeenCalled();
    });

    it("closes only the phone's own token, never a PC page's", async () => {
        const { hosted, relay } = setUp();

        await expect(
            hosted.answer({ id: 2, kind: 'close', token: 'tok' })
        ).resolves.toEqual({ id: 2, kind: 'close' });
        expect(relay.close).toHaveBeenCalledWith(
            'tok',
            HOSTED_AUDIO_RELAY_OWNER
        );
    });

    it("reads the subtitles of the phone's sessions only", async () => {
        const { hosted, relay } = setUp();
        relay.readSubtitles.mockReturnValue({ tracks: [], cues: [], next: 3 });

        await expect(
            hosted.answer({ id: 3, kind: 'subtitles', token: 'tok', after: 2 })
        ).resolves.toEqual({
            id: 3,
            kind: 'subtitles',
            update: { tracks: [], cues: [], next: 3 },
        });
        expect(relay.readSubtitles).toHaveBeenCalledWith(
            'tok',
            HOSTED_AUDIO_RELAY_OWNER,
            2
        );
    });

    it('closes every relay of the phone when its server stops', () => {
        const { hosted, relay } = setUp();

        hosted.closeAll();

        expect(relay.closeOwner).toHaveBeenCalledWith(HOSTED_AUDIO_RELAY_OWNER);
    });

    it.each([
        ['nothing', undefined],
        ['a string', 'stop'],
        ['no id', { kind: 'close', token: 'tok' }],
        ['a broken id', { id: 1.5, kind: 'close', token: 'tok' }],
        ['an unknown kind', { id: 1, kind: 'probe', token: 'tok' }],
        ['an open without url', { id: 1, kind: 'open', payload: {} }],
        ['an open without payload', { id: 1, kind: 'open' }],
        ['a close without token', { id: 1, kind: 'close', token: 5 }],
    ])('answers nothing to %s, and opens nothing', async (_label, value) => {
        const { hosted, open, relay } = setUp();

        await expect(hosted.answer(value)).resolves.toBeNull();
        expect(open).not.toHaveBeenCalled();
        expect(relay.close).not.toHaveBeenCalled();
    });

    it("attach: answers the worker's requests only, and closes the phone's relays when it exits", async () => {
        const { hosted, relay } = setUp();
        const worker = Object.assign(new EventEmitter(), {
            postMessage: jest.fn(),
        });
        hosted.attach(worker);

        worker.emit('message', { changed: '/v1/sources/a' });
        worker.emit('message', 'stop');
        worker.emit('message', {
            audioRelayRequest: { id: 5, kind: 'close', token: 'tok' },
        });
        await flush();

        expect(worker.postMessage).toHaveBeenCalledTimes(1);
        expect(worker.postMessage).toHaveBeenCalledWith({
            audioRelayAnswer: { id: 5, kind: 'close' },
        });
        worker.emit('exit', 0);
        expect(relay.closeOwner).toHaveBeenCalledWith(HOSTED_AUDIO_RELAY_OWNER);
    });

    it('attach: a relay opened after the server exited closes at once, and nothing is posted', async () => {
        let finish: (result: AudioRelayOpenResult) => void = () => undefined;
        const { hosted, relay } = setUp(
            () => new Promise((resolve) => (finish = resolve))
        );
        const worker = Object.assign(new EventEmitter(), {
            postMessage: jest.fn(),
        });
        hosted.attach(worker);

        worker.emit('message', {
            audioRelayRequest: {
                id: 6,
                kind: 'open',
                payload: { url: 'http://provider.example/movie/u/p/3.mkv' },
            },
        });
        worker.emit('exit', 0);
        finish({ ok: true, token: 'late', url: 'http://127.0.0.1:1/x' });
        await flush();

        expect(worker.postMessage).not.toHaveBeenCalled();
        expect(relay.close).toHaveBeenCalledWith(
            'late',
            HOSTED_AUDIO_RELAY_OWNER
        );
    });

    it('attach: a server gone while answering throws nothing', async () => {
        const { hosted } = setUp();
        const worker = Object.assign(new EventEmitter(), {
            postMessage: jest.fn(() => {
                throw new Error('process gone');
            }),
        });
        hosted.attach(worker);

        worker.emit('message', {
            audioRelayRequest: { id: 8, kind: 'close', token: 'tok' },
        });
        await expect(flush()).resolves.toBeUndefined();
        expect(worker.postMessage).toHaveBeenCalledTimes(1);
    });

    it('attach: tells its phone what the PC has and what comes down, opens one and hands its press on (ideas 137 and 143)', async () => {
        const { hosted } = setUp();
        const film = {
            id: 17,
            playlistId: 'remote-1',
            contentType: 'vod' as const,
            xtreamId: 11,
            categoryId: 101,
            title: 'Synthetic Film',
        };
        const url = 'http://127.0.0.1:5000/film/tok/film.mkv';
        const coming = {
            id: 18,
            playlistId: 'remote-1',
            contentType: 'vod' as const,
            xtreamId: 12,
            status: 'downloading' as const,
            percent: 43,
        };
        const asked = { action: 'pause' as const, id: 18 };
        const pcFilms = {
            list: jest.fn().mockResolvedValue([film]),
            open: jest.fn().mockResolvedValue(url),
            downloads: jest.fn().mockResolvedValue([coming]),
            download: jest.fn().mockResolvedValue({ success: true }),
        };
        const worker = Object.assign(new EventEmitter(), {
            postMessage: jest.fn(),
        });
        // « Mes fichiers », asked the same way.
        const contents = { folders: [], files: [], reading: true };
        const place = { durationSeconds: 100, positionSeconds: 42 };
        const pcFiles = {
            contents: jest.fn().mockResolvedValue(contents),
            open: jest.fn().mockResolvedValue(url),
            savePlace: jest.fn().mockResolvedValue(undefined),
        };
        hosted.attach(worker, pcFilms, pcFiles);

        for (const audioRelayRequest of [
            { id: 5, kind: 'library' },
            { id: 6, kind: 'library-file', file: 'dune' },
            { id: 7, kind: 'library-place', file: 'dune', place },
        ])
            worker.emit('message', { audioRelayRequest });
        await flush();
        expect(
            worker.postMessage.mock.calls.map(([sent]) => sent.audioRelayAnswer)
        ).toEqual([
            { id: 5, kind: 'library', contents },
            { id: 6, kind: 'library-file', url },
            { id: 7, kind: 'library-place', saved: true },
        ]);
        expect(pcFiles.open.mock.calls).toEqual([['dune']]);
        expect(pcFiles.savePlace.mock.calls).toEqual([['dune', place]]);
        worker.postMessage.mockClear();

        worker.emit('message', { audioRelayRequest: { id: 1, kind: 'films' } });
        worker.emit('message', {
            audioRelayRequest: { id: 2, kind: 'film', film: 17 },
        });
        worker.emit('message', {
            audioRelayRequest: { id: 3, kind: 'downloads' },
        });
        worker.emit('message', {
            audioRelayRequest: { id: 4, kind: 'download', asked },
        });
        await flush();

        expect(worker.postMessage.mock.calls).toEqual([
            [{ audioRelayAnswer: { id: 1, kind: 'films', films: [film] } }],
            [{ audioRelayAnswer: { id: 2, kind: 'film', url } }],
            [
                {
                    audioRelayAnswer: {
                        id: 3,
                        kind: 'downloads',
                        downloads: [coming],
                    },
                },
            ],
            [
                {
                    audioRelayAnswer: {
                        id: 4,
                        kind: 'download',
                        result: { success: true },
                    },
                },
            ],
        ]);
        expect(pcFilms.open.mock.calls).toEqual([[17]]);
        expect(pcFilms.download.mock.calls).toEqual([[asked]]);
    });

    it.each([
        [
            'they cannot be read',
            {
                list: () => Promise.reject(new Error('database is locked')),
                open: () => Promise.reject(new Error('disk taken out')),
                downloads: () =>
                    Promise.reject(new Error('database is locked')),
                download: () => Promise.reject(new Error('disk taken out')),
            },
            {
                contents: () => Promise.reject(new Error('disk taken out')),
                open: () => Promise.reject(new Error('disk taken out')),
                savePlace: () => Promise.reject(new Error('disk full')),
            },
        ],
        ['it has none to give', undefined, undefined],
    ])(
        'tells its phone of no download when %s, and never throws (ideas 137 and 143)',
        async (_said, pcFilms, pcFiles) => {
            const { hosted } = setUp();
            const place = { durationSeconds: 100, positionSeconds: 42 };
            for (const [asked, answer] of [
                [{ kind: 'library' }, { contents: null }],
                [{ kind: 'library-file', file: 'dune' }, { url: null }],
                [
                    { kind: 'library-place', file: 'dune', place },
                    { saved: false },
                ],
            ] as const)
                expect(
                    await hosted.answer({ id: 7, ...asked }, pcFilms, pcFiles)
                ).toEqual({ id: 7, kind: asked.kind, ...answer });
            for (const broken of [
                { kind: 'library-file', file: 17 },
                { kind: 'library-place', file: 'dune' },
                {
                    kind: 'library-place',
                    file: 'dune',
                    place: { ...place, positionSeconds: -1 },
                },
            ])
                expect(
                    parseHostedAudioRelayRequest({ id: 8, ...broken })
                ).toBeNull();

            expect(
                await hosted.answer({ id: 1, kind: 'films' }, pcFilms)
            ).toEqual({ id: 1, kind: 'films', films: [] });
            expect(
                await hosted.answer({ id: 2, kind: 'film', film: 17 }, pcFilms)
            ).toEqual({ id: 2, kind: 'film', url: null });
            for (const film of ['17', 1.5, undefined])
                expect(
                    parseHostedAudioRelayRequest({ id: 3, kind: 'film', film })
                ).toBeNull();
            // Not « none »: the phone keeps the list it had.
            expect(
                await hosted.answer({ id: 4, kind: 'downloads' }, pcFilms)
            ).toEqual({ id: 4, kind: 'downloads', downloads: null });
            expect(
                await hosted.answer(
                    {
                        id: 5,
                        kind: 'download',
                        asked: { action: 'resume', id: 18 },
                    },
                    pcFilms
                )
            ).toEqual({ id: 5, kind: 'download', result: { success: false } });
            for (const asked of [undefined, { action: 'pause' }])
                expect(
                    parseHostedAudioRelayRequest({
                        id: 6,
                        kind: 'download',
                        asked,
                    })
                ).toBeNull();
        }
    );

    it('reads a missing or broken `after` as 0', () => {
        expect(
            parseHostedAudioRelayRequest({
                id: 4,
                kind: 'subtitles',
                token: 'tok',
                after: 'x',
            })
        ).toEqual({ id: 4, kind: 'subtitles', token: 'tok', after: 0 });
    });
});
