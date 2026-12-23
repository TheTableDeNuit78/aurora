import { TestBed } from '@angular/core/testing';
import type { XtreamSerieEpisode } from '@iptvnator/shared/interfaces';
import { checkNewEpisodes, showsNewEpisode } from './new-episodes.check';
import {
    NEW_EPISODES_STORAGE_KEY,
    NewEpisodesService,
} from './new-episodes.service';

const DAY_MS = 86_400_000;

/** Idea 76: the provider adds an episode to a series he started. */
describe('checkNewEpisodes', () => {
    const DARK = 7;

    const episode = (season: number, number: number, added: number) =>
        ({
            id: `${season}-${number}`,
            season,
            episode_num: number,
            added: String(added),
        }) as unknown as XtreamSerieEpisode;
    const started = (season: number, number: number, seriesId = DARK) => ({
        contentType: 'episode' as const,
        seriesXtreamId: seriesId,
        seasonNumber: season,
        episodeNumber: number,
    });

    /** The account: what he played, its catalog, its provider's sheets. */
    let positions: ReturnType<typeof started>[];
    let changed: Record<number, number>;
    let sheets: Record<number, Record<string, XtreamSerieEpisode[]>>;
    const episodes = jest.fn(async (seriesId: number) => {
        if (!sheets[seriesId]) throw new Error('no answer');
        return sheets[seriesId];
    });
    let service: NewEpisodesService;

    const restart = () => {
        TestBed.resetTestingModule();
        service = TestBed.inject(NewEpisodesService);
    };
    /** An update of the account: its series' dates, then the check. */
    const update = (dates: Record<number, number> = {}) => {
        Object.assign(changed, dates);
        return checkNewEpisodes(
            service,
            'acc',
            {
                positions: async () => positions,
                listed: async (seriesId) =>
                    changed[seriesId] === undefined
                        ? null
                        : { title: ' Dark ', added: String(changed[seriesId]) },
                episodes,
            },
            () => 42
        );
    };
    const arrived = (seriesId = DARK) => service.find('acc', seriesId)?.arrived;

    beforeEach(() => {
        localStorage.clear();
        episodes.mockClear();
        positions = [started(1, 1)];
        changed = { [DARK]: 100 };
        sheets = {
            [DARK]: { '1': [episode(1, 1, 50), episode(1, 2, 100)] },
        };
        restart();
    });
    afterEach(() => localStorage.clear());

    it('asks the provider nothing of a series met for the first time, nor of one whose date stays', async () => {
        await update();
        expect(service.find('acc', DARK)).toEqual({
            playlistId: 'acc',
            seriesId: DARK,
            changed: 100,
        });
        await update();
        restart();
        await update();
        expect(episodes).not.toHaveBeenCalled();
        expect(service.unsaid()).toEqual([]);
    });

    it('keeps the first episode that came and how many, said once, even after a restart; the next one starts again', async () => {
        await update();
        sheets[DARK]['1'].push(episode(1, 4, 200), episode(1, 3, 190));
        await update({ [DARK]: 200 });
        expect(episodes).toHaveBeenCalledTimes(1);
        expect(arrived()).toEqual({
            season: 1,
            number: 3,
            count: 2,
            title: 'Dark',
            at: 42,
        });

        restart();
        expect(service.unsaid()).toHaveLength(1);
        service.markSaid(service.unsaid());
        restart();
        expect(service.unsaid()).toEqual([]);
        expect(arrived()).toMatchObject({ season: 1, number: 3 });

        sheets[DARK]['2'] = [episode(2, 1, 300)];
        await update({ [DARK]: 300 });
        expect(arrived()).toMatchObject({ season: 2, number: 1, count: 1 });
        expect(service.unsaid()).toHaveLength(1);
    });

    it.each([
        [
            'an old file sent again',
            () => (sheets[DARK]['1'][0] = episode(1, 1, 200)),
        ],
        [
            'an extra (season 0)',
            () => (sheets[DARK]['0'] = [episode(0, 9, 200)]),
        ],
        [
            'every date moved at once',
            () =>
                (sheets[DARK]['1'] = [episode(1, 1, 200), episode(1, 2, 200)]),
        ],
        [
            'an episode he has started already',
            () => {
                sheets[DARK]['1'].push(episode(1, 3, 200));
                positions.push(started(1, 3));
            },
        ],
    ])('%s is no new episode; the one after it is', async (_what, change) => {
        await update();
        change();
        await update({ [DARK]: 200 });
        expect(episodes).toHaveBeenCalledTimes(1);
        expect(arrived()).toBeUndefined();

        sheets[DARK]['1'].push(episode(1, 8, 300));
        await update({ [DARK]: 300 });
        expect(arrived()).toMatchObject({ season: 1, number: 8, count: 1 });
    });

    it('is said once, read again while its message waits; an episode come since is still to be said', async () => {
        await update();
        sheets[DARK]['1'].push(episode(1, 3, 200));
        await update({ [DARK]: 200 });
        const waiting = service.unsaid();
        // Its date moves again, with nothing new in it.
        await update({ [DARK]: 250 });
        service.markSaid(waiting);
        expect(service.unsaid()).toEqual([]);

        sheets[DARK]['1'].push(episode(1, 4, 300));
        await update({ [DARK]: 300 });
        const older = service.unsaid();
        sheets[DARK]['1'].push(episode(1, 5, 400));
        await update({ [DARK]: 400 });
        service.markSaid(older);
        expect(service.unsaid()).toHaveLength(1);
        expect(arrived()).toMatchObject({ number: 5 });
    });

    it.each([
        ['no answer', () => delete sheets[DARK]],
        ['an empty sheet', () => (sheets[DARK] = {})],
        ['a season without episodes', () => (sheets[DARK] = { '1': [] })],
    ])(
        'asks again at the next update what it could not read (%s), and goes on with the others',
        async (_what, lose) => {
            const OTHER = 8;
            positions.push(started(1, 1, OTHER));
            sheets[OTHER] = { '1': [episode(1, 1, 50)] };
            await update({ [OTHER]: 100 });

            const kept = sheets[DARK];
            lose();
            sheets[OTHER]['1'].push(episode(1, 2, 200));
            await update({ [DARK]: 200, [OTHER]: 200 });
            expect(service.find('acc', DARK)?.changed).toBe(100);
            expect(arrived(OTHER)).toMatchObject({ number: 2 });

            sheets[DARK] = { '1': [...kept['1'], episode(1, 3, 200)] };
            await update();
            expect(arrived()).toMatchObject({ number: 3 });
        }
    );

    it('lets go a series whose history was emptied, never another account’s', async () => {
        await update();
        service.follow({ playlistId: 'other', seriesId: DARK, changed: 1 });
        positions = [];
        await update();
        expect(service.find('acc', DARK)).toBeUndefined();
        expect(service.find('other', DARK)).toBeDefined();
    });

    it('reads back what it can of a damaged storage', () => {
        const row = { playlistId: 'acc', seriesId: DARK, changed: 100 };
        localStorage.setItem(
            NEW_EPISODES_STORAGE_KEY,
            JSON.stringify([
                null,
                { ...row, changed: 'x' },
                { ...row, arrived: 1 },
            ])
        );
        restart();
        expect(service.series()).toEqual([row]);
        localStorage.setItem(NEW_EPISODES_STORAGE_KEY, '{');
        restart();
        expect(service.series()).toEqual([]);
    });

    it('stays on the card until he starts that episode or one after it, two weeks at most', () => {
        const at = Date.parse('2026-12-01T10:00:00Z');
        const news = { season: 2, number: 3, at, title: 'Dark', count: 1 };
        const shows = (rows: ReturnType<typeof started>[], days = 1) =>
            showsNewEpisode(news, rows, at + days * DAY_MS);

        expect(shows([started(2, 2), started(1, 9), started(0, 5)])).toBe(true);
        expect(shows([started(2, 3)])).toBe(false);
        expect(shows([started(3, 1)])).toBe(false);
        expect(shows([], 13)).toBe(true);
        expect(shows([], 14)).toBe(false);
        expect(showsNewEpisode(undefined, [], at)).toBe(false);
    });
});
