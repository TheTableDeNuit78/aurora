import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

jest.mock('electron', () => ({
    net: { fetch: jest.fn() },
    session: {
        defaultSession: { webRequest: { onBeforeRequest: jest.fn() } },
    },
}));
jest.mock('./database-worker-of-its-own', () => ({
    askAWorkerOfItsOwn: jest.fn(),
}));
jest.mock('./store.service', () => ({
    MOVED_PICTURE_SITES: 'MOVED_PICTURE_SITES',
    store: { get: jest.fn(), set: jest.fn() },
}));

import { net, session } from 'electron';
import { signalCatalogChanged } from './catalog-imported-signal';
import { askAWorkerOfItsOwn } from './database-worker-of-its-own';
import {
    keptMovedSites,
    pictureAddress,
    redirectMovedPictures,
} from './moved-pictures';
import {
    startMovedPictures,
    stopMovedPictures,
} from './moved-pictures.instance';
import { store } from './store.service';

const fetchPicture = net.fetch as jest.Mock;
const accounts = askAWorkerOfItsOwn as jest.Mock;
const kept = store.get as unknown as jest.Mock;
const keep = store.set as unknown as jest.Mock;
const onBeforeRequest = session.defaultSession.webRequest
    .onBeforeRequest as unknown as jest.Mock;

const OLD = 'http://old.invalid';
const NEW = 'http://new.invalid:8080';
const POSTERS = 'https://posters.invalid';
const paths = ['/logos/1.png', '/logos/25.png', '/logos/50.png'];
const site = (name: string, logos: number, own = paths) => ({
    site: name,
    pictures: 900,
    logos,
    paths: own,
});
const ACCOUNT = [site(OLD, 700), site(NEW, 900)];

type Site = (path: string) => 'picture' | 'page' | 'none';
const holds =
    (...held: string[]): Site =>
    (path) =>
        held.includes(path) ? 'picture' : 'none';

/** The network: a site that is not in it does not answer. */
function network(sites: Record<string, Site>): void {
    fetchPicture.mockImplementation(async (address: string) => {
        const { origin, pathname } = new URL(address);
        if (!sites[origin]) throw new Error('net::ERR_CONNECTION_REFUSED');
        const answer = sites[origin](pathname);
        return {
            ok: answer !== 'none',
            headers: new Headers({
                'content-type':
                    answer === 'picture' ? 'image/png' : 'text/html',
            }),
            body: null,
        };
    });
}

const asked = () => fetchPicture.mock.calls.map(([address]) => address);

/** What the page gets for this address, from the last listener set. */
async function redirected(url: string): Promise<string | undefined> {
    const [, listener] = onBeforeRequest.mock.calls.at(-1) ?? [];
    const answer = await new Promise<{ redirectURL?: string }>((resolve) =>
        listener({ url, resourceType: 'image' }, resolve)
    );
    return answer.redirectURL;
}

