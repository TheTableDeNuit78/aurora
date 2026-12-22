import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { elsewherePlaces } from './catalog-search-elsewhere';

const texts = JSON.parse(
    readFileSync(
        resolve(
            __dirname,
            '../../../../../../../../apps/web/src/assets/i18n/fr.json'
        ),
        'utf8'
    )
).WORKSPACE.CATALOG_EMPTY as Record<string, string>;

const translate = (key: string, params: Record<string, unknown> = {}) =>
    texts[key.replace('WORKSPACE.CATALOG_EMPTY.', '')].replace(
        /\{\{(\w+)\}\}/g,
        (_, name) => String(params[name])
    );
const say = (
    kind: 'FILMS' | 'SERIES',
    ...found: [name: string, count: number][]
) =>
    elsewherePlaces(
        found.map(([name, count]) => ({ name, count })),
        kind,
        translate,
        'fr'
    );

// French quotes hold their name with no-break spaces (3R-FR-INSECABLE-PONCTUATION).
const q = (name: string) => `«\u00a0${name}\u00a0»`;

// The old `ailleursDansLeCatalogue` (`catalogue-ailleurs.ts`, D635).
describe('elsewherePlaces', () => {
    it('names one category, and agrees with its count', () => {
        expect(say('FILMS', ['Action', 1])).toBe(`1 film dans ${q('Action')}`);
        expect(say('FILMS', ['Action', 4])).toBe(`4 films dans ${q('Action')}`);
        expect(say('SERIES', ['Drames', 2])).toBe(
            `2 séries dans ${q('Drames')}`
        );
    });

    it('names the three fullest, then counts the others', () => {
        expect(say('FILMS', ['Action', 4], ['Comédie', 2])).toBe(
            `4 films dans ${q('Action')} et 2 dans ${q('Comédie')}`
        );
        expect(say('SERIES', ['A', 4], ['B', 3], ['C', 2], ['D', 1])).toBe(
            `4 séries dans ${q('A')}, 3 dans ${q('B')}, 2 dans ${q('C')} et d’autres dans 1 genre de plus`
        );
        expect(
            say('FILMS', ['A', 4], ['B', 3], ['C', 2], ['D', 1], ['E', 1])
        ).toMatch(/ et d’autres dans 2 genres de plus$/);
    });

    it('says nothing of an empty list', () => {
        expect(say('FILMS')).toBe('');
    });

    it('writes a count in the app’s language, not the system’s', () => {
        const found = [{ name: 'Action', count: 1234 }];
        const english = elsewherePlaces(found, 'FILMS', translate, 'en');
        const french = elsewherePlaces(found, 'FILMS', translate, 'fr');
        expect(english).toBe(`1,234 films dans ${q('Action')}`);
        // French groups with a narrow no-break space, never a comma.
        expect(french).toBe(
            `${new Intl.NumberFormat('fr').format(1234)} films dans ${q('Action')}`
        );
        expect(french).not.toContain(',');
    });
});
