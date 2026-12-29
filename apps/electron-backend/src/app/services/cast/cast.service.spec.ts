import type { CastPlaybackStatus, CastQueueItem } from '@iptvnator/shared/interfaces';
import type { AudioRelayServer } from '../audio-relay/audio-relay.server';
import { CastChannel, type CastSocket } from './cast-channel';
import type { CastDevice } from './cast-discovery';
import {
    CAST_POSITION_CHANNEL,
    CAST_STATUS_CHANNEL,
    CastService,
    localAddressForTv,
} from './cast.service';
import { FakeCastReceiver } from './testing/fake-cast-receiver';

/**
 * The TV service of the main process (C228 d), against a fake TV and a fake
 * relay — Hugo's real TV never receives anything from an essay (30 Nov 2026
 * at 18:28: « il faut rien envoye a la tele »).
 */

const tvDevice: CastDevice = {
    id: 'tv-salon',
    name: 'Salon',
    model: 'Freebox Player Pop',
    host: '192.168.1.167',
    port: 8009,
};

const openChannels: CastChannel[] = [];
afterEach(() => {
    for (const channel of openChannels.splice(0)) channel.close();
});

async function until(check: () => boolean, label: string): Promise<void> {
    for (let i = 0; i < 500; i++) {
        if (check()) return;
        await new Promise((resolve) => setTimeout(resolve, 2));
    }
    throw new Error(`never: ${label}`);
}

function fakeRelay(
    options: {
        unsupported?: string[];
        noFfmpeg?: boolean;
        gate?: Promise<void>;
        /** The relay gives an HLS list when asked with a length (C275 b). */
        hls?: boolean;
    } = {}
) {
    const opened: Array<{ url: string; token: string; allowFrom?: string }> = [];
    /** The length each `open` was given for an HLS list (null: none). */
    const hlsAsked: Array<number | null> = [];
    const closed: string[] = [];
    let count = 0;
    const relay = {
        inspectDetails: async (source: { url: string }) => {
            // An essay holds the look at the film, to see what goes meanwhile.
            if (options.gate) await options.gate;
            return {
                verdict: options.unsupported?.includes(source.url)
                    ? 'unsupported-video'
                    : 'ok',
                durationSeconds: source.url.endsWith('42.mkv') ? 7100 : null,
            };
        },
        open: async (
            source: { url: string },
            _owner: number,
            openOptions: { allowFrom?: string; hlsDurationSeconds?: number | null } = {}
        ) => {
            if (options.noFfmpeg) return null;
            const token = `t${++count}`;
            opened.push({ url: source.url, token, allowFrom: openOptions.allowFrom });
            const length = openOptions.hlsDurationSeconds ?? null;
            hlsAsked.push(length);
            const url = `http://192.168.1.20:5000/audio-relay/${token}`;
            return {
                token,
                url,
                ...(options.hls && length ? { hlsUrl: `${url}/hls/index.m3u8` } : {}),
            };
        },
        close: (token: string) => closed.push(token),
    };
    return { relay: relay as unknown as AudioRelayServer, opened, hlsAsked, closed };
}

