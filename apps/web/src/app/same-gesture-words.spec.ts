import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/*
 * One gesture, one name. Seen by window 4 on 22 Nov 2026 at 19:56: during a
 * replay in Direct, IPTVnator's button under the player said « Retour au
 * direct » (EPG.TIMELINE.RETURN_TO_LIVE) while the player's corner and its
 * « −0:07 · Revenir au direct » badge (EMBEDDED_MPV.PLAYER.BACK_TO_LIVE) said
 * « Revenir au direct » — two names for the same gesture on the same screen.
 * Both keys stay (the guide's timeline and list read one, the player the
 * other); their texts are the same, in every language.
 */
// The web tests run as ES modules (no __dirname): from the workspace root, as
// Nx runs them, or from apps/web — as french-tu.spec.ts finds them.
const candidates = [
    resolve(process.cwd(), 'apps/web/src/assets/i18n'),
    resolve(process.cwd(), 'src/assets/i18n'),
];
const directory =
    candidates.find((candidate) => existsSync(join(candidate, 'fr.json'))) ??
    candidates[0];

/** Keys that name the same gesture, the first one's text being the name. */
const SAME_GESTURE: readonly (readonly string[])[] = [
    ['EMBEDDED_MPV.PLAYER.BACK_TO_LIVE', 'EPG.TIMELINE.RETURN_TO_LIVE'],
];

/** A text of a translation file by its `A.B.C` key. */
function textOf(file: unknown, key: string): unknown {
    return key
        .split('.')
        .reduce<unknown>(
            (node, part) =>
                node && typeof node === 'object'
                    ? (node as Record<string, unknown>)[part]
                    : undefined,
            file
        );
}

describe('One gesture, one name', () => {
    it.each([
        ['fr.json', 'Revenir au direct'],
        ['en.json', 'Back to live'],
    ])('%s names « back to live » once: « %s »', (file, name) => {
        const texts = JSON.parse(readFileSync(join(directory, file), 'utf8'));
        for (const keys of SAME_GESTURE) {
            expect(keys.map((key) => [key, textOf(texts, key)])).toEqual(
                keys.map((key) => [key, name])
            );
        }
    });

    // Seen by window 4 on 22 Nov 2026 at 20:07, in the tooltip of a channel
    // of Direct: « Catchup disponible », while the channel's details said
    // « Replay disponible » and the guide « lien de rattrapage », « pas le
    // catch-up ». The French app names it « replay », as Settings (« EPG et
    // replay ») and the channel's details do.
    it('names the replay « replay » in French, never catchup nor rattrapage', () => {
        const french: Record<string, unknown> = JSON.parse(
            readFileSync(join(directory, 'fr.json'), 'utf8')
        );
        const others: string[] = [];
        const visit = (node: unknown, key: string): void => {
            if (typeof node === 'string') {
                if (/catch-?up|rattrapage/iu.test(node)) {
                    others.push(`${key}: ${node}`);
                }
            } else if (node && typeof node === 'object') {
                for (const [part, value] of Object.entries(node)) {
                    visit(value, key ? `${key}.${part}` : part);
                }
            }
        };
        visit(french, '');
        expect(others).toEqual([]);
        expect(textOf(french, 'CHANNELS.CATCHUP_AVAILABLE')).toBe(
            'Replay disponible'
        );
    });
});
