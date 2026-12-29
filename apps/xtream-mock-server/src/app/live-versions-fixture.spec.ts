import { getPortalData, resetAll } from './data-store.js';
import { createXtreamMockApp } from './server.js';
import { type SilentAsk, silentPlaylist } from './silent-live.js';
import { startLoopbackServer, waitFor } from './testing/http-server.fixture.js';

// The same fixed generators as server.spec.ts, so the accounts hold the
// same channels and categories there and here.
jest.mock('@faker-js/faker', () => {
    const fixedDate = new Date('2020-01-01T00:00:00.000Z');
    const fixedText = 'Fixture value';
    return {
        faker: {
            seed: jest.fn(),
            company: {
                catchPhrase: () => fixedText,
                name: () => fixedText,
            },
            date: {
                past: () => fixedDate,
                recent: () => fixedDate,
            },
            location: { country: () => fixedText },
            lorem: {
                paragraph: () => fixedText,
                sentence: () => fixedText,
                words: () => fixedText,
            },
            music: {
                genre: () => fixedText,
                songName: () => fixedText,
            },
            number: {
                int: ({ min = 0 }: { min?: number }) => min,
            },
            person: { fullName: () => fixedText },
        },
    };
});

jest.setTimeout(60_000);

// The Direct's versions of one channel (idea 3, C235 b, C236 a, C330 b):
// the accounts whose channels share a name or a guide.
describe('Xtream mock live versions fixtures', () => {
    afterEach(() => {
        resetAll();
        jest.restoreAllMocks();
    });

    // Idea 3: `jumelles` sends three « FR - FRANCE 2 » and two « FR - TF1 »
    // over two categories; the first channel's own stream is down, its
    // twins' loop a real clip; and only it.
    it('sends the jumelles channels twice under one name, the first one down', async () => {
        const channels = getPortalData('jumelles', 'jumelles').liveStreams;
        expect(channels.map((channel) => channel.name)).toEqual([
            'FR - FRANCE 2',
            'FR - TF1',
            'FR - FRANCE 2',
            'FR - CANAL+ HD',
            'FR - FRANCE 2',
            'FR - CANAL+ 4K',
            'FR - M6',
            'FR - TF1',
        ]);
        expect(channels.map((channel) => channel.stream_id)).toEqual([
            10000, 10001, 10002, 10003, 10004, 10005, 10006, 10007,
        ]);
        // Of CANAL+'s two versions, only the 4K has a replay (idea 44).
        expect(channels[3].tv_archive).toBe(0);
        expect(channels[5].tv_archive).toBe(1);
        const categories = channels.map((channel) => channel.category_id);
        expect(new Set(categories.slice(0, 4)).size).toBe(1);
        expect(new Set(categories.slice(4)).size).toBe(1);
        expect(categories[4]).not.toBe(categories[0]);
        expect(getPortalData('pays', 'pays').liveStreams[0].name).toBe(
            'FR - TF1 (FR)'
        );

        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        const live = (account: string, id: number, ext = 'ts') =>
            fetch(`${running.origin}/live/${account}/${account}/${id}.${ext}`);
        try {
            expect((await live('jumelles', 10000)).status).toBe(404);
            expect((await live('jumelles', 10000, 'm3u8')).status).toBe(404);
            for (const answer of [
                await live('jumelles', 10002),
                await live('enregistre', 10000),
            ]) {
                expect(answer.status).toBe(200);
                expect(answer.headers.get('content-type')).toContain(
                    'video/mp2t'
                );
                await answer.body?.cancel();
            }
        } finally {
            await running.close();
        }
    });

    // C235 b, C236 a: `versions` names one channel's versions as Hugo's
    // provider does; France 2 FHD and Boomerang CH answer without a byte,
    // their versions loop a real clip; and only them.
    it('sends the versions channels, the silent ones without a byte', async () => {
        const channels = getPortalData('versions', 'versions').liveStreams;
        expect(channels.map((channel) => channel.name)).toEqual([
            'FR - FRANCE 2 FHD ◉',
            'CH - BOOMERANG HD',
            'FR - TF1 HD',
            'FR - FRANCE 2 HD',
            'BE - BOOMERANG HD',
            'FR - M6 HD',
        ]);
        expect(channels.map((channel) => channel.epg_channel_id)).toEqual([
            'France2.fr',
            'Boomerang.ch',
            'TF1.fr',
            'France2.fr',
            'Boomerang.be',
            'M6.fr',
        ]);
        expect(channels.map((channel) => channel.stream_id)).toEqual([
            10000, 10001, 10002, 10003, 10004, 10005,
        ]);

        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        const live = (account: string, id: number, ext = 'ts') =>
            fetch(`${running.origin}/live/${account}/${account}/${id}.${ext}`);
        try {
            for (const id of [10000, 10001]) {
                const silent = await live('versions', id);
                expect(silent.status).toBe(200);
                expect((await silent.arrayBuffer()).byteLength).toBe(0);
            }
            for (const id of [10003, 10004]) {
                const answer = await live('versions', id);
                expect(answer.status).toBe(200);
                expect(answer.headers.get('content-type')).toContain(
                    'video/mp2t'
                );
                await answer.body?.cancel();
            }
            // Another account's second channel is no silent version.
            const other = await live('jumelles', 10001);
            expect(other.status).toBe(200);
            await other.body?.cancel();
        } finally {
            await running.close();
        }
    });

    // C330 b: `guide-fr` puts Belgium's silent channels on France's guides.
    it('sends the guide-fr channels, Belgium’s without a byte', async () => {
        const channels = getPortalData('guide-fr', 'guide-fr').liveStreams;
        expect(
            channels.map((channel) => [channel.name, channel.epg_channel_id])
        ).toEqual([
            ['BE - FRANCE 2 HD', 'France2.fr'],
            ['BE - TELETOON+ HD', 'teletoonplus.fr'],
            ['FR - TF1 HD', 'TF1.fr'],
            ['FR - FRANCE 2 HD', 'France2.fr'],
            ['FR - TÉLÉTOON +1 HD', 'teletoonplus.fr'],
            ['FR - M6 HD', 'M6.fr'],
        ]);

        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        const live = (id: number) =>
            fetch(`${running.origin}/live/guide-fr/guide-fr/${id}.ts`);
        try {
            for (const id of [10000, 10001]) {
                const silent = await live(id);
                expect(silent.status).toBe(200);
                expect((await silent.arrayBuffer()).byteLength).toBe(0);
            }
            for (const id of [10003, 10004]) {
                const answer = await live(id);
                expect(answer.headers.get('content-type')).toContain(
                    'video/mp2t'
                );
                await answer.body?.cancel();
            }
        } finally {
            await running.close();
        }
    });

    // 3R-JUMELLES-MORTES-WARN: `mortes` sends one channel twice under one
    // name, both without a byte; the others loop a real clip.
    it('sends the mortes channel twice under one name, both without a byte', async () => {
        const channels = getPortalData('mortes', 'mortes').liveStreams;
        expect(
            channels.map((channel) => [channel.name, channel.stream_id])
        ).toEqual([
            ['FR - BEIN SPORTS 1 HD', 10000],
            ['FR - BEIN SPORTS 1 HD', 10001],
            ['FR - TF1 HD', 10002],
            ['FR - FRANCE 2 HD', 10003],
            ['FR - FRANCE 3 HD', 10004],
            ['FR - M6 HD', 10005],
        ]);

        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        const live = (id: number, ext = 'ts') =>
            fetch(`${running.origin}/live/mortes/mortes/${id}.${ext}`);
        try {
            for (const id of [10000, 10001]) {
                for (const ext of ['ts', 'm3u8']) {
                    const silent = await live(id, ext);
                    expect(silent.status).toBe(200);
                    expect((await silent.arrayBuffer()).byteLength).toBe(0);
                }
            }
            for (const id of [10002, 10005]) {
                const answer = await live(id);
                expect(answer.status).toBe(200);
                expect(answer.headers.get('content-type')).toContain(
                    'video/mp2t'
                );
                await answer.body?.cancel();
            }
        } finally {
            await running.close();
        }
    });

    // DEFAUT-CHAINE-MUETTE-SANS-RELEVE: `muettes` leaves the player waiting,
    // each FHD version at another step, where `mortes` closes at once.
    it('leaves the muettes channels silent, each at its own step, and says what was asked', async () => {
        const channels = getPortalData('muettes', 'muettes').liveStreams;
        expect(
            channels.map((channel) => [channel.name, channel.stream_id])
        ).toEqual([
            ['FR - TF1 FHD', 10000],
            ['FR - TF1 HD', 10001],
            ['FR - FRANCE 2 FHD', 10002],
            ['FR - FRANCE 2 HD', 10003],
            ['FR - M6 FHD', 10004],
            ['FR - M6 HD', 10005],
            ['FR - ARTE FHD', 10006],
            ['FR - ARTE HD', 10007],
            ['FR - CANAL+ HD', 10008],
        ]);

        const running = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
        const live = (id: number, ext: string, signal?: AbortSignal) =>
            fetch(`${running.origin}/live/muettes/muettes/${id}.${ext}`, {
                signal,
            });
        const soon = () => AbortSignal.timeout(400);
        try {
            // The playlist, redirected, lists six segments of ten seconds and
            // moves on; none of them answers, or its headers alone.
            for (const [id, headers] of [
                [10000, false],
                [10002, true],
                [10008, false],
            ] as const) {
                const list = await live(id, 'm3u8');
                expect(list.redirected).toBe(true);
                const text = await list.text();
                const first = Number(/SEQUENCE:(\d+)/u.exec(text)?.[1]);
                const segments = text
                    .split('\n')
                    .filter((line) => line.endsWith('.ts'));
                expect(segments).toHaveLength(6);
                expect(segments[0]).toBe(`${first}.ts`);
                const segment = fetch(new URL(segments[5], list.url), {
                    signal: soon(),
                });
                if (headers) {
                    const answer = await segment;
                    expect(answer.status).toBe(200);
                    await expect(answer.arrayBuffer()).rejects.toThrow();
                } else {
                    await expect(segment).rejects.toThrow();
                }
            }
            expect(silentPlaylist(20_000_000)).toContain('SEQUENCE:1994\n');
            expect(silentPlaylist(20_010_000)).toContain('SEQUENCE:1995\n');

            // The playlist itself, then the `.ts` behind a refused playlist.
            await expect(live(10004, 'm3u8', soon())).rejects.toThrow();
            expect((await live(10006, 'm3u8')).status).toBe(404);
            const stream = await live(10006, 'ts', soon());
            expect(stream.status).toBe(200);
            await expect(stream.arrayBuffer()).rejects.toThrow();

            // Their other versions play, by their `.ts`.
            for (const id of [10001, 10003, 10005, 10007]) {
                expect((await live(id, 'm3u8')).status).toBe(404);
                const answer = await live(id, 'ts');
                expect(answer.status).toBe(200);
                await answer.body?.cancel();
            }

            const told = async () => {
                const answer = await fetch(
                    `${running.origin}/silent-live/asked`
                );
                return ((await answer.json()) as { asked: SilentAsk[] }).asked;
            };
            await waitFor(async () =>
                expect((await told()).map((ask) => ask.heldMs)).not.toContain(
                    null
                )
            );
            expect(
                (await told()).map((ask) => [
                    ask.id,
                    ask.what,
                    ask.heldMs !== 0,
                ])
            ).toEqual([
                [10000, 'playlist', false],
                [10000, 'segment', true],
                [10002, 'playlist', false],
                [10002, 'segment', true],
                [10008, 'playlist', false],
                [10008, 'segment', true],
                [10004, 'playlist', true],
                [10006, 'stream', true],
            ]);
            await fetch(`${running.origin}/reset`, { method: 'POST' });
            expect(await told()).toEqual([]);
        } finally {
            await running.close();
        }
    });
});
