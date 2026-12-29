import type { ProgrammeSearchHit } from '@iptvnator/shared/interfaces';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { GuideProgrammeRow } from './programme-search.operations';

type Search = ProgrammeSearchHit[];

// Idea 57: « tu tapes « Koh-Lanta » dans la Recherche : en plus des films et
// des séries, « À la télé », avec la chaîne et l'heure ». The guide on the PC
// answers, in the real tables: its word index is what finds a programme.
describe('the programmes of the guide a search finds', () => {
    let found: Record<string, Search>;
    let titlesRead: string[];
    let channelsRead: Record<'theirs' | 'byHand', string[]>;
    let whole: Record<string, GuideProgrammeRow[]>;
    let slicesRead: number;

    beforeAll(() => {
        const moduleUrl = (path: string) =>
            pathToFileURL(resolve(process.cwd(), path)).href;
        const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const filter = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/content-language-filter.ts'))});
        const { searchProgrammes, searchWholeGuide } = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/programme-search.operations.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements, ...hooks.indexMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        filter.registerContentLanguageFunctions(sqlite);
        const read = [];
        const sent = [];
        const db = drizzle(sqlite, { schema, logger: { logQuery: (query, params) => { read.push(query); sent.push([query, params]); } } });
        db.insert(schema.playlists).values([
            { id: 'a', name: 'Synthetic A', type: 'xtream' },
            { id: 'ab', name: 'Synthetic B', type: 'xtream' },
            { id: 'films', name: 'Films only', type: 'xtream', payload: JSON.stringify({ xtreamContentTypes: ['movie'] }) },
        ]).run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'a', xtreamId: 1, name: 'FR| GENERAL', type: 'live' },
            { id: 2, playlistId: 'a', xtreamId: 2, name: 'FR| HIDDEN', type: 'live', hidden: true },
            { id: 3, playlistId: 'a', xtreamId: 3, name: 'DE| GERMANY', type: 'live' },
            { id: 4, playlistId: 'ab', xtreamId: 1, name: 'FR| GENERAL', type: 'live' },
            { id: 5, playlistId: 'films', xtreamId: 1, name: 'FR| GENERAL', type: 'live' },
            { id: 6, playlistId: 'a', xtreamId: 6, name: 'FR| FILMS', type: 'movies' },
        ]).run();
        const channel = (categoryId, xtreamId, title, epgChannelId, type = 'live') => ({ categoryId, xtreamId, title, epgChannelId, type, posterUrl: xtreamId === 10 ? 'http://logo.test/one.png' : null });
        db.insert(schema.content).values([
            channel(1, 10, 'FR - ONE FHD', 'one.fr'),
            channel(1, 11, 'FR - ONE HD', 'one.fr'),
            channel(1, 12, 'FR - TWO', 'two.fr'),
            channel(1, 13, 'FR - TWO EAST', 'two-east.fr'),
            channel(1, 14, 'FR - CHOSEN', 'one.fr'),
            channel(1, 15, 'FR - NO GUIDE', null),
            channel(2, 20, 'FR - HIDDEN', 'hidden.fr'),
            channel(3, 30, 'DE - DREI', 'drei.de'),
            channel(4, 40, 'FR - OTHER', 'other.fr'),
            channel(4, 14, 'FR - OTHER ONE', 'one.fr'),
            channel(5, 50, 'FR - NOT IMPORTED', 'one.fr'),
            channel(6, 60, 'FR - A Film', 'nobody.fr', 'movie'),
        ]).run();
        const guides = ['one.fr', 'two.fr', 'two-east.fr', 'chosen.fr', 'hidden.fr', 'drei.de', 'other.fr', 'nobody.fr'];
        db.insert(schema.epgChannels).values(guides.map((id) => ({ id, displayName: id, sourceUrl: 'http://guide.test/a' }))).run();
        const byHand = sqlite.prepare('INSERT INTO epg_channel_mappings (channel_key, epg_channel_id) VALUES (?, ?)');
        byHand.run('xtream:a:14', 'chosen.fr');
        byHand.run('xtream:ab:10', 'two.fr');
        const at = (hour) => new Date(Date.UTC(2026, 11, 23, hour)).toISOString();
        const programme = (channelId, hour, title, description = null, sourceUrl = 'http://guide.test/a') =>
            ({ channelId, start: at(hour), stop: at(hour + 1), title, description, sourceUrl });
        db.insert(schema.epgPrograms).values([
            // Later first: the order of the answer is not the guide's.
            programme('one.fr', 21, 'Koh-Lanta : les Reliques', 'Finale.'),
            programme('one.fr', 20, 'Koh-Lanta', 'Ce soir.'),
            programme('one.fr', 18, 'Koh-Lanta', 'Hier.'),
            programme('one.fr', 22, 'La suite', 'Apr\\u00e8s Koh-Lanta.'),
            programme('hidden.fr', 20, 'Koh-Lanta', 'Cach\\u00e9e.'),
            programme('drei.de', 20, 'Koh-Lanta', 'Ailleurs.'),
            programme('other.fr', 20, 'Koh-Lanta', 'Un autre compte.'),
            programme('nobody.fr', 20, 'Koh-Lanta', 'Personne.'),
            programme('chosen.fr', 20, 'L\\u2019\\u00c9mission choisie'),
            programme('one.fr', 23, 'Journal', 'Les titres.'),
            programme('two.fr', 23, 'Journal', 'La r\\u00e9gion.'),
            programme('two-east.fr', 23, 'Journal', 'La r\\u00e9gion.'),
            // The same channel in a second guide, told in other words.
            programme('one.fr', 23, 'Le journal', 'Autrement.', 'http://guide.test/b'),
            programme('two.fr', 21, 'M\\u00e9t\\u00e9o'),
            programme('two-east.fr', 21, 'M\\u00e9t\\u00e9o'),
            ...Array.from({ length: 30 }, (_, index) => programme('two.fr', 30 + index, 'Le quiz ' + index)),
            programme('drei.de', 70, 'Le quiz du soir'),
            programme('two.fr', 17, 'Koh-Lanta', 'Avant-hier.'),
        ]).run();
        const search = (term, more = {}) =>
            searchProgrammes(db, { playlistId: 'a', term, nowMs: Date.UTC(2026, 11, 23, 20, 30), excludeHidden: true, ...more });
        const found = {
            kohLanta: await search('koh lanta'),
            typing: await search('KOH-LAN'),
            withHidden: await search('koh lanta', { excludeHidden: false }),
            otherAccount: await search('koh lanta', { playlistId: 'ab' }),
            notImported: await search('koh lanta', { playlistId: 'films' }),
            accents: await search('l\\'emission'),
            journal: await search('journal'),
            untold: await search('meteo'),
            many: await search('quiz'),
            twoLetters: await search('le'),
            lookedAt: await search('koh lanta', { ahead: [30] }),
            lookedAtLate: await search('quiz', { ahead: [30] }),
            lookedAtRegion: await search('journal', { ahead: [13] }),
            nothing: await search('zzzz'),
            noWord: await search(' " * '),
        };
        read.length = 0;
        await search('zzzz');
        const titlesRead = [...read];
        // How SQLite finds the channels of the guides found.
        const channelsPlan = async (term) => {
            sent.length = 0;
            await search(term);
            return sent.filter(([query]) => query.includes('"epg_channel_id" IN'))
                .flatMap(([query, params]) => sqlite.prepare('EXPLAIN QUERY PLAN ' + query).all(...params)).map((step) => step.detail);
        };
        const channelsRead = { theirs: await channelsPlan('koh lanta'), byHand: await channelsPlan('l\\'emission') };
        filter.setFrenchContentOnlyFilter(true);
        found.frenchOnly = await search('koh lanta', { excludeHidden: false });
        const wholeGuide = (term, more = {}) =>
            searchWholeGuide(db, { term, limit: 20, nowMs: Date.UTC(2026, 11, 23, 20, 30), isCurrent: () => true, ...more });
        const whole = {
            kohLanta: await wholeGuide('koh-lanta'),
            three: await wholeGuide('koh-lanta', { limit: 3 }),
            accents: await wholeGuide('emission'),
            twoLetters: await wholeGuide('ko'),
            sign: await wholeGuide('"'),
        };
        // Far from the others in the table: slices of nothing between them.
        db.insert(schema.epgPrograms).values({ ...programme('one.fr', 40, 'Renault'), id: 20000 }).run();
        read.length = 0;
        whole.middle = await wholeGuide('ANTA');
        const slicesRead = read.filter((query) => query.includes('LIKE')).length;
        whole.givenUp = await wholeGuide('nault', { isCurrent: () => false });
        whole.farMiddle = await wholeGuide('nault');
        console.log(JSON.stringify({ found, titlesRead, channelsRead, whole, slicesRead }));
        sqlite.close();
    `;
        ({ found, titlesRead, channelsRead, whole, slicesRead } = JSON.parse(
            execFileSync(
                createRequire(__filename)('electron'),
                ['--import', 'tsx', '--eval', script],
                {
                    cwd: process.cwd(),
                    encoding: 'utf8',
                    env: {
                        ...process.env,
                        ELECTRON_RUN_AS_NODE: '1',
                        TSX_TSCONFIG_PATH: resolve(
                            process.cwd(),
                            'tsconfig.base.json'
                        ),
                    },
                }
            )
        ));
    });

    /** « 20 h Koh-Lanta : 10, 11 »: the hour, the title, its channels. */
    const lines = (hits: Search) =>
        hits.map(
            ({ start, title, channels }) =>
                `${new Date(start).getUTCHours()} h ${title} : ${channels
                    .map(({ xtreamId }) => xtreamId)
                    .join(', ')}`
        );

    it('gives the programme on now, then those to come, never one gone by', () => {
        const hits = found['kohLanta'].filter(({ channels }) =>
            channels.some(({ xtreamId }) => xtreamId === 10)
        );
        expect(lines(hits)).toEqual([
            '20 h Koh-Lanta : 10, 11',
            '21 h Koh-Lanta : les Reliques : 10, 11',
        ]);
        expect(hits[0]).toEqual({
            title: 'Koh-Lanta',
            description: 'Ce soir.',
            start: '2026-12-23T20:00:00.000Z',
            stop: '2026-12-23T21:00:00.000Z',
            channels: [
                {
                    xtreamId: 10,
                    categoryId: 1,
                    title: 'FR - ONE FHD',
                    posterUrl: 'http://logo.test/one.png',
                },
                {
                    xtreamId: 11,
                    categoryId: 1,
                    title: 'FR - ONE HD',
                    posterUrl: null,
                },
            ],
        });
    });

    it('finds a title from its first letters, without its accents nor its signs', () => {
        expect(found['typing']).toEqual(found['kohLanta']);
        expect(lines(found['accents'])).toEqual([
            '20 h L’Émission choisie : 14',
        ]);
    });

    it('keeps to the channels of the account that its Direct shows', () => {
        // On now: the account's own, and the German one, no filter on.
        expect(lines(found['kohLanta'])).toEqual([
            '20 h Koh-Lanta : 10, 11',
            '20 h Koh-Lanta : 30',
            '21 h Koh-Lanta : les Reliques : 10, 11',
        ]);
        expect(lines(found['withHidden'])).toContain('20 h Koh-Lanta : 20');
        // French only, the hidden category asked for: Germany stays out.
        expect(lines(found['frenchOnly'])).toEqual([
            '20 h Koh-Lanta : 10, 11',
            '20 h Koh-Lanta : 20',
            '21 h Koh-Lanta : les Reliques : 10, 11',
        ]);
        expect(found['notImported']).toEqual([]);
    });

    it('reads the guide chosen by hand for a channel instead of its own', () => {
        // 14 is « one.fr » in its list, « chosen.fr » by hand; the other
        // account's 14 has no choice of its own.
        expect(lines(found['accents'])).toEqual([
            '20 h L’Émission choisie : 14',
        ]);
        expect(lines(found['otherAccount'])).toEqual([
            '20 h Koh-Lanta : 14',
            '20 h Koh-Lanta : 40',
            '21 h Koh-Lanta : les Reliques : 14',
        ]);
    });

    it('says a programme once, and two programmes of one name twice', () => {
        // The second guide of « one.fr » says nothing new; France's regions
        // show one programme, told in the same words.
        expect(lines(found['journal'])).toEqual([
            '23 h Journal : 10, 11',
            '23 h Journal : 12, 13',
        ]);
        // Told in no words: nothing says they are one.
        expect(lines(found['untold'])).toEqual([
            '21 h Météo : 12',
            '21 h Météo : 13',
        ]);
    });

    it('stops at twenty, and reads no channel for a word the guide does not hold', () => {
        expect(found['many'].map(({ title }) => title)).toEqual(
            Array.from({ length: 20 }, (_, index) => `Le quiz ${index}`)
        );
        expect(found['nothing']).toEqual([]);
        expect(found['noWord']).toEqual([]);
        expect(titlesRead).toHaveLength(1);
    });

    // 5-RECHERCHE-PROGRAMMES-TOUTES-LES-CHAINES-F6: begun by the account's
    // categories, it read every title they hold for these few channels.
    it('finds the channels by their guide, or by the one chosen by hand, never through every category', () => {
        const { theirs, byHand } = channelsRead;
        expect(theirs.join('\n')).toContain('idx_content_epg_channel');
        expect(byHand).toContain('MULTI-INDEX OR');
        expect(byHand.join('\n')).toContain('idx_content_epg_channel');
        expect(byHand.join('\n')).toContain('idx_content_xtream');
        // Two indexes begin with a title's category: neither is taken.
        expect([...theirs, ...byHand].join('\n')).not.toMatch(
            /content[^\n]*\(category_id=\?/
        );
    });

    it('takes two letters alone for a word, never for the start of one', () => {
        const titles = found['twoLetters'].map(({ title }) => title);
        expect(titles.slice(0, 2)).toEqual(['Le journal', 'Le quiz 0']);
        expect(titles).toHaveLength(20);
    });

    it('puts what the channels looked at show before the rest', () => {
        expect(lines(found['lookedAt'])).toEqual([
            '20 h Koh-Lanta : 30',
            '20 h Koh-Lanta : 10, 11',
            '21 h Koh-Lanta : les Reliques : 10, 11',
        ]);
        // Later than twenty others: there all the same.
        expect(found['lookedAtLate']).toHaveLength(20);
        expect(
            found['lookedAtLate'].slice(0, 2).map(({ title }) => title)
        ).toEqual(['Le quiz du soir', 'Le quiz 0']);
        // One programme of two regions stays one line.
        expect(lines(found['lookedAtRegion'])).toEqual([
            '23 h Journal : 13, 12',
            '23 h Journal : 10, 11',
        ]);
    });

    // A list's guide (M3U): « deux défauts à corriger : les émissions passées
    // d'abord, et « emission » n'y trouve pas « émission » ».
    describe('over every guide on the PC', () => {
        const told = (rows: GuideProgrammeRow[]) =>
            rows.map(
                ({ start, channel_id }) =>
                    `${new Date(start).getUTCHours()} h ${channel_id}`
            );

        it('gives what is on now and to come, then what is over', () => {
            expect(told(whole['kohLanta'])).toEqual([
                '20 h one.fr',
                '20 h hidden.fr',
                '20 h drei.de',
                '20 h other.fr',
                '20 h nobody.fr',
                '21 h one.fr',
                // Its description says it.
                '22 h one.fr',
                '18 h one.fr',
                '17 h two.fr',
            ]);
            expect(whole['kohLanta'][0]).toMatchObject({
                title: 'Koh-Lanta',
                channel_name: 'one.fr',
            });
            expect(whole['three']).toEqual(whole['kohLanta'].slice(0, 3));
        });

        it('finds a word without its accents, and nothing for a sign', () => {
            expect(told(whole['accents'])).toEqual(['20 h chosen.fr']);
            expect(whole['sign']).toEqual([]);
        });

        it('reads the guide a slice at a time for a word’s middle, until it is given up', () => {
            expect(told(whole['middle'])).toEqual(told(whole['kohLanta']));
            // Two letters that are no word of the guide, as well.
            expect(told(whole['twoLetters'])).toEqual(told(whole['kohLanta']));
            expect(slicesRead).toBe(4);
            expect(whole['farMiddle'].map(({ title }) => title)).toEqual([
                'Renault',
            ]);
            expect(whole['givenUp']).toEqual([]);
        });
    });
});
