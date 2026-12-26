import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { pcLibraryTitles } from '@iptvnator/portal/shared/util';
import { SettingsStore } from '@iptvnator/services';
import { PcLibraryService } from '@iptvnator/services/pc-library';
import type { PcLibraryFile } from '@iptvnator/shared/interfaces';
import { PcLibraryPlaybackService } from './pc-library-playback.service';

const film = (
    id: string,
    more: Partial<PcLibraryFile> = {}
): PcLibraryFile => ({
    id,
    kind: 'film',
    modifiedAt: 1,
    playsHere: true,
    sizeBytes: 1000,
    title: id,
    ...more,
});

const episode = (
    season: number,
    number: number,
    more: Partial<PcLibraryFile> = {}
): PcLibraryFile =>
    film(`lost-${season}-${number}`, {
        episode: number,
        kind: 'episode',
        season,
        seriesTitle: 'Lost',
        ...more,
    });

const left = (positionSeconds: number, durationSeconds = 5400) => ({
    place: { at: 10, durationSeconds, positionSeconds },
});

const address = (id: string) => `http://127.0.0.1:1/film/${id}/film.mkv`;

describe('PcLibraryPlaybackService', () => {
    const open = jest.fn<Promise<string | null>, [string]>();
    const savePlace = jest.fn();
    const seriesAutoplay = signal(true);

    beforeEach(() => {
        open.mockReset().mockImplementation(async (id) => address(id));
        savePlace.mockReset();
        seriesAutoplay.set(true);
    });
    afterEach(() => {
        jest.restoreAllMocks();
        Reflect.deleteProperty(window, 'electron');
    });

    /** The sheet of the first title of these files, the library read. */
    async function sheetOf(...files: PcLibraryFile[]) {
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: {
                pcLibraryGet: async () => ({
                    files,
                    folders: [],
                    reading: false,
                }),
                pcLibraryOpen: open,
                pcLibrarySavePlace: savePlace,
            },
        });
        TestBed.configureTestingModule({
            providers: [
                PcLibraryPlaybackService,
                { provide: SettingsStore, useValue: { seriesAutoplay } },
            ],
        });
        const library = TestBed.inject(PcLibraryService);
        await library.load();
        const titles = () => pcLibraryTitles(library.contents()?.files ?? []);
        const player = TestBed.inject(PcLibraryPlaybackService);
        player.bind({
            episodeTitle: ({ episode: number }) =>
                number === 1 ? 'Pilot' : undefined,
            heading: () => 'On the sheet',
            posterUrl: () => 'poster.jpg',
            title: () => titles().series[0] ?? titles().films[0] ?? null,
        });
        return player;
    }

    it('goes on where the library left the film, whatever its card says, and names no account', async () => {
        const player = await sheetOf(film('dune', left(1200)));

        expect(await player.play(film('dune', left(100)))).toBe(true);

        expect(open).toHaveBeenCalledWith('dune');
        // The whole of it: no `contentInfo`, an account's title.
        expect(player.playback()).toEqual({
            isLive: false,
            knownDurationSeconds: 5400,
            localFile: 'pc-file:dune',
            sheetUrl: null,
            startTime: 1200,
            streamUrl: address('dune'),
            thumbnail: 'poster.jpg',
            title: 'On the sheet',
        });
        expect(player.sessionKey()).toContain('3:vod|10:pc-library|4:dune');
        expect(player.navigation()).toBeNull();
        expect(player.episodeMetadata()).toBeNull();

        await player.play(film('dune'), { fromStart: true });
        expect(player.playback()?.startTime).toBe(0);
    });

    it('starts over a film already watched, by hand too, whose length is not known', async () => {
        const player = await sheetOf(
            film('new'),
            film('seen', left(5350)),
            film('ticked', left(1, 1))
        );
        const startOf = async (id: string) => {
            await player.play(film(id));
            const { knownDurationSeconds, startTime } = player.playback() ?? {};
            return [startTime, knownDurationSeconds];
        };
        expect(await startOf('new')).toEqual([undefined, undefined]);
        expect(await startOf('seen')).toEqual([0, 5400]);
        expect(await startOf('ticked')).toEqual([0, undefined]);
    });

    it('keeps its last second when it is closed, replaced or left with the page', async () => {
        const player = await sheetOf(film('dune'), film('alien'));
        // Two places are never kept at the same millisecond.
        let now = 1_000_000;
        jest.spyOn(Date, 'now').mockImplementation(() => now);
        const hear = (currentTime: number, duration = 5400) => {
            now += 1000;
            player.timeUpdate({ currentTime, duration });
            now += 1000;
        };
        const kept = () => savePlace.mock.lastCall;
        const at = (id: string, positionSeconds: number, seconds = 5400) => [
            id,
            { durationSeconds: seconds, positionSeconds },
        ];

        await player.play(film('dune'));
        hear(300);
        hear(303);
        expect(kept()).toEqual(at('dune', 300));
        // The same film again: from the second it had just reached.
        await player.play(film('dune'));
        expect(kept()).toEqual(at('dune', 303));
        expect(player.playback()?.startTime).toBe(303);

        hear(304);
        hear(306);
        await player.play(film('alien'));
        expect(kept()).toEqual(at('dune', 306));

        // Its length still unknown: the PC would refuse the whole place.
        hear(20, NaN);
        hear(22, NaN);
        player.close();
        expect(kept()).toEqual(at('alien', 22, 0));
        expect(player.playback()).toBeNull();
        expect(player.sessionKey()).toBe('');

        await player.play(film('dune'));
        hear(306);
        hear(309);
        TestBed.resetTestingModule();
        expect(kept()).toEqual(at('dune', 309));
    });

    it('plays the newest click alone, and leaves the film playing when a file is gone', async () => {
        const player = await sheetOf(film('dune'), film('alien'), film('old'));
        const answers = new Map<string, (url: string | null) => void>();
        open.mockImplementation(
            (id) => new Promise((resolve) => answers.set(id, resolve))
        );
        const slow = player.play(film('dune'));
        const newest = player.play(film('alien'));
        answers.get('alien')?.(address('alien'));
        expect(await newest).toBe(true);
        answers.get('dune')?.(address('dune'));
        expect(await slow).toBe(true);
        expect(player.playing()?.id).toBe('alien');
        expect(player.playback()?.streamUrl).toBe(address('alien'));

        const gone = player.play(film('old'));
        answers.get('old')?.(null);
        expect(await gone).toBe(false);
        expect(player.playing()?.id).toBe('alien');

        // Closed while its file opens: nothing plays behind his back.
        const late = player.play(film('dune'));
        player.close();
        answers.get('dune')?.(address('dune'));
        await late;
        expect(player.playback()).toBeNull();
    });

    it('goes from an episode to the next by its number, one season after the other', async () => {
        const [first, last, second, system] = [
            episode(1, 1),
            episode(1, 2),
            episode(2, 1, left(5350)),
            episode(2, 2, { playsHere: false }),
        ];
        const player = await sheetOf(first, last, second, system);

        await player.play(first);
        const key = player.sessionKey();
        expect(player.episodeMetadata()).toEqual({
            episodeNumber: 1,
            label: 'S01E01',
            seasonNumber: 1,
            title: 'Pilot',
        });
        expect(player.navigation()).toEqual({
            autoplayEnabled: true,
            canNext: true,
            canPrevious: false,
        });
        expect(player.ended()?.id).toBe(last.id);

        await player.play(last);
        expect(player.episodeMetadata()?.title).toBe(last.title);
        expect(player.neighbour('previous')?.id).toBe(first.id);
        expect(player.ended()?.id).toBe(second.id);
        // The sound chosen on one episode follows on the next.
        const series = (own: string) => own.split('|')[3];
        expect(series(key)).toMatch(/^[1-9]\d*:/);
        expect(series(player.sessionKey())).toBe(series(key));
        expect(player.sessionKey()).not.toBe(key);

        // Not by itself without the setting; its button still goes there.
        seriesAutoplay.set(false);
        expect(player.ended()).toBeNull();
        expect(player.neighbour('next')?.id).toBe(second.id);

        // The next one is for the system's player: he opens it himself.
        seriesAutoplay.set(true);
        await player.play(second);
        expect(player.playback()?.startTime).toBe(0);
        expect(player.navigation()?.canNext).toBe(false);
        expect(player.neighbour('next')).toBeNull();
        expect(player.ended()).toBeNull();
    });
});
