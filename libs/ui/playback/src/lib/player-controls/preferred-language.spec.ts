import { PREFERRED_TRACK_LANGUAGES } from '@iptvnator/shared/interfaces';
import {
    findFullSubtitleTrack,
    findPreferredAudioTrack,
    findPreferredSubtitleTrack,
    findPreferredTrack,
} from './preferred-language';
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

// C342 a (Hugo, 4 Dec. 2026 at 01:37: « toujours vFF pour français, ici
// québécois, VFQ »): French sound plays France's version first; Quebec's
// only when it is the only French track.
describe('findPreferredAudioTrack', () => {
    it('plays the VFF before a VFQ listed first, by language or by label', () => {
        expect(
            findPreferredAudioTrack(
                tracks(['VFQ', 'fr-CA'], ['VFF', 'fre']),
                'fr'
            )?.id
        ).toBe(1);
        // A VFQ by its title only, then an untold French track.
        expect(
            findPreferredAudioTrack(
                tracks(['VFQ', 'fre'], ['VF (autre)', 'fre']),
                'fr'
            )?.id
        ).toBe(1);
        expect(
            findPreferredAudioTrack(
                tracks(
                    ['English', 'en'],
                    ['VFQ · 5.1', 'fr_CA'],
                    ['VFF', 'fra']
                ),
                'fr'
            )?.id
        ).toBe(2);
        // No language from the engine: the labels decide.
        expect(
            findPreferredAudioTrack(tracks(['VFQ'], ['VFF']), 'fr')?.id
        ).toBe(1);
        expect(
            findPreferredAudioTrack(
                tracks(['French Canadian'], ['French']),
                'fr'
            )?.id
        ).toBe(1);
    });

    it('plays the VFQ when it is the only French track', () => {
        expect(
            findPreferredAudioTrack(
                tracks(['English', 'en'], ['VFQ', 'fr-CA']),
                'fr'
            )?.id
        ).toBe(1);
        expect(findPreferredAudioTrack(tracks(['VO'], ['VFQ']), 'fr')?.id).toBe(
            1
        );
    });

    it('is findPreferredTrack in every other case, subtitles untouched', () => {
        const list = tracks(
            ['VFQ', 'fr-CA'],
            ['English', 'en'],
            ['VFF', 'fre']
        );
        expect(findPreferredAudioTrack(list, 'en')?.id).toBe(1);
        expect(
            findPreferredAudioTrack(
                tracks(['VFF', 'fre'], ['VFQ', 'fr-CA']),
                'fr'
            )?.id
        ).toBe(0);
        expect(findPreferredAudioTrack(list, '')).toBeUndefined();
        expect(findPreferredAudioTrack(list, 'it')).toBeUndefined();
        expect(findPreferredAudioTrack([], 'fr')).toBeUndefined();
        // findPreferredTrack keeps the first French track: C342 is about
        // the sound.
        expect(findPreferredTrack(list, 'fr')?.id).toBe(0);
    });
});

// Idea 16: the sound is cut, or a sentence was missed.
describe('findFullSubtitleTrack', () => {
    it('takes the first track not forced in that language, never a forced one', () => {
        const listed = tracks(
            ['Deutsch', 'ger'],
            ['Français forcé', 'fre'],
            ['Français', 'fre'],
            ['Français · SDH', 'fre']
        );

        expect(findFullSubtitleTrack(listed, 'fr')?.id).toBe(2);
        expect(findFullSubtitleTrack(listed.slice(0, 2), 'fr')).toBeUndefined();
        expect(findFullSubtitleTrack(listed, 'it')).toBeUndefined();
        expect(findFullSubtitleTrack(listed, '')).toBeUndefined();
        // By the name when no track says its language.
        expect(
            findFullSubtitleTrack(tracks(['English'], ['Français']), 'fr')?.id
        ).toBe(1);
    });
});

