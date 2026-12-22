import type { SoundTracksOfTitle } from '@iptvnator/shared/interfaces';
import type { SoundTracksAccount } from '../database/operations/sound-tracks.operations';
import {
    SOUND_TRACKS_PAUSE_MS,
    SOUND_TRACKS_PER_PASS,
    SoundTracksReading,
    type SoundTracksReadingDeps,
} from './sound-tracks-reading.service';

const ACCOUNT: SoundTracksAccount = {
    playlistId: 'pl-1',
    serverUrl: 'http://synthetic.example:8080/',
    username: 'synthetic user',
    password: 'synthetic-pass',
    userAgent: null,
    titles: [
        { type: 'movie', xtreamId: 12 },
        { type: 'series', xtreamId: 7 },
    ],
};
const films = (...ids: number[]): SoundTracksAccount => ({
    ...ACCOUNT,
    titles: ids.map((xtreamId) => ({ type: 'movie', xtreamId })),
});
const FILE =
    'http://synthetic.example:8080/movie/synthetic%20user/synthetic-pass';

/** What the provider answers to a `player_api.php` address. */
function sheetOf(url: string): unknown {
    const params = new URL(url).searchParams;
    switch (params.get('action')) {
        case null:
            return { user_info: { active_cons: '0', max_connections: '1' } };
        case 'get_vod_info':
            return { movie_data: { container_extension: 'mkv' } };
        default:
            return {
                episodes: {
                    '2': [{ id: '902', container_extension: 'avi' }],
                    '1': [
                        { id: '901', container_extension: 'mp4' },
                        { id: '903', container_extension: 'mp4' },
                    ],
                },
            };
    }
}

function build(
    accounts: SoundTracksAccount[],
    changes: Partial<SoundTracksReadingDeps> = {}
) {
    const opened: string[] = [];
    const noted: SoundTracksOfTitle[] = [];
    const deps = {
        toRead: jest.fn(async () => accounts),
        readSheet: jest.fn(async (url: string) => sheetOf(url)),
        tracksOf: jest.fn(async (url: string) => {
            opened.push(url);
            return [{ language: 'eng', title: '' }];
        }),
        note: jest.fn(async (heard: SoundTracksOfTitle) => {
            noted.push(heard);
            return false;
        }),
        mayRead: jest.fn(() => true),
        notifyChanged: jest.fn(),
        sleep: jest.fn(async () => undefined),
        ...changes,
    };
    return {
        deps,
        opened,
        noted,
        reading: new SoundTracksReading(deps as SoundTracksReadingDeps),
    };
}

describe('the reading of the sound tracks in the background', () => {
    it("reads the film's file, and the series' first episode's, and says all they hold", async () => {
        const { deps, opened, noted, reading } = build([ACCOUNT]);
        const last = await reading.run();
        expect(deps.toRead).toHaveBeenCalledWith(SOUND_TRACKS_PER_PASS, []);
        expect(opened).toEqual([
            `${FILE}/12.mkv`,
            'http://synthetic.example:8080/series/synthetic%20user/synthetic-pass/901.mp4',
        ]);
        expect(last).toBe(opened[1]);
        const tracks = [{ language: 'eng', title: '' }];
        expect(noted).toEqual([
            {
                playlistId: 'pl-1',
                type: 'movie',
                xtreamId: 12,
                tracks,
                complete: true,
            },
            {
                playlistId: 'pl-1',
                type: 'series',
                xtreamId: 7,
                tracks,
                complete: true,
            },
        ]);
        expect(deps.sleep).toHaveBeenCalledWith(SOUND_TRACKS_PAUSE_MS);
        expect(deps.notifyChanged).not.toHaveBeenCalled();
    });

    it('tells the screens once, at the end, when the titles shown changed', async () => {
        const { deps, reading } = build([films(1, 2, 3)], {
            note: jest
                .fn()
                .mockResolvedValueOnce(true)
                .mockResolvedValueOnce(true)
                .mockResolvedValueOnce(false),
        });
        await reading.run();
        expect(deps.notifyChanged).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['someone watches', { user_info: { active_cons: '1' } }],
        ['a number', { user_info: { active_cons: 2 } }],
        ['it does not say', { user_info: {} }],
        ['no answer', null],
    ])('opens nothing on an account in use: %s', async (_name, answer) => {
        const { opened, reading } = build([ACCOUNT], {
            readSheet: jest.fn(async (url: string) =>
                url.includes('action=') ? sheetOf(url) : answer
            ),
        });
        expect(await reading.run()).toBeNull();
        expect(opened).toEqual([]);
    });

    it('asks nothing while the option is off or a download runs, and stops when one starts', async () => {
        const off = build([ACCOUNT], { mayRead: jest.fn(() => false) });
        expect(await off.reading.run()).toBeNull();
        expect(off.deps.toRead).not.toHaveBeenCalled();

        let may = true;
        const { opened, reading } = build([films(1, 2, 3)], {
            mayRead: () => may,
            sleep: async () => {
                may = false;
            },
        });
        await reading.run();
        expect(opened).toEqual([`${FILE}/1.mkv`]);
    });

    it('is cut by a film: the title under way is neither judged nor given up', async () => {
        const stops: (() => void)[] = [];
        const tracksOf = jest.fn(
            (_url: string, _agent: string, signal: AbortSignal) =>
                new Promise<[]>((_resolve, reject) => {
                    signal.addEventListener('abort', () =>
                        reject(new Error('aborted'))
                    );
                    stops.forEach((stop) => stop());
                })
        );
        const { deps, noted, reading } = build([films(1, 2)], { tracksOf });
        stops.push(() => reading.stop());
        // The address it opened: the provider counts it all the same.
        expect(await reading.run()).toBe(`${FILE}/1.mkv`);
        expect(tracksOf).toHaveBeenCalledTimes(1);
        expect(noted).toEqual([]);
        stops.splice(0);

        // The next pass is whole again, and asks for the same title.
        tracksOf.mockResolvedValue([]);
        await reading.run();
        expect(deps.toRead).toHaveBeenLastCalledWith(SOUND_TRACKS_PER_PASS, []);
        expect(tracksOf).toHaveBeenCalledTimes(3);
    });

    it('leaves the account after three failures in a row, and does not try them again', async () => {
        const broken = new Set([1, 3, 4, 5]);
        const { deps, reading } = build([films(1, 2, 3, 4, 5, 6)], {
            tracksOf: jest.fn(async (url: string) => {
                if (broken.has(Number(/(\d+)\.mkv$/.exec(url)?.[1])))
                    throw new Error('HTTP 400');
                return [{ language: 'fre' }];
            }),
        });
        await reading.run();
        expect(deps.tracksOf).toHaveBeenCalledTimes(5);
        await reading.run();
        expect(deps.toRead).toHaveBeenLastCalledWith(SOUND_TRACKS_PER_PASS, [
            'movie:1',
            'movie:3',
            'movie:4',
            'movie:5',
        ]);
    });

    it('opens no file for a sheet that names none', async () => {
        const { opened, reading } = build(
            [{ ...ACCOUNT, titles: [...ACCOUNT.titles].reverse() }],
            {
                readSheet: jest.fn(async (url: string) =>
                    url.includes('action=')
                        ? { info: [], episodes: [] }
                        : sheetOf(url)
                ),
            }
        );
        expect(await reading.run()).toBeNull();
        expect(opened).toEqual([]);
    });

    it('never runs twice at once', async () => {
        const { deps, reading } = build([ACCOUNT]);
        const first = reading.run();
        expect(await reading.run()).toBeNull();
        await first;
        expect(deps.toRead).toHaveBeenCalledTimes(1);
    });
});