describe('the logos and posters whose site moved (idea 55)', () => {
    const savedEnv = { ...process.env };

    beforeEach(() => {
        jest.useFakeTimers();
        jest.resetAllMocks();
        delete process.env['IPTVNATOR_E2E_DATA_DIR'];
        delete process.env['AURORA_MOVED_PICTURES_START_MS'];
        accounts.mockResolvedValue([ACCOUNT]);
        network({ [NEW]: holds(...paths) });
    });

    afterEach(() => {
        stopMovedPictures();
        jest.useRealTimers();
        process.env = { ...savedEnv };
    });

    const search = async () => {
        startMovedPictures();
        await jest.advanceTimersByTimeAsync(10_000);
    };

    it('finds the new site ten seconds after the launch, sends the pictures there, and keeps it for the next launch', async () => {
        startMovedPictures();
        await jest.advanceTimersByTimeAsync(9_999);
        expect(accounts).not.toHaveBeenCalled();

        await jest.advanceTimersByTimeAsync(1);
        expect(accounts).toHaveBeenCalledWith('DB_PICTURE_SITES');
        expect(keep).toHaveBeenCalledWith('MOVED_PICTURE_SITES', {
            [OLD]: NEW,
        });
        // The pictures alone.
        expect(onBeforeRequest).toHaveBeenCalledTimes(1);
        expect(onBeforeRequest.mock.calls[0][0]).toEqual({
            urls: ['http://*/*', 'https://*/*'],
            types: ['image'],
        });
        // The same picture: its path and its question as they are.
        expect(await redirected(`${OLD}/logos/a%20b.png?v=2`)).toBe(
            `${NEW}/logos/a%20b.png?v=2`
        );
        expect(await redirected('http://other.invalid/a.png')).toBeUndefined();
    });

    it.each<[string, Record<string, Site>, ReturnType<typeof site>[]?]>([
        [
            'the old site still answers, without its pictures',
            { [OLD]: holds(), [NEW]: holds(...paths) },
        ],
        ['the other site says yes to everything', { [NEW]: () => 'picture' }],
        [
            'the other site holds one picture of three',
            { [NEW]: holds(paths[0]) },
        ],
        // Only under these paths: a page for everything is the case above.
        [
            'the other site answers with a page',
            { [NEW]: (path) => (paths.includes(path) ? 'page' : 'none') },
        ],
        [
            'the other site holds posters and no logo',
            { [POSTERS]: holds(...paths) },
            [site(OLD, 700), site(POSTERS, 0)],
        ],
        // The default keeps jest from giving its own `done` as the list.
    ])('moves nothing when %s', async (_, sites, list = ACCOUNT) => {
        network(sites);
        accounts.mockResolvedValue([list]);
        await search();
        expect(fetchPicture).toHaveBeenCalled();
        expect(keep).not.toHaveBeenCalled();
        expect(onBeforeRequest).not.toHaveBeenCalled();
    });

    describe('what an earlier search found', () => {
        beforeEach(() => kept.mockReturnValue({ [OLD]: NEW }));

        it('stays, the new site not asked for the old pictures again', async () => {
            const own = ['/new/1.png', '/new/2.png', '/new/3.png'];
            accounts.mockResolvedValue([[site(OLD, 700), site(NEW, 900, own)]]);
            network({ [NEW]: holds(...own) });
            await search();
            expect(asked()).toContain(NEW + own[0]);
            expect(asked()).not.toContain(NEW + paths[0]);
            expect(keep).not.toHaveBeenCalled();
        });

        it.each<[string, Record<string, Site>]>([
            ['nothing answers', {}],
            [
                'the new site alone is silent',
                { [POSTERS]: holds('/poster.jpg') },
            ],
        ])('stays when %s: that proves nothing', async (_, sites) => {
            accounts.mockResolvedValue([
                [
                    site(OLD, 700),
                    site(NEW, 900),
                    site(POSTERS, 60, ['/poster.jpg']),
                ],
            ]);
            network(sites);
            await search();
            expect(fetchPicture).toHaveBeenCalled();
            expect(keep).not.toHaveBeenCalled();
        });

        it('goes when the old site answers again', async () => {
            redirectMovedPictures(keptMovedSites());
            network({ [OLD]: holds(...paths), [NEW]: holds(...paths) });
            await search();
            expect(keep).toHaveBeenCalledWith('MOVED_PICTURE_SITES', {});
            expect(onBeforeRequest).toHaveBeenCalledWith(null);
            expect(pictureAddress(`${OLD}/a.png`)).toBe(`${OLD}/a.png`);
        });

        it('redirects from the first picture of a launch, whole sites only', async () => {
            kept.mockReturnValue({
                [OLD]: NEW,
                'http://*': NEW,
                'http://path.invalid/a': NEW,
                'http://nowhere.invalid': 7,
            });
            expect(keptMovedSites()).toEqual({ [OLD]: NEW });
            redirectMovedPictures(keptMovedSites());
            expect(await redirected(`${OLD}/a.png`)).toBe(`${NEW}/a.png`);
            expect(fetchPicture).not.toHaveBeenCalled();
            // The TV is given the address as the list writes it.
            expect(pictureAddress('HTTP://Old.invalid:80/a%20b.png?v=2')).toBe(
                `${NEW}/a%20b.png?v=2`
            );
            for (const same of [`${POSTERS}/a.jpg`, 'not an address']) {
                expect(pictureAddress(same)).toBe(same);
            }
        });
    });

    it('searches once more when an import is over; not in the e2e runs, nor once stopped', async () => {
        await search();
        expect(accounts).toHaveBeenCalledTimes(1);
        signalCatalogChanged();
        await jest.advanceTimersByTimeAsync(20_000);
        signalCatalogChanged();
        await jest.advanceTimersByTimeAsync(29_999);
        expect(accounts).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1);
        expect(accounts).toHaveBeenCalledTimes(2);

        signalCatalogChanged();
        stopMovedPictures();
        signalCatalogChanged();
        await jest.advanceTimersByTimeAsync(60_000);
        process.env['IPTVNATOR_E2E_DATA_DIR'] = 'C:/e2e';
        startMovedPictures();
        await jest.advanceTimersByTimeAsync(60_000);
        expect(accounts).toHaveBeenCalledTimes(2);
    });
});

