import { soundTracksVerdict, type SoundTrack } from './sound-tracks.util';

const tracks = (...languages: (string | null | undefined)[]): SoundTrack[] =>
    languages.map((language) => ({ language }));

describe('soundTracksVerdict', () => {
    it('is French as soon as one track is, wherever it stands', () => {
        expect(soundTracksVerdict(tracks('eng', 'fre'))).toBe('french');
        expect(soundTracksVerdict(tracks('fra', 'und'))).toBe('french');
        expect(soundTracksVerdict(tracks('fr-CA'))).toBe('french');
    });

    it("takes a track's own title: « VFQ », « Québécois »", () => {
        expect(
            soundTracksVerdict([{ language: 'und', title: 'VFQ 5.1' }])
        ).toBe('french');
        expect(
            soundTracksVerdict([
                { language: 'eng', title: 'Original' },
                { language: 'eng', title: 'Québécois' },
            ])
        ).toBe('french');
    });

    it('is another language when every track says one and none is French', () => {
        expect(soundTracksVerdict(tracks('eng'))).toBe('other');
        expect(soundTracksVerdict(tracks('nl', 'eng', 'pt-BR'))).toBe('other');
        expect(soundTracksVerdict(tracks('ENG '))).toBe('other');
    });

    it.each(['und', 'mul', 'zxx', 'mis', 'unk', 'qaa', 'qtz', '', null])(
        'stays unknown when one track says no language (%s)',
        (silent) => {
            expect(soundTracksVerdict(tracks('eng', silent))).toBe('unknown');
            expect(soundTracksVerdict(tracks(silent))).toBe('unknown');
        }
    );

    it('keeps Quechua: « que » is a language, « qaa » to « qtz » are not', () => {
        expect(soundTracksVerdict(tracks('que'))).toBe('other');
    });

    it('stays unknown without a track, and for a language written oddly', () => {
        expect(soundTracksVerdict([])).toBe('unknown');
        expect(soundTracksVerdict(tracks('Piste 1'))).toBe('unknown');
    });
});
