import type { RemoteBackupItem } from '@iptvnator/shared/database';
import {
    providerOfAccount,
    shareCategoryPlaces,
} from './backup-category-twins';

/**
 * 3R-FIREBASE-CATEGORIE-CACHEE-PAS-RECUE: a category hidden under one
 * account reaches every account of its provider, the newest place winning.
 */
const SEP = String.fromCharCode(0x1f);
const key = (...parts: (string | number)[]): string => parts.join(SEP);
const hidden = (
    account: string,
    at: number,
    value: 0 | 1 = 1
): RemoteBackupItem => ({
    kind: 'category',
    key: key(account, 'movies', 21),
    at,
    value: { type: 'movies', xtream_id: 21, hidden: value },
});
/** Each item's account, its time and its value, sorted by account. */
const byAccount = (items: readonly RemoteBackupItem[]) =>
    items
        .map((item) => ({
            account: item.key.split(SEP)[0],
            at: item.at,
            hidden: item.deleted === true ? 'deleted' : item.value?.['hidden'],
        }))
        .sort((x, y) => x.account.localeCompare(y.account));

const PROVIDER = providerOfAccount({
    serverUrl: 'http://provider.test:8080',
    username: 'hugo-user',
}) as string;

describe('shareCategoryPlaces (3R-FIREBASE-CATEGORIE-CACHEE-PAS-RECUE)', () => {
    it('reads a provider as the heard titles do: no scheme, no last slash, any case', () => {
        expect(PROVIDER).toBe(`provider.test:8080${SEP}hugo-user`);
        expect(
            providerOfAccount({
                serverUrl: ' HTTPS://Provider.TEST:8080// ',
                username: ' hugo-user ',
            })
        ).toBe(PROVIDER);
        expect(providerOfAccount({ serverUrl: '', username: 'x' })).toBeNull();
        expect(providerOfAccount({ serverUrl: 'http://a' })).toBeNull();
        expect(providerOfAccount(null)).toBeNull();
    });

    it('an account alone on its provider keeps its places as they are', () => {
        const items = [hidden('a', 10)];
        const providers = new Map([['a', PROVIDER]]);
        expect(shareCategoryPlaces(items, providers)).toEqual(items);
    });

    it('the place under A reaches B, same provider, another id', () => {
        const providers = new Map([
            ['a', PROVIDER],
            ['b', PROVIDER],
        ]);
        expect(
            byAccount(shareCategoryPlaces([hidden('a', 10)], providers))
        ).toEqual([
            { account: 'a', at: 10, hidden: 1 },
            { account: 'b', at: 10, hidden: 1 },
        ]);
    });

    it('the newest place of the provider wins; one as new is kept', () => {
        const providers = new Map([
            ['a', PROVIDER],
            ['b', PROVIDER],
            ['c', PROVIDER],
        ]);
        const shared = shareCategoryPlaces(
            [hidden('a', 30, 0), hidden('b', 20, 1), hidden('c', 30, 0)],
            providers
        );
        expect(byAccount(shared)).toEqual([
            { account: 'a', at: 30, hidden: 0 },
            { account: 'b', at: 30, hidden: 0 },
            { account: 'c', at: 30, hidden: 0 },
        ]);
        // C's own place, as new as A's: its own item.
        expect(shared.filter((item) => item.key.startsWith('c'))).toEqual([
            hidden('c', 30, 0),
        ]);
    });

    it('a deleted place is given as deleted', () => {
        const providers = new Map([
            ['a', PROVIDER],
            ['b', PROVIDER],
        ]);
        const gone: RemoteBackupItem = {
            kind: 'category',
            key: key('a', 'movies', 21),
            at: 40,
            deleted: true,
        };
        expect(
            byAccount(shareCategoryPlaces([gone, hidden('b', 20)], providers))
        ).toEqual([
            { account: 'a', at: 40, hidden: 'deleted' },
            { account: 'b', at: 40, hidden: 'deleted' },
        ]);
    });

    it('never another kind, another user name, nor an account without a provider', () => {
        const other = providerOfAccount({
            serverUrl: 'http://provider.test:8080',
            username: 'someone-else',
        }) as string;
        const providers = new Map([
            ['a', PROVIDER],
            ['b', other],
        ]);
        const favorite: RemoteBackupItem = {
            kind: 'favorite',
            key: key('a', 'movie', 2101),
            at: 10,
            value: { type: 'movie', xtream_id: 2101 },
        };
        const items = [favorite, hidden('a', 10), hidden('local', 5)];
        expect(shareCategoryPlaces(items, providers)).toEqual(items);
    });
});
