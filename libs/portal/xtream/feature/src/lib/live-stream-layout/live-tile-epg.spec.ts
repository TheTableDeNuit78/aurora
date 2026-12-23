import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    EpgQueueService,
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
    readonly epg: LiveTileEpg = injectLiveTileEpg();
}

describe('injectLiveTileEpg — the programme on air under Direct’s tiles (C88 A)', () => {
    let cache: Map<number, EpgItem[]>;
    let results: Subject<{ streamId: number; items: EpgItem[] }>;
    let queue: {
        getCached: jest.Mock;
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

    function create(supportsProviderEpg = true) {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: XtreamStore,
                    useValue: { currentPlaylist: playlist, liveLines },
                },
                { provide: EpgQueueService, useValue: queue },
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
        queue = {
            getCached: jest.fn((id: number) => cache.get(id) ?? null),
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
    });

    afterEach(() => jest.restoreAllMocks());

    it('shows a cached tile at once and asks the queue for the others, with the tiles on screen', () => {
        cache.set(101, [JOURNAL, FILM]);
        const { epg } = create();
        epg.onVisible([tile(101), tile(102), tile('pas-un-id'), tile(0)]);

        expect(titles(epg)).toEqual({ '101': 'Le Journal' });
        expect(epg.programs()?.get('101')?.progress).toBeCloseTo(25);
        expect(queue.enqueue).toHaveBeenCalledTimes(1);
        const [entries, onScreen] = queue.enqueue.mock.calls[0];
        expect(
            entries.map((entry: { streamId: number }) => entry.streamId)
        ).toEqual([102]);
        expect([...onScreen]).toEqual([101, 102]);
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
    });

    it('puts the answer on its tile, and never walks a tile back to a finished programme', () => {
        const { epg } = create();
        epg.onVisible([tile(102)]);
        results.next({ streamId: 102, items: [FILM] });
        expect(titles(epg)).toEqual({ '102': 'Le Film' });

        // Only finished programmes in a later answer: the tile keeps its own.
        results.next({ streamId: 102, items: [item('Avant', -60, -30)] });
        expect(titles(epg)).toEqual({ '102': 'Le Film' });
    });

    it('moves the bar every minute, swaps a finished programme from the cache, and asks again once', () => {
        cache.set(101, [JOURNAL]);
        cache.set(102, [JOURNAL]);
        const { epg } = create();
        epg.onVisible([tile(101), tile(102)]);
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
        playlist.set({ ...playlist(), id: 'compte-2' });
        cache.clear();
        TestBed.tick();
        expect(titles(epg)).toEqual({});
    });

    it('asks for nothing with the guide turned off in the settings', () => {
        enabled.set(false);
        cache.set(101, [JOURNAL]);
        const { epg } = create();
        epg.onVisible([tile(101), tile(102)]);
        results.next({ streamId: 102, items: [FILM] });

        expect(epg.programs()).toBeNull();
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
