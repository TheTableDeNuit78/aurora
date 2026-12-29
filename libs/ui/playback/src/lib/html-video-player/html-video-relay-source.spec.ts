import { Injector, runInInjectionContext } from '@angular/core';
import {
    InlinePlaybackPlayer,
    PlaybackDiagnosticCode,
} from '@iptvnator/playback/util';
import { StreamProbeService } from '@iptvnator/services';
import type { Channel } from '@iptvnator/shared/interfaces';
import {
    filmForRelay,
    relaySourceReach,
    type RelaySourceProbes,
} from './html-video-relay-source';

/**
 * 3R-SAUT-BLOQUE-RELAIS-F4: what the HTML5 player gives its audio relay —
 * the film it watches, and, its relay failed, the question « does the
 * film's server let any connection in? » and the message when it does not.
 */

const FILM = 'http://panel.example:8080/movie/user/pass/42.mkv';
const ROOT = 'http://panel.example:8080/';

function probes(
    unreachable: boolean,
    available = true
): RelaySourceProbes & { probeOnDemand: jest.Mock } {
    return {
        onDemandAvailable: available,
        probeOnDemand: jest.fn().mockResolvedValue({ status: 'unknown' }),
        isUnreachable: (url: string) => unreachable && url === FILM,
    };
}

describe('filmForRelay', () => {
    it('gives the relay the film, its headers and what the player knows', () => {
        const channel = {
            url: FILM,
            http: { 'user-agent': 'VLC/3.0', referrer: 'r', origin: 'o' },
        } as unknown as Channel;

        expect(
            filmForRelay(FILM, 'video/x-matroska', channel, {
                audioCodec: () => 'eac3',
                videoNalLengthSize: () => 3,
                knownDurationSeconds: () => 5400,
            })
        ).toEqual({
            url: FILM,
            mimeType: 'video/x-matroska',
            userAgent: 'VLC/3.0',
            referer: 'r',
            origin: 'o',
            audioCodec: 'eac3',
            videoNalLengthSize: 3,
            knownDurationSeconds: 5400,
        });
    });
});

describe('relaySourceReach', () => {
    it('asks the server’s root by HEAD — never the film’s address, which holds the account', async () => {
        const asked = probes(true);
        const reach = relaySourceReach(asked, jest.fn());

        await expect(reach.sourceUnreachable?.(FILM)).resolves.toBe(true);
        expect(asked.probeOnDemand).toHaveBeenCalledTimes(1);
        expect(asked.probeOnDemand).toHaveBeenCalledWith(ROOT, 'HEAD');
    });

    it('a server that answered is not unreachable', async () => {
        const reach = relaySourceReach(probes(false), jest.fn());

        await expect(reach.sourceUnreachable?.(FILM)).resolves.toBe(false);
    });

    it.each([
        ['nobody can ask (a browser)', probes(true, false), FILM],
        ['the address is not one', probes(true), 'not a url'],
    ])('answers « no » without asking when %s', async (_case, asked, url) => {
        const reach = relaySourceReach(asked, jest.fn());

        await expect(reach.sourceUnreachable?.(url)).resolves.toBe(false);
        expect(asked.probeOnDemand).not.toHaveBeenCalled();
    });

    // onCut (3R-RELAIS-COUPE-RELANCE-SANS-COMPTE-F1): what the element says
    // of a film cut without a relay — a network error, no server's answer —,
    // which `WebPlayerCutRestart` brings back.
    it.each([
        ['onSourceUnreachable', 4],
        ['onCut', 2],
    ] as const)(
        '%s says it as a failure of the film it read: NetworkError, its source read before',
        (told, nativeErrorCode) => {
            const emit = jest.fn();
            relaySourceReach(probes(true), emit)[told]?.(FILM);

            expect(emit).toHaveBeenCalledTimes(1);
            expect(emit.mock.calls[0][0]).toEqual(
                expect.objectContaining({
                    code: PlaybackDiagnosticCode.NetworkError,
                    nativeErrorCode,
                    sourceUrl: FILM,
                    sourceReadBefore: true,
                    player: InlinePlaybackPlayer.Html5,
                })
            );
            expect(emit.mock.calls[0][0].httpStatus).toBeUndefined();
        }
    );

    describe('with the app’s StreamProbeService, on the PC', () => {
        const host = window as unknown as { electron?: unknown };
        afterEach(() => delete host.electron);

        const service = () =>
            runInInjectionContext(
                Injector.create({ providers: [] }),
                () => new StreamProbeService()
            );

        it('a server that lets no connection in: « unreachable », as the panel reads it', async () => {
            const probeStreamUrl = jest.fn().mockResolvedValue({
                status: 0,
                latencyMs: 3,
                unreachable: true,
            });
            host.electron = { probeStreamUrl };
            const app = service();

            const reach = relaySourceReach(app, jest.fn());

            await expect(reach.sourceUnreachable?.(FILM)).resolves.toBe(true);
            expect(probeStreamUrl).toHaveBeenCalledTimes(1);
            expect(probeStreamUrl.mock.calls[0][0]).toBe(ROOT);
            expect(probeStreamUrl.mock.calls[0][1]).toBe('HEAD');
            // What the diagnostic panel asks (PROVIDER_UNREACHABLE).
            expect(app.isUnreachable(FILM)).toBe(true);
        });

        it('a root refusing HEAD is asked by GET — still the root, never the film', async () => {
            const probeStreamUrl = jest
                .fn()
                .mockResolvedValueOnce({ status: 405, latencyMs: 3 })
                .mockResolvedValueOnce({ status: 200, latencyMs: 3 });
            host.electron = { probeStreamUrl };

            const reach = relaySourceReach(service(), jest.fn());

            await expect(reach.sourceUnreachable?.(FILM)).resolves.toBe(false);
            expect(probeStreamUrl.mock.calls.map(([url]) => url)).toEqual([
                ROOT,
                ROOT,
            ]);
        });
    });
});