function setup(options: {
    relay?: ReturnType<typeof fakeRelay>;
    page?: boolean;
    devices?: CastDevice[];
    tvFailsToOpen?: boolean;
} = {}) {
    const relay = options.relay ?? fakeRelay();
    const sent: Array<{ channel: string; payload: Record<string, unknown> }> = [];
    const saved: Array<{ playlistId: string; data: Record<string, unknown> }> = [];
    let mirrorPasses = 0;
    let tv: FakeCastReceiver | null = null;
    const relayAddresses: string[] = [];
    const service = new CastService({
        discover: async () => options.devices ?? [tvDevice],
        openChannel: async () => {
            if (options.tvFailsToOpen) throw new Error('ECONNREFUSED');
            const listeners: Record<string, Array<(arg?: unknown) => void>> = {
                data: [],
                close: [],
                error: [],
            };
            const receiver = new FakeCastReceiver((data) =>
                setImmediate(() => listeners['data'].forEach((l) => l(data)))
            );
            tv = receiver;
            const socket = {
                write: (data: Buffer) => setImmediate(() => receiver.receive(data)),
                on: (event: string, listener: (arg?: unknown) => void) =>
                    listeners[event].push(listener),
                destroy: () => undefined,
            } as CastSocket;
            const channel = await CastChannel.open('tv', 8009, {
                connect: async () => socket,
                heartbeatMs: 60_000,
            });
            openChannels.push(channel);
            return channel;
        },
        relayFor: (address) => {
            relayAddresses.push(address);
            return relay.relay;
        },
        localAddressFor: (host) => (host === tvDevice.host ? '192.168.1.20' : null),
        validateUrl: async (raw) => (raw.startsWith('http://provider.example/') ? raw : null),
        pictureAddress: (url) => url.replace('old.example', 'new.example'),
        sendToPage: (channel, payload) => {
            if (options.page === false) return false;
            sent.push({ channel, payload: payload as Record<string, unknown> });
            return true;
        },
        saveDirect: async (playlistId, data) => {
            saved.push({ playlistId, data: data as unknown as Record<string, unknown> });
        },
        positionSaved: () => (mirrorPasses += 1),
        pollMs: 10,
        positionEveryMs: 0,
    });
    const statuses = () =>
        sent
            .filter((s) => s.channel === CAST_STATUS_CHANNEL)
            .map((s) => s.payload as unknown as CastPlaybackStatus);
    const last = () => service.status;
    return {
        service,
        relay,
        sent,
        saved,
        statuses,
        last,
        relayAddresses,
        tv: () => {
            if (!tv) throw new Error('no TV connected');
            return tv;
        },
        mirrorPasses: () => mirrorPasses,
    };
}

const film: CastQueueItem = {
    url: 'http://provider.example/movie/u/p/42.mkv',
    title: 'Stardust',
    startSeconds: 600.6,
    contentInfo: { playlistId: 'pl-1', contentXtreamId: 42, contentType: 'vod' },
};

function episode(n: number): CastQueueItem {
    return {
        url: `http://provider.example/series/u/p/${n}.mkv`,
        title: 'Malfaisante',
        subtitle: `S1 E${n}`,
        durationSeconds: 1500,
        contentInfo: {
            playlistId: 'pl-1',
            contentXtreamId: 100 + n,
            contentType: 'episode',
            seriesXtreamId: 9,
            seasonNumber: 1,
            episodeNumber: n,
        },
    };
}

