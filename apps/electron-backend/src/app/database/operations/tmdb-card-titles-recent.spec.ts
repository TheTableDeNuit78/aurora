import { sql } from 'drizzle-orm';
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core';
import {
    isRecentTitle,
    RECENT_UNNAMED_TTL_MS,
    recentReleaseTags,
    recentTitleSql,
} from './tmdb-card-titles-recent';

// C419 B (3R-RECHERCHE-NOM-FR-FICHE-F5): which provider's names count as
// recent — run here in Jest's own Node, so Stryker sees what the base's
// essay (`tmdb-card-titles.original.sqlite.spec.ts`, in Electron) cannot.
const DEC_8_2026 = Date.UTC(2026, 11, 8, 22, 0);

describe('the recent titles asked again after 3 days (C419 B)', () => {
    it('asks again after 3 days, not 30', () => {
        expect(RECENT_UNNAMED_TTL_MS).toBe(259_200_000);
    });

    it('reads this year and the last as the provider writes them', () => {
        expect(recentReleaseTags(DEC_8_2026)).toEqual(['(2025)', '(2026)']);
        // The year of the clock in UTC: the same for every user of the base.
        expect(recentReleaseTags(Date.UTC(2025, 11, 31, 23, 30))).toEqual([
            '(2024)',
            '(2025)',
        ]);
    });

    it('counts a name that carries either tag, and no other', () => {
        expect(isRecentTitle('FR - Crawlers (2026)', DEC_8_2026)).toBe(true);
        expect(isRecentTitle('FR - Anora (2025)', DEC_8_2026)).toBe(true);
        expect(isRecentTitle('FR - Old Miss (2020)', DEC_8_2026)).toBe(false);
        expect(isRecentTitle('FR - Crawlers 2026', DEC_8_2026)).toBe(false);
        expect(isRecentTitle('FR - Le Futur (2027)', DEC_8_2026)).toBe(false);
    });

    it('asks the base the same two tags, by instr', () => {
        const query = new SQLiteSyncDialect().sqlToQuery(
            recentTitleSql(sql.raw('t.title'), DEC_8_2026)
        );
        expect(query.sql).toBe(
            '(instr(t.title, ?) > 0 OR instr(t.title, ?) > 0)'
        );
        expect(query.params).toEqual(['(2025)', '(2026)']);
    });
});
