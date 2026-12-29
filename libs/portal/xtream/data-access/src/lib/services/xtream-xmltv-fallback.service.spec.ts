import { TestBed } from '@angular/core/testing';
import { SettingsStore } from '@iptvnator/services';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { XtreamXmltvFallbackService } from './xtream-xmltv-fallback.service';

jest.mock('@iptvnator/portal/shared/util', () => ({
    createLogger: () => ({
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
    }),
}));

describe('XtreamXmltvFallbackService', () => {
    type Bridge = {
        getChannelPrograms: jest.Mock<Promise<EpgProgram[]>, [string]>;
        getCurrentProgramsBatch: jest.Mock<
            Promise<Record<string, EpgProgram | null>>,
            [string[], { nowMs?: number }?]
        >;
        getEpgProgramCoverage: jest.Mock<
            Promise<string[]>,
            [{ channelIds: string[]; fromMs: number; toMs: number }]
        >;
        getEpgProgramsForChannels: jest.Mock<
            Promise<Record<string, EpgProgram[]>>,
            [{ channelIds: string[]; fromMs: number; toMs: number }]
        >;
    };

    let bridge: Bridge;
    let epgOffsetMinutes = 0;
    const originalElectron = (window as { electron?: unknown }).electron;

    beforeEach(() => {
        epgOffsetMinutes = 0;
        bridge = {
            getChannelPrograms: jest.fn(),
            getCurrentProgramsBatch: jest.fn(),
            getEpgProgramCoverage: jest.fn(),
            getEpgProgramsForChannels: jest.fn(),
        };
        (window as { electron?: unknown }).electron = bridge;
    });

    afterEach(() => {
        if (originalElectron === undefined) {
            delete (window as { electron?: unknown }).electron;
        } else {
            (window as { electron?: unknown }).electron = originalElectron;
        }
    });

    function makeService(): XtreamXmltvFallbackService {
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            providers: [
                XtreamXmltvFallbackService,
                {
                    provide: SettingsStore,
                    useValue: {
                        resolvedEpgOffsetMinutes: () => epgOffsetMinutes,
                    },
                },
            ],
        });
        return TestBed.inject(XtreamXmltvFallbackService);
    }

    it('names the guide ids with a programme on this PC, every request within its cap, none when it fails', async () => {
        const service = makeService();
        const ids = Array.from(
            { length: 1500 },
            (_, index) => `sample.${index}`
        );
        bridge.getEpgProgramCoverage.mockImplementation(
            async ({ channelIds }) => [channelIds[0]]
        );

        const found = await service.idsOnThisPc([null, ' ', ...ids, ids[0]]);

        expect([...found]).toEqual(['sample.0', 'sample.1000']);
        const asked = bridge.getEpgProgramCoverage.mock.calls.map(
            ([request]) => request
        );
        expect(asked.map(({ channelIds }) => channelIds.length)).toEqual([
            1000, 500,
        ]);
        expect(asked[0].toMs - asked[0].fromMs).toBe(24 * 60 * 60 * 1000);

        bridge.getEpgProgramCoverage.mockRejectedValue(new Error('locked'));
        const whenItFails = await service.idsOnThisPc(ids);
        expect(whenItFails.size).toBe(0);
    });

    it('uses uploaded XMLTV after provider failure and preserves the error when XMLTV is empty', async () => {
        const service = makeService();
        const providerError = new Error('Invalid full EPG listing');
        const fetchProvider = jest.fn().mockRejectedValue(providerError);
        const channel = 'sample.guide';
        bridge.getChannelPrograms
            .mockResolvedValueOnce([
                {
                    channel,
                    start: '2026-05-07T08:00:00Z',
                    stop: '2026-05-07T09:00:00Z',
                    title: 'Synthetic Programme',
                    desc: null,
                    category: null,
                },
            ])
            .mockResolvedValueOnce([]);
        const args = {
            epgChannelId: channel,
            preferUploaded: false,
            fetchProvider,
        };
        await expect(service.resolveCurrentEpg(args)).resolves.toEqual([
            expect.objectContaining({
                channel_id: channel,
                title: 'Synthetic Programme',
            }),
        ]);
        await expect(service.resolveCurrentEpg(args)).rejects.toBe(
            providerError
        );
    });

    it.each([true, false])(
        'reports unavailable XMLTV when the provider is empty (uploaded first: %s)',
        async (preferUploaded) => {
            const service = makeService();
            const error = new Error('XMLTV schedule unavailable');
            bridge.getChannelPrograms.mockRejectedValue(error);
            const fetchProvider = jest.fn().mockResolvedValue([]);
            const args = {
                epgChannelId: 'synthetic.channel',
                preferUploaded,
                fetchProvider,
            };
            await expect(service.resolveCurrentEpg(args)).rejects.toBe(error);
            expect(bridge.getChannelPrograms).toHaveBeenCalledWith(
                'synthetic.channel',
                { rejectOnError: true }
            );
            const items = [{ title: 'Synthetic Programme' }];
            fetchProvider.mockResolvedValue(items);
            await expect(service.resolveCurrentEpg(args)).resolves.toEqual(
                items
            );
        }
    );

    describe('while the provider answers', () => {
        const here = {
            channel: 'sample.guide',
            start: '2026-05-07T08:00:00Z',
            stop: '2026-05-07T09:00:00Z',
            title: 'On This PC',
            desc: null,
            category: null,
        };
        const theirs = [{ title: 'From The Provider' }] as never;
        const settled = () => new Promise((resolve) => setTimeout(resolve));

        function resolve(signal?: AbortSignal) {
            let answer!: (items: never) => void;
            const order: string[] = [];
            const meanwhile = jest.fn();
            const service = makeService();
            const read = bridge.getChannelPrograms.getMockImplementation();
            bridge.getChannelPrograms.mockImplementation((id) => {
                order.push('this PC');
                return read ? read(id) : Promise.resolve([here]);
            });
            const result = service.resolveCurrentEpg({
                epgChannelId: 'sample.guide',
                preferUploaded: false,
                signal,
                meanwhile,
                fetchProvider: () => {
                    order.push('provider');
                    return new Promise((done) => (answer = done));
                },
            });
            return { answer, meanwhile, order, result };
        }

        it('gives this PC’s programmes, read once and after the provider was asked', async () => {
            const { answer, meanwhile, order, result } = resolve();
            await settled();
            expect(meanwhile).toHaveBeenCalledTimes(1);
            expect(meanwhile.mock.calls[0][0]).toEqual([
                expect.objectContaining({ title: 'On This PC' }),
            ]);

            answer([] as never);
            // Nothing there: the same read is the answer, not a second one.
            expect(await result).toBe(meanwhile.mock.calls[0][0]);
            expect(order).toEqual(['provider', 'this PC']);
        });

        it('gives nothing once the provider answered, or the reader left', async () => {
            let found!: (programs: EpgProgram[]) => void;
            bridge.getChannelPrograms.mockImplementation(
                () => new Promise((done) => (found = done))
            );
            const { answer, meanwhile, result } = resolve();
            answer(theirs);
            expect(await result).toBe(theirs);
            found([here]);
            await settled();
            expect(meanwhile).not.toHaveBeenCalled();

            const reader = new AbortController();
            const left = resolve(reader.signal);
            reader.abort();
            found([here]);
            await settled();
            expect(left.meanwhile).not.toHaveBeenCalled();
        });

        it('leaves a failed read to the fallback', async () => {
            const locked = Promise.reject(new Error('locked'));
            const then = jest.spyOn(locked, 'then');
            const read = jest
                .spyOn(
                    XtreamXmltvFallbackService.prototype,
                    'getProgramsForChannel'
                )
                .mockReturnValue(locked);
            const { answer, meanwhile, result } = resolve();
            await settled();
            // Heard where it is read: no error left for nobody.
            await expect(then.mock.results[0].value).resolves.toBeUndefined();
            answer(theirs);
            expect(await result).toBe(theirs);
            expect(meanwhile).not.toHaveBeenCalled();
            expect(read).toHaveBeenCalledTimes(1);
            read.mockRestore();
        });
    });

    it('returns [] when window.electron bridge is unavailable', async () => {
        delete (window as { electron?: unknown }).electron;
        const service = makeService();

        await expect(service.getProgramsForChannel('rtl.de')).resolves.toEqual(
            []
        );
        await expect(
            service.getCurrentProgramsBatch(['rtl.de'])
        ).resolves.toEqual({});
        expect(bridge.getChannelPrograms).not.toHaveBeenCalled();
        expect(bridge.getCurrentProgramsBatch).not.toHaveBeenCalled();
    });

    it('maps EpgProgram rows to EpgItem with timestamp pairs preserved', async () => {
        const service = makeService();
        const program: EpgProgram = {
            channel: 'rtl.de',
            start: '2026-05-07T08:00:00Z',
            stop: '2026-05-07T09:00:00Z',
            startTimestamp: 1778155200,
            stopTimestamp: 1778158800,
            title: 'Tagesschau',
            desc: 'News',
            category: null,
        };
        bridge.getChannelPrograms.mockResolvedValue([program]);

        const items = await service.getProgramsForChannel('rtl.de');

        expect(items).toHaveLength(1);
        expect(items[0]).toMatchObject({
            channel_id: 'rtl.de',
            title: 'Tagesschau',
            description: 'News',
            start: '2026-05-07T08:00:00Z',
            stop: '2026-05-07T09:00:00Z',
            end: '2026-05-07T09:00:00Z',
            start_timestamp: '1778155200',
            stop_timestamp: '1778158800',
        });

        // Several channels at once: the same, in one request for them all.
        const hours = { fromMs: 1_778_112_000_000, toMs: 1_778_198_400_000 };
        const read = () =>
            service.getProgramsForChannels(
                [' rtl.de ', 'rtl.de', null, '', 'none.here'],
                hours
            );
        bridge.getEpgProgramsForChannels.mockResolvedValueOnce({
            'rtl.de': [program],
            'none.here': [],
        });
        expect([...(await read())]).toEqual([['rtl.de', items]]);
        expect(bridge.getEpgProgramsForChannels.mock.calls).toEqual([
            [{ channelIds: ['rtl.de', 'none.here'], ...hours }],
        ]);
        bridge.getEpgProgramsForChannels.mockRejectedValueOnce(
            new Error('locked')
        );
        expect((await read()).size).toBe(0);
    });

    it('derives timestamps from ISO strings when startTimestamp is missing', async () => {
        const service = makeService();
        bridge.getChannelPrograms.mockResolvedValue([
            {
                channel: 'rtl.de',
                start: '2026-05-07T08:00:00Z',
                stop: '2026-05-07T09:00:00Z',
                title: 'X',
                desc: null,
                category: null,
            },
        ]);

        const items = await service.getProgramsForChannel('rtl.de');

        expect(Number(items[0].start_timestamp)).toBe(
            Math.floor(Date.parse('2026-05-07T08:00:00Z') / 1000)
        );
        expect(Number(items[0].stop_timestamp)).toBe(
            Math.floor(Date.parse('2026-05-07T09:00:00Z') / 1000)
        );
    });

    it('skips empty / nullish channel IDs in batch lookup', async () => {
        const service = makeService();
        bridge.getCurrentProgramsBatch.mockResolvedValue({
            'rtl.de': {
                channel: 'rtl.de',
                start: '2026-05-07T08:00:00Z',
                stop: '2026-05-07T09:00:00Z',
                title: 'Show',
                desc: null,
                category: null,
            },
        });

        const result = await service.getCurrentProgramsBatch([
            'rtl.de',
            '',
            null,
            undefined,
            '   ',
        ]);

        expect(bridge.getCurrentProgramsBatch).toHaveBeenCalledWith(
            ['rtl.de'],
            {
                nowMs: expect.any(Number),
            }
        );
        expect(Object.keys(result)).toEqual(['rtl.de']);
    });

    it('asks the bridge for programmes airing at the provider clock under a display offset', async () => {
        jest.useFakeTimers();
        jest.setSystemTime(new Date('2026-05-23T10:30:00.000Z'));
        try {
            epgOffsetMinutes = 60;
            const service = makeService();
            bridge.getCurrentProgramsBatch.mockResolvedValue({});

            await service.getCurrentProgramsBatch(['rtl.de']);

            expect(bridge.getCurrentProgramsBatch).toHaveBeenCalledWith(
                ['rtl.de'],
                { nowMs: Date.parse('2026-05-23T09:30:00.000Z') }
            );
        } finally {
            jest.useRealTimers();
        }
    });

    it('uses getChannelPrograms even when getCurrentProgramsBatch is missing', async () => {
        (window as { electron?: unknown }).electron = {
            getChannelPrograms: bridge.getChannelPrograms,
        };
        const service = makeService();
        bridge.getChannelPrograms.mockResolvedValue([
            {
                channel: 'rtl.de',
                start: '2026-05-07T08:00:00Z',
                stop: '2026-05-07T09:00:00Z',
                title: 'Tagesschau',
                desc: null,
                category: null,
            },
        ]);

        const items = await service.getProgramsForChannel('rtl.de');
        const batch = await service.getCurrentProgramsBatch(['rtl.de']);

        expect(items).toHaveLength(1);
        expect(batch).toEqual({});
    });

    it('uses getCurrentProgramsBatch even when getChannelPrograms is missing', async () => {
        (window as { electron?: unknown }).electron = {
            getCurrentProgramsBatch: bridge.getCurrentProgramsBatch,
        };
        const service = makeService();
        bridge.getCurrentProgramsBatch.mockResolvedValue({
            'rtl.de': {
                channel: 'rtl.de',
                start: '2026-05-07T08:00:00Z',
                stop: '2026-05-07T09:00:00Z',
                title: 'Now',
                desc: null,
                category: null,
            },
        });

        const items = await service.getProgramsForChannel('rtl.de');
        const batch = await service.getCurrentProgramsBatch(['rtl.de']);

        expect(items).toEqual([]);
        expect(Object.keys(batch)).toEqual(['rtl.de']);
    });
});
