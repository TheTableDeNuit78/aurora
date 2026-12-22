import type { TmdbCardTitleVerdict } from '@iptvnator/shared/interfaces';
import type { CardNamesLent } from './tmdb-card-title-pass';
import {
    sheetNameFollower,
    sheetNameVerdicts,
    sheetNameWearable,
} from './tmdb-sheet-name-follower';
import {
    onTmdbSheetName,
    tellTmdbSheetName,
    type TmdbSheetNameHeard,
} from './tmdb-sheet-names';

// 3R-RECHERCHE-NOM-FR-FICHE-F5 (C419 A; Hugo, 8 Dec 2026 at 22:05: « pk c'est
// ecrit venimeuses sur la fiche mais le nom du titre est crawlers donc en
// anglais et quand je cherche venimeuses je ne trouve pas »): what a sheet
// read of TMDB reaches the cards' pass, and the names it gives the copies.
describe('a sheet’s TMDB name told to the cards (C419 A)', () => {
    const CRAWLERS = 'FR - Crawlers (2026)';
    let heard: TmdbSheetNameHeard[];
    let leave: () => void;

    beforeEach(() => {
        heard = [];
        leave = onTmdbSheetName((next) => heard.push(next));
    });

    afterEach(() => leave());

    it('tells the film’s number, name, original and language with its list name', () => {
        tellTmdbSheetName(
            'movie',
            CRAWLERS,
            { id: 1376400, title: 'Venimeuses', original_title: 'Crawlers' },
            'fr-FR'
        );
        tellTmdbSheetName(
            'tv',
            'FR - Synthetic Show (2025)',
            { id: 91, name: 'Le Spectacle', original_name: 'The Show' },
            'fr-FR'
        );
        expect(heard).toEqual([
            {
                mediaType: 'movie',
                title: CRAWLERS,
                tmdbId: 1376400,
                name: 'Venimeuses',
                original: 'Crawlers',
                language: 'fr-FR',
            },
            {
                mediaType: 'tv',
                title: 'FR - Synthetic Show (2025)',
                tmdbId: 91,
                name: 'Le Spectacle',
                original: 'The Show',
                language: 'fr-FR',
            },
        ]);
    });

    it('reads a film’s title, never a series’ name, and the reverse', () => {
        tellTmdbSheetName(
            'movie',
            CRAWLERS,
            { id: 1, name: 'Nom de série' },
            'fr-FR'
        );
        tellTmdbSheetName('tv', CRAWLERS, { id: 1, title: 'Titre' }, 'fr-FR');
        expect(heard).toEqual([]);
    });

    it('tells nothing without a list name, a page, a number or a name', () => {
        const page = { id: 1376400, title: 'Venimeuses' };
        tellTmdbSheetName('movie', undefined, page, 'fr-FR');
        tellTmdbSheetName('movie', null, page, 'fr-FR');
        tellTmdbSheetName('movie', '', page, 'fr-FR');
        tellTmdbSheetName('movie', CRAWLERS, null, 'fr-FR');
        for (const id of [undefined, 0, -1, 1.5, Number.NaN]) {
            tellTmdbSheetName(
                'movie',
                CRAWLERS,
                { id, title: 'Venimeuses' },
                'fr-FR'
            );
        }
        tellTmdbSheetName('movie', CRAWLERS, { id: 1 }, 'fr-FR');
        tellTmdbSheetName('movie', CRAWLERS, { id: 1, title: '  ' }, 'fr-FR');
        expect(heard).toEqual([]);
    });

    it('keeps no empty original', () => {
        tellTmdbSheetName(
            'movie',
            CRAWLERS,
            { id: 1376400, title: 'Venimeuses', original_title: '' },
            'fr-FR'
        );
        expect(heard).toEqual([
            {
                mediaType: 'movie',
                title: CRAWLERS,
                tmdbId: 1376400,
                name: 'Venimeuses',
                language: 'fr-FR',
            },
        ]);
    });

    it('stops telling once left, and a later listener is not left by an older leave', () => {
        leave();
        tellTmdbSheetName(
            'movie',
            CRAWLERS,
            { id: 1376400, title: 'Venimeuses' },
            'fr-FR'
        );
        expect(heard).toEqual([]);

        const later: TmdbSheetNameHeard[] = [];
        const leaveLater = onTmdbSheetName((next) => later.push(next));
        leave();
        tellTmdbSheetName(
            'movie',
            CRAWLERS,
            { id: 1376400, title: 'Venimeuses' },
            'fr-FR'
        );
        expect(later).toHaveLength(1);
        leaveLater();
    });

    describe('the names it gives', () => {
        const sheet: TmdbSheetNameHeard = {
            mediaType: 'movie',
            title: CRAWLERS,
            tmdbId: 1376400,
            name: 'Venimeuses',
            original: 'Crawlers',
            language: 'fr-FR',
        };

        it('is wearable when its card would wear it, not when it repeats the provider’s words', () => {
            expect(sheetNameWearable(sheet)).toBe(true);
            expect(sheetNameWearable({ ...sheet, name: 'Crawlers' })).toBe(
                false
            );
        });

        it('names each unnamed copy of the match, on its own provider’s name', () => {
            expect(
                sheetNameVerdicts(sheet, [
                    CRAWLERS,
                    'Crawlers (2026)',
                    'Venimeuses (2026)',
                    '',
                ])
            ).toEqual([
                {
                    title: CRAWLERS,
                    type: 'movie',
                    tmdbId: 1376400,
                    name: 'Venimeuses',
                },
                {
                    title: 'Crawlers (2026)',
                    type: 'movie',
                    tmdbId: 1376400,
                    name: 'Venimeuses',
                },
            ]);
        });

        it('keeps a copy’s part mark, and a series’ type', () => {
            expect(
                sheetNameVerdicts({ ...sheet, mediaType: 'tv' }, [
                    'FR - Crawlers (2026) p1',
                ])
            ).toEqual([
                {
                    title: 'FR - Crawlers (2026) p1',
                    type: 'series',
                    tmdbId: 1376400,
                    name: 'Venimeuses P1',
                },
            ]);
        });

        it('gives the original only when the search learns a name from it', () => {
            expect(
                sheetNameVerdicts({ ...sheet, original: 'Spider Swarm' }, [
                    CRAWLERS,
                ])
            ).toEqual([
                {
                    title: CRAWLERS,
                    type: 'movie',
                    tmdbId: 1376400,
                    name: 'Venimeuses',
                    original: 'Spider Swarm',
                },
            ]);
        });
    });
});

