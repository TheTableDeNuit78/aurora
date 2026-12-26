import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TILE_PASSING_GAP_MS } from '@iptvnator/portal/shared/ui';
import {
    EpgQueueService,
    XtreamFullEpgService,
    type XtreamLiveLines,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    EpgPreferencesService,
    EpgSourceSettingsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { EpgItem } from '@iptvnator/shared/interfaces';
import { Subject } from 'rxjs';
import {
    EpgRefreshContribution,
    EpgRefreshCoordinator,
} from '../portal-channels-list/epg-refresh-coordinator.service';
import { eachRowItsLine } from './live-lines.test-fixture';
import { injectLiveTileEpg, LiveTileEpg } from './live-tile-epg';

/**
 * C88 A (Hugo, 19 Nov 2026 at 19:12, « C88 A »): Direct's tiles take the
 * channel list's road to the guide — its queue, cache, minute tick, picks and
 * display offset — for the tiles on screen only.
 */
const BASE = Date.UTC(2026, 10, 19, 20, 0);
const NOW = BASE + 10 * 60_000; // 20:10

const item = (title: string, fromMin: number, toMin: number): EpgItem =>
    ({
        id: title,
        epg_id: '',
        title,
        lang: 'fr',
        start: new Date(BASE + fromMin * 60_000).toISOString(),
        end: new Date(BASE + toMin * 60_000).toISOString(),
        stop: new Date(BASE + toMin * 60_000).toISOString(),
        description: '',
        channel_id: 'tf1.fr',
        start_timestamp: String((BASE + fromMin * 60_000) / 1000),
        stop_timestamp: String((BASE + toMin * 60_000) / 1000),
    }) as EpgItem;

const JOURNAL = item('Le Journal', 0, 40); // 20:00-20:40
const FILM = item('Le Film', 40, 90); // 20:40-21:30
const tile = (id: number | string, epg = 'tf1.fr') => ({
    xtream_id: id,
    epg_channel_id: epg,
    title: `Chaîne ${id}`,
});

@Component({ selector: 'app-tiles-host', template: '' })
class TilesHostComponent {
    /** What the grid is about to draw. */
    readonly list = signal<readonly Record<string, unknown>[]>([]);
    readonly epg: LiveTileEpg = injectLiveTileEpg(this.list);
}

describe('injectLiveTileEpg — the programme on air under Direct’s tiles (C88 A)', () => {
    let cache: Map<number, EpgItem[]>;
    /** The answers too old to be one. */
    let old: Map<number, EpgItem[]>;
    let results: Subject<{ streamId: number; items: EpgItem[] }>;
    let queue: {
        enterAccount: jest.Mock;
        getCached: jest.Mock;
        recall: jest.Mock;
        showFromThisPc: jest.Mock;
        awaitsProvider: jest.Mock;
        enqueue: jest.Mock;
        invalidate: jest.Mock;
        forgetVisible: jest.Mock;
        epgResult$: Subject<{ streamId: number; items: EpgItem[] }>;
    };
    let collect: (() => EpgRefreshContribution | null) | null;
    let leave: jest.Mock;
    let enabled: ReturnType<typeof signal<boolean>>;
    let offset: ReturnType<typeof signal<number>>;
    let playlist: ReturnType<typeof signal<object | null>>;
    let sourceChanged: Subject<void>;
    let sourceImported: Subject<string>;
    let now: number;
    let liveLines: ReturnType<typeof signal<XtreamLiveLines>>;
    let readAhead: jest.Mock;

    function create(supportsProviderEpg = true) {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: XtreamStore,
                    useValue: { currentPlaylist: playlist, liveLines },
                },
                { provide: EpgQueueService, useValue: queue },
                { provide: XtreamFullEpgService, useValue: { readAhead } },
                {
                    provide: EpgRefreshCoordinator,
                    useValue: {
                        register: jest.fn((participant) => {
                            collect = participant;
                            return leave;
                        }),
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: { resolvedEpgOffsetMinutes: offset },
                },
                { provide: EpgPreferencesService, useValue: { enabled } },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsProviderEpg },
                },
                {
                    provide: EpgSourceSettingsService,
                    useValue: {
                        changed$: sourceChanged,
                        imported$: sourceImported,
                    },
                },
            ],
        });
        const fixture = TestBed.createComponent(TilesHostComponent);
        TestBed.tick();
        return { fixture, epg: fixture.componentInstance.epg };
    }
    const titles = (epg: LiveTileEpg) =>
        Object.fromEntries(
            [...(epg.programs() ?? new Map()).entries()].map(([id, entry]) => [
                id,
                entry.program.title,
            ])
        );

    beforeEach(() => {
        now = NOW;
        jest.spyOn(Date, 'now').mockImplementation(() => now);
        cache = new Map();
        results = new Subject();
        old = new Map();
        queue = {
            enterAccount: jest.fn(),
            getCached: jest.fn((id: number) => cache.get(id) ?? null),
            recall: jest.fn((id: number) => old.get(id) ?? null),
            showFromThisPc: jest.fn().mockResolvedValue(new Map()),
            awaitsProvider: jest.fn().mockReturnValue(false),
            enqueue: jest.fn().mockResolvedValue(undefined),
            invalidate: jest.fn((id: number) => cache.delete(id)),
            forgetVisible: jest.fn(),
            epgResult$: results,
        };
        collect = null;
        leave = jest.fn();
        enabled = signal(true);
        offset = signal(0);
        playlist = signal({
            id: 'compte-1',
            serverUrl: 'http://fournisseur.test',
            username: 'hugo',
            password: 'secret',
        });
        sourceChanged = new Subject();
        sourceImported = new Subject();
        liveLines = signal(eachRowItsLine());
        readAhead = jest.fn().mockResolvedValue(undefined);
    });

    afterEach(() => jest.restoreAllMocks());

    it('shows a cached tile at once and asks the queue for the others, with the tiles on screen', () => {
        cache.set(101, [JOURNAL, FILM]);
        // Its guide stopped six days ago: the tile names nothing
        // (DEFAUT-LIGNE-EMISSION-D-UN-AUTRE-JOUR).
        cache.set(103, [item('Il y a six jours', -8640, -8605)]);
        const { epg } = create();
        epg.onVisible([
            tile(101),
            tile(102),
            tile(103),
            tile('pas-un-id'),
            tile(0),
        ]);

        expect(titles(epg)).toEqual({ '101': 'Le Journal' });
        expect(epg.programs()?.get('101')?.progress).toBeCloseTo(25);
        expect(queue.enqueue).toHaveBeenCalledTimes(1);
        const [entries, onScreen] = queue.enqueue.mock.calls[0];
        expect(
            entries.map((entry: { streamId: number }) => entry.streamId)
        ).toEqual([102]);
        expect([...onScreen]).toEqual([101, 102, 103]);
    });

    // The lock of the cause (5-DIRECT-REVENU-EMISSIONS-DES-LA-1RE-IMAGE-F4):
    // Direct opened again after a film began empty, then filled.
    it('opens on what was heard last, however old, and asks for it all the same', () => {
        old.set(101, [JOURNAL, FILM]);
        const { epg } = create();
        epg.onVisible([tile(101), tile(102)]);
        expect(titles(epg)).toEqual({ '101': 'Le Journal' });
        expect(
            queue.enqueue.mock.calls[0][0].map(
                (entry: { streamId: number }) => entry.streamId
            )
        ).toEqual([101, 102]);

        // Its programme still on: neither read nor asked for again.
        queue.recall.mockClear();
        epg.onVisible([tile(101)]);
        expect(queue.recall).not.toHaveBeenCalled();
        expect(queue.enqueue).toHaveBeenCalledTimes(1);

        // 20:45: the next one is there on the minute, and is asked for.
        now = BASE + 45 * 60_000;
        const contribution = collect?.();
        expect(titles(epg)).toEqual({ '101': 'Le Film' });
        expect(
            contribution?.staleEntries.map((entry) => entry.streamId)
        ).toEqual([101]);
    });

    // The lock of the cause (5-DIRECT-OUVRIR-REMONTE-DEPUIS-LE-24-F1): told
    // once the grid was laid out, what this PC knew had every tile drawn and
    // laid out twice before Direct's first picture.
    it('puts what this PC knows under its tiles before the grid has drawn them, and changes nothing once it has', () => {
        cache.set(103, [JOURNAL]);
        cache.set(104, [JOURNAL]);
        cache.set(105, [JOURNAL]);
        old.set(101, [JOURNAL, FILM]);
        const { fixture, epg } = create();
        const page = [tile(101), tile(102), tile(103), tile('pas-un-id')];
        fixture.componentInstance.list.set([...page, tile(104), tile(105)]);
        TestBed.tick();
        const drawn = epg.programs();
        expect(titles(epg)).toEqual({
            '101': 'Le Journal',
            '103': 'Le Journal',
            '104': 'Le Journal',
            '105': 'Le Journal',
        });
        expect(queue.enterAccount).toHaveBeenCalledWith('compte-1');
        expect(queue.enqueue).not.toHaveBeenCalled();

        // Behind an old answer, this PC's guide is read all the same.
        epg.onPassing([tile(101), tile(103)]);
        expect(
            queue.showFromThisPc.mock.lastCall?.[0].map(
                (entry: { streamId: number }) => entry.streamId
            )
        ).toEqual([101]);

        // And its provider is asked, once.
        epg.onVisible(page);
        epg.onVisible(page);
        expect(epg.programs()).toBe(drawn);
        expect(
            queue.enqueue.mock.calls.map(([entries]) =>
                entries.map((entry: { streamId: number }) => entry.streamId)
            )
        ).toEqual([[101, 102], [102]]);

        // The minute: 104, not on screen, waits for its tile to come; 105,
        // which a scroll is passing over, stays, and its bar moves.
        epg.onPassing([tile(105)]);
        now = BASE + 30 * 60_000;
        collect?.();
        expect(titles(epg)).toEqual({
            '101': 'Le Journal',
            '103': 'Le Journal',
            '105': 'Le Journal',
        });
        expect(epg.programs()?.get('105')?.progress).toBeCloseTo(75);
        epg.onPassing([tile(104)]);
        expect(titles(epg)['104']).toBe('Le Journal');

        // 20:41, a scroll there and back (the grid tells nothing of it): the
        // list made again puts the old answer's next one under 101, and the
        // minute asks its provider all the same.
        epg.onPassing(page);
        now = BASE + 41 * 60_000;
        fixture.componentInstance.list.set([...page]);
        TestBed.tick();
        expect(titles(epg)['101']).toBe('Le Film');
        expect(
            collect?.()?.staleEntries.map((entry) => entry.streamId)
        ).toContain(101);
    });

    // Idea 44: of a channel's versions, the one shown may have no guide.
    it('asks for the guide of the version that has one, under the tile’s own number', () => {
        liveLines.set(
            eachRowItsLine({
                guideLenderOf: ({ xtream_id }) =>
                    xtream_id === 102
                        ? { xtream_id: 202, epg_channel_id: 'tf1.hd' }
                        : null,
            })
        );
        const { epg } = create();
        epg.onVisible([tile(101), tile(102, '')]);

        expect(queue.enqueue.mock.calls[0][0]).toEqual([
            { streamId: 101, epgChannelId: 'tf1.fr', playlistId: 'compte-1' },
            {
                streamId: 102,
                epgChannelId: 'tf1.hd',
                playlistId: 'compte-1',
                guideStreamId: 202,
            },
        ]);

        // The same one while a scroll passes over it, of this PC's guide.
        epg.onPassing([tile(102, '')]);
        expect(queue.showFromThisPc.mock.lastCall?.[0]).toEqual([
            {
                streamId: 102,
                epgChannelId: 'tf1.hd',
                playlistId: 'compte-1',
                guideStreamId: 202,
            },
        ]);

        // And before the click that opens it, for the player's first image.
        epg.onAboutToOpen(tile(102, ''));
        epg.onAboutToOpen(tile(101));
        epg.onAboutToOpen(tile('pas-un-id'));
        expect(readAhead.mock.calls).toEqual([
            ['compte-1', 102, 'tf1.hd'],
            ['compte-1', 101, 'tf1.fr'],
        ]);
    });

    it('puts the answer on its tile, never walks a tile back to a finished programme, and draws nothing again for one it shows', () => {
        const { epg } = create();
        epg.onVisible([tile(102)]);
        results.next({ streamId: 102, items: [FILM] });
        expect(titles(epg)).toEqual({ '102': 'Le Film' });

        // Only finished programmes in a later answer: the tile keeps its own,
        // and one that shows nothing stays so.
        results.next({ streamId: 102, items: [item('Avant', -60, -30)] });
        results.next({ streamId: 103, items: [item('Avant', -60, -30)] });
        expect(titles(epg)).toEqual({ '102': 'Le Film' });

        // The lock of the cause (5-DIRECT-OUVRIR-REMONTE-DEPUIS-LE-24-F1):
        // the old answers said again, then their provider's, each had the
        // whole grid checked again for the same picture.
        results.next({ streamId: 101, items: [JOURNAL] });
        const drawn = epg.programs();
        now += 5_000;
        results.next({ streamId: 101, items: [{ ...JOURNAL }] });
        results.next({ streamId: 102, items: [{ ...FILM }] });
        expect(epg.programs()).toBe(drawn);

        // Its end or its start moved, its name changed, its bar begun: told.
        const film = () => epg.programs()?.get('102');
        results.next({ streamId: 102, items: [item('Le Film', 40, 120)] });
        expect(film()?.program.stopTimestamp).toBe(BASE / 1000 + 120 * 60);
        results.next({ streamId: 102, items: [item('Le Film', 45, 120)] });
        expect(film()?.program.startTimestamp).toBe(BASE / 1000 + 45 * 60);
        const renamed = item('Le Film (VF)', 45, 120);
        results.next({ streamId: 102, items: [renamed] });
        expect(film()?.program.title).toBe('Le Film (VF)');
        now = BASE + 45 * 60_000 + 4_500;
        results.next({ streamId: 102, items: [renamed] });
        expect(film()?.progress).toBeCloseTo(0.1);
    });

    it('moves the bar every minute, swaps a finished programme from the cache, asks again once, and names it no more after five minutes', () => {
        cache.set(101, [JOURNAL]);
        cache.set(102, [JOURNAL]);
        const { epg } = create();
        epg.onVisible([tile(101), tile(102)]);
        // A tile off the screen.
        results.next({ streamId: 109, items: [JOURNAL] });
        expect(epg.programs()?.get('101')?.progress).toBeCloseTo(25);

        now = BASE + 30 * 60_000; // 20:30
        expect(collect?.()).toBeNull();
        expect(epg.programs()?.get('101')?.progress).toBeCloseTo(75);

        // 20:45: the journal is over. 101 holds the film in the cache;
        // 102's cache has nothing newer, so it is asked again, once.
        now = BASE + 45 * 60_000;
        cache.set(101, [JOURNAL, FILM]);
        const contribution = collect?.();
        expect(titles(epg)['101']).toBe('Le Film');
        expect(queue.invalidate).toHaveBeenCalledWith(102);
        expect(
            contribution?.staleEntries.map((entry) => entry.streamId)
        ).toEqual([102]);
        expect(contribution?.visibleStreamIds).toEqual([101, 102]);

        cache.set(102, [JOURNAL]);
        queue.invalidate.mockClear();
        expect(collect?.()).toBeNull();
        expect(queue.invalidate).not.toHaveBeenCalled();
        expect(titles(epg)).toEqual({
            '101': 'Le Film',
            '102': 'Le Journal',
            '109': 'Le Journal',
        });

        // 20:46: nothing came after it.
        now = BASE + 46 * 60_000;
        expect(collect?.()).toBeNull();
        expect(titles(epg)).toEqual({ '101': 'Le Film' });

        // 21:36, the film over too, with no tile on screen (a search that
        // finds nothing).
        epg.onVisible([]);
        now = BASE + 96 * 60_000;
        expect(collect?.()).toBeNull();
        expect(titles(epg)).toEqual({});
    });

    it('picks the tiles again in the new clock when the display offset moves', () => {
        cache.set(101, [JOURNAL, FILM]);
        const { epg } = create();
        epg.onVisible([tile(101)]);
        expect(titles(epg)).toEqual({ '101': 'Le Journal' });

        offset.set(-60); // the provider's 21:10
        TestBed.tick();
        expect(titles(epg)).toEqual({ '101': 'Le Film' });
    });

    it('asks again for the tiles still empty when a source’s programmes are in, the others kept', () => {
        cache.set(101, [JOURNAL]);
        cache.set(102, []);
        const { epg } = create();
        epg.onVisible([tile(101), tile(102)]);
        expect(queue.enqueue).not.toHaveBeenCalled();

        // The queue drops its empty answers first (its own spec).
        cache.delete(102);
        sourceImported.next('https://example.com/guide.xml');

        expect(titles(epg)).toEqual({ '101': 'Le Journal' });
        expect(queue.enqueue).toHaveBeenCalledTimes(1);
        expect(
            queue.enqueue.mock.calls[0][0].map(
                (entry: { streamId: number }) => entry.streamId
            )
        ).toEqual([102]);
    });

    it('empties the tiles on another guide source or another account', () => {
        cache.set(101, [JOURNAL]);
        const { epg } = create();
        epg.onVisible([tile(101)]);
        expect(titles(epg)).toEqual({ '101': 'Le Journal' });

        cache.clear();
        sourceChanged.next();
        expect(titles(epg)).toEqual({});
        expect(queue.enqueue).toHaveBeenCalledTimes(1);

        cache.set(101, [FILM]);
        epg.onVisible([tile(101)]);
        expect(titles(epg)).toEqual({ '101': 'Le Film' });
        // The queue drops the first account's answers (its own spec).
        queue.enterAccount.mockImplementation(() => cache.clear());
        playlist.set({ ...playlist(), id: 'compte-2' });
        TestBed.tick();
        expect(queue.enterAccount).toHaveBeenLastCalledWith('compte-2');
        expect(titles(epg)).toEqual({});
    });

    it('asks for nothing with the guide turned off in the settings', () => {
        enabled.set(false);
        cache.set(101, [JOURNAL]);
        const { epg } = create();
        epg.onPassing([tile(101), tile(102)]);
        epg.onVisible([tile(101), tile(102)]);
        epg.onAboutToOpen(tile(101));
        results.next({ streamId: 102, items: [FILM] });

        expect(epg.programs()).toBeNull();
        expect(readAhead).not.toHaveBeenCalled();
        expect(queue.showFromThisPc).not.toHaveBeenCalled();
        expect(queue.getCached).not.toHaveBeenCalled();
        expect(queue.enqueue).not.toHaveBeenCalled();
        expect(collect?.()).toBeNull();
    });

    it('runs no timer and listens to nothing where the app has no provider guide (web)', () => {
        const { epg } = create(false);
        expect(collect).toBeNull();
        epg.onVisible([tile(101)]);
        expect(queue.enqueue).not.toHaveBeenCalled();
        expect(epg.programs()).toBeNull();
    });

    // The lock of the cause (5-DIRECT-TUILES-PROGRAMME-300-MS-F6): a
    // programme this PC knew waited 300 ms, like the request to the provider.
    describe('the tiles a scroll is passing over', () => {
        /** Each read of this PC's guide: its tiles, and its answer. */
        let reads: {
            ids: number[];
            answer: (ids: number[]) => Promise<void>;
        }[];

        beforeEach(() => {
            // The date stays the one this file moves by hand.
            jest.useFakeTimers({ doNotFake: ['Date'] });
            reads = [];
            queue.showFromThisPc.mockImplementation(
                (rows: { streamId: number }[]) =>
                    new Promise((resolve) =>
                        reads.push({
                            ids: rows.map((row) => row.streamId),
                            answer: async (ids) => {
                                resolve(
                                    new Map(
                                        ids.map((id) => [
                                            id,
                                            [item(`${id} on PC`, 0, 40)],
                                        ])
                                    )
                                );
                                for (let turn = 0; turn < 5; turn += 1) {
                                    await Promise.resolve();
                                }
                            },
                        })
                    )
            );
        });

        afterEach(() => jest.useRealTimers());

        const asked = () =>
            queue.enqueue.mock.calls.map(([rows, onScreen]) => [
                rows.map((row: { streamId: number }) => row.streamId),
                [...onScreen],
            ]);

        it('show at once what this PC knows, one read at a time, the provider asked at rest only', async () => {
            cache.set(101, [JOURNAL]);
            const { epg } = create();
            epg.onPassing([tile(101), tile(102), tile(103)]);
            expect(queue.enterAccount).toHaveBeenCalledWith('compte-1');
            expect(titles(epg)).toEqual({ '101': 'Le Journal' });
            expect(reads.map(({ ids }) => ids)).toEqual([[102, 103]]);

            // The scroll goes on while that read runs: the tiles that only
            // went past are not read, and the grid is drawn again 100 ms
            // later at the soonest.
            epg.onPassing([tile(104)]);
            epg.onPassing([tile(105), tile(106)]);
            await reads[0].answer([102, 103]);
            expect(titles(epg)).toEqual({
                '101': 'Le Journal',
                '102': '102 on PC',
                '103': '103 on PC',
            });
            jest.advanceTimersByTime(TILE_PASSING_GAP_MS - 1);
            expect(reads).toHaveLength(1);
            jest.advanceTimersByTime(1);
            expect(reads.map(({ ids }) => ids).slice(1)).toEqual([[105, 106]]);
            await reads[1].answer([105]);
            expect(titles(epg)['105']).toBe('105 on PC');
            jest.advanceTimersByTime(1000);
            expect(reads).toHaveLength(2);
            expect(asked()).toEqual([]);

            epg.onVisible([tile(105), tile(106)]);
            expect(asked()).toEqual([[[106], [105, 106]]]);

            // Read in vain, it may be read again once the grid has rested.
            epg.onPassing([tile(106)]);
            expect(reads[2].ids).toEqual([106]);
        });

        it('are asked of their provider at rest, even when this PC serves them all, until it has answered', async () => {
            const { epg } = create();
            epg.onPassing([tile(101)]);
            await reads[0].answer([101]);
            queue.awaitsProvider.mockImplementation((id) => id === 101);
            epg.onVisible([tile(101)]);
            expect(asked()).toEqual([[[], [101]]]);
            queue.awaitsProvider.mockReturnValue(false);
            epg.onVisible([tile(101)]);
            expect(asked()).toHaveLength(1);
        });

        it('replace a programme that is over, and never show the one of another account', async () => {
            cache.set(101, [JOURNAL, FILM]);
            const { epg } = create();
            epg.onPassing([tile(101)]);
            expect(titles(epg)).toEqual({ '101': 'Le Journal' });
            now = BASE + 45 * 60_000;
            jest.advanceTimersByTime(TILE_PASSING_GAP_MS);
            epg.onPassing([tile(101), tile(102)]);
            expect(titles(epg)).toEqual({ '101': 'Le Film' });

            playlist.set({ ...playlist(), id: 'compte-2' });
            await reads[0].answer([102]);
            expect(titles(epg)).toEqual({ '101': 'Le Film' });
        });

        it('are forgotten when Direct closes', async () => {
            cache.set(101, [JOURNAL]);
            const { fixture, epg } = create();
            epg.onPassing([tile(101), tile(102)]);
            epg.onPassing([tile(103)]);
            fixture.destroy();
            await reads[0].answer([102]);
            jest.advanceTimersByTime(1000);
            expect(reads).toHaveLength(1);
            expect(titles(epg)).toEqual({ '101': 'Le Journal' });
        });
    });

    it('leaves the minute tick with the grid', () => {
        const { fixture } = create();
        expect(leave).not.toHaveBeenCalled();
        fixture.destroy();
        expect(leave).toHaveBeenCalledTimes(1);
    });

    it('takes its tiles out of the queue when Direct closes: no guide request for a page gone (R3)', () => {
        const { fixture, epg } = create();
        epg.onVisible([tile(101), tile(102), tile('pas-un-id')]);
        expect(queue.forgetVisible).not.toHaveBeenCalled();

        fixture.destroy();

        expect(queue.forgetVisible).toHaveBeenCalledTimes(1);
        expect(queue.forgetVisible).toHaveBeenCalledWith([101, 102]);
    });
});
