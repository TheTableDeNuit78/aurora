import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { StreamProbeService } from '@iptvnator/services';
import type { VodSourceProbeResult } from '@iptvnator/shared/interfaces';
import {
    HIDE_MUTED_STORAGE_KEY,
    MAX_MUTED_TITLES,
    MUTED_TITLES_STORAGE_PREFIX,
    MUTED_VERDICT_KEPT_MS,
    XtreamMutedTitlesService,
    mutedVerdict,
} from './xtream-muted-titles';

type MutedList = { playlistId: string; ids: ReadonlySet<number> } | null;
type Kind = 'vod' | 'series' | 'live';

function setup(available = true) {
    const lists = {
        vod: signal<MutedList>(null),
        series: signal<MutedList>(null),
        live: signal<MutedList>(null),
    };
    const hides = {
        vod: signal(false),
        series: signal(false),
        live: signal(false),
    };
    const currentPlaylist = signal<{ id: string } | null>({ id: 'a' });
    const selectedContentType = signal<Kind>('vod');
    const store = {
        mutedVod: lists.vod,
        mutedSeries: lists.series,
        mutedLive: lists.live,
        hideMutedVod: hides.vod,
        hideMutedSeries: hides.series,
        hideMutedLive: hides.live,
        currentPlaylist,
        selectedContentType,
        setMutedVod: jest.fn((playlistId: string, ids: ReadonlySet<number>) =>
            lists.vod.set({ playlistId, ids })
        ),
        setHideMutedVod: jest.fn((value: boolean) => hides.vod.set(value)),
        setMutedTitles: jest.fn(
            (kind: Kind, playlistId: string, ids: ReadonlySet<number>) =>
                lists[kind].set({ playlistId, ids })
        ),
        setHideMutedTitles: jest.fn((kind: Kind, value: boolean) =>
            hides[kind].set(value)
        ),
    };
    const answers: VodSourceProbeResult[] = [];
    const probes = {
        isAvailable: available,
        probe: jest.fn(async () => answers.shift() ?? { status: 'unknown' }),
    };
    TestBed.configureTestingModule({
        providers: [
            { provide: XtreamStore, useValue: store },
            { provide: StreamProbeService, useValue: probes },
        ],
    });
    const service = TestBed.inject(XtreamMutedTitlesService);
    const answer = (...results: VodSourceProbeResult[]) =>
        answers.push(...results);
    return {
        service,
        store,
        probes,
        answer,
        currentPlaylist,
        selectedContentType,
    };
}

const EMPTY: VodSourceProbeResult = {
    status: 'ok',
    httpStatus: 200,
    emptyBody: true,
};
const PLAYS: VodSourceProbeResult = {
    status: 'ok',
    httpStatus: 206,
    emptyBody: false,
};
const saved = (playlistId: string, kind: Kind = 'vod') =>
    JSON.parse(
        localStorage.getItem(
            `${MUTED_TITLES_STORAGE_PREFIX}${playlistId}-${kind}`
        ) ?? 'null'
    );

