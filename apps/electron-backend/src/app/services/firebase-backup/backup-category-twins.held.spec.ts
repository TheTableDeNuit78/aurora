import { categoryHeldByTwin } from './backup-category-twins';
import { sameBackupValue, type BackupRemotePlace } from './backup-verify';

/**
 * 3R-CATEGORIES-FR-CACHEES (C406 B): a category the read-back gave an
 * account from its twin is already in Firebase — the check at each start
 * must not send it again as this PC's own choice
 * (`backup-two-pcs-category-show-again.sqlite.spec.ts`, essay 7).
 */
const PROVIDER = { serverUrl: 'http://Provider.test:8080/', username: 'hugo' };
const OTHER = { serverUrl: 'http://other.test', username: 'hugo' };
const HIDDEN = { type: 'movies', xtream_id: 101, hidden: 1 };
const SHOWN = { type: 'movies', xtream_id: 101, hidden: 0 };
/** The twin's own place is missing: what the check asks about. */
const OWN_PATH = 'categories/%hown/movies/%3101';

const account = (v: unknown): BackupRemotePlace => ({ deleted: false, v });
const place = (v: unknown): BackupRemotePlace => ({ deleted: false, v });

function heldWith(
    entries: [string, BackupRemotePlace][],
    local: Record<string, unknown> = HIDDEN,
    path = OWN_PATH
): boolean {
    const held = categoryHeldByTwin(new Map(entries));
    return held(path, (value) => sameBackupValue('category', local, value));
}

describe('categoryHeldByTwin (3R-CATEGORIES-FR-CACHEES, C406 B)', () => {
    it('a twin of the same provider holds the same value: held, nothing to send again', () => {
        expect(
            heldWith([
                ['accounts/%hown', account(PROVIDER)],
                [
                    'accounts/%hsource',
                    account({ ...PROVIDER, serverUrl: 'provider.test:8080' }),
                ],
                ['categories/%hsource/movies/%3101', place(HIDDEN)],
            ])
        ).toBe(true);
    });

    it('the twin holds another value (this PC chose otherwise): not held', () => {
        expect(
            heldWith([
                ['accounts/%hown', account(PROVIDER)],
                ['accounts/%hsource', account(PROVIDER)],
                ['categories/%hsource/movies/%3101', place(SHOWN)],
            ])
        ).toBe(false);
    });

    it('another type or id under the twin: not held', () => {
        expect(
            heldWith([
                ['accounts/%hown', account(PROVIDER)],
                ['accounts/%hsource', account(PROVIDER)],
                ['categories/%hsource/series/%3101', place(HIDDEN)],
                ['categories/%hsource/movies/%3102', place(HIDDEN)],
            ])
        ).toBe(false);
    });

    it('the twin’s account deleted (its trace) or its category place deleted: not held', () => {
        expect(
            heldWith([
                ['accounts/%hown', account(PROVIDER)],
                ['accounts/%hsource', { deleted: true }],
                ['categories/%hsource/movies/%3101', place(HIDDEN)],
            ])
        ).toBe(false);
        // Whatever the comparison says: a deleted place holds no choice.
        const held = categoryHeldByTwin(
            new Map<string, BackupRemotePlace>([
                ['accounts/%hown', account(PROVIDER)],
                ['accounts/%hsource', account(PROVIDER)],
                ['categories/%hsource/movies/%3101', { deleted: true }],
            ])
        );
        expect(held(OWN_PATH, () => true)).toBe(false);
    });

    it('an account of another provider, or none read for this one: not held', () => {
        expect(
            heldWith([
                ['accounts/%hown', account(PROVIDER)],
                ['accounts/%hsource', account(OTHER)],
                ['categories/%hsource/movies/%3101', place(HIDDEN)],
            ])
        ).toBe(false);
        expect(
            heldWith([
                ['accounts/%hsource', account(PROVIDER)],
                ['categories/%hsource/movies/%3101', place(HIDDEN)],
            ])
        ).toBe(false);
    });

    it('its own place is never its twin, and a path that is not a category is never held', () => {
        expect(
            heldWith([
                ['accounts/%hown', account(PROVIDER)],
                ['categories/%hown/movies/%3101', place(HIDDEN)],
            ])
        ).toBe(false);
        expect(
            heldWith(
                [
                    ['accounts/%hown', account(PROVIDER)],
                    ['accounts/%hsource', account(PROVIDER)],
                    ['favorites/%hsource/movies/%3101', place(HIDDEN)],
                ],
                HIDDEN,
                'favorites/%hown/movies/%3101'
            )
        ).toBe(false);
    });
});

/**
 * 3R-CATEGORIES-FR-CACHEES-B-STRYKER (Hugo's method, 8 Dec 2026 at 08:18):
 * each guard tried on its own — every other condition of a twin met (its
 * category place holds the same value), only that guard says no.
 */
describe('categoryHeldByTwin: each guard on its own', () => {
    const TWIN_PLACE: [string, BackupRemotePlace] = [
        'categories/%hsource/movies/%3101',
        place(HIDDEN),
    ];

    it('a twin alive, wherever it comes among three accounts: held', () => {
        expect(
            heldWith([
                ['accounts/%hsource', account(PROVIDER)],
                ['accounts/%hthird', account(PROVIDER)],
                ['accounts/%hown', account(PROVIDER)],
                TWIN_PLACE,
            ])
        ).toBe(true);
        expect(
            heldWith([
                ['accounts/%hown', account(PROVIDER)],
                ['accounts/%hthird', account(PROVIDER)],
                ['accounts/%hsource', account(PROVIDER)],
                TWIN_PLACE,
            ])
        ).toBe(true);
    });

    it('a place that is not `accounts/<id>` is no account, whatever it holds', () => {
        expect(
            heldWith([
                ['accounts/%hown', account(PROVIDER)],
                ['accounts/%hsource/profile', place(PROVIDER)],
                TWIN_PLACE,
            ])
        ).toBe(false);
        expect(
            heldWith([
                ['accounts/%hown', account(PROVIDER)],
                ['favorites/%hsource', place(PROVIDER)],
                TWIN_PLACE,
            ])
        ).toBe(false);
    });

    it('two accounts without a provider are never twins', () => {
        const noServer = { serverUrl: '', username: 'hugo' };
        expect(
            heldWith([
                ['accounts/%hown', account(noServer)],
                ['accounts/%hsource', account(noServer)],
                TWIN_PLACE,
            ])
        ).toBe(false);
    });

    it('a path that is not `categories/<account>/<type>/<id>`: never held', () => {
        const entries: [string, BackupRemotePlace][] = [
            ['accounts/%hown', account(PROVIDER)],
            ['accounts/%hsource', account(PROVIDER)],
            TWIN_PLACE,
        ];
        expect(heldWith(entries)).toBe(true);
        expect(heldWith(entries, HIDDEN, 'favorites/%hown/movies/%3101')).toBe(
            false
        );
        expect(
            heldWith(entries, HIDDEN, 'categories/%hown/movies/%3101/x')
        ).toBe(false);
    });

    it('an account not read is no one’s twin, even when all the others hold it', () => {
        expect(
            heldWith([
                ['accounts/%hsource', account(PROVIDER)],
                ['accounts/%hthird', account(PROVIDER)],
                TWIN_PLACE,
                ['categories/%hthird/movies/%3101', place(HIDDEN)],
            ])
        ).toBe(false);
    });
});
