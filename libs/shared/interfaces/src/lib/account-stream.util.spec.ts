import {
    onSameAccount,
    playsOnAccount,
    xtreamAccountOfStream,
} from './account-stream.util';

/** 3R-RELAIS-COUPE-RELANCE-SANS-COMPTE-F1 (Hugo, 22 Dec 2026, #2628). */
describe('playsOnAccount', () => {
    it.each([
        'http://panel.example/movie/u/p/42.mkv',
        'https://panel.example:8443/series/u/p/7.mp4',
        'http://panel.example/timeshift/u/p/60/2026-12-22:21-00/9.ts',
        'http://panel.example/live/u/p/9.m3u8',
        'http://panel.example/under/a/path/movie/u%40x/p/42.mkv?token=1',
        'http://panel.example/streaming/timeshift.php?username=u&password=p&stream=9',
    ])('a place is taken by %s', (url) => {
        expect(playsOnAccount(url)).toBe(true);
    });

    it.each([
        // An M3U film's own address, a channel's short one, a short path.
        'http://files.example/films/42.mkv',
        'http://panel.example/u/p/9',
        'http://panel.example/movie/42.mkv',
        'http://panel.example/movie/u/p/',
        'http://panel.example/streaming/timeshift.php?stream=9',
        // The words in a name or a query are no account.
        'http://files.example/my-movie/a/b/42.mkv',
        'http://files.example/42.mkv?from=/movie/u/p/42.mkv',
        // Not read over the network, or no address.
        'file:///D:/movie/u/p/42.mkv',
        'blob:http://localhost/movie/u/p/42',
        '42.mkv',
        '',
        null,
        undefined,
    ])('nobody loses a place for %s', (url) => {
        expect(playsOnAccount(url)).toBe(false);
    });
});

/** 3R-FILM-COUPE-REPART-SEUL-F1 (C647 B): the account a cut film asks. */
describe('xtreamAccountOfStream', () => {
    it.each([
        ['http://x.example/series/u/p/3.mp4', 'http://x.example'],
        [
            'http://x.example/timeshift/u/p/60/2026-12-22:20-00/7.ts',
            'http://x.example',
        ],
        ['https://x.example/tv/movie/u/p/3.mp4', 'https://x.example/tv'],
        [
            'https://x.example/tv/streaming/timeshift.php?username=u&password=p&stream=7&extension=ts',
            'https://x.example/tv',
        ],
        [
            'http://x.example//streaming/timeshift.php?username=u&password=p',
            'http://x.example',
        ],
    ])(
        'reads an episode, a replay, a server under a path: %s',
        (url, server) => {
            expect(
                xtreamAccountOfStream({ streamUrl: url, userAgent: 'VLC' })
            ).toEqual({
                serverUrl: server,
                username: 'u',
                password: 'p',
                userAgent: 'VLC',
            });
        }
    );
});

/** 3R-PLACE-PERDUE-ARRETS-D-AVANT-F1. */
describe('onSameAccount', () => {
    const film = 'http://x.example/movie/u/p/3.mp4';

    it.each([
        ['http://other.example/tv/live/u/p/9.ts', true],
        ['http://x.example/movie/u/q/3.mp4', false],
        ['http://x.example/movie/v/p/3.mp4', false],
        ['http://x.example/films/3.mp4', false],
    ])('a film and %s: %s', (url, same) => {
        expect(onSameAccount(film, url)).toBe(same);
        expect(onSameAccount(url, film)).toBe(same);
    });

    it('two addresses of no account share none', () => {
        const file = 'http://files.example/films/42.mkv';
        expect(onSameAccount(file, file)).toBe(false);
    });
});