describe('« Masquer ceux qui ne répondent pas » (C72 A)', () => {
    afterEach(() => {
        localStorage.clear();
        jest.restoreAllMocks();
    });

    it('calls muted an empty 2xx, a 404 or a 410 — and nothing else', () => {
        expect(mutedVerdict(EMPTY)).toBe(true);
        expect(mutedVerdict({ status: 'fail', httpStatus: 404 })).toBe(true);
        expect(mutedVerdict({ status: 'fail', httpStatus: 410 })).toBe(true);
        expect(mutedVerdict(PLAYS)).toBe(false);
        expect(mutedVerdict({ status: 'fail', httpStatus: 403 })).toBeNull();
        expect(mutedVerdict({ status: 'fail', httpStatus: 503 })).toBeNull();
        expect(mutedVerdict({ status: 'unknown' })).toBeNull();
        expect(mutedVerdict({ status: 'ok', httpStatus: 200 })).toBeNull();
    });

    it('asks 4 KB with the playlist headers, then keeps a muted film for the account', async () => {
        const { service, probes, answer } = setup();
        answer(EMPTY);

        await service.probeOpenedFilm('a', 7, 'http://x/movie/7.mkv', {
            userAgent: 'UA',
        });

        expect(probes.probe).toHaveBeenCalledWith(
            'http://x/movie/7.mkv',
            'GET',
            { userAgent: 'UA' },
            { detectEmptyBody: true }
        );
        expect(saved('a')).toEqual([7]);
        expect(service.count()).toBe(1);
        expect([...service.ids()]).toEqual(['7']);
    });

    it('takes a film that answers again out of the list', async () => {
        localStorage.setItem(`${MUTED_TITLES_STORAGE_PREFIX}a-vod`, '[7,8]');
        const { service, answer } = setup();
        answer(PLAYS);

        await service.probeOpenedFilm('a', 7, 'http://x/7', {});

        expect(saved('a')).toEqual([8]);
        expect([...service.ids()]).toEqual(['8']);
    });

    it('keeps a verdict 10 minutes, and asks again after no verdict', async () => {
        const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
        const { service, probes, answer } = setup();
        answer(EMPTY, { status: 'fail', httpStatus: 403 }, PLAYS);

        await service.probeOpenedFilm('a', 7, 'http://x/7', {});
        await service.probeOpenedFilm('a', 7, 'http://x/7', {});
        expect(probes.probe).toHaveBeenCalledTimes(1);

        now.mockReturnValue(1_000_000 + MUTED_VERDICT_KEPT_MS);
        await service.probeOpenedFilm('a', 7, 'http://x/7', {});
        expect(probes.probe).toHaveBeenCalledTimes(2);
        // The 403 said nothing: the film stays, and is asked again.
        expect(saved('a')).toEqual([7]);
        await service.probeOpenedFilm('a', 7, 'http://x/7', {});
        expect(probes.probe).toHaveBeenCalledTimes(3);
        expect(saved('a')).toEqual([]);
    });

    it('never puts one account’s verdict into another account shown', async () => {
        const { service, store, answer, currentPlaylist } = setup();
        answer(EMPTY);
        currentPlaylist.set({ id: 'b' });

        await service.probeOpenedFilm('a', 7, 'http://x/7', {});

        expect(saved('a')).toEqual([7]);
        expect(store.setMutedVod).not.toHaveBeenCalled();
        expect(service.count()).toBe(0);
    });

    it('reads the list and the switch back, and keeps the switch', () => {
        localStorage.setItem(
            `${MUTED_TITLES_STORAGE_PREFIX}a-vod`,
            '[3,"x",-1]'
        );
        localStorage.setItem(HIDE_MUTED_STORAGE_KEY, '1');
        const { service, store } = setup();

        service.restore('a');
        expect(service.enabled()).toBe(true);
        expect([...service.ids()]).toEqual(['3']);
        // The same list again leaves the store alone (no list recomputed).
        service.restore('a');
        expect(store.setMutedVod).toHaveBeenCalledTimes(1);

        service.setEnabled(false);
        expect(localStorage.getItem(HIDE_MUTED_STORAGE_KEY)).toBe('0');
        expect(service.enabled()).toBe(false);
    });

    it('keeps a series under its own id, in the Series list only (C103 A)', async () => {
        const { service, answer, selectedContentType } = setup();
        answer(EMPTY);

        await expect(
            service.probeTitle('series', 'a', 77, 'http://x/series/9.mkv', {})
        ).resolves.toBe(true);

        expect(saved('a', 'series')).toEqual([77]);
        expect(saved('a')).toBeNull();
        expect(service.count()).toBe(0);
        selectedContentType.set('series');
        expect(service.supported()).toBe(true);
        expect(service.count()).toBe(1);
        expect([...service.ids()]).toEqual(['77']);
        selectedContentType.set('live');
        expect(service.supported()).toBe(true);
        expect(service.count()).toBe(0);
    });

    it('gives each screen its own switch, under its own key (C103 A)', () => {
        localStorage.setItem('aurora-catalog-hide-muted-live', '1');
        localStorage.setItem(`${MUTED_TITLES_STORAGE_PREFIX}a-live`, '[5]');
        const { service, store, selectedContentType } = setup();

        service.restore('a');
        expect(store.hideMutedLive()).toBe(true);
        expect(store.hideMutedVod()).toBe(false);
        expect(store.hideMutedSeries()).toBe(false);
        expect(service.enabled()).toBe(false);
        // Nothing to hold on Films and Series: their lists stay untouched.
        expect(store.setMutedVod).not.toHaveBeenCalled();
        expect(store.setMutedTitles).toHaveBeenCalledTimes(1);

        selectedContentType.set('live');
        expect(service.enabled()).toBe(true);
        expect(service.isMuted('live', 5)).toBe(true);
        expect([...service.idsOf('live')]).toEqual([5]);
        service.setEnabled(false);
        expect(localStorage.getItem('aurora-catalog-hide-muted-live')).toBe(
            '0'
        );
        expect(localStorage.getItem(HIDE_MUTED_STORAGE_KEY)).toBeNull();
        expect(store.hideMutedLive()).toBe(false);
    });

    it('reads and writes a named screen’s switch, whatever the store shows (Direct, C103 A)', () => {
        const { service, store } = setup();

        // The store still on Films, as before Direct's first channel list.
        expect(service.hiddenOn('live')).toBe(false);
        service.setEnabled(true, 'live');
        expect(store.hideMutedLive()).toBe(true);
        expect(service.hiddenOn('live')).toBe(true);
        expect(localStorage.getItem('aurora-catalog-hide-muted-live')).toBe(
            '1'
        );
        // Films' own switch is untouched.
        expect(store.hideMutedVod()).toBe(false);
        expect(service.enabled()).toBe(false);
        expect(localStorage.getItem(HIDE_MUTED_STORAGE_KEY)).toBeNull();
    });

    it('asks again at once after a failed playback, and lets a channel that plays leave (C103 A)', async () => {
        jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
        const { service, probes, answer } = setup();
        answer(EMPTY, EMPTY);

        await service.probeTitle('live', 'a', 5, 'http://x/live/5.ts', {});
        await expect(
            service.probeTitle('live', 'a', 5, 'http://x/live/5.ts', {})
        ).resolves.toBeNull();
        expect(probes.probe).toHaveBeenCalledTimes(1);
        await service.probeTitle(
            'live',
            'a',
            5,
            'http://x/live/5.ts',
            {},
            {
                fresh: true,
            }
        );
        expect(probes.probe).toHaveBeenCalledTimes(2);
        expect(service.isMuted('live', 5)).toBe(true);
        // C361 a: a channel's asks wait 25 s (a film's keep 10 s, above).
        expect(probes.probe).toHaveBeenLastCalledWith(
            'http://x/live/5.ts',
            'GET',
            {},
            { detectEmptyBody: true, waitMs: 25_000 }
        );

        // Its picture came: out of the list, without a probe.
        service.recordVerdict('live', 'a', 5, false);
        expect(saved('a', 'live')).toEqual([]);
        expect(service.isMuted('live', 5)).toBe(false);
        expect(probes.probe).toHaveBeenCalledTimes(2);
    });

    it('drops the verdict of a background ask once a playback started meanwhile, and asks again next time (R4)', async () => {
        jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
        const { service, probes, answer } = setup();
        answer(EMPTY, EMPTY);
        let idle = false;

        await expect(
            service.probeTitle(
                'live',
                'a',
                5,
                'http://x/live/5.ts',
                {},
                { fresh: true, keepIf: () => idle }
            )
        ).resolves.toBeNull();
        // Nothing written at all.
        expect(saved('a', 'live')).toBeNull();
        expect(service.isMuted('live', 5)).toBe(false);

        // No verdict kept: the next ask goes out, and its verdict stays.
        idle = true;
        await service.probeTitle(
            'live',
            'a',
            5,
            'http://x/live/5.ts',
            {},
            { keepIf: () => idle }
        );
        expect(probes.probe).toHaveBeenCalledTimes(2);
        expect(saved('a', 'live')).toEqual([5]);
        expect(service.isMuted('live', 5)).toBe(true);
    });

    it('keeps a channel the provider refused with a 407 once the account says the refusal is its own (S2-1)', async () => {
        const { service, answer } = setup();
        const refused: VodSourceProbeResult = {
            status: 'fail',
            httpStatus: 407,
        };
        answer(refused, refused, refused, { status: 'fail', httpStatus: 403 });
        const confirm = jest.fn(async () => true);

        // Films and Series ask nothing more: a 407 says nothing there, as before.
        expect(mutedVerdict(refused)).toBeNull();
        await expect(
            service.probeTitle('vod', 'a', 7, 'http://x/movie/7.mkv', {})
        ).resolves.toBeNull();
        expect(saved('a')).toBeNull();

        // Direct: the account has a place free, so the refusal is the channel's.
        await expect(
            service.probeTitle(
                'live',
                'a',
                5,
                'http://x/live/5.ts',
                {},
                {
                    fresh: true,
                    confirmRefusal: confirm,
                }
            )
        ).resolves.toBe(true);
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(saved('a', 'live')).toEqual([5]);

        // Someone else may hold the account: « compte plein » is never a dead channel.
        await expect(
            service.probeTitle(
                'live',
                'a',
                6,
                'http://x/live/6.ts',
                {},
                {
                    fresh: true,
                    confirmRefusal: async () => false,
                }
            )
        ).resolves.toBeNull();
        expect(saved('a', 'live')).toEqual([5]);

        // Any other refusal asks nothing of the account.
        await expect(
            service.probeTitle(
                'live',
                'a',
                8,
                'http://x/live/8.ts',
                {},
                {
                    fresh: true,
                    confirmRefusal: confirm,
                }
            )
        ).resolves.toBeNull();
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(saved('a', 'live')).toEqual([5]);
    });

    it('gives no verdict when the account check itself fails (S2-1)', async () => {
        const { service, answer } = setup();
        answer({ status: 'fail', httpStatus: 407 });

        await expect(
            service.probeTitle(
                'live',
                'a',
                5,
                'http://x/live/5.ts',
                {},
                {
                    fresh: true,
                    confirmRefusal: () => Promise.reject(new Error('offline')),
                }
            )
        ).resolves.toBeNull();
        expect(saved('a', 'live')).toBeNull();
    });

    it('never asks about a title without a valid id', async () => {
        const { service, probes } = setup();
        await expect(
            service.probeTitle('live', 'a', 0, 'http://x/live/0.ts', {})
        ).resolves.toBeNull();
        service.recordVerdict('live', 'a', Number.NaN, true);
        expect(probes.probe).not.toHaveBeenCalled();
        expect(saved('a', 'live')).toBeNull();
    });

    it('stays silent without the desktop probe, and bounds the list', async () => {
        const off = setup(false);
        await off.service.probeOpenedFilm('a', 7, 'http://x/7', {});
        expect(off.probes.probe).not.toHaveBeenCalled();
        TestBed.resetTestingModule();

        const full = Array.from({ length: MAX_MUTED_TITLES }, (_, i) => i + 1);
        localStorage.setItem(
            `${MUTED_TITLES_STORAGE_PREFIX}a-vod`,
            JSON.stringify(full)
        );
        const { service, answer } = setup();
        answer(EMPTY);
        await service.probeOpenedFilm('a', 999_999, 'http://x/n', {});
        const list = saved('a') as number[];
        expect(list).toHaveLength(MAX_MUTED_TITLES);
        expect(list[0]).toBe(2);
        expect(list.at(-1)).toBe(999_999);
    });
});
