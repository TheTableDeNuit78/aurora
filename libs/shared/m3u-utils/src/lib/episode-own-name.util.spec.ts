import { episodeOwnName } from './episode-own-name.util';

/*
 * Defect #27 (window 5, 21 Nov 2026 at 01:57, in the app): beside « E01 »,
 * each « Lost in Space » row read « NF - Lost in Space - S01E01 ». Beside its
 * number, an episode says neither the series nor that number again (the old
 * Aurora's D821).
 */
describe('episodeOwnName', () => {
    it('drops the series and the code that only repeats the number', () => {
        expect(
            episodeOwnName(
                'NF - Lost in Space - S01E01',
                'NF - Lost in Space',
                1,
                1
            )
        ).toBe('');
        expect(
            episodeOwnName(
                'NF - Lost in Space - S01E02 - Diamonds',
                'NF - Lost in Space',
                1,
                2
            )
        ).toBe('Diamonds');
    });

    it('knows the series under its other forms', () => {
        // Without the provider's « FR - », or its « (2001) (FR) ».
        expect(
            episodeOwnName(
                'FR - Koh-Lanta (2001) (FR) - S34E01 - Émission 1',
                'FR - Koh-Lanta (2001) (FR)',
                34,
                1
            )
        ).toBe('Émission 1');
        expect(
            episodeOwnName(
                'Lost in Space - S01E04',
                'NF - Lost in Space',
                '1',
                '4'
            )
        ).toBe('');
    });

    it('keeps a code that names another episode', () => {
        expect(
            episodeOwnName('Lost in Space - S01E03', 'Lost in Space', 1, 2)
        ).toBe('S01E03');
    });

    it('drops a lone episode code of the same number', () => {
        expect(episodeOwnName('E05 - The Return', 'Dark', 1, 5)).toBe(
            'The Return'
        );
    });

    it('matches no code to a missing season or number', () => {
        // `Number(null)` is 0: « S00E01 » must not pass for an unknown season.
        expect(episodeOwnName('S00E01 - Special', 'Dark', null, 1)).toBe(
            'S00E01 - Special'
        );
        expect(episodeOwnName('E00 - Prologue', 'Dark', 1, undefined)).toBe(
            'E00 - Prologue'
        );
    });

    it('keeps a title that is only the series name, and a plain name', () => {
        expect(episodeOwnName('Lost in Space', 'Lost in Space', 1, 1)).toBe(
            'Lost in Space'
        );
        expect(episodeOwnName('  Pilot  ', '', 1, 1)).toBe('Pilot');
        expect(episodeOwnName(undefined, 'Dark', 1, 1)).toBe('');
    });

    // Window 4, 23 Nov 2026 at 01:22: the pause screen read « Season 1,
    // episode 1 — Phased cloud-native approach S1E1 ». The providers' commonest
    // form: the series, a space, the code (« Breaking Bad S01E02 »).
    it('drops the series and the code set apart by a space only', () => {
        expect(
            episodeOwnName(
                'Phased cloud-native approach S1E1',
                'Phased cloud-native approach',
                1,
                1
            )
        ).toBe('');
        expect(
            episodeOwnName('Breaking Bad S01E02', 'Breaking Bad', 1, 2)
        ).toBe('');
        expect(
            episodeOwnName(
                'FR - Breaking Bad S01E02 - Cat in the Bag',
                'FR - Breaking Bad',
                1,
                2
            )
        ).toBe('Cat in the Bag');
        expect(episodeOwnName('Dark E05', 'Dark', 1, 5)).toBe('');
        // Another episode's code stays, as with a dash.
        expect(
            episodeOwnName('Breaking Bad S01E03', 'Breaking Bad', 1, 2)
        ).toBe('S01E03');
    });

    it('never cuts a longer name at a space: « Lost » is not « Lost in Space »', () => {
        expect(episodeOwnName('Lost in Space S01E02', 'Lost', 1, 2)).toBe(
            'Lost in Space S01E02'
        );
        expect(episodeOwnName('Dark Matter E05', 'Dark', 1, 5)).toBe(
            'Dark Matter E05'
        );
        expect(episodeOwnName('Dark Echoes', 'Dark', 1, 5)).toBe('Dark Echoes');
    });
});
