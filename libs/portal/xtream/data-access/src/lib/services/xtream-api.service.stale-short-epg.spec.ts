import { TestBed } from '@angular/core/testing';
import { DataService } from '@iptvnator/services';
import { XtreamApiService, XtreamCredentials } from './xtream-api.service';

const mockReaderLoaded = jest.fn();
jest.mock('../xtream-epg-normalizer', () => {
    mockReaderLoaded();
    return jest.requireActual('../xtream-epg-normalizer');
});

/**
 * A panel that keeps serving a short EPG cut hours ago (Direct, 20 Dec 2026 at
 * 20:13: France 2 still on its 14:05 programme): its full schedule is right.
 */
describe('XtreamApiService — a short EPG whose programmes are all over', () => {
    const credentials: XtreamCredentials = {
        serverUrl: 'http://panel.test:8080',
        username: 'user',
        password: 'pass',
    };
    const now = Date.parse('2026-12-20T19:13:00.000Z');
    const programme = (
        title: string,
        fromMinutes: number,
        toMinutes: number
    ) => ({
        id: title,
        title: Buffer.from(title).toString('base64'),
        description: '',
        channel_id: 'france2.fr',
        start_timestamp: String(now / 1000 + fromMinutes * 60),
        stop_timestamp: String(now / 1000 + toMinutes * 60),
    });
    const stale = [
        programme('13h15, le dimanche', -368, -313),
        programme('Un dimanche à la campagne', -313, -198),
    ];
    const schedule = [
        ...stale,
        programme('Journal de 20h', -13, 17),
        programme('20h30 le dimanche', 17, 47),
        programme('Météo', 47, 52),
        programme('Film', 52, 170),
    ];

    let sendIpcEvent: jest.Mock;
    let service: XtreamApiService;
    let answers: Record<string, () => unknown>;

    const titles = (items: { title: string }[]) =>
        items.map(({ title }) => title);
    const actions = () =>
        sendIpcEvent.mock.calls.map(([, payload]) => payload.params.action);

    beforeEach(() => {
        jest.useFakeTimers({ now });
        answers = {
            get_short_epg: () => ({ epg_listings: stale }),
            get_simple_data_table: () => ({ epg_listings: schedule }),
        };
        sendIpcEvent = jest.fn(async (_type, { params }) => ({
            payload: answers[params.action](),
        }));
        TestBed.configureTestingModule({
            providers: [
                XtreamApiService,
                { provide: DataService, useValue: { sendIpcEvent } },
            ],
        });
        service = TestBed.inject(XtreamApiService);
    });

    afterEach(() => jest.useRealTimers());

    it('takes what is on now from the full schedule', async () => {
        const items = await service.getShortEpg(credentials, 2, 3);

        expect(titles(items)).toEqual([
            'Journal de 20h',
            '20h30 le dimanche',
            'Météo',
        ]);
        expect(actions()).toEqual(['get_short_epg', 'get_simple_data_table']);
    });

    it('asks nothing more while one programme is still on, or none is listed', async () => {
        answers['get_short_epg'] = () => ({
            epg_listings: schedule.slice(1, 3),
        });
        expect(titles(await service.getShortEpg(credentials, 2, 3))).toEqual([
            'Un dimanche à la campagne',
            'Journal de 20h',
        ]);

        answers['get_short_epg'] = () => ({ epg_listings: [] });
        expect(await service.getShortEpg(credentials, 2, 3)).toEqual([]);
        expect(actions()).toEqual(['get_short_epg', 'get_short_epg']);
    });

    it('keeps the answer it has when the full schedule is over too, or fails', async () => {
        answers['get_simple_data_table'] = () => ({ epg_listings: stale });
        expect(titles(await service.getShortEpg(credentials, 2, 3))).toEqual(
            titles(stale).map((title) =>
                Buffer.from(title, 'base64').toString('utf8')
            )
        );

        answers['get_simple_data_table'] = () => {
            throw new Error('provider down');
        };
        answers['get_simple_date_table'] = answers['get_simple_data_table'];
        expect(await service.getShortEpg(credentials, 2, 3)).toHaveLength(2);
    });

    it.each(['getShortEpg', 'getFullEpg'] as const)(
        'loads the code that reads the first guide while %s waits for its answer',
        async (ask) => {
            // A new session: that code is not there yet.
            jest.resetModules();
            mockReaderLoaded.mockClear();
            let answer: (value: unknown) => void = () => undefined;
            sendIpcEvent.mockReturnValueOnce(
                new Promise((resolve) => (answer = resolve))
            );

            const guide = service[ask](credentials, 2);
            await jest.advanceTimersByTimeAsync(0);
            expect(sendIpcEvent).toHaveBeenCalledTimes(1);
            expect(mockReaderLoaded).toHaveBeenCalledTimes(1);

            answer({ payload: { epg_listings: schedule.slice(2) } });
            expect(titles(await guide)).toEqual([
                'Journal de 20h',
                '20h30 le dimanche',
                'Météo',
                'Film',
            ]);
        }
    );

    it('stops with the request it was asked to abort', async () => {
        const controller = new AbortController();
        answers['get_simple_data_table'] = () => {
            controller.abort();
            throw new Error('aborted');
        };

        await expect(
            service.getShortEpg(credentials, 2, 3, {
                signal: controller.signal,
            })
        ).rejects.toThrow();
    });
});
