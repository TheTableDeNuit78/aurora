/**
 * Window 5, 22 Nov 2026: most titles of a real catalogue start with a
 * language label ("FR - "), which the title-start arm of a short first word
 * never reached ("La Bataille de Gaulle", "Up": nothing found). Kept apart
 * from content.operations.spec.ts, whose drizzle mock it shares, to stay
 * under the 1200-line lint limit.
 */
jest.mock('./playlist.operations', () => ({
    setAppState: jest.fn().mockResolvedValue({ success: true }),
}));

const sqlMock = Object.assign(
    jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => ({
        kind: 'sql',
        strings: Array.from(strings),
        values,
    })),
    {
        join: (chunks: unknown[], separator?: unknown) => ({
            kind: 'sql.join',
            chunks,
            separator,
        }),
        // `frenchContentSql` names the joined category with `sql.raw` even
        // while « français seulement » is off (content-language-filter.ts).
        raw: (value: string) => ({ kind: 'sql.raw', value }),
    }
);

jest.mock('drizzle-orm', () => ({
    and: (...conditions: unknown[]) => ({ kind: 'and', conditions }),
    asc: jest.fn(),
    desc: jest.fn(),
    eq: (left: unknown, right: unknown) => ({ kind: 'eq', left, right }),
    inArray: (left: unknown, values: unknown[]) => ({
        kind: 'inArray',
        left,
        values,
    }),
    or: (...conditions: unknown[]) => ({ kind: 'or', conditions }),
    sql: sqlMock,
}));

import type { AppDatabase } from '../database.types';
import { searchContent } from './content.operations';

describe('short first word after a language label', () => {
    beforeEach(() => {
        sqlMock.mockClear();
    });

    const labelledRow = (id: number, title: string) => ({
        id,
        category_id: 10,
        title,
        rating: '',
        added: '',
        poster_url: '',
        epg_channel_id: '',
        tv_archive: 0,
        tv_archive_duration: 0,
        direct_source: '',
        xtream_id: id,
        type: 'movie',
        playlist_id: 'playlist-1',
        playlist_name: 'Playlist One',
    });
    const sqlText = () =>
        sqlMock.mock.calls
            .map(([strings]) =>
                Array.from(strings as TemplateStringsArray).join(' ')
            )
            .join('\n');
    const stringValues = () =>
        sqlMock.mock.calls
            .flatMap(([, ...values]) => values)
            .filter((value): value is string => typeof value === 'string');

    it('reaches labelled titles through the FTS index in the per-playlist search', async () => {
        const limit = jest
            .fn()
            .mockResolvedValue([labelledRow(2, 'FR - Up (2009)')]);
        const where = jest.fn().mockReturnValue({ limit });
        const innerJoin = jest.fn().mockReturnValue({ where });
        const from = jest.fn().mockReturnValue({ innerJoin });
        const select = jest.fn().mockReturnValue({ from });
        const db = { select } as unknown as AppDatabase;

        const results = await searchContent(db, 'playlist-1', 'Up', ['movie']);

        // One query: the title-start LIKE patterns OR the rows the
        // trigram index finds right after a label — no extra LIKE per row.
        expect(select).toHaveBeenCalledTimes(1);
        expect(sqlText()).toContain('content_title_fts MATCH');
        expect(stringValues()).toEqual(
            expect.arrayContaining([
                'up%',
                '("- up" OR ": up" OR "| up" OR "  up" OR "-up")',
            ])
        );
        expect(stringValues()).not.toContain('%- up%');
        expect(results.map((item) => item.title)).toEqual(['FR - Up (2009)']);
    });

    it('falls back to label LIKE patterns when the per-playlist FTS lookup fails', async () => {
        const limit = jest
            .fn()
            .mockRejectedValueOnce(
                new Error('no such table: content_title_fts')
            )
            .mockResolvedValueOnce([labelledRow(2, 'FR - Up (2009)')]);
        const where = jest.fn().mockReturnValue({ limit });
        const innerJoin = jest.fn().mockReturnValue({ where });
        const from = jest.fn().mockReturnValue({ innerJoin });
        const select = jest.fn().mockReturnValue({ from });
        const db = { select } as unknown as AppDatabase;

        const results = await searchContent(db, 'playlist-1', 'Up', ['movie']);

        expect(select).toHaveBeenCalledTimes(2);
        expect(stringValues()).toEqual(
            expect.arrayContaining(['up%', '%- up%', '%| up%', '%  up%'])
        );
        expect(results.map((item) => item.title)).toEqual(['FR - Up (2009)']);
    });
});
