/** @jest-environment jsdom */
import {
    createPhoneAppFilmTeller,
    forgetUnplayedPhoneAppFilm,
    FULL_PLAYER_STATE_KEY,
    letGoFilm,
    PhoneAppFilmTeller,
} from './phone-app-film';
import type { PlaybackPositionData } from './playback-position.interface';

describe('createPhoneAppFilmTeller', () => {
    const page = globalThis as { AuroraPhone?: unknown };
    let tell: jest.Mock;
    let film: PhoneAppFilmTeller;

    const at = (
        positionSeconds: number,
        contentXtreamId = 42
    ): PlaybackPositionData => ({
        contentXtreamId,
        contentType: 'vod',
        positionSeconds,
        durationSeconds: 6000,
    });
    /** What the app holds now: the film, or null once forgotten. */
    const held = () => {
        const [order, said] = tell.mock.calls[tell.mock.calls.length - 1];
        expect(order).toBe('film');
        return said === null ? null : JSON.parse(said);
    };

    beforeEach(() => {
        tell = jest.fn();
        page.AuroraPhone = { tell };
        film = createPhoneAppFilmTeller();
        history.replaceState(
            { navigationId: 3 },
            '',
            '/xtreams/a/vod/1/42?q=x'
        );
    });

    afterEach(() => {
        film.forget();
        delete page.AuroraPhone;
    });

    it('tells the film, its second and its sheet, then every 4 s, a seek back included', () => {
        film.tell('a', at(100));
        expect(held()).toEqual({
            playlistId: 'a',
            position: at(100),
            at: expect.any(Number),
            url: '/xtreams/a/vod/1/42?q=x',
            state: { navigationId: 3 },
        });

        film.tell('a', at(103));
        expect(tell).toHaveBeenCalledTimes(1);
        film.tell('a', at(104));
        expect(held().position.positionSeconds).toBe(104);
        film.tell('a', at(60));
        expect(held().position.positionSeconds).toBe(60);

        // Written (the page is being hidden): that very second.
        film.tell('a', at(61), true);
        film.tell('a', at(61), true);
        expect(held().position.positionSeconds).toBe(61);
        expect(tell).toHaveBeenCalledTimes(4);
    });

    it('keeps the sheet while the player is small over another page', () => {
        history.pushState({ [FULL_PLAYER_STATE_KEY]: true }, '');
        film.tell('a', at(100));
        history.replaceState({ navigationId: 5 }, '', '/workspace/dashboard');
        film.tell('a', at(104));
        expect(held().url).toBe('/xtreams/a/vod/1/42?q=x');
        expect(held().state).toEqual({ [FULL_PLAYER_STATE_KEY]: true });

        // The next episode, there too; full again elsewhere, that entry.
        film.forget();
        film.tell('a', at(0, 43));
        expect(held().url).toBe('/xtreams/a/vod/1/42?q=x');
        history.replaceState({ [FULL_PLAYER_STATE_KEY]: true }, '', '/b');
        film.tell('a', at(4, 43));
        expect(held().url).toBe('/b');
    });

    it('lets only the last film told be forgotten', () => {
        const other = createPhoneAppFilmTeller();
        film.tell('a', at(100));
        other.tell('b', at(7, 8));
        film.forget();
        expect(held().playlistId).toBe('b');
        other.forget();
        expect(held()).toBeNull();
    });

    it('forgets a film opened again that never played, never one that plays', () => {
        forgetUnplayedPhoneAppFilm();
        expect(held()).toBeNull();
        film.tell('a', at(100));
        forgetUnplayedPhoneAppFilm();
        expect(held().playlistId).toBe('a');
    });

    it('tells nothing in a browser', () => {
        delete page.AuroraPhone;
        film.tell('a', at(100));
        film.forget();
        forgetUnplayedPhoneAppFilm();
        expect(tell).not.toHaveBeenCalled();
    });

    it('lets the film go with its last second, on a PC too, then nothing more (idea 174)', () => {
        delete page.AuroraPhone;
        film.tell('a', at(100));
        // The player's way out: its very second, then it forgets the film.
        const gone = letGoFilm(() => {
            film.tell('a', at(101), true);
            film.forget();
        });
        expect(gone).toEqual({
            playlistId: 'a',
            position: at(101),
            at: expect.any(Number),
            url: '/xtreams/a/vod/1/42?q=x',
            state: { navigationId: 3 },
        });

        // Written just before, it says nothing on its way out: the last told.
        film.tell('a', at(200));
        expect(letGoFilm(() => film.forget())?.position).toEqual(at(200));
        // A channel tells nothing.
        expect(letGoFilm(() => undefined)).toBeNull();
    });
});
