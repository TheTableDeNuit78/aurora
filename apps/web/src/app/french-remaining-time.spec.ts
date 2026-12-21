import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/*
 * The time left on something started, as the old Aurora wrote it: in lower
 * case, even at the start of a line — « il reste 54 min » under a card of the
 * Home page (`notes/ecrans-ancien/accueil.md`, `.cardReste`), « il reste 1 h 12 »
 * in the History. Seen in the exe on 21 Nov 2026 at 18:30: « Il reste 1 h 16 min »
 * under « Reprendre ». The same texts serve the movie and series sheets and the
 * episode rows.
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

describe('French time left', () => {
    const fr = JSON.parse(readFileSync(join(directory, 'fr.json'), 'utf8'));
    const dashboard = fr.WORKSPACE.DASHBOARD;

    it('says « il reste … » in lower case, as the old Aurora did', () => {
        expect({
            seconds: dashboard.REMAINING_SECONDS,
            minutes: dashboard.REMAINING_MINUTES,
            hours: dashboard.REMAINING_HOURS,
            hoursMinutes: dashboard.REMAINING_HOURS_MINUTES,
        }).toEqual({
            seconds: 'il reste {{seconds}} s',
            minutes: 'il reste {{minutes}} min',
            hours: 'il reste {{hours}} h',
            hoursMinutes: 'il reste {{hours}} h {{minutes}} min',
        });
    });
});
