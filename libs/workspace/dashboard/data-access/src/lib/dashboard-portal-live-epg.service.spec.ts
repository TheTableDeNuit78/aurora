import {
    collectionEpgKey,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import type { EpgProgram } from '@iptvnator/shared/interfaces';
import {
    EpgSourceSettingsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { StreamResolverService } from '@iptvnator/portal/shared/data-access';
import {
    DASHBOARD_PORTAL_LIVE_EPG_TIMING,
    DashboardPortalLiveEpgService,
} from './dashboard-portal-live-epg.service';
import type { DashboardPortalLiveEpgEntry } from './dashboard-portal-live-epg.util';

interface Deferred {
    readonly key: string;
    resolve: (program: EpgProgram | null) => void;
    reject: (error: unknown) => void;
}

const entry = (id: number): DashboardPortalLiveEpgEntry => ({
    key: `xtream::p::${id}`,
    item: {
        uid: `xtream::p::${id}`,
        name: `Channel ${id}`,
        contentType: 'live',
        sourceType: 'xtream',
        playlistId: 'p',
        playlistName: 'Portal',
        xtreamId: id,
        tvgId: String(id),
    },
});

const program = (title: string, stopIso?: string): EpgProgram =>
    ({
        channel: 'x',
        title,
        start: '2026-05-23T10:00:00.000Z',
        stop: stopIso ?? '2026-05-23T11:00:00.000Z',
    }) as EpgProgram;

describe('DashboardPortalLiveEpgService', () => {
    let service: DashboardPortalLiveEpgService;
    let loadEpgForItems: jest.Mock;
    let loadEpgOnThisPc: jest.Mock;
    let deferred: Deferred[];
    let offsetMinutes: number;
    let sourceChanged: Subject<void>;
    let sourceRevision: number;
    let supportsProviderEpg: boolean;

    const { delayMs, ttlMs, emptyTtlMs, endedRefetchFloorMs } =
        DASHBOARD_PORTAL_LIVE_EPG_TIMING;

    /** What a reconciliation does: bump the fence, then announce it. */
    const changeEpgSources = () => {
        sourceRevision++;
        sourceChanged.next();
    };

    /** Let the queue loop take its next step (one inter-request delay). */
    const step = async (rounds = 1): Promise<void> => {
        for (let i = 0; i < rounds; i++) {
            await jest.advanceTimersByTimeAsync(delayMs);
        }
    };

    /** Settle the LATEST request for `key` — a key can be asked more than once. */
    const settle = async (key: string, value: EpgProgram | null) => {
        const request = [...deferred]
            .reverse()
            .find((request) => request.key === key);
        if (!request) throw new Error(`no request in flight for ${key}`);
        request.resolve(value);
        await jest.advanceTimersByTimeAsync(0);
    };

    beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(new Date('2026-05-23T10:30:00.000Z'));
        deferred = [];
        offsetMinutes = 0;
        sourceRevision = 0;
        supportsProviderEpg = true;
        sourceChanged = new Subject<void>();
        loadEpgOnThisPc = jest.fn().mockResolvedValue(new Map());
        loadEpgForItems = jest.fn((items: UnifiedCollectionItem[]) => {
            const key = `xtream::p::${items[0].tvgId}`;
            return new Promise<Map<string, EpgProgram | null>>(
                (resolve, reject) => {
                    deferred.push({
                        key,
                        resolve: (value) =>
                            resolve(
                                new Map([
                                    [collectionEpgKey(items[0]) ?? '', value],
                                ])
                            ),
                        reject,
                    });
                }
            );
        });

        TestBed.configureTestingModule({
            providers: [
                DashboardPortalLiveEpgService,
                {
                    provide: StreamResolverService,
                    useValue: { loadEpgForItems, loadEpgOnThisPc },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        resolvedEpgOffsetMinutes: () => offsetMinutes,
                    },
                },
                {
                    provide: EpgSourceSettingsService,
                    useValue: {
                        changed$: sourceChanged,
                        revision: () => sourceRevision,
                    },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        get supportsProviderEpg() {
                            return supportsProviderEpg;
                        },
                    },
                },
            ],
        });
        service = TestBed.inject(DashboardPortalLiveEpgService);
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it('answers each card as its own request lands, never waiting for the slowest', async () => {
        service.sync([entry(1), entry(2)]);
        expect(service.pending()).toEqual(
            new Set(['xtream::p::1', 'xtream::p::2'])
        );
        await step(2);
        expect(loadEpgForItems).toHaveBeenCalledTimes(2);

        await settle('xtream::p::2', program('Fast answer'));
        expect(service.programs().get('xtream::p::2')?.title).toBe(
            'Fast answer'
        );
        expect(service.programs().has('xtream::p::1')).toBe(false);
        expect(service.pending()).toEqual(new Set(['xtream::p::1']));

        await settle('xtream::p::1', null);
        expect(service.programs().get('xtream::p::1')).toBeNull();
        expect(service.pending().size).toBe(0);
    });

    describe('with a guide on this PC', () => {
        const titles = () =>
            [...service.programs()].map(([key, shown]) => [
                key.split('::')[2],
                shown?.title ?? null,
            ]);
        /** What the guide says of the cards 1 and 2; it knows no other. */
        const guide =
            (title: string, stopIso?: string) =>
            (items: UnifiedCollectionItem[]) =>
                Promise.resolve(
                    new Map(
                        items
                            .filter(({ xtreamId }) => Number(xtreamId) < 3)
                            .map((item) => [
                                collectionEpgKey(item) ?? '',
                                program(`${title} ${item.xtreamId}`, stopIso),
                            ])
                    )
                );

        it('shows it on every card at once, then lets each portal answer correct its own', async () => {
            loadEpgOnThisPc.mockImplementation(guide('PC'));
            const cards = [entry(1), entry(2), entry(3)];
            service.sync(cards);
            await jest.advanceTimersByTimeAsync(0);

            // Two cards readable in one question; one portal request is out.
            expect(titles()).toEqual([
                ['1', 'PC 1'],
                ['2', 'PC 2'],
            ]);
            expect(loadEpgOnThisPc).toHaveBeenCalledTimes(1);
            expect(loadEpgOnThisPc.mock.calls[0][0]).toEqual(
                cards.map(({ item }) => item)
            );
            expect(loadEpgForItems).toHaveBeenCalledTimes(1);

            await settle('xtream::p::1', program('Portal 1'));
            await step();
            const shown = service.programs();
            // The same programme: nothing to draw again.
            await settle('xtream::p::2', program('PC 2'));
            expect(service.programs()).toBe(shown);
            await step();
            await settle('xtream::p::3', null);
            expect(titles()).toEqual([
                ['1', 'Portal 1'],
                ['2', 'PC 2'],
                ['3', null],
            ]);

            service.sync(cards);
            await step();
            expect(loadEpgOnThisPc).toHaveBeenCalledTimes(1);
        });

        it('never covers a portal that was faster, and asks once while it reads', async () => {
            let answer: (known: Map<string, EpgProgram>) => void = () =>
                undefined;
            loadEpgOnThisPc.mockReturnValue(
                new Promise((resolve) => (answer = resolve))
            );
            service.sync([entry(1)]);
            service.sync([entry(1)]);
            await settle('xtream::p::1', program('Portal 1'));
            answer(await guide('PC')([entry(1).item]));
            await jest.advanceTimersByTimeAsync(0);

            expect(titles()).toEqual([['1', 'Portal 1']]);
            expect(loadEpgOnThisPc).toHaveBeenCalledTimes(1);
        });

        // DEFAUT-ACCUEIL-EMISSION-FINIE-AU-RETOUR
        it('asks it what follows a programme that ended while the page was closed, once', async () => {
            const cards = [entry(1), entry(3)];
            service.sync(cards);
            await step(2);
            await settle('xtream::p::1', program('Portal 1'));
            await settle('xtream::p::3', program('Portal 3'));
            await step();
            expect(loadEpgOnThisPc).toHaveBeenCalledTimes(1);

            service.sync([]);
            jest.setSystemTime(new Date('2026-05-23T12:00:00.000Z'));
            loadEpgOnThisPc.mockImplementation(
                guide('Next', '2026-05-23T13:00:00.000Z')
            );
            service.sync(cards);
            await jest.advanceTimersByTimeAsync(0);
            // The guide has nothing for the card 3: its portal will say.
            expect(titles()).toEqual([
                ['1', 'Next 1'],
                ['3', 'Portal 3'],
            ]);

            service.sync(cards);
            await jest.advanceTimersByTimeAsync(0);
            expect(loadEpgOnThisPc).toHaveBeenCalledTimes(2);
        });

        it('drops what it read in the guide of before, and reads the new one', async () => {
            const answers: ((known: Map<string, EpgProgram>) => void)[] = [];
            loadEpgOnThisPc.mockImplementation(
                () => new Promise((resolve) => answers.push(resolve))
            );
            service.sync([entry(1)]);
            changeEpgSources();
            expect(loadEpgOnThisPc).toHaveBeenCalledTimes(2);

            answers[0](await guide('Old guide')([entry(1).item]));
            await jest.advanceTimersByTimeAsync(0);
            expect(titles()).toEqual([]);

            answers[1](await guide('New guide')([entry(1).item]));
            await jest.advanceTimersByTimeAsync(0);
            expect(titles()).toEqual([['1', 'New guide 1']]);
        });

        it('leaves the card to its portal when the guide cannot be read', async () => {
            loadEpgOnThisPc.mockRejectedValue(new Error('database closed'));
            service.sync([entry(1)]);
            await jest.advanceTimersByTimeAsync(0);
            expect(titles()).toEqual([]);

            await settle('xtream::p::1', program('Portal 1'));
            expect(titles()).toEqual([['1', 'Portal 1']]);
        });
    });

    it('never has more than two requests in flight and spaces starts by the delay', async () => {
        service.sync([entry(1), entry(2), entry(3), entry(4)]);
        expect(loadEpgForItems).toHaveBeenCalledTimes(1);
        await step();
        expect(loadEpgForItems).toHaveBeenCalledTimes(2);
        await step(3);
        // Two in flight: the loop keeps waiting instead of starting a third.
        expect(loadEpgForItems).toHaveBeenCalledTimes(2);

        await settle('xtream::p::1', null);
        await step();
        expect(loadEpgForItems).toHaveBeenCalledTimes(3);
    });

    it('drops a queued card that scrolled away before its turn and keeps the rest', async () => {
        service.sync([entry(1), entry(2), entry(3)]);
        // 1 started; 2 and 3 still queued.
        service.sync([entry(1), entry(3)]);
        expect(service.pending()).toEqual(
            new Set(['xtream::p::1', 'xtream::p::3'])
        );
        await step(2);
        const requested = loadEpgForItems.mock.calls.map(
            ([items]) => items[0].tvgId
        );
        expect(requested).toEqual(['1', '3']);
    });

    it('serves a fresh answer from cache and asks again once the TTL has passed', async () => {
        service.sync([entry(1)]);
        await settle('xtream::p::1', program('Cached'));
        await step();

        service.sync([entry(1)]);
        await step();
        expect(loadEpgForItems).toHaveBeenCalledTimes(1);

        jest.setSystemTime(Date.now() + ttlMs);
        service.sync([entry(1)]);
        await step();
        expect(loadEpgForItems).toHaveBeenCalledTimes(2);
    });

    it('asks again when the programme on air has ended, but not more often than the floor', async () => {
        service.sync([entry(1)]);
        await settle(
            'xtream::p::1',
            program('Ending soon', '2026-05-23T10:35:00.000Z')
        );
        await step();

        // Ended 5 min in, but the floor (30 s) already passed → refetch.
        jest.setSystemTime(Date.now() + 6 * 60_000);
        service.sync([entry(1)]);
        await step();
        expect(loadEpgForItems).toHaveBeenCalledTimes(2);

        // Portal keeps returning the ended row: not re-asked within the floor.
        await settle(
            'xtream::p::1',
            program('Still ended', '2026-05-23T10:35:00.000Z')
        );
        await step();
        jest.setSystemTime(Date.now() + endedRefetchFloorMs / 2);
        service.sync([entry(1)]);
        await step();
        expect(loadEpgForItems).toHaveBeenCalledTimes(2);

        // Read 10 s before its end: asked again as it ends, floor or not
        // (5-EMISSION-SUIVANTE-A-L-HEURE-F8).
        service.sync([entry(2)]);
        await step();
        const endMs = Date.now() + 10_000;
        await settle(
            'xtream::p::2',
            program('Nearly over', new Date(endMs).toISOString())
        );
        await step();
        jest.setSystemTime(endMs);
        service.sync([entry(2)]);
        await step();
        expect(loadEpgForItems).toHaveBeenCalledTimes(4);
    });

    it('expires an answer with no programme sooner than one with a programme', async () => {
        // The resolver reports a failed portal and a guide-less channel the
        // same way, so the short TTL is what lets an outage recover.
        service.sync([entry(1)]);
        await settle('xtream::p::1', null);
        await step();
        expect(service.programs().get('xtream::p::1')).toBeNull();

        jest.setSystemTime(Date.now() + emptyTtlMs / 2);
        service.sync([entry(1)]);
        await step();
        expect(loadEpgForItems).toHaveBeenCalledTimes(1);

        jest.setSystemTime(Date.now() + emptyTtlMs / 2);
        service.sync([entry(1)]);
        await step();
        expect(loadEpgForItems).toHaveBeenCalledTimes(2);

        // A programme keeps the full TTL, which outlives the empty one.
        await settle('xtream::p::1', program('On air'));
        await step();
        jest.setSystemTime(Date.now() + emptyTtlMs);
        service.sync([entry(1)]);
        await step();
        expect(loadEpgForItems).toHaveBeenCalledTimes(2);
    });

    it('treats a rejected resolver call as an answer with no programme', async () => {
        service.sync([entry(1)]);
        deferred[0].reject(new Error('portal down'));
        await jest.advanceTimersByTimeAsync(0);

        expect(service.programs().get('xtream::p::1')).toBeNull();
        expect(service.pending().size).toBe(0);

        jest.setSystemTime(Date.now() + emptyTtlMs);
        service.sync([entry(1)]);
        await step();
        expect(loadEpgForItems).toHaveBeenCalledTimes(2);
    });

    it('retires an answer evaluated under a previous display offset and asks again', async () => {
        service.sync([entry(1)]);
        offsetMinutes = 60;
        await settle('xtream::p::1', program('Old clock'));
        await step();
        expect(service.programs().has('xtream::p::1')).toBe(false);
        // Still wanted → requeued under the new clock.
        expect(loadEpgForItems).toHaveBeenCalledTimes(2);

        await settle('xtream::p::1', program('New clock'));
        expect(service.programs().get('xtream::p::1')?.title).toBe('New clock');
    });

    it('drops every answer when the EPG sources change and asks the wanted cards again', async () => {
        service.sync([entry(1)]);
        await settle('xtream::p::1', program('Before import'));
        await step();

        changeEpgSources();
        expect(service.programs().size).toBe(0);
        await step();
        expect(loadEpgForItems).toHaveBeenCalledTimes(2);
    });

    it('discards an answer computed before an EPG source change and asks again', async () => {
        // The key is in flight when the sources change, so the retire pass
        // cannot requeue it; the completion must not publish the old guide's
        // answer and must ask again itself.
        service.sync([entry(1)]);
        await step();
        expect(loadEpgForItems).toHaveBeenCalledTimes(1);

        changeEpgSources();
        await settle('xtream::p::1', program('Removed guide'));
        expect(service.programs().has('xtream::p::1')).toBe(false);

        await step();
        expect(loadEpgForItems).toHaveBeenCalledTimes(2);
        await settle('xtream::p::1', program('Current guide'));
        expect(service.programs().get('xtream::p::1')?.title).toBe(
            'Current guide'
        );
    });

    it('answers portal cards from the provider transport alone, as in the browser PWA', async () => {
        // The runtime stub carries no XMLTV flag: a portal card needs only
        // the portal transport, which the PWA has through the backend proxy.
        service.sync([entry(1)]);
        await settle('xtream::p::1', program('Provider guide'));

        expect(loadEpgForItems).toHaveBeenCalledTimes(1);
        expect(service.programs().get('xtream::p::1')?.title).toBe(
            'Provider guide'
        );
    });

    it('does nothing at all without a portal transport', async () => {
        // Without the portal transport the collection resolver answers
        // nothing, so no request is worth queuing.
        supportsProviderEpg = false;

        service.sync([entry(1), entry(2)]);
        await step(3);

        expect(loadEpgForItems).not.toHaveBeenCalled();
        expect(loadEpgOnThisPc).not.toHaveBeenCalled();
        expect(service.pending().size).toBe(0);
        expect(service.programs().size).toBe(0);
    });
});