// 3R-ST-PREFERE-FORCEE (the 1, 4 Dec. 2026 at 10:07): « French Forced »,
// listed first, showed over the English sound instead of « French Complet ».
describe('findPreferredSubtitleTrack', () => {
    const ENGLISH_SOUND: PlayerTrack = {
        id: 1,
        label: 'English',
        selected: true,
        language: 'eng',
    };
    const FRENCH_SOUND: PlayerTrack = {
        id: 0,
        label: 'Français',
        selected: true,
        language: 'fre',
    };

    it('takes the full track over a sound in another language, wherever it is listed', () => {
        expect(
            findPreferredSubtitleTrack(
                tracks(['French Forced', 'fre'], ['French Complet', 'fre']),
                'fr',
                ENGLISH_SOUND
            )?.label
        ).toBe('French Complet');
        expect(
            findPreferredSubtitleTrack(
                tracks(['French Complet', 'fre'], ['French Forced', 'fre']),
                'fr',
                ENGLISH_SOUND
            )?.label
        ).toBe('French Complet');
        // Only a forced one: better than none.
        expect(
            findPreferredSubtitleTrack(
                tracks(['English', 'eng'], ['Français (forcé)', 'fre']),
                'fr',
                ENGLISH_SOUND
            )?.label
        ).toBe('Français (forcé)');
    });

    it('takes only a forced track over a sound in that language, by its language or its label', () => {
        const both = tracks(['FR Complet', 'fre'], ['FR FORCÉS', 'fre']);
        expect(
            findPreferredSubtitleTrack(both, 'fr', FRENCH_SOUND)?.label
        ).toBe('FR FORCÉS');
        expect(
            findPreferredSubtitleTrack(both, 'fr', {
                id: 0,
                label: 'VFF',
                selected: true,
            })?.label
        ).toBe('FR FORCÉS');
        expect(
            findPreferredSubtitleTrack(
                tracks(['Français', 'fre'], ['English', 'eng']),
                'fr',
                FRENCH_SOUND
            )
        ).toBeUndefined();
    });

    it('takes the full track when the sound is not known', () => {
        expect(
            findPreferredSubtitleTrack(
                tracks(['French Forced', 'fre'], ['French Complet', 'fre']),
                'fr',
                undefined
            )?.label
        ).toBe('French Complet');
    });

    // 3R-ST-FORCEE-HLS: an HLS `FORCED=YES` (or a forced DASH) track whose
    // name is a bare « Français » is forced all the same.
    it('reads the engine forced flag when the name does not say it', () => {
        const flagged: PlayerTrack[] = [
            {
                id: 0,
                label: 'Français',
                selected: false,
                language: 'fr',
                forced: true,
            },
            { id: 1, label: 'Français', selected: false, language: 'fr' },
        ];
        expect(
            findPreferredSubtitleTrack(flagged, 'fr', ENGLISH_SOUND)?.id
        ).toBe(1);
        expect(
            findPreferredSubtitleTrack(flagged, 'fr', FRENCH_SOUND)?.id
        ).toBe(0);
        // The full one alone over a French sound: nothing shows.
        expect(
            findPreferredSubtitleTrack([flagged[1]], 'fr', FRENCH_SOUND)
        ).toBeUndefined();
        // A name that says « forced » still counts without the flag.
        expect(
            findPreferredSubtitleTrack(
                [
                    {
                        ...flagged[1],
                        id: 2,
                        label: 'French Forced',
                        forced: false,
                    },
                ],
                'fr',
                FRENCH_SOUND
            )?.id
        ).toBe(2);
    });

    it('finds by label when no track says its language, and none without a preference', () => {
        const labelled = tracks(['Français forcé'], ['Français']);
        expect(
            findPreferredSubtitleTrack(labelled, 'fr', ENGLISH_SOUND)?.id
        ).toBe(1);
        expect(
            findPreferredSubtitleTrack(labelled, '', ENGLISH_SOUND)
        ).toBeUndefined();
        expect(
            findPreferredSubtitleTrack(labelled, 'it', ENGLISH_SOUND)
        ).toBeUndefined();
        expect(
            findPreferredSubtitleTrack([], 'fr', ENGLISH_SOUND)
        ).toBeUndefined();
    });
});