describe('CastService (C228 d) — against a fake TV, never the real one', () => {
    it('lists the TVs found, without their address', async () => {
        const { service } = setup();
        await expect(service.discover()).resolves.toEqual([
            { id: 'tv-salon', name: 'Salon', model: 'Freebox Player Pop' },
        ]);
    });

    it('sends a film: the relay listens on the PC address of the TV network and lets only that TV read', async () => {
        const { service, relay, relayAddresses, tv, last } = setup();
        await service.discover();
        const queue = [{ ...film, poster: 'http://old.example/42.jpg' }];
        await expect(
            service.start({ deviceId: 'tv-salon', queue })
        ).resolves.toEqual({ ok: true });
        expect(relayAddresses).toEqual(['192.168.1.20']);
        expect(relay.opened).toEqual([
            { url: film.url, token: 't1', allowFrom: '192.168.1.167' },
        ]);
        await until(() => last()?.state === 'playing', 'playing');
        expect(tv().loads[0].contentId).toBe('http://192.168.1.20:5000/audio-relay/t1?start=600');
        // The TV fetches the poster itself: from where its site is now (idea 55).
        expect(tv().loads[0].poster).toBe('http://new.example/42.jpg');
        expect(service.active).toBe(true);
        await service.stop();
    });

    it('a film of known length: the Freebox gets the whole film as an HLS list from where it was, and a jump is a SEEK (C275 b)', async () => {
        const relay = fakeRelay({ hls: true });
        const { service, tv, last } = setup({ relay });
        await service.start({ deviceId: 'tv-salon', queue: [film] });
        await until(() => last()?.state === 'playing', 'playing');
        expect(relay.hlsAsked).toEqual([7100]);
        expect(tv().loads[0]).toMatchObject({
            contentId: 'http://192.168.1.20:5000/audio-relay/t1/hls/index.m3u8',
            contentType: 'application/x-mpegURL',
            streamType: 'BUFFERED',
            currentTime: 600,
            duration: 7100,
            hlsSegmentFormat: 'fmp4',
        });
        expect(last()?.positionSeconds).toBe(600);
        await service.control({ type: 'seek-to', seconds: 1200 });
        await until(() => tv().seeks.length === 1, 'one SEEK');
        expect(tv().seeks[0]).toMatchObject({ currentTime: 1200, resumeState: 'PLAYBACK_START' });
        // Nothing opened again: the same list, the same relay session.
        expect(tv().loads).toHaveLength(1);
        expect(relay.opened).toHaveLength(1);
        await until(() => last()?.positionSeconds === 1200, 'at 1200');
        await service.stop();
    });

    it('a film of unknown length: the stream of today, as LIVE, and no list asked for', async () => {
        const relay = fakeRelay({ hls: true });
        const { service, tv, last } = setup({ relay });
        await service.start({ deviceId: 'tv-salon', queue: [episode(1)] });
        await until(() => last()?.state === 'playing', 'playing');
        expect(relay.hlsAsked).toEqual([null]);
        expect(tv().loads[0]).toMatchObject({
            contentId: 'http://192.168.1.20:5000/audio-relay/t1',
            contentType: 'video/mp4',
            streamType: 'LIVE',
            hlsSegmentFormat: null,
        });
        await service.stop();
    });

    it('positions reach the page while it plays; the last second also goes straight to the database', async () => {
        const { service, sent, saved, tv, last, mirrorPasses } = setup();
        await service.start({ deviceId: 'tv-salon', queue: [film] });
        await until(() => last()?.state === 'playing', 'playing');
        tv().advance(41.7);
        await until(() => last()?.positionSeconds === 641.7, 'at 641.7');
        const updates = sent.filter((s) => s.channel === CAST_POSITION_CHANNEL);
        expect(updates[updates.length - 1].payload).toMatchObject({
            sessionId: 'cast-1',
            playlistId: 'pl-1',
            contentXtreamId: 42,
            contentType: 'vod',
            positionSeconds: 641,
            durationSeconds: 7100,
        });
        expect(saved).toEqual([]);

        await service.stop();
        expect(saved).toEqual([
            {
                playlistId: 'pl-1',
                data: {
                    contentXtreamId: 42,
                    contentType: 'vod',
                    positionSeconds: 641,
                    durationSeconds: 7100,
                },
            },
        ]);
        expect(mirrorPasses()).toBe(1);
        expect(service.active).toBe(false);
    });

    it('with no page to hear them, every position goes straight to the database', async () => {
        const { service, saved, tv, last } = setup({ page: false });
        await service.start({ deviceId: 'tv-salon', queue: [film] });
        await until(() => last()?.state === 'playing', 'playing');
        tv().advance(10);
        await until(() => saved.some((s) => s.data['positionSeconds'] === 610), 'saved at 610');
        await service.stop();
    });

    it('a run of episodes: the next one gets its own relay stream, the one before is closed', async () => {
        const { service, relay, tv, last, saved } = setup();
        await service.start({ deviceId: 'tv-salon', queue: [episode(1), episode(2)] });
        await until(() => last()?.state === 'playing', 'E1 playing');
        tv().advance(1490);
        await until(() => last()?.positionSeconds === 1490, 'E1 at its end');
        tv().finish();
        await until(() => last()?.index === 1 && last()?.state === 'playing', 'E2 playing');
        expect(relay.opened.map((o) => o.url)).toEqual([episode(1).url, episode(2).url]);
        expect(relay.closed).toEqual(['t1']);
        expect(relay.opened[1].allowFrom).toBe('192.168.1.167');
        // E1 seen: its last second, written at once.
        expect(saved[0]).toEqual({
            playlistId: 'pl-1',
            data: expect.objectContaining({
                contentXtreamId: 101,
                contentType: 'episode',
                seriesXtreamId: 9,
                episodeNumber: 1,
                positionSeconds: 1500,
                durationSeconds: 1500,
            }),
        });
        await service.stop();
        expect(relay.closed).toEqual(['t1', 't2']);
    });

    it('« Épisodes » (C272 a): the run starts on the episode sent, and « episode » plays the one chosen', async () => {
        const { service, relay, tv, last } = setup();
        await service.start({
            deviceId: 'tv-salon',
            queue: [episode(1), episode(2), episode(3)],
            index: 1,
        });
        await until(() => last()?.state === 'playing', 'E2 playing');
        expect(relay.opened.map((o) => o.url)).toEqual([episode(2).url]);
        expect(tv().loads[0].subtitle).toBe('S1 E2');
        expect(last()?.queue?.map((e) => e.label)).toEqual(['S1 E1', 'S1 E2', 'S1 E3']);

        await service.control({ type: 'episode', index: 0 });
        await until(() => last()?.index === 0 && last()?.state === 'playing', 'E1 playing');
        expect(relay.opened.map((o) => o.url)).toEqual([episode(2).url, episode(1).url]);
        expect(relay.closed).toEqual(['t1']);
        await service.stop();
    });

    it('a start index out of the run plays the first one', async () => {
        const { service, relay, last } = setup();
        await service.start({ deviceId: 'tv-salon', queue: [episode(1), episode(2)], index: 5 });
        await until(() => last()?.state === 'playing', 'playing');
        expect(relay.opened[0].url).toBe(episode(1).url);
        await service.stop();
    });

    it('the TV opens its player while the PC still looks at the film (« que le film se démarre vite »)', async () => {
        let release: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => (release = resolve));
        const { service, tv, last } = setup({ relay: fakeRelay({ gate }) });
        const started = service.start({ deviceId: 'tv-salon', queue: [film] });
        await until(() => {
            try {
                return tv().received.includes('receiver-0 LAUNCH');
            } catch {
                return false;
            }
        }, 'LAUNCH sent before the film is looked at');
        expect(tv().loads).toHaveLength(0);
        release();
        await expect(started).resolves.toEqual({ ok: true });
        await until(() => last()?.state === 'playing', 'playing');
        // One LAUNCH only: the session found the player already opening.
        expect(tv().received.filter((r) => r === 'receiver-0 LAUNCH')).toHaveLength(1);
        await service.stop();
    });

    it('a film the TV cannot read: the player opened for it on the TV is closed again', async () => {
        const hevc = setup({ relay: fakeRelay({ unsupported: [film.url] }) });
        await expect(hevc.service.start({ deviceId: 'tv-salon', queue: [film] })).resolves.toEqual({
            ok: false,
            reason: 'unsupported-video',
        });
        await until(() => hevc.tv().received.includes('receiver-0 STOP'), 'the player closed');
        expect(hevc.tv().loads).toHaveLength(0);
        expect(hevc.service.status).toBeNull();
    });

    it('a jump reuses the same relay stream, at the new second', async () => {
        const { service, relay, tv, last } = setup();
        await service.start({ deviceId: 'tv-salon', queue: [film] });
        await until(() => last()?.state === 'playing', 'playing');
        await service.control({ type: 'seek-by', seconds: 30 });
        expect(relay.opened).toHaveLength(1);
        expect(tv().loads[1].contentId).toBe('http://192.168.1.20:5000/audio-relay/t1?start=630');
        await service.stop();
    });

    it('refuses what it cannot send, and says why', async () => {
        const plain = setup();
        await expect(
            plain.service.start({ deviceId: 'tv-salon', queue: [{ ...film, url: 'file:///C:/x.mkv' }] })
        ).resolves.toEqual({ ok: false, reason: 'invalid-url' });
        await expect(plain.service.start({ deviceId: 'tv-salon', queue: [] })).resolves.toEqual({
            ok: false,
            reason: 'invalid-url',
        });
        await expect(plain.service.start({ deviceId: 'tv-cuisine', queue: [film] })).resolves.toEqual({
            ok: false,
            reason: 'no-device',
        });

        const hevc = setup({ relay: fakeRelay({ unsupported: [film.url] }) });
        await expect(hevc.service.start({ deviceId: 'tv-salon', queue: [film] })).resolves.toEqual({
            ok: false,
            reason: 'unsupported-video',
        });
        expect(hevc.relay.opened).toEqual([]);

        const noFfmpeg = setup({ relay: fakeRelay({ noFfmpeg: true }) });
        await expect(noFfmpeg.service.start({ deviceId: 'tv-salon', queue: [film] })).resolves.toEqual({
            ok: false,
            reason: 'unavailable',
        });

        const off = setup({ tvFailsToOpen: true });
        await expect(off.service.start({ deviceId: 'tv-salon', queue: [film] })).resolves.toEqual({
            ok: false,
            reason: 'no-device',
        });
        expect(off.relay.closed).toEqual(['t1']);
    });

    it('a second film sent stops the first and saves its position first', async () => {
        const { service, tv, last, saved } = setup();
        await service.start({ deviceId: 'tv-salon', queue: [film] });
        await until(() => last()?.state === 'playing', 'playing');
        const first = tv();
        first.advance(5);
        await until(() => last()?.positionSeconds === 605, 'at 605');
        await service.start({ deviceId: 'tv-salon', queue: [episode(1)] });
        expect(saved[0].data).toMatchObject({ contentXtreamId: 42, positionSeconds: 605 });
        await until(() => first.received.includes('receiver-0 STOP'), 'the first one closed on the TV');
        await until(() => last()?.state === 'playing' && last()?.title === 'Malfaisante', 'E1 playing');
        await service.stop();
    });

    it('Aurora closing: nothing to wait for when the TV is idle; else the last second is written first', async () => {
        const { service, tv, last, saved } = setup();
        expect(service.stopBeforeQuit()).toBeNull();
        await service.start({ deviceId: 'tv-salon', queue: [film] });
        await until(() => last()?.state === 'playing', 'playing');
        tv().advance(20);
        await until(() => last()?.positionSeconds === 620, 'at 620');
        const quitting = service.stopBeforeQuit();
        expect(quitting).not.toBeNull();
        await quitting;
        expect(saved).toEqual([
            expect.objectContaining({ data: expect.objectContaining({ positionSeconds: 620 }) }),
        ]);
        expect(service.stopBeforeQuit()).toBeNull();
    });
});

describe('localAddressForTv', () => {
    const interfaces = {
        Ethernet: [
            { address: '192.168.1.20', netmask: '255.255.255.0', family: 'IPv4', internal: false },
            { address: 'fe80::1', netmask: 'ffff:ffff:ffff:ffff::', family: 'IPv6', internal: false },
        ],
        vEthernet: [{ address: '172.20.0.1', netmask: '255.255.240.0', family: 'IPv4', internal: false }],
        Loopback: [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', internal: true }],
    } as unknown as Parameters<typeof localAddressForTv>[1];

    it('takes the PC address on the TV subnet, not another card', () => {
        expect(localAddressForTv('192.168.1.167', interfaces)).toBe('192.168.1.20');
        expect(localAddressForTv('172.20.3.9', interfaces)).toBe('172.20.0.1');
    });

    it('a TV no card reaches: none; a TV on this PC (the fake one): the loopback', () => {
        expect(localAddressForTv('10.0.0.5', interfaces)).toBeNull();
        expect(localAddressForTv('127.0.0.1', interfaces)).toBe('127.0.0.1');
    });
});
