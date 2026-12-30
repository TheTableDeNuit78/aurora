import type { Page, Request, Route } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A Firebase of the browser's own for the app of the phone (the mobile app,
 * 4.2): the sign-in, then the backup kept in
 * `fixtures/phone-firebase-backup.json`, which the PC's real code sealed with
 * this password (`sendBackupMarks`, electron-backend). An Xtream account with
 * a favourite film and a hidden category of films (4.5), an M3U list of two
 * channels with one favourite, a TMDB key.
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

/** Serves it to `page`; the answer lists what the page tried to write there. */
export async function servePhoneFirebase(page: Page): Promise<string[]> {
    const backup = JSON.parse(
        readFileSync(
            join(__dirname, 'fixtures/phone-firebase-backup.json'),
            'utf8'
        )
    ) as Record<string, unknown>;
    const writes: string[] = [];
    const reply = async (
        route: Route,
        answer: (request: Request) => { status: number; json: unknown }
    ): Promise<void> => {
        const request = route.request();
        const headers = {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': 'content-type',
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
    await page.route(`${PHONE_BACKUP.databaseUrl}/**`, (route) =>
        reply(route, (request) => {
            const { pathname, searchParams } = new URL(request.url());
            if (request.method() !== 'GET') {
                writes.push(`${request.method()} ${pathname}`);
                return { status: 401, json: { error: 'Permission denied' } };
            }
            const branch = new RegExp(`^/users/${UID}/([^/]+)[.]json$`).exec(
                pathname
            )?.[1];
            if (branch === undefined || searchParams.get('auth') !== ID_TOKEN)
                return { status: 401, json: { error: 'Permission denied' } };
            return { status: 200, json: backup[branch] ?? null };
        })
    );
    return writes;
}
