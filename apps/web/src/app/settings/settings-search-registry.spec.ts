import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
    frenchSettingWords,
    SETTINGS_SEARCH_ENTRIES,
} from '@iptvnator/workspace/shell/util/settings-search';

/**
 * The settings search index is hand-maintained next to templates whose
 * labels are hard-coded translate keys. This spec keeps the two in step: a
 * new settings row without an index entry (or a renamed key) fails here
 * instead of silently becoming unsearchable.
 */
interface TemplateRow {
    file: string;
    id: string | null;
    labelKey: string | null;
    descriptionKey: string | null;
    /** The one shown instead on a phone held upright, or in its app. */
    phoneDescriptionKey: string | null;
}

/**
 * A row's description: its key, or `phone() ? (its phone's) : (its key)`,
 * `phoneOwnApp` where only the phone's app differs (4.43); on the phone
 * app's page, the line under its name.
 */
const DESCRIPTION =
    /<(?:p|span class="sync-block__sub")[^>]*>\s*\{\{\s*(?:(?:phone\(\)|phoneOwnApp)\s*\?\s*\(\s*'(SETTINGS\.[A-Z0-9_.]+)'\s*\|\s*translate\s*\)\s*:\s*\(\s*)?'(SETTINGS\.[A-Z0-9_.]+)'/;

// The web jest config runs as ESM, so there is no `__dirname` here.
const SETTINGS_DIR = resolve(process.cwd(), 'apps/web/src/app/settings');
const EN = JSON.parse(
    readFileSync(join(SETTINGS_DIR, '../../assets/i18n/en.json'), 'utf8')
);

/**
 * Reveal anchors: any element carrying `data-setting-id` (rows, but also
 * cards and footers), plus every `setting-item` row so a titled row
 * without an anchor is caught too.
 */
function readTemplateRows(): TemplateRow[] {
    const rows: TemplateRow[] = [];
    const files = readdirSync(SETTINGS_DIR).filter((file) =>
        /^settings-(?:.+-section|hosted-server|firebase-(?:phone|backup))\.component\.html$/.test(
            file
        )
    );

    for (const file of files) {
        const html = readFileSync(join(SETTINGS_DIR, file), 'utf8');
        // Row containers only: `setting-item` itself, not `__meta` etc.
        const starts = [
            ...html.matchAll(
                /<\w+\b(?:[^>]*class="setting-item(?:\s[^"]*)?"|[^>]*data-setting-id=")/g
            ),
        ];
        starts.forEach((match, index) => {
            const end = starts[index + 1]?.index ?? html.length;
            const chunk = html.slice(match.index, end);
            const tag = chunk.slice(0, chunk.indexOf('>') + 1);
            const meta = chunk.split('setting-item__control')[0];
            const description = meta.match(DESCRIPTION);
            rows.push({
                file,
                id: tag.match(/data-setting-id="([^"]+)"/)?.[1] ?? null,
                // A row's title is its h4; on a page without section titles
                // (Appearance) it is an h3, the first thing in its meta
                // block (not any h3 further down a row, as in epg-sources).
                labelKey:
                    (chunk.match(
                        /<h4[^>]*>\s*\{\{\s*'(SETTINGS\.[A-Z0-9_.]+)'/
                    ) ??
                        meta.match(
                            /class="setting-item__meta"[^>]*>\s*<h3[^>]*>\s*\{\{\s*'(SETTINGS\.[A-Z0-9_.]+)'/
                        ))?.[1] ?? null,
                descriptionKey: description?.[2] ?? null,
                phoneDescriptionKey: description?.[1] ?? null,
            });
        });
    }
    return rows;
}

function translationExists(key: string): boolean {
    return (
        typeof key
            .split('.')
            .reduce<unknown>(
                (node, part) =>
                    node && typeof node === 'object'
                        ? (node as Record<string, unknown>)[part]
                        : undefined,
                EN
            ) === 'string'
    );
}

describe('settings search registry', () => {
    const rows = readTemplateRows();
    const titledRows = rows.filter((row) => row.labelKey !== null);
    const byId = new Map(SETTINGS_SEARCH_ENTRIES.map((e) => [e.id, e]));

    it('finds the settings rows in the section templates', () => {
        expect(titledRows.length).toBeGreaterThan(40);
    });

    it('reads the Appearance rows, whose titles are h3 (T20 R2b)', () => {
        // An untitled row drops out of every check below without a sound.
        // No theme row: Aurora is the only theme (C99 A, Hugo, 20 Nov 2026
        // at 20:49: « c99 A »). The order of the top bar's screens has its
        // own row (4-20, idea 4, Hugo, 9 Dec 2026 at 20:29: « Numéro 4. Je
        // le veux. »).
        expect(
            titledRows
                .filter(
                    (row) =>
                        row.file ===
                        'settings-appearance-section.component.html'
                )
                .map((row) => `${row.id}: ${row.labelKey}`)
        ).toEqual([
            'cover-size: SETTINGS.COVER_SIZE',
            'cover-titles: SETTINGS.COVER_TITLES',
            'bar-order: SETTINGS.BAR_ORDER',
        ]);
    });

    it('has no About page any more (Hugo, 17 Nov 2026 at 02:56)', () => {
        // Hidden at 02:42 (« il faudrait le cacher »), then deleted on Hugo's
        // word at 02:56: none of its files may come back, or its rows would
        // need indexing again and its update controls would return.
        expect(
            readdirSync(SETTINGS_DIR).filter((file) =>
                file.startsWith('settings-about-section.component')
            )
        ).toEqual([]);
    });

    it('offers no « Recently used sources » row (Hugo, 17 Nov 2026 at 21:13)', () => {
        // « dans accueil ne jamais montre les sources recement »: the Home
        // page never shows that rail, so a toggle for it would do nothing.
        expect(rows.map((row) => row.id)).not.toContain(
            'dashboard-rail-sources'
        );
        expect(byId.has('dashboard-rail-sources')).toBe(false);
        expect(
            rows.filter(
                (row) => row.labelKey === 'SETTINGS.DASHBOARD_RAIL_SOURCES'
            )
        ).toEqual([]);
    });

    it('anchors every titled settings row with a registered id', () => {
        const missing = titledRows
            .filter((row) => !row.id || !byId.has(row.id))
            .map((row) => `${row.file}: ${row.labelKey}`);

        expect(missing).toEqual([]);
    });

    it('registers every anchored row exactly once', () => {
        const templateIds = rows.flatMap((row) => (row.id ? [row.id] : []));

        expect(new Set(templateIds).size).toBe(templateIds.length);
        expect(templateIds.slice().sort()).toEqual(
            SETTINGS_SEARCH_ENTRIES.map((entry) => entry.id).sort()
        );
    });

    it('indexes the same title and description the row renders', () => {
        const mismatches = titledRows.flatMap((row) => {
            const entry = row.id ? byId.get(row.id) : undefined;
            if (!entry) {
                return [];
            }
            const problems: string[] = [];
            if (entry.labelKey !== row.labelKey) {
                problems.push(`${row.id}: label ${row.labelKey}`);
            }
            if (entry.descriptionKey !== (row.descriptionKey ?? undefined)) {
                problems.push(`${row.id}: description ${row.descriptionKey}`);
            }
            if (
                entry.phoneDescriptionKey !==
                (row.phoneDescriptionKey ?? undefined)
            ) {
                problems.push(
                    `${row.id}: phone description ${row.phoneDescriptionKey}`
                );
            }
            if (!row.file.includes(`settings-${entry.section}-section`)) {
                problems.push(`${row.id}: rendered in ${row.file}`);
            }
            return problems;
        });

        expect(mismatches).toEqual([]);
    });

    // Hugo, 29 Dec 2026 (#3214): « voir si d'autre reglage n'arrive pas a
    // trouve en ecritvant certain mot ».
    it('gives every row the French words people type for it', () => {
        expect(
            SETTINGS_SEARCH_ENTRIES.map(({ id }) => id).filter(
                (id) => frenchSettingWords(id).length === 0
            )
        ).toEqual([]);
    });

    // 3R-TEL-REGLAGES-MOTS-SOURIS-F1: a phone has no mouse to click with; and
    // its app downloads the whole catalog each time (4.43).
    it('says these rows in a phone’s own words', () => {
        expect(
            titledRows
                .filter((row) => row.phoneDescriptionKey !== null)
                .map((row) => row.id)
        ).toEqual([
            'xtream-update-period',
            'hidden-titles',
            'fullscreen-channel-panel',
        ]);
    });

    it('uses translation keys that exist in English', () => {
        const missing = SETTINGS_SEARCH_ENTRIES.flatMap((entry) =>
            [
                entry.labelKey,
                entry.descriptionKey,
                entry.phoneDescriptionKey,
            ].filter((key): key is string => !!key && !translationExists(key))
        );

        expect(missing).toEqual([]);
    });
});
