import { EventEmitter } from 'node:events';
import { get } from 'node:http';
import { PassThrough } from 'node:stream';

jest.mock('electron', () => ({ ipcMain: { handle: jest.fn() } }));

import type { AudioRelayOpenPayload } from '@iptvnator/shared/interfaces';
import { openAudioRelay } from '../../events/audio-relay.events';
import {
    type AudioRelaySource,
    buildAudioRelayArgs,
    buildAudioRelayLiveArgs,
    buildAudioRelayTsArgs,
} from './audio-relay-args';
import type { AudioRelayVerdict } from './audio-relay-probe';
import {
    type AudioRelayInspection,
    AudioRelayServer,
    type RelayProcess,
    type SpawnRelayProcess,
} from './audio-relay.server';

/**
 * C367 C (3R-RELAIS-IMAGE, 3B-LECTURE-FIGEE-H264-BASELINE): Dragon Ball Z,
 * episode 1, never showed a frame in the PC's player — an H.264 Baseline
 * picture Chromium's D3D11 decoder takes and never gives back. The relay
 * restarts it with its picture converted to H.264 Main (`convertVideo`);
 * every other film, and the TV, keep the picture copied as it is.
 */

const source: AudioRelaySource = {
    url: 'http://192.168.1.20:8080/series/u/p/1.mkv',
    userAgent: 'VLC/3.0',
    referer: null,
    origin: null,
};

function after(args: string[], flag: string): string | undefined {
    const index = args.indexOf(flag);
    return index >= 0 ? args[index + 1] : undefined;
}

describe('buildAudioRelayArgs: the picture converted when asked (C367 C)', () => {
    it('converts the picture to H.264 when asked, and copies it otherwise', () => {
        expect(
            after(
                buildAudioRelayArgs({ ...source, convertVideo: true }),
                '-c:v'
            )
        ).toBe('libx264');
        expect(after(buildAudioRelayArgs(source), '-c:v')).toBe('copy');
    });

    it('starts the picture at once, in a profile Chromium decodes', () => {
        const args = buildAudioRelayArgs({ ...source, convertVideo: true }, 42);
        expect(after(args, '-preset')).toBe('ultrafast');
        expect(after(args, '-tune')).toBe('zerolatency');
        // ultrafast alone writes CAVLC: x264 then signals Constrained
        // Baseline — the very profile that froze. CABAC makes it Main.
        expect(after(args, '-x264-params')).toContain('cabac=1');
        expect(after(args, '-profile:v')).toBe('main');
        expect(after(args, '-pix_fmt')).toBe('yuv420p');
        expect(Number(after(args, '-crf'))).toBeGreaterThan(0);
        // Output options, after the source; the sound stays converted.
        expect(args.indexOf('-preset')).toBeGreaterThan(args.indexOf('-i'));
        expect(after(args, '-c:a')).toBe('aac');
        expect(after(args, '-ss')).toBe('42');
        expect(after(args, '-f')).toBe('mp4');
    });

    it('leaves a film not asked exactly as before', () => {
        const copied = buildAudioRelayArgs(source, 5, true);
        expect(
            buildAudioRelayArgs({ ...source, convertVideo: false }, 5, true)
        ).toEqual(copied);
        expect(copied).not.toContain('libx264');
        expect(copied).not.toContain('-preset');
    });

    it('never converts the TV’s MPEG-TS (the TV is not touched)', () => {
        const ts = buildAudioRelayTsArgs({ ...source, convertVideo: true }, 0);
        expect(after(ts, '-c:v')).toBe('copy');
        expect(ts).not.toContain('libx264');
    });

    it('DEFAUT-CHAINE-ENTRELACEE-MUETTE-F6: converts a channel when asked, its interlaced frames made whole; any other keeps its picture', () => {
        const channel = { ...source, convertVideo: true };
        const converted = buildAudioRelayLiveArgs(channel);
        expect(after(converted, '-c:v')).toBe('libx264');
        expect(after(converted, '-vf')).toBe('yadif=deint=interlaced');
        // An output's option, after the source.
        expect(converted.indexOf('-vf')).toBeGreaterThan(
            converted.indexOf('-i')
        );
        expect(after(converted, '-c:a')).toBe('aac');
        expect(after(converted, '-f')).toBe('mpegts');

        const copied = buildAudioRelayLiveArgs(source);
        expect(after(copied, '-c:v')).toBe('copy');
        expect(copied).not.toContain('-vf');
        // A film's is not made whole: only what a channel broadcasts is.
        expect(buildAudioRelayArgs(channel)).not.toContain('-vf');
    });
});

class FakeProcess extends EventEmitter implements RelayProcess {
    readonly stdout = new PassThrough();
    readonly stderr = new PassThrough();
    killed = false;

