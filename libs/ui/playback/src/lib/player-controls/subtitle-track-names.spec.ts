import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import type { PlayerTrack } from './player-controls.model';
import { nameSubtitleTracks } from './subtitle-track-names';
import { WebVideoControlsAdapter } from './web-video-controls.adapter';

const french = {
    locale: 'fr',
    fallback: (position: number) => `Sous-titre ${position}`,
};

function labels(tracks: readonly PlayerTrack[]): string[] {
    return tracks.map((track) => track.label);
}

describe('nameSubtitleTracks (3R-ST-FILM-NOM-PISTE)', () => {
    it("calls a nameless track « Sous-titre N », never the engine's English « Subtitle N »", () => {
        expect(
            labels(
                nameSubtitleTracks(
                    [
                        { id: 0, label: '', selected: false },
                        { id: 4, label: 'Subtitle 5', selected: true },
                    ],
                    french
                )
            )
        ).toEqual(['Sous-titre 1', 'Sous-titre 2']);
    });

    it('says a bare language in clear, in the interface language', () => {
        expect(
            labels(
                nameSubtitleTracks(
                    [
                        {
                            id: 0,
                            label: 'fre',
                            selected: false,
                            language: 'fre',
                        },
                        { id: 1, label: 'en', selected: false, language: 'en' },
                        {
                            id: 2,
                            label: 'deu',
                            selected: false,
                            language: 'deu',
                        },
                    ],
                    french
                )
            )
        ).toEqual(['Français', 'Anglais', 'Allemand']);
        expect(
            labels(
                nameSubtitleTracks(
                    [{ id: 0, label: 'fr', selected: false, language: 'fr' }],
                    { locale: 'en' }
                )
            )
        ).toEqual(['French']);
    });

    it('numbers namesakes so each line can be told apart', () => {
        expect(
            labels(
                nameSubtitleTracks(
                    [
                        { id: 0, label: 'fr', selected: false, language: 'fr' },
                        {
                            id: 1,
                            label: 'French',
                            selected: false,
                            language: 'fr',
                        },
                        {
                            id: 2,
                            label: 'Français · Forced',
                            selected: false,
                            language: 'fr',
                        },
                        { id: 3, label: 'Commentaires', selected: false },
                        { id: 4, label: 'Commentaires', selected: false },
                        { id: 5, label: '', selected: false },
                    ],
                    french
                )
            )
        ).toEqual([
            'Français',
            'Français 2',
            'Français · Forced',
            'Commentaires',
            'Commentaires 2',
            'Sous-titre 6',
        ]);
    });

    it('keeps a real title, the id, the selection and the language', () => {
        const titled: PlayerTrack = {
            id: 7,
            label: 'Commentaires',
            selected: true,
        };
        const [kept, named] = nameSubtitleTracks(
            [titled, { id: 9, label: 'fr', selected: true, language: 'fr' }],
            french
        );
        expect(kept).toBe(titled);
        expect(named).toEqual({
            id: 9,
            label: 'Français',
            selected: true,
            language: 'fr',
        });
    });

    it('puts the language before a real title, never twice nor with its format (3R-NOMS-PISTES-REDITE-F5)', () => {
        // Before: « English CC » and « English SDH - SRT » kept whole.
        expect(
            labels(
                nameSubtitleTracks(
                    [
                        {
                            id: 0,
                            label: 'English CC',
                            selected: false,
                            language: 'en',
                        },
                        {
                            id: 1,
                            label: 'English SDH - SRT',
                            selected: false,
                            language: 'eng',
                        },
                        {
                            id: 2,
                            label: 'Français · SDH',
                            selected: false,
                            language: 'fre',
                        },
                        {
                            id: 3,
                            label: 'Forced',
                            selected: false,
                            language: 'zz',
                        },
                        {
                            id: 4,
                            label: 'English - SRT',
                            selected: false,
                            language: 'en',
                        },
                    ],
                    french
                )
            )
        ).toEqual([
            'Anglais · CC',
            'Anglais · SDH',
            'Français · SDH',
            'Forced',
            'Anglais',
        ]);
    });

    it('keeps the engine name when no translation is at hand', () => {
        expect(
            labels(
                nameSubtitleTracks(
                    [{ id: 2, label: 'Subtitle 3', selected: false }],
                    { locale: 'en' }
                )
            )
        ).toEqual(['Subtitle 3']);
        // Nothing to number in an empty name: never « 2 » alone.
        expect(
            labels(
                nameSubtitleTracks(
                    [
                        { id: 0, label: '', selected: false },
                        { id: 1, label: '', selected: false },
                    ],
                    { locale: 'en' }
                )
            )
        ).toEqual(['', '']);
        // The engine name read with its spaces trimmed (3R-NOMS-PISTES-REDITE-F5).
        expect(
            labels(
                nameSubtitleTracks(
                    [{ id: 2, label: '  Subtitle 3  ', selected: false }],
                    { locale: 'en' }
                )
            )
        ).toEqual(['Subtitle 3']);
    });
});

describe('WebVideoControlsAdapter subtitle names (3R-ST-FILM-NOM-PISTE)', () => {
    const engineTracks = (): PlayerTrack[] => [
        { id: 0, label: 'Subtitle 1', selected: false },
        { id: 1, label: 'fr', selected: true, language: 'fr' },
        { id: 2, label: 'fr', selected: false, language: 'fr' },
    ];
    const setSubtitleTrack: (id: number) => void = () => undefined;
    let lang = '';

    beforeEach(() => {
        lang = document.documentElement.lang;
    });

    afterEach(() => {
        document.documentElement.lang = lang;
        TestBed.resetTestingModule();
    });

    it("names every web engine's subtitles once, in French, in the app", () => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [WebVideoControlsAdapter],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            EMBEDDED_MPV: {
                PLAYER: { SUBTITLE_TRACK_FALLBACK: 'Sous-titre {{index}}' },
            },
        });
        translate.use('fr');
        document.documentElement.lang = 'fr';
        const adapter = TestBed.inject(WebVideoControlsAdapter);
        adapter.attach(document.createElement('video'), {
            getSubtitleTracks: engineTracks,
            setSubtitleTrack,
        });

        expect(adapter.state().subtitleTracks).toEqual([
            { id: 0, label: 'Sous-titre 1', selected: false },
            { id: 1, label: 'Français', selected: true, language: 'fr' },
            { id: 2, label: 'Français 2', selected: false, language: 'fr' },
        ]);
        expect(adapter.state().subtitlesEnabled).toBe(true);
        adapter.detach();
    });

    it('built outside Angular, it still names languages and namesakes', () => {
        document.documentElement.lang = 'en';
        const adapter = new WebVideoControlsAdapter();
        adapter.attach(document.createElement('video'), {
            getSubtitleTracks: engineTracks,
            setSubtitleTrack,
        });

        expect(labels(adapter.state().subtitleTracks)).toEqual([
            'Subtitle 1',
            'French',
            'French 2',
        ]);
        adapter.detach();
    });
});
