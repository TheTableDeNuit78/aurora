import {
    frenchVersionLabels,
    isFrenchTrack,
    saysOnlyItsVersion,
    statedFrenchVersion,
} from './french-audio-versions';
import { nameAudioTracks } from './web-video-native-audio-tracks';

/** C313 (Hugo, 3 Dec. 2026 at 11:47-11:50): « toujours VFF pour français, si un québécois VFQ ». */
describe('French audio versions (C313)', () => {
    describe('in every audio menu (nameAudioTracks)', () => {
        it('names a lone French track « VFF », in every interface language', () => {
            expect(nameAudioTracks([{ language: 'fre' }], 'fr')).toEqual([
                'VFF',
            ]);
            expect(nameAudioTracks([{ language: 'fra' }], 'en')).toEqual([
                'VFF',
            ]);
            expect(
                nameAudioTracks(
                    [
                        { language: 'eng' },
                        { language: 'fre', label: 'SoundHandler' },
                    ],
                    'fr'
                )
            ).toEqual(['Anglais', 'VFF']);
        });

        it('never shows « Français 2 »: a second untitled French track is « VF (autre) »', () => {
            expect(
                nameAudioTracks(
                    [
                        { language: 'fre' },
                        { language: 'eng' },
                        { language: 'fre' },
                    ],
                    'fr'
                )
            ).toEqual(['VFF', 'Anglais', 'VF (autre)']);
            expect(
                nameAudioTracks(
                    [
                        { language: 'fre' },
                        { language: 'fre' },
                        { language: 'fra' },
                    ],
                    'fr'
                )
            ).toEqual(['VFF', 'VF (autre)', 'VF (autre) 2']);
        });

        it('names Quebec French « VFQ » and the other French « VFF » (« si français 2 égale québécois, écrit VFQ et français VFF »)', () => {
            expect(
                nameAudioTracks(
                    [{ language: 'fr-CA' }, { language: 'fre' }],
                    'fr'
                )
            ).toEqual(['VFQ', 'VFF']);
            expect(
                nameAudioTracks(
                    [
                        { language: 'fre', label: 'VFF' },
                        { language: 'fre', label: 'VFQ' },
                        { language: 'eng' },
                    ],
                    'fr'
                )
            ).toEqual(['VFF', 'VFQ', 'Anglais']);
            expect(
                nameAudioTracks(
                    [
                        { language: 'fre' },
                        { language: 'fre', label: 'Québécois' },
                    ],
                    'fr'
                )
            ).toEqual(['VFF', 'VFQ']);
        });

        it('reads the version from the usual titles, never doubled (« VFQ · VFQ »)', () => {
            const one = (language: string, label: string) =>
                nameAudioTracks([{ language, label }], 'fr')[0];
            expect(one('fre', 'Français (Canada)')).toBe('VFQ');
            expect(one('fre', 'French Canadian')).toBe('VFQ');
            expect(one('fre', 'QUÉBÉCOIS')).toBe('VFQ');
            expect(one('fre', 'QC')).toBe('VFQ');
            expect(one('fre', 'TRUEFRENCH')).toBe('VFF');
            expect(one('fre', 'Français (France)')).toBe('VFF');
            expect(one('fr-CA', 'French')).toBe('VFQ');
            expect(one('fr-FR', '')).toBe('VFF');
            // An untagged track that a release tag calls French.
            expect(one('', 'VFQ')).toBe('VFQ');
            expect(one('', 'VF')).toBe('VFF');
            expect(one('und', 'TRUEFRENCH')).toBe('VFF');
        });

        it('keeps a real title next to the version', () => {
            expect(
                nameAudioTracks(
                    [
                        { language: 'fre' },
                        { language: 'fre', label: 'Commentaires' },
                        { language: 'fre', label: 'VFQ 5.1' },
                    ],
                    'fr'
                )
            ).toEqual(['VFF', 'VFF · Commentaires', 'VFQ 5.1']);
        });

        it('leaves every other language as it was', () => {
            expect(
                nameAudioTracks(
                    [
                        { language: 'eng' },
                        { language: 'eng' },
                        { language: 'eng', label: 'Quebec commentary' },
                        { language: '', label: 'Québécois' },
                        { label: 'Audio 5' },
                    ],
                    'fr'
                )
            ).toEqual([
                'Anglais',
                'Anglais 2',
                'Anglais · Quebec commentary',
                'Québécois',
                'Audio 5',
            ]);
        });
    });

    describe('the rule, piece by piece', () => {
        const facts = (tag: string, title = '', titled = false) => ({
            tag,
            title,
            titled,
        });

        it('knows a French track by its tag, else by a release tag in its title', () => {
            expect(isFrenchTrack(facts('fr'))).toBe(true);
            expect(isFrenchTrack(facts('fr-CA'))).toBe(true);
            expect(isFrenchTrack(facts('en', 'VFF'))).toBe(false);
            expect(isFrenchTrack(facts('', 'VFQ'))).toBe(true);
            expect(isFrenchTrack(facts('', 'Version française'))).toBe(false);
            expect(isFrenchTrack(facts('', 'Svf'))).toBe(false);
        });

        it('reads the stated version: the title first, then the region', () => {
            expect(statedFrenchVersion(facts('fr-CA', 'VFF'))).toBe('VFF');
            expect(statedFrenchVersion(facts('fr-FR', 'Québec'))).toBe('VFQ');
            expect(statedFrenchVersion(facts('fr-CA'))).toBe('VFQ');
            expect(statedFrenchVersion(facts('fr-BE'))).toBeNull();
            expect(statedFrenchVersion(facts('fr', 'Commentaires'))).toBeNull();
            // A word that only contains the tag says nothing.
            expect(statedFrenchVersion(facts('fr', 'Qcm'))).toBeNull();
            expect(statedFrenchVersion(facts('fr', 'Francesca'))).toBeNull();
        });

        it('tells a title that says only its version from a real one', () => {
            expect(saysOnlyItsVersion('VFQ')).toBe(true);
            expect(saysOnlyItsVersion('Français (Canada)')).toBe(true);
            expect(saysOnlyItsVersion('TRUEFRENCH')).toBe(true);
            expect(saysOnlyItsVersion('Commentaires')).toBe(false);
            expect(saysOnlyItsVersion('VFQ 5.1')).toBe(false);
        });

        it('gives the first untitled French track VFF only when no VFF is there yet', () => {
            expect(
                frenchVersionLabels([
                    facts('fr', 'VFF'),
                    facts('fr'),
                    facts('en'),
                ])
            ).toEqual(['VFF', 'VF (autre)', null]);
            expect(
                frenchVersionLabels([
                    facts('fr', 'Commentaires', true),
                    facts('fr'),
                ])
            ).toEqual(['VFF', 'VFF']);
            expect(frenchVersionLabels([])).toEqual([]);
        });
    });
});
