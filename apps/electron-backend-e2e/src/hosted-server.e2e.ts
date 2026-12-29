import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    AURORA_PLAYING_PATH,
    AURORA_TV_REQUESTS_PATH,
    HOSTED_SERVER_PORT,
} from '@iptvnator/shared/interfaces';
import { AURORA_PHONE_FILM_PATH } from '@iptvnator/shared/interfaces/aurora-playing-film';
import { expect, test } from '@playwright/test';
import { HOSTED_SERVER_PORT_LOCK } from './e2e-locks';
import {
    closeElectronApp,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    workspaceRoot,
} from './electron-test-fixtures';

// The phone server's fixed port: never two such e2e at once (e2e-locks.ts).
test.describe.configure({ lock: HOSTED_SERVER_PORT_LOCK });

test.skip(
    process.env['IPTVNATOR_E2E_HOSTED_SERVER'] !== '1',
    'Run with the hosted-server Nx target'
);

test('starts locally, starts again with the app, and stops on request', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'iptvnator-hosted-e2e-'));
    const origin = `http://127.0.0.1:${HOSTED_SERVER_PORT}`;
    let desktop: Awaited<ReturnType<typeof launchElectronApp>> | undefined;
    try {
        desktop = await launchElectronApp(directory);
        let page = desktop.mainWindow;
        await openSettings(page);
        await openSettingsSection(page, 'server');
        await expect(
            page.getByTestId('hosted-server-share-lan').locator('input')
        ).not.toBeChecked();
        await page.getByTestId('hosted-server-start').click();
        await expect(page.getByTestId('hosted-server-status')).toHaveText(
            'Server running'
        );
        expect((await fetch(origin + '/workspace/dashboard')).status).toBe(200);
        expect((await fetch(origin + '/api/v1/sources')).status).toBe(401);
        const identity = await (
            await fetch(origin + '/api/v1/instance')
        ).json();
        expect(identity.auth).toBe('token');
        expect(identity.instanceId).toEqual(expect.any(String));

        // The PC hosts its server; it never becomes its client (C572 A).
        await expect(page.getByTestId('hosted-server-connect')).toHaveCount(0);
        await expect(page.getByTestId('source-server-url')).toHaveCount(0);
        await expect(page.getByTestId('source-server-connect')).toHaveCount(0);

        await closeElectronApp(desktop);
        desktop = undefined;
        await expect
            .poll(async () => {
                try {
                    await fetch(origin + '/api/health');
                    return true;
                } catch {
                    return false;
                }
            })
            .toBe(false);

        desktop = await launchElectronApp(directory);
        page = desktop.mainWindow;
        await openSettings(page);
        await openSettingsSection(page, 'server');
        await expect(page.getByTestId('hosted-server-status')).toHaveText(
            'Server running'
        );
        expect(
            (await (await fetch(origin + '/api/v1/instance')).json()).instanceId
        ).toBe(identity.instanceId);
        const databaseInstanceId = await desktop.electronApp.evaluate(
            (_electron, { dependency, file }) => {
                const Database = process
                    .getBuiltinModule('module')
                    .createRequire(dependency)(dependency);
                const db = new Database(file, {
                    readonly: true,
                    fileMustExist: true,
                });
                try {
                    return db
                        .prepare('SELECT value FROM app_state WHERE key = ?')
                        .get('server:instance-id')?.value;
                } finally {
                    db.close();
                }
            },
            {
                dependency: join(workspaceRoot, 'node_modules/better-sqlite3'),
                file: join(
                    directory,
                    'hosted-server',
                    'databases',
                    'iptvnator.db'
                ),
            }
        );
        expect(databaseInstanceId).toBe(identity.instanceId);
        await page.getByTestId('hosted-server-stop').click();
        await expect(page.getByTestId('hosted-server-status')).toHaveText(
            'Server stopped'
        );
        await expect(fetch(origin + '/api/health')).rejects.toThrow();
    } finally {
        if (desktop) await closeElectronApp(desktop);
        rmSync(directory, { recursive: true, force: true });
    }
});

