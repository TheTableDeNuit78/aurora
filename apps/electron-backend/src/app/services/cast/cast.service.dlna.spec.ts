import type { CastPlaybackStatus, CastQueueItem } from '@iptvnator/shared/interfaces';
import { type RelayTsPlan, relayTsPlan } from '../audio-relay/audio-relay-ts';
import type { AudioRelayServer } from '../audio-relay/audio-relay.server';
import type { CastChannel } from './cast-channel';
import type { CastDevice } from './cast-discovery';
import { CAST_STATUS_CHANNEL, CastService } from './cast.service';
import type { DlnaMeta } from './dlna-control';
import type { DlnaDevice } from './dlna-discovery';

/**
 * The TV service with a DLNA TV (C273 a): Hugo's Edenwood « TV Chambre » has
 * no Cast, so « Sur la télé » drives it in DLNA, with the same bar and the
 * same saved positions as the Freebox. Against a fake TV and a fake relay —
 * an essay never sends anything to a real TV (30 Nov 2026 at 18:28).
 */

const freebox: CastDevice = {
    id: 'tv-salon',
    name: 'Salon',
    model: 'Freebox Player Pop',
    host: '192.168.1.167',
    port: 8009,
};

const chambre: DlnaDevice = {
    id: 'dlna:uuid:tv-chambre',
    name: 'TV Chambre',
    model: 'Renderer 1.0',
    host: '192.168.1.198',
    controlUrl: 'http://192.168.1.198:18400/upnp/control/mingusavtr',
};

const salonInfo = { id: 'tv-salon', name: 'Salon', model: 'Freebox Player Pop' };
const chambreInfo = { id: 'dlna:uuid:tv-chambre', name: 'TV Chambre', model: 'Renderer 1.0' };

async function until(check: () => boolean, label: string): Promise<void> {
    for (let i = 0; i < 1000; i++) {
        if (check()) return;
        await new Promise((resolve) => setTimeout(resolve, 2));
    }
    throw new Error(`never: ${label}`);
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** As in `cast.service.spec.ts`. */
function fakeRelay(
    options: {
        unsupported?: string[];
        noFfmpeg?: boolean;
        gate?: Promise<void>;
        /** The look also reads a bit rate and this picture (MPEG-TS). */
        video?: string;
    } = {}
) {
    const opened: Array<{ url: string; token: string; allowFrom?: string }> = [];
    /** What each `open` was given for the MPEG-TS (null: none). */
    const plans: Array<RelayTsPlan | null> = [];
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
                ...(options.video
                    ? { bitRateKbps: 4000, video: options.video }
                    : {}),
            };
        },
        open: async (
            source: { url: string },
            _owner: number,
            openOptions: {
                allowFrom?: string;
                transportStream?: RelayTsPlan | null;
                hlsDurationSeconds?: number | null;
            } = {}
        ) => {
            if (options.noFfmpeg) return null;
            const token = `t${++count}`;
            opened.push({ url: source.url, token, allowFrom: openOptions.allowFrom });
            plans.push(openOptions.transportStream ?? null);
            hlsAsked.push(openOptions.hlsDurationSeconds ?? null);
            return { token, url: `http://192.168.1.20:5000/audio-relay/${token}` };
        },
        close: (token: string) => closed.push(token),
    };
    return { relay: relay as unknown as AudioRelayServer, opened, plans, hlsAsked, closed };
}

/** A DLNA TV: answers what it does; notes what it is told. */
function fakeTv(log: string[]) {
    const tv = {
        state: 'PLAYING',
        at: 0 as number | null,
        loads: [] as Array<{ url: string; meta: DlnaMeta }>,
    };
    const control = {
        load: jest.fn(async (url: string, meta: DlnaMeta) => {
            log.push('load');
            tv.loads.push({ url, meta });
        }),
        play: jest.fn(async () => {
            log.push('play');
        }),
        pause: jest.fn(async () => {
            log.push('pause');
        }),
        stop: jest.fn(async () => {
            log.push('stop');
        }),
        seek: jest.fn(async (seconds: number) => {
            log.push(`seek ${seconds}`);
            tv.at = seconds;
        }),
        transportState: jest.fn(async () => tv.state),
        position: jest.fn(async () => tv.at),
    };
    return { tv, control };
}

