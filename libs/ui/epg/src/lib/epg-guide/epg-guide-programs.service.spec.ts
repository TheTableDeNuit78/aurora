import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import {
    EPG_GUIDE_SOURCE,
    EpgGuideChannel,
    EpgGuideSource,
} from './epg-guide-source';
import {
    EPG_GUIDE_LOAD_CHUNK,
    EpgGuideProgramsService,
} from './epg-guide-programs.service';

function channel(id: string, epgKey: string | null = id): EpgGuideChannel {
    return { id, number: 1, name: id, logoUrl: null, epgKey };
}

function programFor(channelId: string): EpgProgram {
    return {
        start: '2026-09-06T16:00:00.000Z',
        stop: '2026-09-06T17:00:00.000Z',
        channel: channelId,
        title: `${channelId} show`,
        desc: null,
        category: null,
    };
}

async function flush(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
}

describe('EpgGuideProgramsService', () => {
    const channels = signal<EpgGuideChannel[]>([]);
    const loadPrograms = jest.fn<
        Promise<Map<string, EpgProgram[]>>,
        [unknown]
    >();
    const loadCoverage = jest.fn<
        Promise<Set<string>>,
        Parameters<EpgGuideSource['loadCoverage']>
    >();
    let service: EpgGuideProgramsService;
    let source: EpgGuideSource;
    const revision = signal(0);
    const activeChannelId = signal<string | null>(null);
    const recoveredPrograms = signal<EpgProgram[] | null>(null);

    beforeEach(() => {
        loadPrograms.mockReset();
        loadCoverage.mockReset();
        loadCoverage.mockResolvedValue(new Set());
        channels.set([channel('a'), channel('b'), channel('c', null)]);
        revision.set(0);
        activeChannelId.set(null);
        recoveredPrograms.set(null);
        source = {
            channels,
            scopes: signal([]),
            scopeId: signal('all'),
            setScope: jest.fn(),
            loadPrograms,
            loadCoverage,
            activeChannelId,
            recoveredPrograms,
            activate: jest.fn(),
            revision,
        };
        TestBed.configureTestingModule({
            providers: [
                EpgGuideProgramsService,
                { provide: EPG_GUIDE_SOURCE, useValue: source },
            ],
        });
        service = TestBed.inject(EpgGuideProgramsService);
        // Consume the constructor effect's first run (a no-op by design) so
        // each test starts from a clean, predictable call count.
        TestBed.flushEffects();
    });

    it('checks deferred coverage only on request and aborts a cancelled scan', async () => {
        Object.assign(source, { deferredCoverage: true });
        let resolve!: (ids: Set<string>) => void;
        loadCoverage.mockImplementation(
            () => new Promise((done) => (resolve = done))
        );
        service.setWindow(1000, 2000);
        expect(loadCoverage).not.toHaveBeenCalled();
        service.setCoverageRequested(true);
        expect(loadCoverage).toHaveBeenCalledTimes(1);
        expect(service.coverageStatus()).toBe('loading');
        const request = loadCoverage.mock.calls[0][0] as {
            signal: AbortSignal;
        };
        service.setCoverageRequested(false);
        expect(request.signal.aborted).toBe(true);
        resolve(new Set(['a']));
        await flush();
        expect(service.coverageLoaded()).toBe(false);
        expect(service.isCovered('b')).toBe(true);
    });

    it('uses the coverage scan to recover a visible failed row without fetching it again', async () => {
        Object.assign(source, { deferredCoverage: true });
        loadPrograms.mockResolvedValue(new Map());
        service.setWindow(1000, 2000);
        service.ensureLoaded([channels()[0]]);
        await flush();
        expect(service.statusFor('a')).toBe('error');

        const programme = programFor('a');
        loadCoverage.mockImplementation(async (_window, report) => {
            report?.('a', [programme]);
            return new Set(['a']);
        });
        service.setCoverageRequested(true);
        await flush();
        expect(service.programsFor('a')).toEqual([programme]);
        expect(service.statusFor('a')).toBe('loaded');
        expect(loadPrograms).toHaveBeenCalledTimes(1);
    });

    it('uses the recovered dock schedule when coverage is disabled', async () => {
        Object.assign(source, { deferredCoverage: true });
        activeChannelId.set('a');
        loadPrograms.mockResolvedValue(new Map());
        service.setWindow(1000, 2000);
        service.ensureLoaded([channels()[0]]);
        await flush();
        expect(service.statusFor('a')).toBe('error');
        TestBed.flushEffects();

        const programme = programFor('a');
        recoveredPrograms.set([programme]);
        TestBed.flushEffects();
        expect(service.programsFor('a')).toEqual([programme]);
        expect(service.statusFor('a')).toBe('loaded');
        expect(loadPrograms).toHaveBeenCalledTimes(1);
        expect(loadCoverage).not.toHaveBeenCalled();
    });

    it.each(['dock', 'coverage'])(
        'applies a successful %s read to a visible stale row without waiting for its retry',
        async (recovery) => {
            jest.useFakeTimers({ now: 1_000 });
            try {
                const expiry = jest.fn(() => 2_000);
                Object.assign(source, {
                    deferredCoverage: true,
                    programsExpireAt: expiry,
                });
                activeChannelId.set('a');
                const initial = programFor('a');
                const refreshed = {
                    ...initial,
                    title: 'Synthetic Recovered Programme',
                };
                loadPrograms
                    .mockResolvedValueOnce(new Map([['a', [initial]]]))
                    .mockResolvedValueOnce(new Map());
                service.setWindow(1_000, 2_000);
                service.ensureLoaded([channels()[0]]);
                await flush();
                jest.setSystemTime(2_000);
                service.ensureLoaded([channels()[0]]);
                await flush();
                expect(service.programsFor('a')).toEqual([initial]);
                expect(service.statusFor('a')).toBe('loaded');
                expiry.mockReturnValue(60_000);
                if (recovery === 'dock') {
                    recoveredPrograms.set([refreshed]);
                    TestBed.flushEffects();
                } else {
                    loadCoverage.mockImplementation(async (_window, report) => {
                        report?.('a', [refreshed]);
                        return new Set(['a']);
                    });
                    service.setCoverageRequested(true);
                    await flush();
                }
                expect(service.programsFor('a')).toEqual([refreshed]);
                expect(loadPrograms).toHaveBeenCalledTimes(2);
            } finally {
                jest.useRealTimers();
            }
        }
    );

    it('uses an empty recovered dock schedule to clear failed coverage', async () => {
        Object.assign(source, { deferredCoverage: true });
        channels.set([channel('a')]);
        activeChannelId.set('a');
        TestBed.flushEffects();
        loadPrograms.mockResolvedValue(new Map());
        loadCoverage.mockRejectedValueOnce(
            new Error('Synthetic coverage failure')
        );
        service.setWindow(1000, 2000);
        service.setCoverageRequested(true);
        service.ensureLoaded([channels()[0]]);
        await flush();
        await flush();
        expect(service.statusFor('a')).toBe('error');
        expect(service.isCovered('a')).toBe(true);
        expect(service.coverageStatus()).toBe('error');
        TestBed.flushEffects();

        recoveredPrograms.set([]);
        TestBed.flushEffects();
        expect(service.statusFor('a')).toBe('loaded');
        expect(service.isCovered('a')).toBe(false);
        expect(service.coverageStatus()).toBe('idle');
        expect(loadCoverage).toHaveBeenCalledTimes(1);
        expect(loadPrograms).toHaveBeenCalledTimes(1);
    });

    it('hides confirmed empty rows during a pending scan while unverified rows stay visible', async () => {
        jest.useFakeTimers();
        try {
            Object.assign(source, { deferredCoverage: true });
            channels.set([channel('a'), channel('b'), channel('c')]);
            TestBed.flushEffects();
            let finish!: (ids: Set<string>) => void;
            loadCoverage.mockImplementation(
                (_window, report) =>
                    new Promise((resolve) => {
                        report?.('a', []);
                        report?.('b', null);
                        finish = resolve;
                    })
            );
            service.setWindow(1000, 2000);
            service.setCoverageRequested(true);
            await jest.advanceTimersByTimeAsync(250);
            expect(service.coverageStatus()).toBe('loading');
            expect(service.isCovered('a')).toBe(false);
            expect(service.isCovered('b')).toBe(true);
            expect(service.isCovered('c')).toBe(true);
            finish(new Set(['b', 'c']));
            await flush();
            expect(service.coverageStatus()).toBe('error');
        } finally {
            jest.useRealTimers();
        }
    });

    it('keeps expired empty rows hidden until a failed recheck leaves them unverified', async () => {
        jest.useFakeTimers();
        try {
            jest.setSystemTime(1000);
            const programsExpireAt = jest.fn().mockReturnValue(2000);
            Object.assign(source, { deferredCoverage: true, programsExpireAt });
            loadCoverage.mockImplementation(async (_window, report) => {
                report?.('a', []);
                return new Set(['b']);
            });
            service.setWindow(1000, 4000);
            service.setCoverageRequested(true);
            await flush();
            expect(service.isCovered('a')).toBe(false);

            jest.setSystemTime(2000);
            let failRecheck!: () => void;
            loadCoverage.mockImplementationOnce(
                (_window, report) =>
                    new Promise((resolve) => {
                        failRecheck = () => {
                            report?.('a', null);
                            resolve(new Set(['a']));
                        };
                    })
            );
            service.refreshExpiredCoverage(2000);
            expect(service.coverageStatus()).toBe('loading');
            expect(service.isCovered('a')).toBe(false);
            failRecheck();
            await flush();
            expect(service.isCovered('a')).toBe(true);
            expect(service.coverageStatus()).toBe('error');
            jest.setSystemTime(62_000);
            service.refreshExpiredCoverage(62_000);
            await flush();
            expect(
                loadCoverage.mock.calls[2][0].channels.map(({ id }) => id)
            ).toEqual(['a']);
            expect(service.isCovered('a')).toBe(false);
            expect(service.coverageStatus()).toBe('idle');
        } finally {
            jest.useRealTimers();
        }
    });

    it.each([true, false])(
        'rechecks expired coverage outside the viewport (now has programmes: %s)',
        async (hasProgrammes) => {
            jest.useFakeTimers();
            try {
                jest.setSystemTime(1000);
                Object.assign(source, {
                    deferredCoverage: true,
                    programsExpireAt: (id: string) =>
                        id === 'a' && Date.now() < 2000 ? 2000 : 3000,
                });
                loadCoverage.mockImplementationOnce(async (_window, report) => {
                    report?.('a', hasProgrammes ? [] : [programFor('a')]);
                    report?.('b', []);
                    return new Set(hasProgrammes ? [] : ['a']);
                });
                service.setWindow(1000, 4000);
                service.setCoverageRequested(true);
                await flush();
                expect(service.isCovered('a')).toBe(!hasProgrammes);
                expect(service.isCovered('b')).toBe(false);

                jest.setSystemTime(2000);
                loadCoverage.mockImplementationOnce(async (_window, report) => {
                    report?.('a', hasProgrammes ? [programFor('a')] : []);
                    return new Set(hasProgrammes ? ['a'] : []);
                });
                service.refreshExpiredCoverage(2000);
                service.refreshExpiredCoverage(2000);
                await flush();
                expect(loadCoverage).toHaveBeenCalledTimes(2);
                expect(
                    loadCoverage.mock.calls[1][0].channels.map(({ id }) => id)
                ).toEqual(['a']);
                expect(loadPrograms).not.toHaveBeenCalled();
                expect(service.isCovered('a')).toBe(hasProgrammes);
                expect(service.isCovered('b')).toBe(false);
            } finally {
                jest.useRealTimers();
            }
        }
    );

    it('paces coverage rechecks and rotates through expired channels', async () => {
        const rows = Array.from({ length: 40 }, (_, index) =>
            channel(`sample-${index}`)
        );
        channels.set(rows);
        TestBed.flushEffects();
        Object.assign(source, {
            deferredCoverage: true,
            programsExpireAt: () => 2000,
        });
        loadCoverage.mockImplementation(async ({ channels }, report) => {
            for (const { id } of channels) report?.(id, []);
            return new Set();
        });
        service.setWindow(1000, 4000);
        service.setCoverageRequested(true);
        await flush();
        expect(loadCoverage.mock.calls[0][0].channels).toEqual(rows);

        service.refreshExpiredCoverage(2000);
        await flush();
        service.refreshExpiredCoverage(61_999);
        expect(loadCoverage).toHaveBeenCalledTimes(2);
        expect(loadCoverage.mock.calls[1][0].channels).toEqual(
            rows.slice(0, 12)
        );

        service.refreshExpiredCoverage(62_000);
        await flush();
        expect(loadCoverage.mock.calls[2][0].channels).toEqual(
            rows.slice(12, 24)
        );
    });

    it.each([true, false])(
        'shows an incomplete scan and applies a successful retry (scan first: %s)',
        async (scanFirst) => {
            Object.assign(source, { deferredCoverage: true });
            let finish!: (ids: Set<string>) => void;
            loadCoverage.mockImplementation(
                (_window, report) =>
                    new Promise((resolve) => {
                        report?.('a', null);
                        report?.('b', []);
                        finish = resolve;
                    })
            );
            service.setWindow(1000, 2000);
            service.setCoverageRequested(true);
            if (scanFirst) {
                finish(new Set(['a']));
                await flush();
                expect(service.coverageStatus()).toBe('error');
                expect(service.isCovered('a')).toBe(true);
                expect(service.isCovered('b')).toBe(false);
            }

            loadPrograms.mockResolvedValue(new Map([['a', []]]));
            service.ensureLoaded([channels()[0]]);
            await flush();
            if (!scanFirst) {
                finish(new Set(['a']));
                await flush();
            }
            expect(service.coverageStatus()).toBe('idle');
            expect(service.isCovered('a')).toBe(false);
        }
    );

    it('aborts visible-row work and invalidates cached programmes after a source revision', async () => {
        let finish!: (programs: Map<string, EpgProgram[]>) => void;
        loadPrograms
            .mockResolvedValueOnce(new Map([['a', [programFor('a')]]]))
            .mockImplementationOnce(
                () => new Promise((resolve) => (finish = resolve))
            );
        service.setWindow(1000, 2000);
        service.ensureLoaded([channels()[0]]);
        await flush();
        expect(service.programsFor('a')).toHaveLength(1);
        service.ensureLoaded([channels()[1]]);
        const request = loadPrograms.mock.calls[1][0] as {
            signal: AbortSignal;
        };
        revision.update((value) => value + 1);
        TestBed.flushEffects();
        expect(request.signal.aborted).toBe(true);
        finish(new Map([['b', [programFor('b')]]]));
        await flush();
        expect(service.programsFor('a')).toEqual([]);
        expect(service.programsFor('b')).toEqual([]);
        expect(service.statusFor('a')).toBe('idle');
    });

    it('retires pending per-stream requests when the rows scroll out of range', async () => {
        Object.assign(source, { programBatchSize: 1 });
        let finish!: (programs: Map<string, EpgProgram[]>) => void;
        loadPrograms.mockImplementationOnce(
            () => new Promise((resolve) => (finish = resolve))
        );
        loadPrograms.mockResolvedValue(new Map([['b', [programFor('b')]]]));
        service.setWindow(1000, 2000);
        service.ensureLoaded([channels()[0]]);
        const first = loadPrograms.mock.calls[0][0] as { signal: AbortSignal };
        service.ensureLoaded([channels()[1]]);
        finish(new Map([['a', [programFor('a')]]]));
        await flush();
        expect(first.signal.aborted).toBe(true);
        expect(service.statusFor('a')).toBe('idle');
        expect(service.programsFor('a')).toEqual([]);
        expect(service.programsFor('b')).toHaveLength(1);
    });

    // 5-GUIDE-ROUVRIR-PLEIN-F5: a closed guide stays built.
    it('asks for nothing while the guide is closed, then for what was cut or forgotten', async () => {
        let expiresAt = Infinity;
        Object.assign(source, {
            programBatchSize: 1,
            programsExpireAt: () => expiresAt,
        });
        loadPrograms
            .mockResolvedValueOnce(new Map([['a', [programFor('a')]]]))
            .mockReturnValue(new Promise(() => undefined));
        const asked = () =>
            loadPrograms.mock.calls.map(
                ([window]) =>
                    (window as { channels: EpgGuideChannel[] }).channels[0].id
            );
        const rows = channels().slice(0, 2);
        service.setWindow(1000, 2000);
        service.ensureLoaded(rows);
        await flush();
        const cut = loadPrograms.mock.calls[1][0] as { signal: AbortSignal };

        service.rest();
        expect(cut.signal.aborted).toBe(true);
        service.ensureLoaded(rows);
        expect(asked()).toEqual(['a', 'b']);
        service.resume();
        service.ensureLoaded(rows);
        expect(asked()).toEqual(['a', 'b', 'b']);

        // Another guide imported meanwhile: the host holds nothing any more.
        service.rest();
        expiresAt = 0;
        service.resume();
        service.ensureLoaded(rows);
        expect(asked()).toEqual(['a', 'b', 'b', 'a', 'b']);
        expect(service.programsFor('a')).toHaveLength(1);
    });

    it('drops completed per-stream rows outside the rendered range', async () => {
        Object.assign(source, {
            programBatchSize: 1,
            programsExpireAt: () => Infinity,
        });
        const [first, second] = channels();
        loadPrograms
            .mockResolvedValueOnce(new Map([['a', [programFor('a')]]]))
            .mockResolvedValueOnce(new Map([['b', [programFor('b')]]]))
            .mockResolvedValueOnce(new Map([['a', [programFor('a')]]]));
        service.setWindow(1000, 2000);
        service.ensureLoaded([first]);
        await flush();
        expect(service.statusFor('a')).toBe('loaded');
        service.ensureLoaded([second]);
        await flush();
        expect(service.programsFor('a')).toEqual([]);
        expect(service.statusFor('a')).toBe('idle');
        expect(service.programsFor('b')).toHaveLength(1);
        service.ensureLoaded([first]);
        await flush();
        expect(service.programsFor('a')).toHaveLength(1);
        expect(loadPrograms).toHaveBeenCalledTimes(3);
    });

    it('reports "none" for channels without an EPG key and never requests them', async () => {
        loadPrograms.mockResolvedValue(new Map());
        service.setWindow(1_000, 2_000);
        service.ensureLoaded(channels());
        await flush();
        expect(service.statusFor('c')).toBe('none');
        const requested = loadPrograms.mock.calls[0][0] as {
            channels: EpgGuideChannel[];
        };
        expect(requested.channels.map((item) => item.id)).toEqual(['a', 'b']);
    });

    it('loads visible rows once, in chunks, and exposes their programmes', async () => {
        const many = Array.from({ length: EPG_GUIDE_LOAD_CHUNK + 5 }, (_, i) =>
            channel(`ch-${i}`)
        );
        channels.set(many);
        loadPrograms.mockImplementation(async (window) => {
            const { channels: requested } = window as {
                channels: EpgGuideChannel[];
            };
            return new Map(
                requested.map((item) => [item.id, [programFor(item.id)]])
            );
        });
        service.setWindow(1_000, 2_000);
        service.ensureLoaded(many);
        expect(service.statusFor('ch-0')).toBe('loading');
        await flush();
        expect(loadPrograms).toHaveBeenCalledTimes(2);
        expect(service.statusFor('ch-0')).toBe('loaded');
        expect(service.programsFor('ch-0')[0].title).toBe('ch-0 show');
        service.ensureLoaded(many);
        expect(loadPrograms).toHaveBeenCalledTimes(2);
    });

    it('drops responses that belong to a previous window', async () => {
        let resolveFirst!: (value: Map<string, EpgProgram[]>) => void;
        loadPrograms.mockImplementationOnce(
            () => new Promise((resolve) => (resolveFirst = resolve))
        );
        loadPrograms.mockResolvedValueOnce(new Map());
        service.setWindow(1_000, 2_000);
        service.ensureLoaded(channels());
        service.setWindow(3_000, 4_000);
        service.ensureLoaded(channels());
        resolveFirst(new Map([['a', [programFor('a')]]]));
        await flush();
        expect(service.programsFor('a')).toEqual([]);
    });

    it('retries a failed row when it returns to the viewport without retrying visible rows repeatedly', async () => {
        loadPrograms.mockRejectedValue(new Error('ipc down'));
        service.setWindow(1_000, 2_000);
        service.ensureLoaded(channels());
        await flush();
        expect(service.statusFor('a')).toBe('error');
        service.ensureLoaded(channels());
        expect(loadPrograms).toHaveBeenCalledTimes(1);
        service.ensureLoaded([]);
        loadPrograms.mockResolvedValue(new Map([['a', []]]));
        service.ensureLoaded([channels()[0]]);
        await flush();
        expect(loadPrograms).toHaveBeenCalledTimes(2);
        expect(service.statusFor('a')).toBe('loaded');
        expect(service.programsFor('a')).toEqual([]);
    });

    it('keeps rendered programmes on a failed refresh and retries after a delay', async () => {
        jest.useFakeTimers({ now: 1000 });
        try {
            const programsExpireAt = jest.fn().mockReturnValue(2000);
            Object.assign(source, { programsExpireAt });
            const row = channels()[0];
            const original = programFor('a');
            const refreshed = {
                ...original,
                title: 'Synthetic Refreshed Programme',
            };
            loadPrograms
                .mockResolvedValueOnce(new Map([['a', [original]]]))
                .mockResolvedValueOnce(new Map())
                .mockResolvedValueOnce(new Map([['a', [refreshed]]]));
            service.setWindow(1000, 2000);
            service.ensureLoaded([row]);
            await flush();
            service.ensureLoaded([row]);
            expect(loadPrograms).toHaveBeenCalledTimes(1);
            jest.setSystemTime(2000);
            service.ensureLoaded([row]);
            await flush();
            expect(loadPrograms).toHaveBeenCalledTimes(2);
            expect(service.programsFor('a')).toEqual([original]);
            expect(service.statusFor('a')).toBe('loaded');
            jest.setSystemTime(31_999);
            service.ensureLoaded([row]);
            expect(loadPrograms).toHaveBeenCalledTimes(2);
            jest.setSystemTime(32_000);
            programsExpireAt.mockReturnValue(60_000);
            service.ensureLoaded([row]);
            await flush();
            expect(loadPrograms).toHaveBeenCalledTimes(3);
            expect(service.programsFor('a')).toEqual([refreshed]);
        } finally {
            jest.useRealTimers();
        }
    });

    // 5-GUIDE-ROUVERT-LIGNES-VIDES-F5: opened again, the guide was empty rows
    // for up to 200 ms while it held their programmes.
    it('shows at once what the host already read, and reads an old answer again behind', async () => {
        jest.useFakeTimers({ now: 1000 });
        try {
            const [first, old] = [programFor('a'), programFor('b')];
            const known = new Map([
                ['a', [first]],
                ['b', [old]],
                ['c', []],
            ]);
            const expiry = new Map([['a', 60_000]]);
            const knownPrograms = jest.fn((id: string) => known.get(id));
            Object.assign(source, {
                deferredCoverage: true,
                programBatchSize: 1,
                knownPrograms,
                programsExpireAt: (id: string) => expiry.get(id) ?? 0,
            });
            channels.set(['a', 'b', 'c', 'd'].map((id) => channel(id)));
            TestBed.flushEffects();
            loadCoverage.mockReturnValue(new Promise(() => undefined));
            const answers = new Map<string, () => void>();
            // The others fail.
            const served = new Map<string, EpgProgram[]>([['c', []]]);
            loadPrograms.mockImplementation(
                (window) =>
                    new Promise((resolve) => {
                        const [{ id }] = (
                            window as { channels: EpgGuideChannel[] }
                        ).channels;
                        answers.set(id, () => {
                            const programs = served.get(id);
                            if (!programs) return resolve(new Map());
                            expiry.set(id, 60_000);
                            resolve(new Map([[id, programs]]));
                        });
                    })
            );
            const shown = () =>
                channels().map(({ id }) => [
                    service.statusFor(id),
                    service.programsFor(id),
                ]);

            service.setWindow(1000, 4000);
            service.setCoverageRequested(true);
            service.ensureLoaded(channels());
            const full = [
                ['loaded', [first]],
                ['loaded', [old]],
                ['loaded', []],
            ];
            expect(shown()).toEqual([...full, ['loading', []]]);
            expect(knownPrograms).toHaveBeenCalledWith('a', {
                fromMs: 1000,
                toMs: 4000,
            });
            expect([...answers.keys()]).toEqual(['b', 'c', 'd']);
            service.ensureLoaded(channels());
            expect(loadPrograms).toHaveBeenCalledTimes(3);

            // An old empty answer hides nothing; the new one does.
            await jest.advanceTimersByTimeAsync(250);
            expect(service.isCovered('c')).toBe(true);
            answers.forEach((answer) => answer());
            await jest.advanceTimersByTimeAsync(250);
            expect(service.isCovered('c')).toBe(false);
            // Its reading failed: the old programmes stay.
            expect(shown()).toEqual([...full, ['error', []]]);

            // 5-GUIDE-LIGNES-DU-PC-DERRIERE-LE-FOURNISSEUR-F5: another list,
            // none of it read yet. What the host has fills its rows in one
            // reading, ahead of their answers, each asked for once all the
            // same; one answered meanwhile keeps its own.
            const finish: Array<() => Promise<void>> = [];
            const readKnownPrograms = jest.fn(
                (rows: readonly EpgGuideChannel[]) =>
                    new Promise<void>((resolve) =>
                        finish.push(() => {
                            for (const { id } of rows)
                                if (id !== 'g') known.set(id, [programFor(id)]);
                            resolve();
                            return flush();
                        })
                    )
            );
            const orderPrograms = jest.fn();
            Object.assign(source, { readKnownPrograms, orderPrograms });
            const ordered = () =>
                orderPrograms.mock.calls.map(([ids]) => ids.join(''));
            const answer = { ...programFor('f'), title: 'Answered first' };
            served.set('f', [answer]);
            channels.set([...'efghijkl'].map((id) => channel(id)));
            TestBed.flushEffects();
            loadPrograms.mockClear();
            const at = (from: number, to: number) => channels().slice(from, to);
            service.ensureLoaded(at(0, 3));
            answers.get('f')?.();
            await flush();
            await finish[0]();
            expect(shown().slice(0, 4)).toEqual([
                ['loaded', [programFor('e')]],
                ['loaded', [answer]],
                ['loading', []],
                ['idle', []],
            ]);

            // 5-GUIDE-DEFILE-LIGNES-DU-PC-ATTENDENT-F5: a jump, half a screen
            // in one step, and what the host has of its rows is read at once.
            const { knownReading } = service;
            const list = (scrollTop: number) => ({
                clientHeight: 400,
                scrollTop,
            });
            const move = (scrollTop: number, wanted = channels()) =>
                knownReading.moved(list(scrollTop), () => wanted);
            const isRead = (times: number) =>
                expect(readKnownPrograms).toHaveBeenCalledTimes(times);
            move(200);
            service.ensureLoaded(at(0, 4));
            isRead(2);
            // 5-GUIDE-ARRET-LIGNES-CACHEES-D-ABORD-F5: nor do the answers of
            // those already there come before the ones on screen.
            expect(ordered()).toEqual(['efg', 'efgh']);
            // Soon after it the wheel: nothing on the way, neither read nor
            // shown, not even that reading once it is over.
            await jest.advanceTimersByTimeAsync(199);
            move(300);
            service.ensureLoaded(at(3, 5));
            await finish[1]();
            await jest.advanceTimersByTimeAsync(199);
            move(400, [...at(5, 7), ...at(3, 4)]);
            service.ensureLoaded([...at(3, 4), ...at(5, 7)]);
            // Sideways is no step, nor is a place the guide gives its list.
            await jest.advanceTimersByTimeAsync(199);
            move(400.4);
            knownReading.placed(list(90));
            move(90);
            isRead(2);
            expect(ordered()).toHaveLength(2);
            expect(shown()[3]).toEqual(['loading', []]);
            // Still again: that reading is shown, the rows there alone read.
            // The answers awaited come for those on screen first.
            await jest.advanceTimersByTimeAsync(1);
            expect(ordered().slice(2)).toEqual(['jkh']);
            expect(shown()[3]).toEqual(['loaded', [programFor('h')]]);
            // One reading at a time: a row that comes meanwhile waits for it.
            service.ensureLoaded(at(3, 7));
            isRead(3);
            await finish[2]();
            await finish[3]();
            // One notch alone is no jump.
            move(190);
            service.ensureLoaded(at(3, 8));
            isRead(4);
            await jest.advanceTimersByTimeAsync(200);
            await finish[4]();
            expect(shown().slice(4)).toEqual(
                ['i', 'j', 'k', 'l'].map((id) => ['loaded', [programFor(id)]])
            );
            const day = { fromMs: 1000, toMs: 4000 };
            expect(readKnownPrograms.mock.calls).toEqual([
                [at(0, 3), day],
                [at(3, 4), day],
                [at(5, 7), day],
                [at(4, 5), day],
                [at(7, 8), day],
            ]);
            expect(loadPrograms).toHaveBeenCalledTimes(9);

            // Other days, each before the last is shown: read while the
            // guide was scrolled, or read too late, it never is.
            const open = (fromMs: number) => {
                known.clear();
                service.setWindow(fromMs, fromMs + 3000);
                service.ensureLoaded(channels());
            };
            open(4000);
            move(90);
            await finish[5]();
            open(7000);
            open(10_000);
            await finish[6]();
            move(190);
            await jest.advanceTimersByTimeAsync(200);
            expect(service.statusFor('e')).toBe('loading');
            await finish[7]();
            expect(service.programsFor('e')).toEqual([programFor('e')]);
        } finally {
            jest.useRealTimers();
        }
    });

    it.each([true, false])(
        'removes a recovered empty row when coverage resolves first: %s',
        async (coverageFirst) => {
            Object.assign(source, {
                deferredCoverage: true,
                programBatchSize: 1,
            });
            let finishCoverage!: (ids: Set<string>) => void;
            loadCoverage.mockImplementation(
                () => new Promise((resolve) => (finishCoverage = resolve))
            );
            const row = channels()[0];
            loadPrograms
                .mockResolvedValueOnce(new Map())
                .mockResolvedValueOnce(new Map([['a', []]]));
            service.setWindow(1000, 2000);
            service.setCoverageRequested(true);
            service.ensureLoaded([row]);
            await flush();
            if (coverageFirst) {
                finishCoverage(new Set(['a']));
                await flush();
            }
            expect(service.isCovered('a')).toBe(true);
            service.ensureLoaded([]);
            service.ensureLoaded([row]);
            await flush();
            if (!coverageFirst) {
                service.ensureLoaded([]);
                finishCoverage(new Set(['a']));
                await flush();
            }
            expect(service.isCovered('a')).toBe(false);
        }
    );

    it('loads coverage for the whole scope when the window is set and answers isCovered', async () => {
        loadCoverage.mockResolvedValue(new Set(['a']));
        expect(service.coverageLoaded()).toBe(false);
        expect(service.isCovered('b')).toBe(true);
        service.setWindow(1_000, 2_000);
        await flush();
        expect(loadCoverage).toHaveBeenCalledTimes(1);
        expect(service.coverageLoaded()).toBe(true);
        expect(service.isCovered('a')).toBe(true);
        expect(service.isCovered('b')).toBe(false);
        expect(service.isCovered('c')).toBe(false);
    });

    it('resets programmes and coverage when the scope channels change', async () => {
        loadPrograms.mockResolvedValue(new Map([['a', [programFor('a')]]]));
        service.setWindow(1_000, 2_000);
        service.ensureLoaded(channels());
        await flush();
        expect(service.programsFor('a')).toHaveLength(1);
        const callsBefore = loadCoverage.mock.calls.length;
        channels.set([channel('a'), channel('z')]);
        TestBed.flushEffects();
        await flush();
        expect(service.statusFor('a')).toBe('idle');
        expect(loadCoverage.mock.calls.length).toBe(callsBefore + 1);
        const requested = loadCoverage.mock.calls[callsBefore][0];
        const requestedIds = requested.channels.map((item) => item.id);
        expect(requestedIds).toContain('z');
        expect(requestedIds).not.toContain('b');
    });

    it('does not re-invalidate or drop an in-flight load when the effect flushes again with unchanged channels', async () => {
        loadPrograms.mockResolvedValue(new Map([['a', [programFor('a')]]]));
        service.setWindow(1_000, 2_000);
        service.ensureLoaded(channels());
        TestBed.flushEffects();
        await flush();
        expect(loadCoverage).toHaveBeenCalledTimes(1);
        expect(service.programsFor('a')).toHaveLength(1);
    });

    it('leaves coverage unknown when a coverage chunk rejects', async () => {
        loadCoverage.mockRejectedValue(new Error('coverage down'));
        service.setWindow(1_000, 2_000);
        await flush();
        expect(service.coverageLoaded()).toBe(false);
        expect(service.isCovered('b')).toBe(true);
    });

    it('treats an empty-string epgKey the same as null', async () => {
        channels.set([channel('a'), channel('empty', '')]);
        loadPrograms.mockResolvedValue(new Map());
        service.setWindow(1_000, 2_000);
        service.ensureLoaded(channels());
        await flush();
        expect(service.statusFor('empty')).toBe('none');
        const requestedPrograms = loadPrograms.mock.calls[0][0] as {
            channels: EpgGuideChannel[];
        };
        expect(requestedPrograms.channels.map((item) => item.id)).not.toContain(
            'empty'
        );
        const requestedCoverage = loadCoverage.mock.calls[0][0];
        expect(requestedCoverage.channels.map((item) => item.id)).not.toContain(
            'empty'
        );
    });
});
