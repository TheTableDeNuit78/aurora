import {
    frenchAudioVerdict,
    heardAsFrench,
    heardFrenchKey,
    isAfricaOrMaghrebCategory,
    isFrenchAudioLanguage,
    nameSaysFrenchAudio,
    needsListening,
    parseHeardFrench,
    sheetAudio,
    shownAsFrench,
    titleTwinKey,
} from './french-audio.util';

// C142 a (Hugo, 25 Nov 2026 at 16:22): the names and sheets of the 200-sheet
// trial on his provider (`notes/fenetre-1-25nov/langue/essai-200-fiches.txt`).
describe('french-audio.util (C142 a)', () => {
    describe('nameSaysFrenchAudio', () => {
        it.each([
            'EN - Minimum Security (MULTI) (2026) (FR)',
            'AR - Flunked (2026) (FR)',
            'ES - Amigos imaginarios [MULTI-AUDIO] (2024)',
            'ES - 1992 [MULTIAUDIO] (2024)',
            'EN - The Returned (FRENCH ENG-SUB) (2012)',
            'Asterix Obelix The Middle Kingdom (FRENCH ENG-SUB)',
            'DE - Dune TRUEFRENCH',
            'IT - La Vita [VF]',
            'EN - Heat VFF',
        ])('« %s » says a French sound', (title) => {
            expect(nameSaysFrenchAudio(title)).toBe(true);
        });

        it.each([
            'EN - The Rebellious FRENCH Sub English (2024)',
            'EN - TYSON (MULTI-SUBS) (2026) (US)',
            'EN - Heat VOSTFR',
            'EN - Heat SUBFRENCH',
            'VOD - NETFLIX ASIA [MULTISUB]',
            'EN - Frozen (2013)',
            'DE - Borgia (2011)',
            'Francis Ha',
            '',
            null,
        ])('« %s » says none', (title) => {
            expect(nameSaysFrenchAudio(title)).toBe(false);
        });

        it('reads the name past its tag, not the tag', () => {
            // « FR - » is a French tag, shown anyway: its head says no sound.
            expect(nameSaysFrenchAudio('FR - Heat (2024)')).toBe(false);
        });

        // S1-13 (seen by the 4th window on 25 Nov 2026 at 21:13): 7 of the
        // 23 titles « Aussi en français » showed were there for a word of
        // their title, each sheet naming no language.
        it.each([
            'AR - French Kiss (1995)',
            'AR - French Girl (2024)',
            'PL - FRENCH GIRL (2024)',
            'DE - French Exit (2021)',
            'MR - French Cuisine  (2015)',
            'EN - The French Montana Story: For Khadija (2023)',
            'PT - The Bus: A French Football Mutiny (2026)',
            'EN - The Soul Eater - French English Subtitles.(2024)',
        ])('« %s »: « French » is a word of the title, no version', (title) => {
            expect(nameSaysFrenchAudio(title)).toBe(false);
        });

        it.each([
            'NL - Heat [FRENCH]',
            'EN - Heat (French)',
            'EN - Heat (1995) FRENCH',
            'EN - Heat (1995) - FRENCH 1080p',
            'EN - Heat FRENCH (1995)',
            'EN - Heat FRENCH',
        ])('« %s »: « French » as the provider tags a version', (title) => {
            expect(nameSaysFrenchAudio(title)).toBe(true);
        });
    });

    it('knows French track languages, with a region, and nothing else', () => {
        for (const code of [
            'fr',
            'fre',
            'fra',
            'FRA',
            'fr-CA',
            'french',
            'français',
        ])
            expect(isFrenchAudioLanguage(code)).toBe(true);
        for (const code of ['frm', 'und', 'eng', 'fry', '', null, undefined])
            expect(isFrenchAudioLanguage(code)).toBe(false);
    });

    describe('sheetAudio', () => {
        it("reads a film: ffprobe's single object, its index the track count", () => {
            expect(
                sheetAudio(
                    {
                        info: {
                            audio: {
                                index: 2,
                                codec_name: 'aac',
                                tags: { language: 'fre' },
                            },
                        },
                        movie_data: { stream_id: 1 },
                    },
                    'movie'
                )
            ).toEqual({ languages: ['fre'], tracks: 2 });
        });

        it('reads arrays, flat languages and LANGUAGE, drops « und » and repeats', () => {
            expect(
                sheetAudio(
                    {
                        info: {
                            audio: [
                                { tags: { LANGUAGE: 'ENG' } },
                                { language: 'und' },
                                { tags: { language: 'eng' } },
                            ],
                        },
                        movie_data: { audio: { tags: { language: 'fra' } } },
                    },
                    'movie'
                )
            ).toEqual({ languages: ['eng', 'fra'], tracks: 3 });
        });

        it('reads a series through its episodes, the most tracks of one', () => {
            expect(
                sheetAudio(
                    {
                        episodes: {
                            '1': [
                                {
                                    info: {
                                        audio: {
                                            index: 1,
                                            tags: { language: 'pol' },
                                        },
                                    },
                                },
                                {
                                    info: {
                                        audio: {
                                            index: 3,
                                            tags: { language: 'pol' },
                                        },
                                    },
                                },
                            ],
                            '2': [{ info: {} }],
                        },
                    },
                    'series'
                )
            ).toEqual({ languages: ['pol'], tracks: 3 });
        });

        it('says nothing of an empty or broken sheet', () => {
            for (const sheet of [
                null,
                {},
                { info: [] },
                { episodes: [] },
                'oops',
            ])
                for (const type of ['movie', 'series'] as const)
                    expect(sheetAudio(sheet, type)).toEqual({
                        languages: [],
                        tracks: 0,
                    });
        });
    });

    describe('frenchAudioVerdict', () => {
        it('is French when a written track is French, last or not', () => {
            expect(frenchAudioVerdict({ languages: ['fre'], tracks: 2 })).toBe(
                'french'
            );
            expect(
                frenchAudioVerdict({ languages: ['eng', 'fr'], tracks: 3 })
            ).toBe('french');
        });

        it('is another language only for ONE track written so (D1109)', () => {
            expect(frenchAudioVerdict({ languages: ['pol'], tracks: 1 })).toBe(
                'other'
            );
            // « Amigos imaginarios [MULTI-AUDIO] »: 3 tracks, the last English.
            expect(frenchAudioVerdict({ languages: ['eng'], tracks: 3 })).toBe(
                'unknown'
            );
        });

        it('knows nothing without a written language', () => {
            expect(frenchAudioVerdict({ languages: [], tracks: 1 })).toBe(
                'unknown'
            );
            expect(frenchAudioVerdict({ languages: [], tracks: 0 })).toBe(
                'unknown'
            );
        });
    });

    it('pairs the copies of one title, in every script', () => {
        expect(titleTwinKey('EN - Minimum Security (MULTI) (2026) (FR)')).toBe(
            titleTwinKey('FR - Minimum Security (2026)')
        );
        expect(titleTwinKey('FR - Les Misérables')).toBe(
            titleTwinKey('EN - Les Miserables (2012)')
        );
        expect(titleTwinKey('AR - البحر')).not.toBe(titleTwinKey('AR - الليل'));
        expect(titleTwinKey('AR - البحر')).not.toBe('');
    });

    describe('the verdicts kept per account', () => {
        it('reads what was written, and drops what it cannot read', () => {
            const raw = JSON.stringify({
                'movie:12': {
                    f: true,
                    v: 'french',
                    n: 'NL - Ghosts (1997)',
                    t: 5,
                },
                'series:7': { f: false, v: 'other', n: 'PL - Rodzina', t: 6 },
                'movie:x': { f: true, v: 'french', n: 'bad key', t: 1 },
                'movie:13': { f: true, v: 'maybe', n: 'bad verdict', t: 1 },
                'movie:14': { f: true, v: 'french', t: 1 },
            });
            expect(parseHeardFrench(raw)).toEqual({
                'movie:12': {
                    f: true,
                    v: 'french',
                    n: 'NL - Ghosts (1997)',
                    t: 5,
                },
                'series:7': { f: false, v: 'other', n: 'PL - Rodzina', t: 6 },
            });
            for (const broken of [null, '', '{', '[]', '"x"', 'null'])
                expect(parseHeardFrench(broken)).toEqual({});
            expect(heardFrenchKey('series', 7)).toBe('series:7');
        });

        // 3R-ECOUTE-NEUFS-RENOMMES (Hugo, 5 Dec 2026 at 13:10: « quand c'est
        // lu, c'est lu. À part si le titre a changé »).
        it('listens once to a title: again only when it is renamed', () => {
            const read = { f: true, v: 'french', n: 'A', t: 1000 } as const;
            const silent = { f: false, v: 'unknown', n: 'A', t: 1 } as const;
            const other = { f: false, v: 'other', n: 'A', t: 1 } as const;
            expect(needsListening(undefined, 'A')).toBe(true);
            expect(needsListening(read, 'A')).toBe(false);
            expect(needsListening(read, 'A (2026)')).toBe(true);
            expect(needsListening(other, 'A')).toBe(false);
            expect(needsListening(other, 'B')).toBe(true);
            // A sheet that named no language, read long ago (t = 1): never
            // read again under the same name (before: a week later).
            expect(needsListening(silent, 'A')).toBe(false);
            expect(needsListening(silent, 'A (VOSTFR)')).toBe(true);
            // A name only (t = 0), its sheet never read: read at once.
            expect(needsListening({ ...silent, t: 0 }, 'A')).toBe(true);
        });

        it('shows what is heard in French, and a French name unless one other track', () => {
            expect(shownAsFrench('french', false)).toBe(true);
            expect(shownAsFrench('unknown', false)).toBe(false);
            expect(shownAsFrench('unknown', true)).toBe(true);
            expect(shownAsFrench('other', true)).toBe(false);
        });

        it('weighs a kept verdict again by its name, under the rule of today (S1-13)', () => {
            const kept = (v: 'french' | 'other' | 'unknown', n: string) =>
                ({ f: true, v, n, t: 0 }) as const;
            // Written « shown » under the rule of 25 Nov 2026 at 17:00.
            expect(
                heardAsFrench(kept('unknown', 'AR - French Kiss (1995)'))
            ).toBe(false);
            expect(
                heardAsFrench(kept('unknown', 'AR - Flunked (2026) (FR)'))
            ).toBe(true);
            expect(
                heardAsFrench(kept('french', 'AR - French Kiss (1995)'))
            ).toBe(true);
            expect(
                heardAsFrench(kept('other', 'EN - Heat (MULTI) (2024)'))
            ).toBe(false);
        });
    });

    it('finds Africa and the Maghreb, in Latin letters and in Arabic', () => {
        for (const name of [
            'VOD - AFRICAN [AF]',
            'SRS - AFRICA [AF]',
            'VOD - أفلام مغربية',
            'مسلسلات تونسية',
            'مسلسلات جزائرية',
            '2026 رمضانك تونسي جزائري',
            'VOD - أفلام أمازيغية',
        ])
            expect(isAfricaOrMaghrebCategory(name)).toBe(true);
        for (const name of [
            'VOD - أفلام أجنبية',
            'VOD - INDIA',
            'VOD - SPAIN [ES]',
            '',
            null,
        ])
            expect(isAfricaOrMaghrebCategory(name)).toBe(false);
    });
});