const services: CastService[] = [];
afterEach(async () => {
    for (const service of services.splice(0)) await service.stop();
});

function setup(
    options: {
        relay?: ReturnType<typeof fakeRelay>;
        /** What the DLNA search finds, or 'fails'. */
        dlna?: DlnaDevice[] | 'fails';
        /** No DLNA control given to the service. */
        noDlnaControl?: boolean;
    } = {}
) {
    const relay = options.relay ?? fakeRelay();
    const log: string[] = [];
    const { tv, control } = fakeTv(log);
    const sent: Array<{ channel: string; payload: Record<string, unknown> }> = [];
    const saved: Array<{ playlistId: string; data: Record<string, unknown> }> = [];
    const relayAddresses: string[] = [];
    const found = options.dlna;
    const discoverDlna = jest.fn(async (): Promise<DlnaDevice[]> => {
        if (found === 'fails') throw new Error('EADDRINUSE');
        return found ?? [chambre];
    });
    const dlnaControl = jest.fn((controlUrl: string) => {
        log.push(`control ${controlUrl}`);
        return control;
    });
    const openChannel = jest.fn(async (): Promise<CastChannel> => {
        throw new Error('no Cast channel in these essays');
    });
    const service = new CastService({
        discover: async () => [freebox],
        discoverDlna,
        dlnaControl: options.noDlnaControl ? undefined : dlnaControl,
        openChannel,
        relayFor: (address) => {
            relayAddresses.push(address);
            return relay.relay;
        },
        localAddressFor: (host) =>
            host === chambre.host || host === freebox.host ? '192.168.1.20' : null,
        validateUrl: async (raw) => (raw.startsWith('http://provider.example/') ? raw : null),
        sendToPage: (channel, payload) => {
            sent.push({ channel, payload: payload as Record<string, unknown> });
            return true;
        },
        saveDirect: async (playlistId, data) => {
            log.push('save');
            saved.push({ playlistId, data: data as unknown as Record<string, unknown> });
        },
        pollMs: 5,
        positionEveryMs: 0,
    });
    services.push(service);
    return {
        service,
        relay,
        tv,
        control,
        log,
        sent,
        saved,
        relayAddresses,
        discoverDlna,
        dlnaControl,
        openChannel,
        statuses: () =>
            sent
                .filter((s) => s.channel === CAST_STATUS_CHANNEL)
                .map((s) => s.payload as unknown as CastPlaybackStatus),
        last: () => service.status,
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

describe('CastService with a DLNA TV (C273 a) — against a fake TV, never the real one', () => {
    it('discover: the Freebox (Cast) and « TV Chambre » (DLNA), without their address', async () => {
        const { service } = setup();
        await expect(service.discover()).resolves.toEqual([salonInfo, chambreInfo]);
    });

    it('a DLNA renderer at the address of a Cast TV is shown once, as Cast', async () => {
        const twin: DlnaDevice = {
            id: 'dlna:uuid:freebox',
            name: 'Freebox Player (DLNA)',
            model: 'fbxupnpav',
            host: freebox.host,
            controlUrl: 'http://192.168.1.167:8080/AVTransport/control',
        };
        const t = setup({ dlna: [twin, chambre] });
        await expect(t.service.discover()).resolves.toEqual([salonInfo, chambreInfo]);
        // Not even kept aside: it cannot be chosen.
        await expect(t.service.start({ deviceId: twin.id, queue: [film] })).resolves.toEqual({
            ok: false,
            reason: 'no-device',
        });
        expect(t.dlnaControl).not.toHaveBeenCalled();
        expect(t.relay.opened).toEqual([]);
    });

    it('a DLNA search that fails still gives the Cast TVs; without a DLNA control, no DLNA search at all', async () => {
        const failing = setup({ dlna: 'fails' });
        await expect(failing.service.discover()).resolves.toEqual([salonInfo]);
        expect(failing.discoverDlna).toHaveBeenCalledTimes(1);

        const castOnly = setup({ noDlnaControl: true });
        await expect(castOnly.service.discover()).resolves.toEqual([salonInfo]);
        expect(castOnly.discoverDlna).not.toHaveBeenCalled();
    });

    it('sends a film to « TV Chambre »: no Cast channel, the relay lets only that TV read, the TV loads the relay address', async () => {
        const t = setup();
        await t.service.discover();
        await expect(t.service.start({ deviceId: chambre.id, queue: [film] })).resolves.toEqual({
            ok: true,
        });
        await until(() => t.last()?.state === 'playing', 'playing');
        expect(t.openChannel).not.toHaveBeenCalled();
        expect(t.dlnaControl).toHaveBeenCalledWith(chambre.controlUrl);
        expect(t.relayAddresses).toEqual(['192.168.1.20']);
        expect(t.relay.opened).toEqual([
            { url: film.url, token: 't1', allowFrom: '192.168.1.198' },
        ]);
        expect(t.tv.loads).toEqual([
            {
                url: 'http://192.168.1.20:5000/audio-relay/t1?start=600',
                meta: {
                    title: 'Stardust',
                    subtitle: null,
                    poster: null,
                    episode: false,
                    // The relay's length (7100) less the start.
                    durationSeconds: 6500,
                },
            },
        ]);
        const statuses = t.statuses();
        expect(statuses.length).toBeGreaterThan(0);
        expect(statuses.every((status) => status.deviceName === 'TV Chambre')).toBe(true);
        expect(statuses[statuses.length - 1]).toMatchObject({
            state: 'playing',
            title: 'Stardust',
            positionSeconds: 600,
            durationSeconds: 7100,
        });
        expect(t.service.active).toBe(true);
        await t.service.stop();
    });

    it('stop: the last second goes straight to the database, then the TV is told Stop', async () => {
        const t = setup();
        // Not looked for before: the start finds it itself.
        await t.service.start({ deviceId: chambre.id, queue: [film] });
        await until(() => t.last()?.state === 'playing', 'playing');
        t.tv.at = 41.7;
        await until(() => t.last()?.positionSeconds === 641.7, 'at 641.7');
        // While it plays, positions go to the page only.
        expect(t.saved).toEqual([]);

        await t.service.stop();
        expect(t.saved).toEqual([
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
        expect(t.log.filter((entry) => entry === 'save' || entry === 'stop')).toEqual([
            'save',
            'stop',
        ]);
        expect(t.relay.closed).toEqual(['t1']);
        expect(t.last()?.state).toBe('stopped');
        expect(t.service.active).toBe(false);
    });

    it('a film the relay refuses (« unsupported-video »): said at once, nothing sent to the TV', async () => {
        const t = setup({ relay: fakeRelay({ unsupported: [film.url] }) });
        await expect(t.service.start({ deviceId: chambre.id, queue: [film] })).resolves.toEqual({
            ok: false,
            reason: 'unsupported-video',
        });
        await sleep(30);
        for (const call of [
            t.control.load,
            t.control.play,
            t.control.pause,
            t.control.stop,
            t.control.transportState,
            t.control.position,
        ]) {
            expect(call).not.toHaveBeenCalled();
        }
        expect(t.openChannel).not.toHaveBeenCalled();
        expect(t.relay.opened).toEqual([]);
        expect(t.service.status).toBeNull();
        expect(t.service.active).toBe(false);
    });

    it('a run of episodes on « TV Chambre »: near the end, the next one gets its own relay stream, the one seen is written at its last second', async () => {
        const t = setup();
        t.tv.at = 1490;
        await t.service.start({ deviceId: chambre.id, queue: [episode(1), episode(2)] });
        await until(() => t.last()?.positionSeconds === 1490, 'E1 near its end');
        t.tv.state = 'STOPPED';
        t.tv.at = 0;
        await until(() => t.tv.loads.length === 2, 'E2 loaded');
        expect(t.relay.opened.map((o) => [o.url, o.allowFrom])).toEqual([
            [episode(1).url, '192.168.1.198'],
            [episode(2).url, '192.168.1.198'],
        ]);
        expect(t.relay.closed).toEqual(['t1']);
        expect(t.tv.loads[1].url).toBe('http://192.168.1.20:5000/audio-relay/t2');
        expect(t.tv.loads[1].meta).toMatchObject({
            episode: true,
            subtitle: 'S1 E2',
            durationSeconds: 1500,
        });
        // E1 seen: its last second, written at once.
        expect(t.saved[0]).toEqual({
            playlistId: 'pl-1',
            data: expect.objectContaining({
                contentXtreamId: 101,
                contentType: 'episode',
                episodeNumber: 1,
                positionSeconds: 1500,
                durationSeconds: 1500,
            }),
        });

        t.tv.state = 'PLAYING';
        t.tv.at = 3;
        await until(
            () => t.last()?.index === 1 && t.last()?.state === 'playing',
            'E2 playing'
        );
        await t.service.stop();
        expect(t.relay.closed).toEqual(['t1', 't2']);
    });
});

describe('CastService — the DLNA TV gets the film as MPEG-TS with a length (Hugo, 15:47: the remote\'s jump, « il repart de zéro »)', () => {
    it('its length, bit rate and picture known: the relay serves the TS for that film, the TV loads `…/film.ts` with its size, and the resume is a Seek once it plays', async () => {
        const relay = fakeRelay({ video: 'h264' });
        const t = setup({ relay });
        await t.service.discover();
        t.tv.at = 0;
        await expect(t.service.start({ deviceId: chambre.id, queue: [film] })).resolves.toEqual({
            ok: true,
        });
        const plan = relayTsPlan({ durationSeconds: 7100, bitRateKbps: 4000, video: 'h264' });
        expect(plan).not.toBeNull();
        expect(relay.plans).toEqual([plan]);
        // The HLS list is for a Cast TV only (C275 b).
        expect(relay.hlsAsked).toEqual([null]);
        await until(() => t.tv.loads.length === 1, 'loaded');
        expect(t.tv.loads[0]).toEqual({
            url: 'http://192.168.1.20:5000/audio-relay/t1/film.ts',
            meta: {
                title: 'Stardust',
                subtitle: null,
                poster: null,
                episode: false,
                durationSeconds: 7100,
                transportStream: { sizeBytes: plan?.sizeBytes },
            },
        });
        t.tv.at = 1;
        await until(() => t.log.includes('seek 600'), 'the resume Seek');
        await until(() => t.last()?.positionSeconds === 600, 'at 600');
        // +30 s from the phone: a Seek, no new stream.
        await t.service.control({ type: 'seek-by', seconds: 30 });
        await until(() => t.log.includes('seek 630'), 'the jump');
        expect(t.tv.loads).toHaveLength(1);
        expect(relay.opened).toHaveLength(1);
        await t.service.stop();
    });

    it('a picture the TS does not carry (vp9), or no bit rate: the MP4 as before; a Cast TV never gets the TS', async () => {
        for (const video of ['vp9', undefined]) {
            const relay = fakeRelay({ video });
            const t = setup({ relay });
            await t.service.discover();
            await t.service.start({ deviceId: chambre.id, queue: [film] });
            await until(() => t.tv.loads.length === 1, `loaded (${video})`);
            expect(relay.plans).toEqual([null]);
            expect(t.tv.loads[0].url).toBe('http://192.168.1.20:5000/audio-relay/t1?start=600');
            expect(t.tv.loads[0].meta.transportStream).toBeUndefined();
            await t.service.stop();
        }
        // The Freebox: no Cast channel in these essays, but the relay was
        // opened for it first — without the TS.
        const relay = fakeRelay({ video: 'h264' });
        const t = setup({ relay });
        await t.service.discover();
        await t.service.start({ deviceId: freebox.id, queue: [film] });
        expect(relay.plans).toEqual([null]);
        // …and with the HLS list's length instead (C275 b).
        expect(relay.hlsAsked).toEqual([7100]);
    });
});
