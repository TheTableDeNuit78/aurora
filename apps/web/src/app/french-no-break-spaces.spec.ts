import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/*
 * 3R-FR-INSECABLE-PONCTUATION (the 5th window, 5 Dec. 2026, on the loading
 * screen: « … Aurora continue de charger » then a line that starts « ; tu
 * peux aussi… »): in French, « ; : ! ? » and the inside of « » take a no-break
 * space, else a line can start with the sign or end on a lone «. Every French
 * text holds it — U+00A0, as the 26 right ones already did.
 */
// The web tests run as ES modules (no __dirname): from the workspace root, as
// Nx runs them, or from apps/web — as welcome-account-texts.spec.ts finds them.
const roots = [process.cwd(), resolve(process.cwd(), '../..')];
const root =
    roots.find((candidate) =>
        existsSync(join(candidate, 'apps/web/src/assets/i18n/fr.json'))
    ) ?? roots[0];
const read = (file: string): unknown =>
    JSON.parse(readFileSync(join(root, 'apps/web/src/assets', file), 'utf8'));

/** Every French text, with its dotted key. */
function texts(value: unknown, key = ''): Array<[string, string]> {
    if (typeof value === 'string') return [[key, value]];
    if (value === null || typeof value !== 'object') return [];
    const out: Array<[string, string]> = [];
    for (const [name, inner] of Object.entries(value)) {
        out.push(...texts(inner, key ? `${key}.${name}` : name));
    }
    return out;
}

/** A plain space before the sign: a word, a sign, or the text's end after it. */
const PLAIN_BEFORE_SIGN = / [;:!?](?=[\s»)\]]|$)/;
const PLAIN_IN_QUOTES = /« | »/;

describe('the French texts keep their signs on their line (3R-FR-INSECABLE-PONCTUATION)', () => {
    const all = [
        ...texts(read('i18n/fr.json')),
        // The phone app's own, over them (`phone-words.ts`).
        ...texts(read('phone-words/fr.json'), 'phone-words'),
    ];

    it('reads every French text', () => {
        expect(all.length).toBeGreaterThan(2000);
    });

    it('puts a no-break space before ; : ! ?', () => {
        expect(
            all
                .filter(([, text]) => PLAIN_BEFORE_SIGN.test(text))
                .map(([key]) => key)
        ).toEqual([]);
    });

    it('puts a no-break space inside « »', () => {
        expect(
            all
                .filter(([, text]) => PLAIN_IN_QUOTES.test(text))
                .map(([key]) => key)
        ).toEqual([]);
    });

    it("says the loading screen's sentence with its ; held on the line", () => {
        const slow = all.find(
            ([key]) => key === 'WORKSPACE.SHELL.AURORA_LOADING.SLOW'
        );
        expect(slow?.[1]).toBe(
            'Ton fournisseur prend son temps. Aurora continue de charger\u00a0; tu peux aussi continuer sans attendre.'
        );
    });

    it('leaves the colon of an address or an hour alone', () => {
        // « http:// » and « 20:45 » have no space before their colon: the
        // rule only ever sees a space followed by the sign.
        expect(PLAIN_BEFORE_SIGN.test('http://host:8080')).toBe(false);
        expect(PLAIN_BEFORE_SIGN.test('à 20:45')).toBe(false);
        expect(PLAIN_BEFORE_SIGN.test('Erreur : rien')).toBe(true);
        expect(PLAIN_BEFORE_SIGN.test('Tu réinstalles Aurora ?')).toBe(true);
    });
});
