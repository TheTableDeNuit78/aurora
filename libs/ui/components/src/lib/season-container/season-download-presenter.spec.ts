import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { seasonQueueResultKey } from './season-download-presenter';

// 4.4, points 14, 16 and 17 (Hugo, 24 Nov 2026 at 20:23: « commence par la
// série 1 »): the season list says what the old sheet said
// (notes/ecrans-ancien/fiche-serie.md). The French follows it word for word;
// the English keeps IPTVnator's words (the old sheet had no English), so its
// e2e still read the counts they check (« Mark season as watched (8) »).

function strings(language: 'fr' | 'en') {
    // From the workspace root: the ESM runner has no `__dirname`.
    return JSON.parse(
        readFileSync(
            resolve(process.cwd(), `apps/web/src/assets/i18n/${language}.json`),
            'utf8'
        )
    ) as {
        DOWNLOADS: Record<string, string>;
        XTREAM: Record<string, string>;
    };
}

function fill(text: string, values: Record<string, number>): string {
    return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
        String(values[name])
    );
}

describe('seasonQueueResultKey', () => {
    it('says only what was added when nothing was skipped nor failed', () => {
        expect(seasonQueueResultKey({ added: 3, skipped: 0, failed: 0 })).toBe(
            'DOWNLOADS.SEASON_QUEUE_RESULT'
        );
    });

    it('adds the skipped count when some were skipped', () => {
        expect(seasonQueueResultKey({ added: 2, skipped: 2, failed: 0 })).toBe(
            'DOWNLOADS.SEASON_QUEUE_RESULT_WITH_SKIPPED'
        );
    });

    it('adds the failures, with or without skipped ones', () => {
        expect(seasonQueueResultKey({ added: 1, skipped: 0, failed: 1 })).toBe(
            'DOWNLOADS.SEASON_QUEUE_RESULT_WITH_FAILURES'
        );
        expect(seasonQueueResultKey({ added: 1, skipped: 2, failed: 1 })).toBe(
            'DOWNLOADS.SEASON_QUEUE_RESULT_WITH_FAILURES'
        );
    });
});

describe('The season list, in French, as the old sheet', () => {
    const fr = strings('fr');

    it('says « 3 épisode(s) ajouté(s) à la file » (fiche-serie.md:89)', () => {
        const counts = { added: 3, skipped: 2, failed: 1 };
        expect(fill(fr.DOWNLOADS['SEASON_QUEUE_RESULT'], counts)).toBe(
            '3 épisode(s) ajouté(s) à la file'
        );
        expect(
            fill(fr.DOWNLOADS['SEASON_QUEUE_RESULT_WITH_SKIPPED'], counts)
        ).toBe('3 épisode(s) ajouté(s) à la file · 2 ignoré(s)');
        expect(
            fill(fr.DOWNLOADS['SEASON_QUEUE_RESULT_WITH_FAILURES'], counts)
        ).toBe('3 épisode(s) ajouté(s) à la file · 2 ignoré(s) · 1 échoué(s)');
    });

    it('writes « sur le disque » in lower case (fiche-serie.md:78, 400-401)', () => {
        expect(fr.DOWNLOADS['ON_DISK']).toBe('sur le disque');
    });

    it('offers « Marquer vue » / « Marquer non vue » (fiche-serie.md:54)', () => {
        expect(fr.XTREAM['MARK_SEASON_WATCHED']).toBe('Marquer vue');
        expect(fr.XTREAM['MARK_SEASON_UNWATCHED']).toBe('Marquer non vue');
    });
});

describe('The season list, in English, keeps IPTVnator’s words', () => {
    const en = strings('en');

    it('says the skipped count as before', () => {
        const counts = { added: 2, skipped: 2, failed: 1 };
        expect(
            fill(en.DOWNLOADS['SEASON_QUEUE_RESULT_WITH_SKIPPED'], counts)
        ).toBe('Added 2 · Skipped 2');
        expect(
            fill(en.DOWNLOADS['SEASON_QUEUE_RESULT_WITH_FAILURES'], counts)
        ).toBe('Added 2 · Skipped 2 · Failed 1');
        expect(en.DOWNLOADS['ON_DISK']).toBe('On disk');
        expect(en.XTREAM['MARK_SEASON_WATCHED']).toBe(
            'Mark season as watched ({{count}})'
        );
    });
});
