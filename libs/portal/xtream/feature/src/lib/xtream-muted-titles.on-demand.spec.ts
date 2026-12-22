import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { StreamProbeService } from '@iptvnator/services';
import type { VodSourceProbeResult } from '@iptvnator/shared/interfaces';
import { XtreamMutedTitlesService } from './xtream-muted-titles';

type MutedList = { playlistId: string; ids: ReadonlySet<number> } | null;
type Kind = 'vod' | 'series' | 'live';

/**
 * C510 B (Hugo, 11 Dec 2026 at 15:51: « 510. On fait ton avis »): the phone
 * has no probe of its own (`isAvailable` false); its PC asks for it, on
 * demand (`onDemandAvailable`, `probeOnDemand`) — for a playback that just
 * failed only (C425 B, `onDemand`). Its pages' own checks stay the PC's.
 */
function setup(probing: { isAvailable: boolean; onDemandAvailable: boolean }) {
    const lists = {
        vod: signal<MutedList>(null),
        series: signal<MutedList>(null),
        live: signal<MutedList>(null),
    };
    const store = {
        mutedVod: lists.vod,
        mutedSeries: lists.series,
        mutedLive: lists.live,
        hideMutedVod: signal(false),
        hideMutedSeries: signal(false),
        hideMutedLive: signal(false),
        currentPlaylist: signal<{ id: string } | null>({ id: 'a' }),
        selectedContentType: signal<Kind>('series'),
        setMutedVod: jest.fn((playlistId: string, ids: ReadonlySet<number>) =>
            lists.vod.set({ playlistId, ids })
        ),
        setHideMutedVod: jest.fn(),
        setMutedTitles: jest.fn(
            (kind: Kind, playlistId: string, ids: ReadonlySet<number>) =>
                lists[kind].set({ playlistId, ids })
        ),
        setHideMutedTitles: jest.fn(),
    };
    const answers: VodSourceProbeResult[] = [];
    const heard = async (): Promise<VodSourceProbeResult> =>
        answers.shift() ?? { status: 'unknown' };
    const probes = {
        ...probing,
        probe: jest.fn(heard),
        probeOnDemand: jest.fn(heard),
    };
    TestBed.configureTestingModule({
        providers: [
            { provide: XtreamStore, useValue: store },
            { provide: StreamProbeService, useValue: probes },
        ],
    });
    return {
        service: TestBed.inject(XtreamMutedTitlesService),
        probes,
        answer: (...results: VodSourceProbeResult[]) =>
            answers.push(...results),
    };
}

/** The provider sends nothing for it: the ⚠'s own verdict. */
const EMPTY: VodSourceProbeResult = {
    status: 'ok',
    httpStatus: 200,
    emptyBody: true,
};
const EPISODE = 'http://x/series/u/p/90.mkv';
const PHONE = { isAvailable: false, onDemandAvailable: true };

describe('A failed playback asked on the phone, through its PC (C510 B)', () => {
    afterEach(() => {
        TestBed.resetTestingModule();
        localStorage.clear();
    });

    it('asks its PC the ⚠’s probe (4 KB, the account’s headers), never a probe of its own — and marks the silent series', async () => {
        const { service, probes, answer } = setup(PHONE);
        answer(EMPTY);

        await expect(
            service.probeTitle(
                'series',
                'a',
                9,
                EPISODE,
                { userAgent: 'UA' },
                { fresh: true, onDemand: true }
            )
        ).resolves.toBe(true);

        expect(probes.probeOnDemand).toHaveBeenCalledTimes(1);
        expect(probes.probeOnDemand).toHaveBeenCalledWith(
            EPISODE,
            'GET',
            { userAgent: 'UA' },
            { detectEmptyBody: true }
        );
        expect(probes.probe).not.toHaveBeenCalled();
        expect(service.isMuted('series', 9)).toBe(true);
    });

    it('asks nothing without `onDemand`: a page’s own checks stay the PC’s', async () => {
        const { service, probes, answer } = setup(PHONE);
        answer(EMPTY);

        await expect(
            service.probeTitle('series', 'a', 9, EPISODE, {}, { fresh: true })
        ).resolves.toBeNull();

        expect(probes.probe).not.toHaveBeenCalled();
        expect(probes.probeOnDemand).not.toHaveBeenCalled();
        expect(service.isMuted('series', 9)).toBe(false);
    });

    it('asks nothing on a phone without its PC, even on demand', async () => {
        const { service, probes, answer } = setup({
            isAvailable: false,
            onDemandAvailable: false,
        });
        answer(EMPTY);

        await expect(
            service.probeTitle(
                'series',
                'a',
                9,
                EPISODE,
                {},
                { fresh: true, onDemand: true }
            )
        ).resolves.toBeNull();

        expect(probes.probe).not.toHaveBeenCalled();
        expect(probes.probeOnDemand).not.toHaveBeenCalled();
    });

    it('on the PC, a page’s check without `onDemand` asks its own probe, as before', async () => {
        const { service, probes, answer } = setup({
            isAvailable: true,
            onDemandAvailable: true,
        });
        answer(EMPTY);

        await expect(
            service.probeTitle('series', 'a', 9, EPISODE, {}, { fresh: true })
        ).resolves.toBe(true);

        expect(probes.probe).toHaveBeenCalledTimes(1);
        expect(probes.probeOnDemand).not.toHaveBeenCalled();
    });
});