    constructor(readonly args: string[]) {
        super();
    }

    kill(): boolean {
        if (this.killed) return false;
        this.killed = true;
        this.stdout.end();
        this.emit('close', null);
        return true;
    }
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

/** The ffmpeg command line one request of an opened session runs. */
async function spawnedArgs(opened: AudioRelaySource): Promise<string[]> {
    const processes: FakeProcess[] = [];
    const spawnProcess: SpawnRelayProcess = (_binary, args) => {
        const child = new FakeProcess(args);
        processes.push(child);
        return child;
    };
    const server = new AudioRelayServer({
        binary: () => '/bin/ffmpeg',
        spawnProcess,
    });
    try {
        const session = await server.open(opened, 1);
        if (!session) throw new Error('the relay did not open');
        const ended = new Promise<void>((resolve) => {
            // No pooled socket left open after the test.
            get(`${session.url}?start=12`, { agent: false }, (response) => {
                response.resume();
                response.once('end', () => resolve());
            }).once('error', () => resolve());
        });
        while (processes.length === 0) await tick();
        processes[0].kill();
        await ended;
        return processes[0].args;
    } finally {
        server.shutdown();
    }
}

describe('AudioRelayServer: a session opened to convert the picture', () => {
    it('runs ffmpeg converting it, at the asked second', async () => {
        const args = await spawnedArgs({ ...source, convertVideo: true });
        expect(after(args, '-c:v')).toBe('libx264');
        expect(after(args, '-ss')).toBe('12');
    });

    it('copies the picture of any other session, as before', async () => {
        const args = await spawnedArgs(source);
        expect(after(args, '-c:v')).toBe('copy');
    });
});

function fakeRelay(
    verdict: AudioRelayVerdict = 'relay',
    video: string | null = 'h264'
) {
    const inspection: AudioRelayInspection = {
        verdict,
        durationSeconds: null,
        video,
    };
    const relay = {
        inspectDetails: jest.fn().mockResolvedValue(inspection),
        open: jest.fn().mockResolvedValue({
            token: 'tok',
            url: 'http://127.0.0.1:5000/audio-relay/tok',
        }),
        forget: jest.fn(),
        remember: jest.fn(),
    };
    return {
        relay,
        server: relay as unknown as AudioRelayServer,
        openedSource: (): AudioRelaySource => relay.open.mock.calls[0][0],
    };
}

const FILM = source.url;

describe('openAudioRelay: `convertVideo`, a boolean only', () => {
    it('hands `convertVideo: true` to the relay', async () => {
        const { server, openedSource } = fakeRelay();
        await expect(
            openAudioRelay({ url: FILM, convertVideo: true }, 1, server)
        ).resolves.toMatchObject({ ok: true, token: 'tok' });
        expect(openedSource()).toEqual(
            expect.objectContaining({ url: FILM, convertVideo: true })
        );
    });

    it.each([['yes'], [1], ['true'], [null], [{}], [false]])(
        'ignores `convertVideo: %p` (the picture stays copied)',
        async (value) => {
            const { server, openedSource } = fakeRelay();
            const payload = {
                url: FILM,
                convertVideo: value,
            } as unknown as AudioRelayOpenPayload;
            await openAudioRelay(payload, 1, server);
            expect(openedSource()).not.toHaveProperty('convertVideo');
        }
    );

    it('converted, a picture the MP4 could not carry is no refusal', async () => {
        const converted = fakeRelay('unsupported-video', 'mpeg2video');
        await expect(
            openAudioRelay(
                { url: FILM, convertVideo: true },
                1,
                converted.server
            )
        ).resolves.toMatchObject({ ok: true });
        const copied = fakeRelay('unsupported-video', 'mpeg2video');
        await expect(
            openAudioRelay({ url: FILM }, 1, copied.server)
        ).resolves.toEqual({ ok: false, reason: 'unsupported-video' });
        expect(copied.relay.open).not.toHaveBeenCalled();
    });

    it('converted, a picture alone is something to give; nothing at all is not', async () => {
        const picture = fakeRelay('no-audio', 'h264');
        await expect(
            openAudioRelay({ url: FILM, convertVideo: true }, 1, picture.server)
        ).resolves.toMatchObject({ ok: true });
        const nothing = fakeRelay('no-audio', null);
        await expect(
            openAudioRelay({ url: FILM, convertVideo: true }, 1, nothing.server)
        ).resolves.toEqual({ ok: false, reason: 'no-audio' });
        const silent = fakeRelay('no-audio', 'h264');
        await expect(
            openAudioRelay({ url: FILM }, 1, silent.server)
        ).resolves.toEqual({ ok: false, reason: 'no-audio' });
    });
});
