import { EventEmitter } from 'node:events';
import { get } from 'node:http';
import { PassThrough } from 'node:stream';

jest.mock('electron', () => ({ ipcMain: { handle: jest.fn() } }));

import type { AudioRelayOpenPayload } from '@iptvnator/shared/interfaces';
import { openAudioRelay } from '../../events/audio-relay.events';
import {
    type AudioRelaySource,
    buildAudioRelayArgs,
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
 * 3R-DBZ-NAL-3-OCTETS: Dragon Ball Z, episodes 1 and 8, carry H.264 whose
 * NAL units are prefixed with 3-byte lengths, which Chromium never decodes.
 * Read by the <video> of Aurora's exe on 7 Dec 2026 at 19:18: copied, no
 * frame in 8 s; re-wrapped (`-bsf:v h264_mp4toannexb`, the MP4 muxer
 * writing 4-byte lengths), the first frame at 102 ms. The relay copies such
 * a picture re-wrapped (`rewrapVideo`): the source's picture, without x264.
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

describe('buildAudioRelayArgs: the picture re-wrapped when asked', () => {
    it('copies the picture through h264_mp4toannexb, after the source', () => {
        const args = buildAudioRelayArgs({ ...source, rewrapVideo: true }, 42);
        expect(after(args, '-c:v')).toBe('copy');
        expect(after(args, '-bsf:v')).toBe('h264_mp4toannexb');
        expect(args.indexOf('-bsf:v')).toBeGreaterThan(args.indexOf('-i'));
        expect(args).not.toContain('libx264');
        // The rest as for any relayed film: AAC, from 42 s, fragmented MP4.
        expect(after(args, '-c:a')).toBe('aac');
        expect(after(args, '-ss')).toBe('42');
        expect(after(args, '-f')).toBe('mp4');
        expect(after(args, '-movflags')).toBe(
            'frag_keyframe+delay_moov+default_base_moof'
        );
    });

    it('converts when both are asked: the converted picture needs no re-wrap', () => {
        const args = buildAudioRelayArgs({
            ...source,
            convertVideo: true,
            rewrapVideo: true,
        });
        expect(after(args, '-c:v')).toBe('libx264');
        expect(args).not.toContain('-bsf:v');
    });

    it('leaves a film not asked exactly as before', () => {
        const copied = buildAudioRelayArgs(source, 5, true);
        expect(
            buildAudioRelayArgs({ ...source, rewrapVideo: false }, 5, true)
        ).toEqual(copied);
        expect(copied).not.toContain('-bsf:v');
    });

    it('never touches the TV’s MPEG-TS', () => {
        const ts = buildAudioRelayTsArgs({ ...source, rewrapVideo: true }, 0);
        expect(ts).not.toContain('-bsf:v');
        expect(after(ts, '-c:v')).toBe('copy');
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

/** The ffmpeg command line of a jump in an opened session (`?start=`). */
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

describe('AudioRelayServer: a session opened to re-wrap the picture', () => {
    it('re-wraps it at every start, a jump to 12 s included', async () => {
        const args = await spawnedArgs({ ...source, rewrapVideo: true });
        expect(after(args, '-bsf:v')).toBe('h264_mp4toannexb');
        expect(after(args, '-ss')).toBe('12');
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

describe('openAudioRelay: `rewrapVideo`, for an H.264 picture only', () => {
    it('hands `rewrapVideo: true` to the relay when the listing reads H.264', async () => {
        const { server, openedSource } = fakeRelay('relay', 'h264');
        await expect(
            openAudioRelay({ url: FILM, rewrapVideo: true }, 1, server)
        ).resolves.toMatchObject({ ok: true, token: 'tok' });
        expect(openedSource()).toEqual(
            expect.objectContaining({ url: FILM, rewrapVideo: true })
        );
    });

    it('trusts the provider when the listing could not read the tracks', async () => {
        const { server, openedSource } = fakeRelay('unknown', null);
        await openAudioRelay({ url: FILM, rewrapVideo: true }, 1, server);
        expect(openedSource()).toEqual(
            expect.objectContaining({ rewrapVideo: true })
        );
    });

    it('copies as it is a picture the listing reads as another codec', async () => {
        const { server, openedSource } = fakeRelay('relay', 'hevc');
        await openAudioRelay({ url: FILM, rewrapVideo: true }, 1, server);
        expect(openedSource()).not.toHaveProperty('rewrapVideo');
    });

    it('converts, never re-wraps, when both are asked', async () => {
        const { server, openedSource } = fakeRelay('relay', 'h264');
        await openAudioRelay(
            { url: FILM, convertVideo: true, rewrapVideo: true },
            1,
            server
        );
        expect(openedSource()).toEqual(
            expect.objectContaining({ convertVideo: true })
        );
        expect(openedSource()).not.toHaveProperty('rewrapVideo');
    });

    it.each([['yes'], [1], ['true'], [null], [{}], [false]])(
        'ignores `rewrapVideo: %p` (the picture stays copied)',
        async (value) => {
            const { server, openedSource } = fakeRelay();
            const payload = {
                url: FILM,
                rewrapVideo: value,
            } as unknown as AudioRelayOpenPayload;
            await openAudioRelay(payload, 1, server);
            expect(openedSource()).not.toHaveProperty('rewrapVideo');
        }
    );

    it('re-wrapped, a picture alone is something to give; nothing at all is not', async () => {
        const picture = fakeRelay('no-audio', 'h264');
        await expect(
            openAudioRelay({ url: FILM, rewrapVideo: true }, 1, picture.server)
        ).resolves.toMatchObject({ ok: true });
        const nothing = fakeRelay('no-audio', null);
        await expect(
            openAudioRelay({ url: FILM, rewrapVideo: true }, 1, nothing.server)
        ).resolves.toEqual({ ok: false, reason: 'no-audio' });
        const silent = fakeRelay('no-audio', 'h264');
        await expect(
            openAudioRelay({ url: FILM }, 1, silent.server)
        ).resolves.toEqual({ ok: false, reason: 'no-audio' });
    });

    it('a picture the MP4 cannot carry stays refused: re-wrapping is H.264 only', async () => {
        const { relay, server } = fakeRelay('unsupported-video', 'mpeg2video');
        await expect(
            openAudioRelay({ url: FILM, rewrapVideo: true }, 1, server)
        ).resolves.toEqual({ ok: false, reason: 'unsupported-video' });
        expect(relay.open).not.toHaveBeenCalled();
    });
});