// C419 A: what reaches the pass, and what it reads and writes for it — the
// holes Stryker found on 8 Dec 2026 at 23:14 (cible/20261208-231218).
describe('a sheet’s name told and followed (C419 A, Stryker)', () => {
    const CRAWLERS = 'FR - Crawlers (2026)';
    const page = { title: 'Venimeuses', original_title: 'Crawlers' };

    it('tells nothing for a TMDB number that is none', () => {
        const heard: TmdbSheetNameHeard[] = [];
        const leave = onTmdbSheetName((next) => heard.push(next));
        for (const id of [0, -3, 12.5, Number.NaN, '12' as unknown as number])
            tellTmdbSheetName('movie', CRAWLERS, { ...page, id }, 'fr-FR');
        leave();
        expect(heard).toEqual([]);
    });

    it('tells no original when TMDB gives none', () => {
        const heard: TmdbSheetNameHeard[] = [];
        const leave = onTmdbSheetName((next) => heard.push(next));
        tellTmdbSheetName(
            'movie',
            CRAWLERS,
            { id: 1376400, title: 'Venimeuses' },
            'fr-FR'
        );
        // Nor one that is no text (a page read from elsewhere, 23:29).
        tellTmdbSheetName(
            'movie',
            CRAWLERS,
            {
                id: 1376400,
                title: 'Venimeuses',
                original_title: 42 as unknown as string,
            },
            'fr-FR'
        );
        leave();
        expect(heard).toHaveLength(2);
        expect('original' in heard[0]).toBe(false);
        expect('original' in heard[1]).toBe(false);
    });

    it('names no copy the base answers without a name, or not as text', () => {
        const sheet: TmdbSheetNameHeard = {
            mediaType: 'movie',
            title: CRAWLERS,
            tmdbId: 1376400,
            name: 'Venimeuses',
            language: 'fr-FR',
        };
        expect(
            sheetNameVerdicts(sheet, [
                null as unknown as string,
                42 as unknown as string,
                CRAWLERS,
            ])
        ).toEqual([
            {
                title: CRAWLERS,
                type: 'movie',
                tmdbId: 1376400,
                name: 'Venimeuses',
            },
        ]);
    });

    describe('sheetNameFollower', () => {
        const film: TmdbSheetNameHeard = {
            mediaType: 'movie',
            title: CRAWLERS,
            tmdbId: 1376400,
            name: 'Venimeuses',
            original: 'Crawlers',
            language: 'fr-FR',
        };
        const show: TmdbSheetNameHeard = {
            mediaType: 'tv',
            title: 'FR - Synthetic Show (2025)',
            tmdbId: 91,
            name: 'Le Spectacle',
            language: 'fr-FR',
        };
        let live: boolean;
        let written: TmdbCardTitleVerdict[][];
        let read: jest.Mock<
            Promise<string[]>,
            [string, 'movie' | 'series', number]
        >;
        let lent: CardNamesLent;

        beforeEach(() => {
            live = true;
            written = [];
            read = jest.fn<
                Promise<string[]>,
                [string, 'movie' | 'series', number]
            >(async (...[, type]) =>
                type === 'movie' ? [CRAWLERS] : [show.title]
            );
            lent = {
                live: () => live,
                worn: () => false,
                write: async (verdicts) => {
                    written.push(verdicts);
                },
            };
        });

        it('reads a film as a film and a series as a series, by number', async () => {
            const follow = sheetNameFollower(read, lent);
            await follow(film, Promise.resolve());
            await follow(show, Promise.resolve());
            expect(read.mock.calls).toEqual([
                ['fr-FR', 'movie', 1376400],
                ['fr-FR', 'series', 91],
            ]);
            expect(written).toEqual([
                [
                    {
                        title: CRAWLERS,
                        type: 'movie',
                        tmdbId: 1376400,
                        name: 'Venimeuses',
                    },
                ],
                [
                    {
                        title: show.title,
                        type: 'series',
                        tmdbId: 91,
                        name: 'Le Spectacle',
                    },
                ],
            ]);
        });

        it('reads each match once a session, even when it named nothing', async () => {
            read.mockResolvedValue([]);
            const follow = sheetNameFollower(read, lent);
            await follow(film, Promise.resolve());
            await follow(film, Promise.resolve());
            await follow({ ...film, tmdbId: 7 }, Promise.resolve());
            expect(read.mock.calls.map((call) => call[2])).toEqual([
                1376400, 7,
            ]);
            expect(written).toEqual([]);
        });

        it('writes nothing when the base answers no list', async () => {
            read.mockResolvedValue(null as unknown as string[]);
            await sheetNameFollower(read, lent)(film, Promise.resolve());
            expect(read).toHaveBeenCalledTimes(1);
            expect(written).toEqual([]);
        });

        it('writes nothing once TMDB is off or the app left French during the read', async () => {
            read.mockImplementation(async () => {
                live = false;
                return [CRAWLERS];
            });
            await sheetNameFollower(read, lent)(film, Promise.resolve());
            expect(written).toEqual([]);
        });

        it('reads nothing without the call, off, in English or for a worn name', async () => {
            await sheetNameFollower(undefined, lent)(film, Promise.resolve());
            await sheetNameFollower(read, lent)(
                { ...film, language: 'en-US' },
                Promise.resolve()
            );
            await sheetNameFollower(read, { ...lent, worn: () => true })(
                film,
                Promise.resolve()
            );
            live = false;
            await sheetNameFollower(read, lent)(film, Promise.resolve());
            expect(read).not.toHaveBeenCalled();
            expect(written).toEqual([]);
        });

        it('says why it failed, and reads the match again at its next sheet', async () => {
            const warn = jest
                .spyOn(console, 'warn')
                .mockImplementation(() => undefined);
            const error = new Error('the worker stopped');
            read.mockRejectedValueOnce(error);
            const follow = sheetNameFollower(read, lent);
            await follow(film, Promise.resolve());
            expect(warn).toHaveBeenCalledWith(
                '[C419 A] sheet name not followed:',
                error
            );
            await follow(film, Promise.resolve());
            expect(read).toHaveBeenCalledTimes(2);
            expect(written).toHaveLength(1);
            warn.mockRestore();
        });

        it('writes after the choices before it', async () => {
            const order: string[] = [];
            let release!: () => void;
            const before = new Promise<void>((resolve) => {
                release = () => {
                    order.push('before');
                    resolve();
                };
            });
            lent = {
                ...lent,
                write: async () => {
                    order.push('write');
                },
            };
            const done = sheetNameFollower(read, lent)(film, before);
            await Promise.resolve();
            await Promise.resolve();
            expect(order).toEqual([]);
            release();
            await done;
            expect(order).toEqual(['before', 'write']);
        });
    });
});
