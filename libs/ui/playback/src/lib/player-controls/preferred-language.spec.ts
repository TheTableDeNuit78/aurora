import { PREFERRED_TRACK_LANGUAGES } from '@iptvnator/shared/interfaces';
import { findPreferredTrack } from './preferred-language';
import type { PlayerTrack } from './player-controls.model';

// Idea 36 (CHOISIES.md:169-172): the track in the language of the settings.
function tracks(...items: Array<[string, string?]>): PlayerTrack[] {
    return items.map(([label, language], id) => ({
        id,
        label,
        selected: id === 0,
        language,
    }));
}

describe('findPreferredTrack', () => {
    it('finds the language under its codes, any case, with or without region', () => {
        for (const language of ['fr', 'fre', 'fra', 'FR', 'fr-FR', 'fr_CA']) {
            const found = findPreferredTrack(
                tracks(['English', 'en'], ['Piste 2', language]),
                'fr'
            );
            expect(found?.id).toBe(1);
        }
        expect(
            findPreferredTrack(tracks(['A', 'eng'], ['B', 'ger']), 'de')?.id
        ).toBe(1);
    });

    it('prefers a track whose language says so over one whose label does', () => {
        const found = findPreferredTrack(
            tracks(['Français (commentaires)'], ['Audio 2', 'fre']),
            'fr'
        );
        expect(found?.id).toBe(1);
    });

    it('reads the label when the engine gives no language', () => {
        expect(
            findPreferredTrack(tracks(['English'], ['Français']), 'fr')?.id
        ).toBe(1);
        expect(
            findPreferredTrack(tracks(['English'], ['French 5.1']), 'fr')?.id
        ).toBe(1);
        expect(findPreferredTrack(tracks(['VO'], ['VFF']), 'fr')?.id).toBe(1);
        expect(
            findPreferredTrack(tracks(['VO'], ['TrueFrench AC3']), 'fr')?.id
        ).toBe(1);
        expect(findPreferredTrack(tracks(['VO'], ['FR']), 'fr')?.id).toBe(1);
        expect(
            findPreferredTrack(tracks(['Deutsch'], ['Audio EN']), 'en')?.id
        ).toBe(1);
        expect(
            findPreferredTrack(tracks(['English'], ['العربية']), 'ar')?.id
        ).toBe(1);
    });

    it('does not take a short common word in a long label for a code', () => {
        const found = findPreferredTrack(
            tracks(['Version en français avec audiodescription']),
            'en'
        );
        expect(found).toBeUndefined();
    });

    it('does not take French subtitles of an original version for French audio', () => {
        expect(
            findPreferredTrack(tracks(['VOSTFR'], ['VO'], ['English']), 'fr')
        ).toBeUndefined();
    });

    it('takes a code it does not list by its beginning, as the old app did', () => {
        expect(
            findPreferredTrack(tracks(['A', 'eng'], ['B', 'swe']), 'sv')
        ).toBeUndefined();
        expect(
            findPreferredTrack(tracks(['A', 'eng'], ['B', 'sve']), 'sv')?.id
        ).toBe(1);
    });

    it('prefers nothing for an empty language or when nothing matches', () => {
        const list = tracks(['Français', 'fr'], ['English', 'en']);
        expect(findPreferredTrack(list, '')).toBeUndefined();
        expect(findPreferredTrack(list, '  ')).toBeUndefined();
        expect(findPreferredTrack(list, 'it')).toBeUndefined();
        expect(findPreferredTrack([], 'fr')).toBeUndefined();
    });

    // The settings offer this list (the fenêtre 5's 784192e27): a language
    // added there must be known here under its three-letter code too, which
    // many streams use (MPEG-TS, Matroska), not only by its two letters.
    it('knows every language the settings offer under its ISO 639-2 code', () => {
        const ISO_639_2: Record<string, string> = {
            fr: 'fre',
            en: 'eng',
            es: 'spa',
            de: 'ger',
            it: 'ita',
            pt: 'por',
            nl: 'dut',
            ar: 'ara',
            tr: 'tur',
            pl: 'pol',
            ru: 'rus',
            ja: 'jpn',
            ko: 'kor',
            zh: 'chi',
            hi: 'hin',
        };
        for (const code of PREFERRED_TRACK_LANGUAGES) {
            const list = tracks(['A', 'und'], ['B', ISO_639_2[code]]);
            expect([code, findPreferredTrack(list, code)?.id]).toEqual([
                code,
                1,
            ]);
        }
    });
});
