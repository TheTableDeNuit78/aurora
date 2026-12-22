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

let PROVIDER: string;
beforeEach(() => {
    PROVIDER = providerOfAccount({
        serverUrl: 'http://provider.test:8080',
        username: 'hugo-user',
    }) as string;
});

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

/**
 * 3R-CATEGORIES-FR-CACHEES-B-STRYKER (Hugo's method, 8 Dec 2026 at 08:18):
 * each guard of `providerOfAccount` tried on its own.
 */
describe('providerOfAccount: each guard on its own', () => {
    it('no provider without an object, a server that is text, a host and a user name', () => {
        expect(providerOfAccount(undefined)).toBeNull();
        expect(providerOfAccount('http://a')).toBeNull();
        expect(providerOfAccount({ serverUrl: 42, username: 'u' })).toBeNull();
        expect(
            providerOfAccount({ serverUrl: 'http://', username: 'u' })
        ).toBeNull();
        expect(
            providerOfAccount({ serverUrl: 'http://a', username: ' \t ' })
        ).toBeNull();
    });

    it('only the last slashes go: the path of a server stays', () => {
        expect(
            providerOfAccount({ serverUrl: 'http://Host/sub//', username: 'u' })
        ).toBe(`host/sub${SEP}u`);
    });
});

/** A category place under `account`: its type, its provider id, its time and its value. */
const category = (
    account: string,
    type: string,
    id: number,
    at: number,
    value: 0 | 1
): RemoteBackupItem => ({
    kind: 'category',
    key: key(account, type, id),
    at,
    value: { type, xtream_id: id, hidden: value },
});
/** Each item's place (`<account>/<type>/<id>`), its time and its value, sorted by place. */
const byPlace = (items: readonly RemoteBackupItem[]) =>
    items
        .map((item) => ({
            place: item.key.split(SEP).join('/'),
            at: item.at,
            hidden: item.value?.['hidden'],
        }))
        .sort((x, y) => x.place.localeCompare(y.place));

/**
 * 3R-CATEGORIES-FR-CACHEES-B-STRYKER: the order the places are read in,
 * two places as new, two categories of one provider, a key that is not a
 * category's.
 */
describe('shareCategoryPlaces: the order, the ties, the groups', () => {
    let providers: Map<string, string>;
    beforeEach(() => {
        providers = new Map([
            ['a', PROVIDER],
            ['b', PROVIDER],
        ]);
    });

    it('the newest place wins even when it is read second', () => {
        expect(
            byAccount(
                shareCategoryPlaces(
                    [hidden('b', 20, 1), hidden('a', 30, 0)],
                    providers
                )
            )
        ).toEqual([
            { account: 'a', at: 30, hidden: 0 },
            { account: 'b', at: 30, hidden: 0 },
        ]);
    });

    it('two places as new with other values: each keeps its own, a third gets the one read first', () => {
        const three = new Map<string, string>([...providers, ['c', PROVIDER]]);
        const shared = shareCategoryPlaces(
            [hidden('a', 30, 0), hidden('c', 30, 1), hidden('b', 20, 1)],
            three
        );
        expect(byAccount(shared)).toEqual([
            { account: 'a', at: 30, hidden: 0 },
            { account: 'b', at: 30, hidden: 0 },
            { account: 'c', at: 30, hidden: 1 },
        ]);
        expect(shared.filter((item) => item.key.startsWith('c'))).toEqual([
            hidden('c', 30, 1),
        ]);
    });

    it('two categories of one provider never mix: each its own value, given to both accounts', () => {
        expect(
            byPlace(
                shareCategoryPlaces(
                    [
                        category('a', 'movies', 21, 10, 1),
                        category('b', 'movies', 22, 20, 0),
                    ],
                    providers
                )
            )
        ).toEqual([
            { place: 'a/movies/21', at: 10, hidden: 1 },
            { place: 'a/movies/22', at: 20, hidden: 0 },
            { place: 'b/movies/21', at: 10, hidden: 1 },
            { place: 'b/movies/22', at: 20, hidden: 0 },
        ]);
    });

    it('the same id under another type, or under another provider, never mixes either', () => {
        const other = providerOfAccount({
            serverUrl: 'http://other.test',
            username: 'hugo-user',
        }) as string;
        const four = new Map<string, string>([
            ...providers,
            ['c', other],
            ['d', other],
        ]);
        expect(
            byPlace(
                shareCategoryPlaces(
                    [
                        category('a', 'movies', 21, 10, 1),
                        category('b', 'series', 21, 20, 0),
                        category('c', 'movies', 21, 30, 0),
                    ],
                    four
                )
            )
        ).toEqual([
            { place: 'a/movies/21', at: 10, hidden: 1 },
            { place: 'a/series/21', at: 20, hidden: 0 },
            { place: 'b/movies/21', at: 10, hidden: 1 },
            { place: 'b/series/21', at: 20, hidden: 0 },
            { place: 'c/movies/21', at: 30, hidden: 0 },
            { place: 'd/movies/21', at: 30, hidden: 0 },
        ]);
    });

    it('a favorite, or a key without its 3 parts, is left as it is, even with a twin', () => {
        const favorite: RemoteBackupItem = {
            kind: 'favorite',
            key: key('a', 'movies', 21),
            at: 10,
            value: { type: 'movies', xtream_id: 21 },
        };
        const short: RemoteBackupItem = {
            ...hidden('a', 10),
            key: key('a', 'movies'),
        };
        const long: RemoteBackupItem = {
            ...hidden('a', 10),
            key: key('a', 'movies', 21, 'x'),
        };
        const items = [favorite, short, long];
        expect(shareCategoryPlaces(items, providers)).toEqual(items);
    });
});
