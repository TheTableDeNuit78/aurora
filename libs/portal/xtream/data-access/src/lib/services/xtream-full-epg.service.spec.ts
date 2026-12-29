import { TestBed } from '@angular/core/testing';
import type { Subject } from 'rxjs';
import {
    EpgSourceSettingsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { XtreamApiService } from './xtream-api.service';
import { XtreamFullEpgService } from './xtream-full-epg.service';
import { XtreamXmltvFallbackService } from './xtream-xmltv-fallback.service';

describe('XtreamFullEpgService', () => {
    const original = window.electron;
    const getEpgMapping = jest.fn<
        Promise<{ epgChannelId: string }>,
        [string]
    >();
    const getFullEpg = jest.fn(async () => []);
    const getProgramsForChannel = jest.fn(async () => []);
    const idsOnThisPc = jest.fn(async () => new Set(['synthetic.here']));
    const getEpgMappingsBatch = jest.fn(async () => ({
        'xtream:synthetic-portal:102': ' synthetic.mapped ',
    }));
    const getProgramsForChannels = jest.fn(
        async () => new Map<string, string[]>()
    );
    let importedFirst = true;
    const credentials = {
        id: 'synthetic-portal',
        serverUrl: 'https://provider.example',
        username: 'sample',
        password: 'sample',
        userAgent: 'Synthetic Client',
    };

    beforeEach(() => {
        jest.clearAllMocks();
        importedFirst = true;
        getEpgMapping.mockResolvedValue({
            epgChannelId: ' synthetic.mapped ',
        });
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: { getEpgMapping, getEpgMappingsBatch },
        });
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsEpgMapping: true },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        preferUploadedEpgOverXtream: () => importedFirst,
                    },
                },
                { provide: XtreamApiService, useValue: { getFullEpg } },
                {
                    provide: XtreamXmltvFallbackService,
                    useValue: {
                        getProgramsForChannel,
                        getProgramsForChannels,
                        idsOnThisPc,
                        resolveCurrentEpg:
                            XtreamXmltvFallbackService.prototype
                                .resolveCurrentEpg,
                    },
                },
            ],
        });
    });

    afterEach(() => {
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: original,
        });
    });

    it('uses the playlist-scoped mapping with the existing source priority and provider credentials', async () => {
        const options = {
            sessionId: 'synthetic-guide-session',
            signal: new AbortController().signal,
        };
        await TestBed.inject(XtreamFullEpgService).load(
            credentials,
            101,
            'synthetic.original',
            options
        );
        expect(getEpgMapping).toHaveBeenCalledWith(
            'xtream:synthetic-portal:101'
        );
        expect(getProgramsForChannel).toHaveBeenCalledWith('synthetic.mapped');
        expect(getFullEpg).toHaveBeenCalledWith(
            expect.objectContaining({ userAgent: credentials.userAgent }),
            101,
            { ...options, suppressErrorLog: true }
        );
    });

    // Idea 44: the version shown has no guide, its sister's is read.
    it('asks the provider for the version lent, unless a guide is tied by hand to the channel itself', async () => {
        const load = () =>
            TestBed.inject(XtreamFullEpgService).load(
                credentials,
                101,
                'synthetic.sister',
                { guideStreamId: 202 }
            );
        getEpgMapping.mockResolvedValue({ epgChannelId: '' });
        await load();
        expect(getEpgMapping).toHaveBeenCalledWith(
            'xtream:synthetic-portal:101'
        );
        expect(getProgramsForChannel).toHaveBeenCalledWith('synthetic.sister');
        expect(getFullEpg).toHaveBeenLastCalledWith(
            expect.anything(),
            202,
            expect.anything()
        );

        getEpgMapping.mockResolvedValue({ epgChannelId: 'synthetic.mapped' });
        await load();
        expect(getFullEpg).toHaveBeenLastCalledWith(
            expect.anything(),
            101,
            expect.anything()
        );
    });

    it('names the channels this PC answers for only while the imported guide comes first', async () => {
        const service = TestBed.inject(XtreamFullEpgService);
        const ids = ['synthetic.here', 'synthetic.away'];

        const here = await service.answeredHere(ids);
        expect(here).toEqual(new Set(['synthetic.here']));
        expect(idsOnThisPc).toHaveBeenCalledWith(ids);

        importedFirst = false;
        expect(service.answeredHere(ids)).toBeNull();
        expect(idsOnThisPc).toHaveBeenCalledTimes(1);

        // Their programmes, whichever comes first: one reading of this PC, the
        // guide tied by hand ahead of the channel's own, no provider.
        const hours = { fromMs: 100_000, toMs: 200_000 };
        const channels = [101, 102, 103].map((streamId) => ({
            streamId,
            epgChannelId: streamId === 103 ? null : 'synthetic.here',
            playlistId: credentials.id,
        }));
        getProgramsForChannels.mockResolvedValueOnce(
            new Map([
                ['synthetic.here', ['own']],
                ['synthetic.mapped', ['tied']],
            ])
        );
        const read = await service.schedulesHere(channels, hours);
        expect([...read]).toEqual([
            [101, ['own']],
            [102, ['tied']],
        ]);
        expect(getProgramsForChannels.mock.calls).toEqual([
            [['synthetic.here', 'synthetic.mapped', null], hours],
        ]);
        expect(channels[1].epgChannelId).toBe('synthetic.here');
        expect(getFullEpg).not.toHaveBeenCalled();
    });

    it('says when the imported guide answered without the provider, and only then', async () => {
        const unpaced = jest.fn();
        const load = () =>
            TestBed.inject(XtreamFullEpgService).load(
                credentials,
                101,
                'synthetic.original',
                { unpaced }
            );

        await load();
        expect(getFullEpg).toHaveBeenCalledWith(expect.anything(), 101, {
            suppressErrorLog: true,
        });
        expect(unpaced).not.toHaveBeenCalled();

        getFullEpg.mockClear();
        getProgramsForChannel.mockResolvedValueOnce([{}] as never);
        await load();
        expect(getFullEpg).not.toHaveBeenCalled();
        expect(unpaced).toHaveBeenCalledTimes(1);
    });

    it('gives the mapped guide of this PC in the meantime, and tells the provider nothing of it', async () => {
        importedFirst = false;
        const here = [{ title: 'On This PC' }];
        const theirs = [{ title: 'From The Provider' }];
        let answer!: (items: never) => void;
        getFullEpg.mockImplementationOnce(
            () => new Promise((resolve) => (answer = resolve))
        );
        getProgramsForChannel.mockResolvedValueOnce(here as never);
        const meanwhile = jest.fn();

        const result = TestBed.inject(XtreamFullEpgService).load(
            credentials,
            101,
            'synthetic.original',
            { meanwhile }
        );
        await new Promise((resolve) => setTimeout(resolve));

        expect(getProgramsForChannel).toHaveBeenCalledWith('synthetic.mapped');
        expect(meanwhile).toHaveBeenCalledWith(here);
        expect(getFullEpg).toHaveBeenCalledWith(expect.anything(), 101, {
            suppressErrorLog: true,
        });
        answer(theirs as never);
        expect(await result).toBe(theirs);
    });

    // 5-DIRECT-PROGRAMME-AUTRE-CHAINE-DEUX-IMAGES-F8
    describe('what is read before the click', () => {
        const here = [{ title: 'On This PC' }] as never;
        const service = () => TestBed.inject(XtreamFullEpgService);
        const rest = (streamId: number) =>
            service().readAhead(credentials.id, streamId, 'synthetic.original');
        const known = (streamId: number) =>
            service().knownAhead(credentials.id, streamId);

        it('is the guide tied by hand to the channel, the provider never asked, and opens it without another read', async () => {
            getProgramsForChannel.mockResolvedValueOnce(here);
            await rest(101);
            expect(getProgramsForChannel).toHaveBeenCalledWith(
                'synthetic.mapped'
            );
            expect(getFullEpg).not.toHaveBeenCalled();
            expect(known(101)).toBe(here);
            expect(service().knownAhead('synthetic-other', 101)).toBeNull();

            const load = () =>
                service().load(credentials, 101, 'synthetic.original');
            expect(await load()).toBe(here);
            expect(getProgramsForChannel).toHaveBeenCalledTimes(1);

            // Tied to another guide since: that one is read.
            getEpgMapping.mockResolvedValue({ epgChannelId: 'synthetic.new' });
            await load();
            expect(getProgramsForChannel).toHaveBeenLastCalledWith(
                'synthetic.new'
            );
        });

        it('is the last channel’s alone, however late another answers', async () => {
            const answers: ((items: never) => void)[] = [];
            const late = () =>
                new Promise<never[]>((resolve) => answers.push(resolve));
            getProgramsForChannel
                .mockImplementationOnce(late)
                .mockImplementationOnce(late);
            const asked = [rest(101), rest(102)];
            await new Promise((resolve) => setTimeout(resolve));
            answers[1](here);
            await asked[1];
            answers[0]([] as never);
            await asked[0];
            expect(known(101)).toBeNull();
            expect(known(102)).toBe(here);
        });

        it.each(['changed$', 'edited$', 'imported$'] as const)(
            'is forgotten once the guides of this PC change: %s',
            async (change) => {
                getProgramsForChannel.mockResolvedValueOnce(here);
                await rest(101);
                const sources = TestBed.inject(EpgSourceSettingsService);
                (sources[change] as Subject<unknown>).next(null);
                expect(known(101)).toBeNull();
            }
        );
    });

    it('does not start a schedule lookup if the consumer leaves before the mapping returns', async () => {
        let finish!: (mapping: { epgChannelId: string }) => void;
        getEpgMapping.mockImplementation(
            () => new Promise((resolve) => (finish = resolve))
        );
        const controller = new AbortController();
        const result = TestBed.inject(XtreamFullEpgService).load(
            credentials,
            101,
            'synthetic.original',
            { signal: controller.signal }
        );
        controller.abort();
        finish({ epgChannelId: 'synthetic.mapped' });
        await expect(result).rejects.toMatchObject({ name: 'AbortError' });
        expect(getProgramsForChannel).not.toHaveBeenCalled();
        expect(getFullEpg).not.toHaveBeenCalled();
    });
});
