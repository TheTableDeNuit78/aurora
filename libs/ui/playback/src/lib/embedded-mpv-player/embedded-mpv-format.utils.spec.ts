import type { EmbeddedMpvAudioTrack } from '@iptvnator/shared/interfaces';
import {
    aspectLabel,
    audioTrackLabel,
    audioTrackLabels,
    formatTime,
    measureBounds,
    persistVolume,
    readStoredVolume,
    subtitleTrackLabel,
    subtitleTrackLabels,
    TrackListTexts,
    volumeIcon,
    volumeLabel,
} from './embedded-mpv-format.utils';

describe('embedded MPV format utilities', () => {
    afterEach(() => {
        localStorage.clear();
    });

    it('formats playback time with hour rollover and safe null values', () => {
        expect(formatTime(null)).toBe('0:00');
        expect(formatTime(-30)).toBe('0:00');
        expect(formatTime(75.9)).toBe('1:15');
        expect(formatTime(3661)).toBe('1:01:01');
    });

    it('clamps stored volume reads and persists raw volume values', () => {
        localStorage.setItem('volume', '2');
        expect(readStoredVolume()).toBe(1);

        localStorage.setItem('volume', '-0.5');
        expect(readStoredVolume()).toBe(0);

        localStorage.setItem('volume', 'not-a-number');
        expect(readStoredVolume()).toBe(1);

        persistVolume(0.35);
        expect(localStorage.getItem('volume')).toBe('0.35');
    });

    it('builds readable labels for tracks, aspects, and volume', () => {
        expect(
            audioTrackLabel(
                {
                    id: 1,
                    language: 'eng',
                    selected: false,
                    defaultTrack: true,
                },
                0
            )
        ).toContain('Default');
        expect(subtitleTrackLabel({ id: 2, selected: false }, 1)).toContain(
            'Subtitle 2'
        );
        expect(aspectLabel('16:9')).toBe('16:9');
        expect(aspectLabel('custom')).toBe('custom');
        expect(volumeIcon(0)).toBe('volume_off');
        expect(volumeIcon(0.25)).toBe('volume_down');
        expect(volumeIcon(0.75)).toBe('volume_up');
        expect(volumeLabel(0.755)).toBe('Volume 76%');
    });

    // 3R-ST-MPV-NOM-PISTE: the embedded MPV menus name their tracks by the
    // one rule of the web players (nameAudioTracks, nameSubtitleTracks):
    // the language in clear, never « fre »; namesakes told apart; the
    // « · Default » marker after the number.
    describe('track lists', () => {
        const texts: TrackListTexts = {
            locale: 'fr',
            defaultLabel: 'Par défaut',
            audioFallback: (n: number) => `Audio ${n}`,
            subtitleFallback: (n: number) => `Sous-titre ${n}`,
        };

        it('names the audio and subtitle lists like the web players', () => {
            expect(
                audioTrackLabels(
                    [
                        {
                            id: 1,
                            language: 'fre',
                            selected: true,
                            defaultTrack: true,
                        },
                        { id: 2, language: 'fra', selected: false },
                        {
                            id: 3,
                            language: 'eng',
                            title: 'Commentaires',
                            selected: false,
                        },
                        { id: 4, selected: false },
                    ],
                    texts
                )
            ).toEqual([
                'Français · Par défaut',
                'Français 2',
                'Anglais · Commentaires',
                'Audio 4',
            ]);
            expect(
                subtitleTrackLabels(
                    [
                        { id: 1, language: 'fre', selected: false },
                        {
                            id: 2,
                            language: 'fre',
                            selected: false,
                            defaultTrack: true,
                        },
                        {
                            id: 3,
                            language: 'eng',
                            title: 'English SDH',
                            selected: false,
                        },
                        { id: 4, title: 'Subtitle 4', selected: false },
                        { id: 5, selected: false },
                    ],
                    texts
                )
            ).toEqual([
                'Français',
                'Français 2 · Par défaut',
                'English SDH',
                'Sous-titre 4',
                'Sous-titre 5',
            ]);
        });

        it("keeps today's defaults without texts but the locale", () => {
            expect(
                audioTrackLabels([{ id: 1, language: 'ger', selected: true }], {
                    locale: 'en',
                })
            ).toEqual(['German']);
            expect(
                subtitleTrackLabels(
                    [{ id: 1, selected: false, defaultTrack: true }],
                    { locale: 'en' }
                )
            ).toEqual(['Subtitle 1 · Default']);
            expect(
                audioTrackLabels([{ id: 2, selected: false }], {
                    locale: 'en',
                })
            ).toEqual(['Audio 1']);
            expect(audioTrackLabels([], { locale: 'fr' })).toEqual([]);
            expect(subtitleTrackLabels([], { locale: 'fr' })).toEqual([]);
        });

        it('says the language in the interface language', () => {
            const tracks: EmbeddedMpvAudioTrack[] = [
                { id: 1, language: 'deu', selected: true },
                { id: 2, language: 'en', title: 'English', selected: false },
            ];
            expect(audioTrackLabels(tracks, { locale: 'en' })).toEqual([
                'German',
                'English',
            ]);
            expect(audioTrackLabels(tracks, { locale: 'fr' })).toEqual([
                'Allemand',
                'Anglais',
            ]);
            expect(subtitleTrackLabels(tracks, { locale: 'en' })).toEqual([
                'German',
                'English',
            ]);
            expect(subtitleTrackLabels(tracks, { locale: 'fr' })).toEqual([
                'Allemand',
                'Anglais',
            ]);
        });

        it('numbers every namesake, the default marker after the number', () => {
            const tracks: EmbeddedMpvAudioTrack[] = [
                { id: 1, language: 'fre', selected: true },
                { id: 2, language: 'fr', selected: false },
                {
                    id: 3,
                    language: 'fra',
                    selected: false,
                    defaultTrack: true,
                },
            ];
            const expected = [
                'Français',
                'Français 2',
                'Français 3 · Par défaut',
            ];
            expect(audioTrackLabels(tracks, texts)).toEqual(expected);
            expect(subtitleTrackLabels(tracks, texts)).toEqual(expected);
        });

        it('keeps a language Intl does not know as the engine wrote it', () => {
            const tracks: EmbeddedMpvAudioTrack[] = [
                { id: 1, language: 'xx', selected: true },
            ];
            expect(audioTrackLabels(tracks, texts)).toEqual(['xx']);
            expect(subtitleTrackLabels(tracks, texts)).toEqual(['xx']);
        });

        it('takes « und » for no language: the fallback, never « und »', () => {
            const tracks: EmbeddedMpvAudioTrack[] = [
                { id: 1, language: 'und', selected: true },
            ];
            expect(audioTrackLabels(tracks, texts)).toEqual(['Audio 1']);
            expect(subtitleTrackLabels(tracks, texts)).toEqual([
                'Sous-titre 1',
            ]);
        });

        it('leaves the tracks themselves untouched', () => {
            const tracks: EmbeddedMpvAudioTrack[] = [
                { id: 7, language: 'fre', selected: true, defaultTrack: true },
            ];
            const copy = tracks.map((track) => ({ ...track }));
            audioTrackLabels(tracks, texts);
            subtitleTrackLabels(tracks, texts);
            expect(tracks).toEqual(copy);
        });
    });

    it('preserves fractional host edges and keeps minimum native view dimensions', () => {
        // Rounding happens once in the main process, after CSS→native
        // scaling — pre-rounded edges would drift by up to 1px per scale
        // factor on scaled displays.
        const host = {
            getBoundingClientRect: () => ({
                left: 10.4,
                top: 20.6,
                width: 0,
                height: 0.2,
            }),
        } as HTMLElement;

        expect(measureBounds(host)).toEqual({
            x: 10.4,
            y: 20.6,
            width: 1,
            height: 1,
        });
    });
});
