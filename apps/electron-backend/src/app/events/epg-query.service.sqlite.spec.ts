/**
 * Runs the EPG lookups for a playlist larger than SQLite's 32766
 * bound-variable limit against a real database with the production schema.
 * A single `IN (…)` list over every channel id fails there with "too many SQL
 * variables", which the mocked query specs cannot observe.
 */
import Database from 'better-sqlite3';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import * as shared from '@iptvnator/shared/database';
import { getEpgMappingsBatch } from '../database/operations/epg-mapping.operations';
import { getStoredEpgSourceUrls } from '../database/operations/epg-source-urls.operations';
import { EpgGuideQueryService } from './epg-guide-query.service';
import { EpgQueryService } from './epg-query.service';

const SOURCE_URL = 'https://guide.example.com/epg.xml';
const CHANNEL_COUNT = 40_000;
const MAPPED_CHANNELS = [0, 15_000, CHANNEL_COUNT - 1];

describe('EpgQueryService against a real SQLite database', () => {
    const nowMs = Date.parse('2026-06-21T12:00:00.000Z');
    let service: EpgQueryService;
    let dataDirectory: string;
    let db: shared.DatabaseInstance;
    /** The database seeded by the first test, closed: each test opens a copy. */
    let seededFile: string | null = null;

    // Per test, not in a beforeAll (code run there is attributed to no test);
    // the 40,000 channels are seeded once, by the first test, not by each.
    beforeEach(async () => {
        service = new EpgQueryService('[Test EPG]');
        dataDirectory = mkdtempSync(join(tmpdir(), 'iptvnator-epg-query-'));
        process.env['IPTVNATOR_E2E_DATA_DIR'] = dataDirectory;
        if (seededFile) {
            copyFileSync(seededFile, shared.getDatabasePath());
            db = await shared.initDatabase();
            return;
        }
        db = await shared.initDatabase();

        const seed = new Database(shared.getDatabasePath());
        const insertChannel = seed.prepare(
            'INSERT INTO epg_channels (id, display_name, source_url) VALUES (?, ?, ?)'
        );
        const insertProgram = seed.prepare(
            'INSERT INTO epg_programs (channel_id, start, stop, title, source_url) VALUES (?, ?, ?, ?, ?)'
        );
        const insertMapping = seed.prepare(
            'INSERT INTO epg_channel_mappings (channel_key, epg_channel_id) VALUES (?, ?)'
        );
        seed.transaction(() => {
            for (let i = 0; i < CHANNEL_COUNT; i++) {
                insertChannel.run(
                    `guide.${i}`,
                    `Guide Channel ${i}`,
                    SOURCE_URL
                );
                insertProgram.run(
                    `guide.${i}`,
                    '2026-06-21T11:30:00.000Z',
                    '2026-06-21T12:30:00.000Z',
                    `Show ${i}`,
                    SOURCE_URL
                );
            }
            for (const i of MAPPED_CHANNELS) {
                insertMapping.run(`stream-${i}`, `guide.${i}`);
            }
        })();
        seed.close();
        // Closed, its write-ahead log is folded into the file: a whole copy.
        shared.closeDatabase();
        seededFile = join(
            mkdtempSync(join(tmpdir(), 'iptvnator-epg-seeded-')),
            'iptvnator.db'
        );
        copyFileSync(shared.getDatabasePath(), seededFile);
        db = await shared.initDatabase();
    });

    afterEach(() => {
        shared.closeDatabase();
        delete process.env['IPTVNATOR_E2E_DATA_DIR'];
        rmSync(dataDirectory, { recursive: true, force: true });
    });

    /** What the app's own connection hands to one of SQLite's functions. */
    function valuesGivenTo(
        name: string,
        answer: (value: string) => string
    ): string[] {
        const given: string[] = [];
        (db as unknown as { $client: Database.Database }).$client.function(
            name,
            (value: string) => {
                given.push(value);
                return answer(value);
            }
        );
        return given;
    }

    const asSqliteDatetime = (text: string): string =>
        new Date(text).toISOString().slice(0, 19).replace('T', ' ');

    afterAll(() => {
        if (seededFile) {
            rmSync(dirname(seededFile), { recursive: true, force: true });
        }
    });

    it('returns the current programme for every channel id', async () => {
        const ids = Array.from(
            { length: CHANNEL_COUNT },
            (_, i) => `guide.${i}`
        );

        const result = await service.getCurrentProgramsBatch(ids, {
            sourceUrls: [SOURCE_URL],
            nowMs,
        });

        expect(ids.filter((id) => result[id])).toHaveLength(CHANNEL_COUNT);
        expect(result[`guide.${CHANNEL_COUNT - 1}`]?.title).toBe(
            `Show ${CHANNEL_COUNT - 1}`
        );

        // Found by their key: no name of the guide is read.
        const lowered = valuesGivenTo('lower', (text) => text.toLowerCase());
        const metadata = await service.getChannelMetadata(ids, {
            sourceUrls: [SOURCE_URL],
        });
        expect(ids.filter((id) => metadata[id]?.id === id)).toHaveLength(
            CHANNEL_COUNT
        );
        expect(lowered).toHaveLength(0);
    });

    it('resolves display-name keys to metadata and current programmes', async () => {
        const names = Array.from(
            { length: CHANNEL_COUNT },
            (_, i) => `guide channel ${i}`
        );

        const lowered = valuesGivenTo('lower', (text) => text.toLowerCase());
        const metadata = await service.getChannelMetadata(names, {
            sourceUrls: [SOURCE_URL],
        });
        // Each channel's id and name once, for all the keys together: in
        // chunks of 500, the whole guide was read again for each chunk.
        expect(lowered.length).toBeLessThanOrEqual(2 * CHANNEL_COUNT);
        const programs = await service.getCurrentProgramsBatch(names, {
            sourceUrls: [SOURCE_URL],
            nowMs,
        });

        expect(names.filter((name) => metadata[name])).toHaveLength(
            CHANNEL_COUNT
        );
        expect(metadata['guide channel 123']?.id).toBe('guide.123');
        expect(names.filter((name) => programs[name])).toHaveLength(
            CHANNEL_COUNT
        );
        expect(programs['guide channel 123']?.title).toBe('Show 123');
    }, 60_000);

    it.each([
        ['its own source', SOURCE_URL],
        ['no source, an older row', null],
    ])(
        "returns a busy channel's schedule up to its newest programme, oldest first (%s)",
        async (_case, sourceUrl) => {
            const count = 5_003;
            const minute = (i: number) =>
                new Date(nowMs + i * 60_000).toISOString();
            const seed = new Database(shared.getDatabasePath());
            seed.prepare(
                'INSERT INTO epg_channels (id, display_name, source_url) VALUES (?, ?, ?)'
            ).run('busy.channel', 'Busy Channel', SOURCE_URL);
            const insert = seed.prepare(
                'INSERT INTO epg_programs (channel_id, start, stop, title, source_url) VALUES (?, ?, ?, ?, ?)'
            );
            seed.transaction(() => {
                for (let i = 0; i < count; i++) {
                    insert.run(
                        'busy.channel',
                        minute(i),
                        minute(i + 1),
                        `Show ${i}`,
                        sourceUrl
                    );
                }
            })();
            seed.close();

            const programs = await service.getChannelPrograms('busy.channel', {
                sourceUrls: [SOURCE_URL],
            });

            expect(programs.map((program) => program.title)).toEqual(
                Array.from({ length: 5_000 }, (_, i) => `Show ${i + 3}`)
            );
        }
    );

    it('finds the programme on air in any time zone without reading the whole history', async () => {
        const onAir: Record<string, [start: string, stop: string]> = {
            // 11:30 to 12:30 UTC, written with the two furthest offsets: as
            // plain strings, both stand on the wrong side of now.
            'east.channel': [
                '2026-06-22T01:30:00+14:00',
                '2026-06-22T02:30:00+14:00',
            ],
            'west.channel': [
                '2026-06-20T23:30:00-12:00',
                '2026-06-21T00:30:00-12:00',
            ],
            // Started five days ago, still on.
            'long.channel': [
                '2026-06-16T12:00:00.000Z',
                '2026-06-21T12:30:00.000Z',
            ],
            'over.channel': [
                '2026-06-21T10:00:00.000Z',
                '2026-06-21T11:00:00.000Z',
            ],
            // Over for three days, as most of what a channel keeps.
            'old.channel': [
                '2026-06-18T10:00:00.000Z',
                '2026-06-18T11:00:00.000Z',
            ],
        };
        const channels = Object.keys(onAir);
        const seed = new Database(shared.getDatabasePath());
        for (const channel of channels) {
            seed.prepare(
                'INSERT INTO epg_channels (id, display_name, source_url) VALUES (?, ?, ?)'
            ).run(channel, channel, SOURCE_URL);
            seed.prepare(
                'INSERT INTO epg_programs (channel_id, start, stop, title, source_url) VALUES (?, ?, ?, ?, ?)'
            ).run(channel, ...onAir[channel], channel, SOURCE_URL);
        }
        const workedOut = valuesGivenTo('datetime', asSqliteDatetime);
        const prepare = jest.spyOn(Database.prototype, 'prepare');

        const programs = await service.getCurrentProgramsBatch(channels, {
            sourceUrls: [SOURCE_URL],
            nowMs,
        });

        const queries = prepare.mock.calls
            .map(([query]) => query)
            .filter((query) => /datetime\(/.test(query));
        prepare.mockRestore();
        expect(channels.map((channel) => programs[channel]?.title)).toEqual([
            'east.channel',
            'west.channel',
            'long.channel',
            undefined,
            undefined,
        ]);
        // Without `stop > ?`, the hours of every programme already over are
        // worked out too: nearly all of what this reading costs.
        expect(workedOut).toEqual(
            expect.arrayContaining(onAir['over.channel'])
        );
        for (const hour of onAir['old.channel']) {
            expect(workedOut).not.toContain(hour);
        }
        expect(queries.length).toBeGreaterThan(0);
        for (const query of queries) {
            const plan = seed
                .prepare(`EXPLAIN QUERY PLAN ${query}`)
                .all(query.split('?').slice(1).fill(''));
            // Without `start<?`, every programme the channel ever kept is read.
            expect(plan).toContainEqual(
                expect.objectContaining({
                    detail: expect.stringContaining('channel_id=? AND start<?'),
                })
            );
        }
        seed.close();
    });

    // 5-EMISSION-FINIE-A-L-HEURE-RONDE-F1: the lists ask on the whole minute.
    it('says on the whole minute what has just begun, not what has just ended', async () => {
        const hour = (hours: number) =>
            new Date(nowMs + hours * 3_600_000).toISOString();
        const kept: Record<string, [start: string, stop: string][]> = {
            // Ten days of programmes, an hour each, on the hour.
            'busy.channel': Array.from({ length: 240 }, (_, i) => [
                hour(i - 120),
                hour(i - 119),
            ]),
            'ended.channel': [[hour(-1), hour(0)]],
            // Two at once: the first begun.
            'double.channel': [
                [hour(-1), hour(2)],
                [hour(-2), hour(1)],
            ],
        };
        const seed = new Database(shared.getDatabasePath());
        for (const channel of Object.keys(kept)) {
            seed.prepare(
                'INSERT INTO epg_channels (id, display_name, source_url) VALUES (?, ?, ?)'
            ).run(channel, channel, SOURCE_URL);
            for (const [start, stop] of kept[channel]) {
                seed.prepare(
                    'INSERT INTO epg_programs (channel_id, start, stop, title, source_url) VALUES (?, ?, ?, ?, ?)'
                ).run(channel, start, stop, `from ${start}`, SOURCE_URL);
            }
        }
        seed.close();
        const workedOut = valuesGivenTo('datetime', asSqliteDatetime);
        // The clock's timer, a few milliseconds after the minute.
        const titlesOnAir = async (asked: string[]) => {
            const programs = await service.getCurrentProgramsBatch(asked, {
                nowMs: nowMs + 5,
            });
            return asked.map((channel) => programs[channel]?.title);
        };

        expect(await titlesOnAir(['busy.channel'])).toEqual([
            `from ${hour(0)}`,
        ]);
        // 5-M3U-CHAQUE-MINUTE-TOUTES-LES-CHAINES-F1: of the 240 it keeps, the
        // hours of the one on air. Every channel of a list is asked for.
        const busy = new Set(kept['busy.channel'].flat());
        expect(workedOut.filter((text) => busy.has(text))).toEqual([
            hour(0),
            hour(1),
        ]);
        expect(await titlesOnAir(['ended.channel', 'double.channel'])).toEqual([
            undefined,
            `from ${hour(-2)}`,
        ]);
    });

    // 5-GUIDE-M3U-COUVERTURE-TOUT-LU-F1: a DISTINCT read every programme of
    // every channel for a yes or a no.
    it('says which channels have a programme that day from the first one found', async () => {
        const hour = (hours: number) =>
            new Date(nowMs + hours * 3_600_000).toISOString();
        const kept: Record<string, [start: string, stop: string][]> = {
            // Ten days of programmes, an hour each, that day in their middle.
            'busy.channel': Array.from({ length: 240 }, (_, i) => [
                hour(i - 120.5),
                hour(i - 119.5),
            ]),
            // 23:00 and 11:30 UTC that day, written with the two furthest
            // offsets: as plain strings, they begin after it and before it.
            'east.channel': [
                ['2026-06-22T13:00:00+14:00', '2026-06-22T14:00:00+14:00'],
            ],
            'west.channel': [
                ['2026-06-20T23:30:00-12:00', '2026-06-21T00:30:00-12:00'],
            ],
            // Begun five days before, still on.
            'long.channel': [[hour(-120), hour(0.75)]],
            'before.channel': [[hour(-14), hour(-13)]],
            'after.channel': [[hour(13), hour(14)]],
        };
        const channels = Object.keys(kept);
        const seed = new Database(shared.getDatabasePath());
        for (const channel of channels) {
            seed.prepare(
                'INSERT INTO epg_channels (id, display_name, source_url) VALUES (?, ?, ?)'
            ).run(channel, channel, SOURCE_URL);
            for (const programme of kept[channel]) {
                seed.prepare(
                    'INSERT INTO epg_programs (channel_id, start, stop, title, source_url) VALUES (?, ?, ?, ?, ?)'
                ).run(channel, ...programme, channel, SOURCE_URL);
            }
        }
        seed.close();
        const workedOut = valuesGivenTo('datetime', asSqliteDatetime);

        const covered = await new EpgGuideQueryService(
            service,
            '[Test EPG]'
        ).getProgramCoverage({
            channelIds: channels,
            fromMs: Date.parse('2026-06-21T00:00:00.000Z'),
            toMs: Date.parse('2026-06-22T00:00:00.000Z'),
        });

        expect(covered).toEqual([
            'busy.channel',
            'east.channel',
            'west.channel',
            'long.channel',
        ]);
        // Its last programme of that day answers for the 240 it keeps.
        const busy = new Set(kept['busy.channel'].flat());
        expect(workedOut.filter((text) => busy.has(text))).toEqual([
            hour(11.5),
            hour(12.5),
        ]);
    });

    // 5-LIENS-DU-GUIDE-TOUTES-LES-CHAINES-F1: no channel's key is looked up.
    it('reads the links made by hand once, however many the channels', async () => {
        const keys = Array.from(
            { length: CHANNEL_COUNT },
            (_, i) => `stream-${i}`
        );

        const prepare = jest.spyOn(Database.prototype, 'prepare');
        const mappings = await getEpgMappingsBatch(db, keys);
        const queries = prepare.mock.calls.map(([query]) => query);
        prepare.mockRestore();

        expect(queries).toEqual([expect.not.stringContaining('?')]);
        expect(mappings).toEqual(
            new Map(MAPPED_CHANNELS.map((i) => [`stream-${i}`, `guide.${i}`]))
        );
    });

    // 5-SOURCES-DU-GUIDE-TOUTES-LES-EMISSIONS-F4: 40,000 programmes, 5 guides.
    it('goes from one guide to the next to name them, never through their programmes', async () => {
        const seed = new Database(shared.getDatabasePath());
        // Before and after the first one; one of a name alone, one of a
        // programme alone; and a programme that never had an address.
        seed.exec(`
            INSERT INTO epg_channels (id, display_name, source_url) VALUES
                ('a.channel', 'A', 'https://a.example.com/epg.xml'),
                ('z.channel', 'Z', 'https://z.example.com/epg.xml');
            INSERT INTO epg_channel_sources (channel_id, source_url, display_name) VALUES
                ('a.channel', 'https://name.example.com/epg.xml', 'A');
            INSERT INTO epg_programs (channel_id, start, stop, title, source_url) VALUES
                ('a.channel', '1', '2', 'One', 'https://programme.example.com/epg.xml'),
                ('a.channel', '2', '3', 'Two', NULL),
                ('a.channel', '3', '4', 'Three', 'https://z.example.com/epg.xml');
        `);
        const prepare = jest.spyOn(Database.prototype, 'prepare');
        const urls = await getStoredEpgSourceUrls(db);
        const queries = prepare.mock.calls.map(([query]) => query);
        prepare.mockRestore();

        expect([...urls].sort()).toEqual([
            'https://a.example.com/epg.xml',
            SOURCE_URL,
            'https://name.example.com/epg.xml',
            'https://programme.example.com/epg.xml',
            'https://z.example.com/epg.xml',
        ]);
        const steps = queries.flatMap(
            (query) =>
                seed.prepare(`EXPLAIN QUERY PLAN ${query}`).all() as {
                    detail: string;
                }[]
        );
        seed.close();
        const read = steps.filter(({ detail }) => / epg_/.test(detail));
        expect(read).toHaveLength(6);
        for (const { detail } of read) expect(detail).toMatch(/^SEARCH /);
    });
});
