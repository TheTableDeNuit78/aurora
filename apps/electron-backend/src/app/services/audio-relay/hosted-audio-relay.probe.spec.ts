import { EventEmitter } from 'node:events';
import type { AudioRelayServer } from './audio-relay.server';
import {
    HostedAudioRelay,
    type HostedAudioRelayDeps,
    parseHostedAudioRelayRequest,
} from './hosted-audio-relay';

const FILM = 'http://provider.example/movie/u/p/7.mkv';
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function setUp(probe?: HostedAudioRelayDeps['probe']) {
    const relay = {
        close: jest.fn(),
        closeOwner: jest.fn(),
        readSubtitles: jest.fn().mockReturnValue(null),
    } as unknown as AudioRelayServer;
    const open = jest.fn();
    const list = jest.fn();
    return {
        open,
        list,
        hosted: new HostedAudioRelay({
            relay,
            open,
            list,
            ...(probe ? { probe } : {}),
        }),
    };
}

describe("HostedAudioRelay's probe (C510 B: the phone asks the PC's probe)", () => {
    it("asks the PC page's own probe with the phone's stream, and gives the four facts only", async () => {
        const probe = jest.fn(async () => ({
            status: 206,
            url: 'http://cdn.example/redirected/u/p/7.mkv',
            latencyMs: 412,
            emptyBody: false,
            error: 'never told',
        }));
        const { hosted, open, list } = setUp(probe);

        const answer = await hosted.answer({
            id: 3,
            kind: 'probe',
            probe: {
                url: FILM,
                method: 'GET',
                userAgent: 'VLC/3.0',
                detectEmptyBody: true,
                waitMs: 25_000,
            },
        });

        expect(probe).toHaveBeenCalledWith({
            url: FILM,
            method: 'GET',
            userAgent: 'VLC/3.0',
            referer: null,
            origin: null,
            detectEmptyBody: true,
            waitMs: 25_000,
        });
        expect(answer).toEqual({
            id: 3,
            kind: 'probe',
            response: { status: 206, latencyMs: 412, emptyBody: false },
        });
        // Nothing of the sound relay moves for a probe.
        expect(open).not.toHaveBeenCalled();
        expect(list).not.toHaveBeenCalled();
    });

    it('says « no connection » with a status 0 only', async () => {
        const unreachable = setUp(async () => ({
            status: 0,
            unreachable: true as const,
        }));
        await expect(
            unreachable.hosted.answer({
                id: 1,
                kind: 'probe',
                probe: { url: FILM, method: 'HEAD' },
            })
        ).resolves.toEqual({
            id: 1,
            kind: 'probe',
            response: { status: 0, unreachable: true },
        });

        const answered = setUp(async () => ({
            status: 403,
            unreachable: true as const,
        }));
        await expect(
            answered.hosted.answer({
                id: 2,
                kind: 'probe',
                probe: { url: FILM, method: 'HEAD' },
            })
        ).resolves.toEqual({ id: 2, kind: 'probe', response: { status: 403 } });
    });

    it('answers null when the probe fails, or when this PC has none', async () => {
        const failing = setUp(async () => {
            throw new Error('IPC gone');
        });
        await expect(
            failing.hosted.answer({
                id: 4,
                kind: 'probe',
                probe: { url: FILM, method: 'GET' },
            })
        ).resolves.toEqual({ id: 4, kind: 'probe', response: null });

        const without = setUp();
        await expect(
            without.hosted.answer({
                id: 5,
                kind: 'probe',
                probe: { url: FILM, method: 'GET' },
            })
        ).resolves.toEqual({ id: 5, kind: 'probe', response: null });
    });

    it('sends the answer back on the server channel, with its id', async () => {
        const { hosted } = setUp(async () => ({ status: 200, latencyMs: 90 }));
        const worker = Object.assign(new EventEmitter(), {
            postMessage: jest.fn(),
        });
        hosted.attach(worker);

        worker.emit('message', {
            audioRelayRequest: {
                id: 9,
                kind: 'probe',
                probe: { url: FILM, method: 'HEAD' },
            },
        });
        await flush();

        expect(worker.postMessage).toHaveBeenCalledWith({
            audioRelayAnswer: {
                id: 9,
                kind: 'probe',
                response: { status: 200, latencyMs: 90 },
            },
        });
    });

    it.each([
        ['no probe', { id: 1, kind: 'probe' }],
        ['no address', { id: 1, kind: 'probe', probe: { method: 'GET' } }],
        [
            'another method',
            { id: 1, kind: 'probe', probe: { url: FILM, method: 'PUT' } },
        ],
        ['no id', { kind: 'probe', probe: { url: FILM, method: 'GET' } }],
    ])('refuses a probe with %s', (_name, value) => {
        expect(parseHostedAudioRelayRequest(value)).toBeNull();
    });

    it('keeps « detectEmptyBody » for true only, a wait that is a number, and text headers', () => {
        expect(
            parseHostedAudioRelayRequest({
                id: 6,
                kind: 'probe',
                probe: {
                    url: FILM,
                    method: 'GET',
                    detectEmptyBody: 'true',
                    waitMs: Number.NaN,
                    referer: 42,
                    origin: 'http://panel.example',
                    probeId: 'never-the-phone-s',
                },
            })
        ).toEqual({
            id: 6,
            kind: 'probe',
            probe: {
                url: FILM,
                method: 'GET',
                userAgent: null,
                referer: null,
                origin: 'http://panel.example',
            },
        });
    });
});
