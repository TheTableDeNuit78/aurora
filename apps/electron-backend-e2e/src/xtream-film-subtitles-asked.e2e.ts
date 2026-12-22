/**
 * The subtitles inside a film played as it is, asked from the player's menu
 * (3R-ST-FILM-DIRECT, C301 step 2, `notes/fenetre-1-3dec/sous-titres/ETUDE.md`).
 *
 * Hugo, 3 Dec 2026 at 01:10: « pareil pour les sous titres ». A film whose
 * sound Chromium plays goes to the element as it is, and the element sees
 * none of the subtitles inside it. The menu's « Film subtitles » moves the
 * film to the main process's relay at the second it reached — one
 * connection — and the relay lists them; a film without any says so.
 */
import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    createFilmPortal,
    makeTestFilm,
    type TestFilm,
} from './xtream-film-subtitles.fixture';
import { choosePlayer } from './xtream-live-format.fixture';

const RELAY_SRC = /^http:\/\/127\.0\.0\.1:\d+\/audio-relay\/[\w-]+\?start=/;

/** The subtitle tracks the menu lists (a retired film track is disabled). */
function subtitleTracks(element: HTMLVideoElement): string[] {
    return Array.from(element.textTracks)
        .filter(
            (track) => track.kind === 'subtitles' && track.mode !== 'disabled'
        )
        .map((track) => `${track.label}|${track.language}`);
}

/** The relay's start: the film's second the relayed stream begins at. */
function relayStart(element: HTMLVideoElement): number {
    return Number(/[?&]start=([\d.]+)/.exec(element.currentSrc)?.[1] ?? NaN);
}

/** The French lines on screen right now. */
function frenchLines(element: HTMLVideoElement): string[] {
    const french = Array.from(element.textTracks).find(
        (track) => track.language === 'fr' && track.kind === 'subtitles'
    );
    return Array.from(french?.activeCues ?? []).map(
        (cue) => (cue as VTTCue).text
    );
}

/** The subtitle group of the controls' settings, the panel opened. */
async function subtitleMenu(page: Page, video: Locator): Promise<Locator> {
    const settings = page.getByTestId('player-controls-settings-panel');
    // An open panel covers the video: it stays open, as it is.
    if (!(await settings.isVisible())) {
        await video.hover();
        await page.getByTestId('player-controls-settings-button').click();
    }
    const subtitles = page.getByTestId('player-settings-subtitles');
    await expect(subtitles).toBeVisible({ timeout: 10_000 });
    return subtitles;
}

/** Opens the portal's first film and plays it; the film plays as it is. */
async function playFirstFilm(page: Page, origin: string): Promise<Locator> {
    await choosePlayer(page, 'html5');
    await goToDashboard(page);
    await addXtreamPortal(page, {
        name: 'Subtitled portal',
        serverUrl: origin,
        username: 'minimal',
        password: 'minimal',
    });
    await waitForXtreamWorkspaceReady(page);
    await page.getByRole('link', { name: 'Movies', exact: true }).click();
    await page.locator('app-grid-list mat-card').first().click();
    await page.waitForURL(/\/vod\/[^/]+\/[^/]+$/);
    const play = page.locator('[data-testid="vod-primary-action"]');
    await expect(play).toBeEnabled();
    await play.click();
    const video = page.locator('app-portal-inline-player video').first();
    // The portal's own file, on the element, playing.
    await expect
        .poll(
            () =>
                video.evaluate((v: HTMLVideoElement) => ({
                    asItIs: /\/movie\//.test(v.currentSrc),
                    playing: !v.paused && v.currentTime > 1,
                })),
            { timeout: 20_000 }
        )
        .toEqual({ asItIs: true, playing: true });
    return video;
}

let subtitled: TestFilm;
let plain: TestFilm;

test.beforeAll(() => {
    subtitled = makeTestFilm('mp4-aac', true);
    plain = makeTestFilm('mp4-aac', false);
});

test('@electron @xtream a film played as it is reads its own subtitles when asked from the menu', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    const portal = await createFilmPortal(subtitled, true);
    let app: Awaited<ReturnType<typeof launchElectronApp>> | undefined;
    try {
        app = await launchElectronApp(dataDir, {
            args: ['--autoplay-policy=no-user-gesture-required'],
        });
        const page = app.mainWindow;
        const video = await playFirstFilm(page, portal.origin);
        // The element sees none of the file's subtitles.
        expect(await video.evaluate(subtitleTracks)).toEqual([]);

        await subtitleMenu(page, video);
        const row = page.getByTestId('player-controls-film-subtitles');
        await expect(row).toHaveText('Film subtitles');
        await expect(row).toBeEnabled();
        const reached = await video.evaluate(
            (v: HTMLVideoElement) => v.currentTime
        );
        await row.click();

        // The film moves to the relay, at the second it reached.
        await expect
            .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentSrc), {
                timeout: 20_000,
            })
            .toMatch(RELAY_SRC);
        const start = await video.evaluate(relayStart);
        expect(start).toBeGreaterThanOrEqual(reached - 0.5);
        expect(start).toBeLessThan(reached + 5);

        // Its two subtitles come into the menu, named in the interface's
        // language (English in the e2e app); the row leaves it. An MP4 keeps
        // no title for them (the Matroska film's « SDH »: the other e2e).
        await expect
            .poll(() => video.evaluate(subtitleTracks), { timeout: 20_000 })
            .toEqual(['French|fr', 'English|en']);
        const menu = await subtitleMenu(page, video);
        await expect(row).toHaveCount(0);
        const choices = menu.getByRole('radio');
        await expect(choices.filter({ hasText: 'English' })).toHaveCount(1);
        await choices.filter({ hasText: 'French' }).first().click();
        await expect
            .poll(() => video.evaluate(frenchLines), { timeout: 20_000 })
            .toEqual([expect.stringMatching(/^Bonjour \d+$/)]);
        // The ask never paused the film.
        expect(await video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(
            false
        );
    } finally {
        try {
            if (app) await closeElectronApp(app);
        } finally {
            await portal.close();
        }
    }
});

test('@electron @xtream a film with no subtitles says so once asked', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    const portal = await createFilmPortal(plain, true);
    let app: Awaited<ReturnType<typeof launchElectronApp>> | undefined;
    try {
        app = await launchElectronApp(dataDir, {
            args: ['--autoplay-policy=no-user-gesture-required'],
        });
        const page = app.mainWindow;
        const video = await playFirstFilm(page, portal.origin);
        await subtitleMenu(page, video);
        const row = page.getByTestId('player-controls-film-subtitles');
        await row.click();

        await expect
            .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentSrc), {
                timeout: 20_000,
            })
            .toMatch(RELAY_SRC);
        await subtitleMenu(page, video);
        await expect(
            page.getByTestId('player-controls-film-subtitles-none')
        ).toHaveText('This film has no subtitles', { timeout: 20_000 });
        await expect(row).toHaveCount(0);
        expect(await video.evaluate(subtitleTracks)).toEqual([]);
    } finally {
        try {
            if (app) await closeElectronApp(app);
        } finally {
            await portal.close();
        }
    }
});