/** On SQLite, as the worker reads it. */
it('lists the sites of each account with fifty pictures or more, read page by page', () => {
    const url = (path: string) =>
        JSON.stringify(pathToFileURL(resolve(process.cwd(), path)).href);
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${url('libs/shared/database/src/lib/connection.ts')});
        const { pictureSitesOfAccounts } = await import(${url('apps/electron-backend/src/app/database/operations/picture-sites.operations.ts')});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        const db = drizzle(sqlite, { schema });
        const account = (id) => ({ id, name: id, type: 'xtream', serverUrl: 'http://provider.invalid', username: 'u', password: 'p' });
        db.insert(schema.playlists).values([account('a'), account('b')]).run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'a', xtreamId: 1, name: 'L', type: 'live' },
            { id: 2, playlistId: 'a', xtreamId: 2, name: 'F', type: 'movies' },
            { id: 3, playlistId: 'b', xtreamId: 1, name: 'L', type: 'live' },
        ]).run();
        let id = 0;
        const add = (count, categoryId, type, picture) => {
            for (let n = 1; n <= count; n += 1) {
                id += 1;
                db.insert(schema.content).values({ id, categoryId, xtreamId: id, title: 'T' + id, type, posterUrl: picture(n) }).run();
            }
        };
        add(50, 1, 'live', (n) => ' http://Logos.invalid:80/l/' + n + '.png');
        add(10, 2, 'movie', (n) => 'http://Logos.invalid:80/f/' + n + '.png');
        add(49, 2, 'movie', (n) => 'https://few.invalid/' + n + '.jpg');
        add(5, 1, 'live', () => '');
        add(5, 1, 'live', () => null);
        add(5, 1, 'live', () => 'not an address');
        add(60, 3, 'live', (n) => 'https://b.invalid:8443/' + n + '.png');
        console.log(JSON.stringify([await pictureSitesOfAccounts(db, 7), await pictureSitesOfAccounts(db)]));
        sqlite.close();
    `;
    const [inPages, atOnce] = JSON.parse(
        execFileSync(
            // The program's own path, not the stand-in above.
            jest.requireActual<string>('electron'),
            ['--import', 'tsx', '--eval', script],
            {
                cwd: process.cwd(),
                encoding: 'utf8',
                env: {
                    ...process.env,
                    ELECTRON_RUN_AS_NODE: '1',
                    TSX_TSCONFIG_PATH: resolve(
                        process.cwd(),
                        'tsconfig.base.json'
                    ),
                },
            }
        )
    );
    expect(inPages).toEqual([
        [
            {
                // As the browser writes it.
                site: 'http://logos.invalid',
                pictures: 60,
                logos: 50,
                paths: ['/l/1.png', '/l/25.png', '/l/50.png'],
            },
        ],
        [
            {
                site: 'https://b.invalid:8443',
                pictures: 60,
                logos: 60,
                paths: ['/1.png', '/25.png', '/50.png'],
            },
        ],
    ]);
    expect(atOnce).toEqual(inPages);
});