test("tells the PC page what the phone reads, then forgets it (T3, step 5); gives the phone the PC's film, and the PC the phone's (idea 174)", async () => {
    const directory = mkdtempSync(join(tmpdir(), 'iptvnator-hosted-e2e-'));
    const origin = `http://127.0.0.1:${HOSTED_SERVER_PORT}`;
    let desktop: Awaited<ReturnType<typeof launchElectronApp>> | undefined;
    try {
        desktop = await launchElectronApp(directory);
        const page = desktop.mainWindow;
        await openSettings(page);
        await openSettingsSection(page, 'server');
        await page.getByTestId('hosted-server-start').click();
        await expect(page.getByTestId('hosted-server-status')).toHaveText(
            'Server running'
        );
        const code = await page.evaluate(() =>
            (
                window as unknown as {
                    electron: { hostedServerAccessCode(): Promise<string> };
                }
            ).electron.hostedServerAccessCode()
        );
        const { instanceId } = await (
            await fetch(origin + '/api/v1/instance')
        ).json();
        // The phone's page, as `aurora-playing-report.ts` sends it.
        const phone = (path: string, method = 'GET', body?: unknown) =>
            fetch(origin + '/api' + path, {
                method,
                headers: {
                    Authorization: `Bearer ${code}`,
                    'x-iptvnator-instance-id': instanceId,
                    'Content-Type': 'application/json',
                },
                body: body ? JSON.stringify(body) : undefined,
            });
        const tell = (urls: string[]) =>
            phone(AURORA_PLAYING_PATH, 'PUT', { device: 'phone-e2e', urls });
        const seen = () =>
            page.evaluate(
                () =>
                    (window as unknown as Record<string, unknown>)[
                        '__auroraElsewherePlaying'
                    ] ?? null
            );
        const stream = 'http://provider.test/live/u/p/1.ts';
        expect(await seen()).toBeNull();

        expect((await tell([stream])).status).toBe(200);
        await expect.poll(seen).toEqual([stream]);
        expect((await tell([])).status).toBe(200);
        await expect.poll(seen).toEqual([]);

        // « Sur ton PC » (idea 174): what the PC's page says it plays; the
        // phone's « Continuer ici » is asked of that page.
        const film = {
            playlistId: 'a',
            position: {
                contentXtreamId: 42,
                contentType: 'vod',
                positionSeconds: 641,
            },
            at: 1,
            url: '/workspace/xtream/a/vod/1/42',
            state: null,
        };
        await page.evaluate(async (taken) => {
            const pc = window as unknown as {
                __auroraTakePcFilm?: () => unknown;
                electron: { hostedServerPcFilm(film: unknown): Promise<void> };
            };
            pc.__auroraTakePcFilm = () => taken;
            await pc.electron.hostedServerPcFilm({ title: 'Le film' });
        }, film);
        await expect
            .poll(async () => (await phone(AURORA_PLAYING_PATH)).json())
            .toMatchObject({ pcFilm: { title: 'Le film' } });
        const request = { id: 'tel-e2e', kind: 'take-film' };
        expect(
            (await phone(AURORA_TV_REQUESTS_PATH, 'POST', request)).status
        ).toBe(202);
        await expect
            .poll(async () =>
                (await phone(AURORA_TV_REQUESTS_PATH + '/tel-e2e')).json()
            )
            .toEqual({ state: 'done', result: { kind: 'take-film', film } });

        // « Sur ton téléphone », the other way: the phone says its film with
        // what it reads, and listens; the PC's page takes it.
        const phoneFilm = () =>
            page.evaluate(
                () =>
                    (window as unknown as Record<string, unknown>)[
                        '__auroraPhoneFilm'
                    ] ?? null
            );
        const device = 'phone-e2e';
        await phone(AURORA_PLAYING_PATH, 'PUT', {
            device,
            urls: [stream],
            film: { title: 'Au téléphone' },
        });
        await expect.poll(phoneFilm).toEqual({ device, title: 'Au téléphone' });
        const listening = phone(`${AURORA_PHONE_FILM_PATH}?device=${device}`);
        const taking = page.evaluate(
            (name) =>
                (
                    window as unknown as {
                        electron: {
                            hostedServerTakePhoneFilm(
                                device: string
                            ): Promise<unknown>;
                        };
                    }
                ).electron.hostedServerTakePhoneFilm(name),
            device
        );
        expect(await (await listening).json()).toEqual({ take: true });
        // Its player closed, its stop said, then its film given.
        expect((await tell([])).status).toBe(200);
        const given = await phone(AURORA_PHONE_FILM_PATH, 'PUT', {
            device,
            film,
        });
        expect(given.status).toBe(200);
        expect(await taking).toEqual({ film });
        // Known of the page by then: its place is free.
        expect(await phoneFilm()).toBeNull();
        expect(await seen()).toEqual([]);

        // The server stops: the page forgets the phone.
        expect((await tell([stream])).status).toBe(200);
        await expect.poll(seen).toEqual([stream]);
        await page.getByTestId('hosted-server-stop').click();
        await expect(page.getByTestId('hosted-server-status')).toHaveText(
            'Server stopped'
        );
        await expect.poll(seen).toEqual([]);
    } finally {
        if (desktop) await closeElectronApp(desktop);
        rmSync(directory, { recursive: true, force: true });
    }
});

test('can disable automatic hosting when the server port is occupied', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'iptvnator-hosted-retry-'));
    const blocker = createServer();
    let desktop: Awaited<ReturnType<typeof launchElectronApp>> | undefined;
    try {
        desktop = await launchElectronApp(directory);
        await openSettings(desktop.mainWindow);
        await openSettingsSection(desktop.mainWindow, 'server');
        await desktop.mainWindow.getByTestId('hosted-server-start').click();
        await expect(
            desktop.mainWindow.getByTestId('hosted-server-status')
        ).toHaveText('Server running');
        await closeElectronApp(desktop);
        desktop = undefined;

        await new Promise<void>((resolve, reject) => {
            blocker.once('error', reject);
            blocker.listen(HOSTED_SERVER_PORT, '127.0.0.1', resolve);
        });
        desktop = await launchElectronApp(directory);
        await openSettings(desktop.mainWindow);
        await openSettingsSection(desktop.mainWindow, 'server');
        await expect(
            desktop.mainWindow.getByText('Port 4334 is in use.', {
                exact: false,
            })
        ).toBeVisible();
        await desktop.mainWindow
            .getByRole('button', { name: 'Disable automatic start' })
            .click();
        await expect(
            desktop.mainWindow.getByTestId('hosted-server-status')
        ).toHaveText('Server stopped');
        await closeElectronApp(desktop);
        desktop = undefined;

        // Keep the port occupied so an unintended restart cannot look successful.
        desktop = await launchElectronApp(directory);
        await openSettings(desktop.mainWindow);
        await openSettingsSection(desktop.mainWindow, 'server');
        await expect(
            desktop.mainWindow.getByTestId('hosted-server-status')
        ).toHaveText('Server stopped');
    } finally {
        if (desktop) await closeElectronApp(desktop);
        if (blocker.listening)
            await new Promise<void>((resolve) =>
                blocker.close(() => resolve())
            );
        rmSync(directory, { recursive: true, force: true });
    }
});
