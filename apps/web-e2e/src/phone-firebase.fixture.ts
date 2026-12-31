import { expect, type Page, type Request, type Route } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A Firebase of the browser's own for the app of the phone (the mobile app,
 * 4.2): the sign-in, then the backup kept in
 * `fixtures/phone-firebase-backup.json`, which the PC's real code sealed with
 * this password (`sendBackupMarks`, electron-backend). An Xtream account with
 * a favourite film and a hidden category of films (4.5), an M3U list of two
 * channels with one favourite, a TMDB key.
 *
 * What he does on the phone leaves for it (5.1): his writes are kept. Its
 * streams open and stay silent, the app then reads each branch by itself,
 * until one of his PCs `says` something.
 */
export const PHONE_BACKUP = {
    apiKey: 'fake-web-api-key',
    databaseUrl: 'https://fake-default-rtdb.europe-west1.firebasedatabase.app',
    email: 'hugo@example.test',
    password: 'Tres-Secret-42',
    account: 'Compte de la sauvegarde',
    tmdbKey: 'cle-tmdb-de-la-sauvegarde',
    /** « Comedy », one of the mock provider's six (201 to 206). */
    hiddenMovieCategory: '202',
} as const;

const UID = 'phone-uid';
const ID_TOKEN = 'phone-id-token';

export interface ServedPhoneFirebase {
    /** Each place the page wrote, under its user's. */
    readonly writes: string[];
    /** Each branch read whole, in order, with its weight. */
    readonly reads: { readonly branch: string; readonly bytes: number }[];
    /** What no PC has sent yet: empty, until it is taken out of here. */
    readonly notYet: Set<string>;
    /**
     * One of his PCs writes a place of his Xtream account (`vod/%3101`): the
     * open stream of its branch says it, then closes, and the app opens it anew.
     */
    readonly says: (
        branch: string,
        inside: string,
        place: object
    ) => Promise<void>;
}

type Tree = Record<string, unknown>;

const isTree = (value: unknown): value is Tree =>
    typeof value === 'object' && value !== null;

/** As Firebase's PATCH: each path to its place, `null` takes it off. */
function write(backup: Tree, changes: Tree): void {
    for (const [path, value] of Object.entries(changes)) {
        const keys = path.split('/');
        const last = keys.pop() as string;
        let place = backup;
        for (const key of keys) {
            const inside = place[key];
            place = isTree(inside) ? inside : ((place[key] = {}) as Tree);
        }
        if (value === null) delete place[last];
        // Firebase's own time (`BackupClock`).
        else
            place[last] =
                isTree(value) && value['.sv'] === 'timestamp'
                    ? Date.now()
                    : value;
    }
}

/** Serves it to `page`, all but the branches `notYet`. */
export async function servePhoneFirebase(
    page: Page,
    ...notYet: string[]
): Promise<ServedPhoneFirebase> {
    const backup = JSON.parse(
        readFileSync(
            join(__dirname, 'fixtures/phone-firebase-backup.json'),
            'utf8'
        )
    ) as Tree;
    const [account] = Object.keys(backup['favorites'] as Tree);
    /** Of the page as it is: opened a few seconds after its start. */
    const streams = new Map<string, Route>();
    page.on('domcontentloaded', () => streams.clear());
    const served: ServedPhoneFirebase = {
        writes: [],
        reads: [],
        notYet: new Set(notYet),
        says: async (branch, inside, place) => {
            write(backup, { [`${branch}/${account}/${inside}`]: place });
            await expect
                .poll(() => streams.has(branch), {
                    intervals: [50],
                    timeout: 30_000,
                })
                .toBe(true);
            const stream = streams.get(branch);
            streams.delete(branch);
            const data = JSON.stringify({ path: '/', data: backup[branch] });
            await stream?.fulfill({
                status: 200,
                headers: {
                    'Access-Control-Allow-Origin': '*',
                    'Content-Type': 'text/event-stream',
                },
                body: `event: put\ndata: ${data}\n\n`,
            });
        },
    };
    const reply = async (
        route: Route,
        answer: (request: Request) => { status: number; json: unknown }
    ): Promise<void> => {
        const request = route.request();
        const headers = {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': 'content-type',
            'Access-Control-Allow-Methods': 'GET, PATCH, POST',
        };
        if (request.method() === 'OPTIONS')
            await route.fulfill({ status: 204, headers });
        else await route.fulfill({ ...answer(request), headers });
    };

    await page.route('https://identitytoolkit.googleapis.com/**', (route) =>
        reply(route, (request) => {
            const { email, password } = request.postDataJSON() as Record<
                string,
                string
            >;
            const known =
                request.url().includes('accounts:signInWithPassword') &&
                request.url().endsWith(`key=${PHONE_BACKUP.apiKey}`) &&
                email === PHONE_BACKUP.email &&
                password === PHONE_BACKUP.password;
            return known
                ? {
                      status: 200,
                      json: {
                          localId: UID,
                          email,
                          idToken: ID_TOKEN,
                          refreshToken: 'phone-refresh-token',
                          expiresIn: '3600',
                      },
                  }
                : {
                      status: 400,
                      json: { error: { message: 'INVALID_LOGIN_CREDENTIALS' } },
                  };
        })
    );
    await page.route(`${PHONE_BACKUP.databaseUrl}/**`, (route) => {
        const { accept } = route.request().headers();
        // Open, and silent, until a PC says something or the page closes it.
        if (accept === 'text/event-stream') {
            const { pathname } = new URL(route.request().url());
            const branch = pathname.replace(/^.*[/]|[.]json$/g, '');
            streams.set(branch, route);
            return;
        }
        return reply(route, (request) => {
            const { pathname, searchParams } = new URL(request.url());
            const [, users, uid, ...keys] = pathname
                .replace(/[.]json$/, '')
                .split('/')
                .map(decodeURIComponent);
            const his = users === 'users' && uid === UID;
            const method = request.method();
            const known = method === (keys.length === 0 ? 'PATCH' : 'GET');
            if (!his || !known || searchParams.get('auth') !== ID_TOKEN)
                return { status: 401, json: { error: 'Permission denied' } };
            if (method === 'PATCH') {
                const changes = request.postDataJSON() as Tree;
                served.writes.push(...Object.keys(changes));
                write(backup, changes);
                return { status: 200, json: null };
            }
            const [branch, ...inside] = keys;
            let json: unknown = served.notYet.has(branch)
                ? null
                : backup[branch];
            for (const key of inside)
                json = isTree(json) ? json[key] : undefined;
            json ??= null;
            const bytes = Buffer.byteLength(JSON.stringify(json));
            if (inside.length === 0) served.reads.push({ branch, bytes });
            return { status: 200, json };
        });
    });
    return served;
}
