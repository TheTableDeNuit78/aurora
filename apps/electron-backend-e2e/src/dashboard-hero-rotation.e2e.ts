import { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    type LaunchedElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    emulateFocusAgain,
    showRealWindowState,
} from './real-window-state.fixture';

/** Index of the dot marked `aria-current`, i.e. the slide on screen. */
async function activeDotIndex(page: Page): Promise<number> {
    return page
        .getByTestId('dashboard-hero-dot')
        .evaluateAll((dots) =>
            dots.findIndex((dot) => dot.getAttribute('aria-current') === 'true')
        );
}

/**
 * D2 (Hugo, 18 Nov 2026 at 14:17): « quand l'app est en arriere plan ou autre
 * la barre dans la vitrine se bloque ». Alt+Tab: the Alt key reaches the page,
 * another window takes the focus; on return the window gives the focus back to
 * the dot that was clicked. That focus is restored, not a keyboard user
 * arriving: the showcase must keep rotating.
 *
 * Windows has one foreground, and the window of a test playing beside this
 * one takes it when it opens: nothing here asks for it. A window that never
 * had it does not lose it either, and Playwright's click tells the page it has
 * the focus all the same (`RenderWidgetHostImpl::Focus`, input_handler.cc).
 * So another page, in the same window, takes the focus from this one: no
 * foreground is needed for that, and Chromium tells the page as it does when
 * its window is left (`RenderWidgetHostImpl::LostFocus`). It comes back with
 * Playwright's focus, by the same events (`FocusController::FocusHasChanged`).
 */
async function keepsRotatingAfterAltTab(
    app: LaunchedElectronApp
): Promise<void> {
    const page = app.mainWindow;
    const hero = page.getByTestId('dashboard-hero');
    await expect(hero).toBeVisible();
    const dots = page.getByTestId('dashboard-hero-dot');
    await expect.poll(() => dots.count()).toBeGreaterThanOrEqual(3);
    await hero.evaluate((element) =>
        (element as HTMLElement).style.setProperty(
            '--hero-rotation-ms',
            '600ms'
        )
    );

    // A click on a dot leaves the focus on it, rotating.
    const target = ((await activeDotIndex(page)) + 1) % (await dots.count());
    await dots.nth(target).click();
    await page.mouse.move(1, 1);
    await expect(dots.nth(target)).toBeFocused();
    await expect(hero).not.toHaveClass(/hero--paused/);

    // Alt+Tab away: Alt reaches the page, then another one has the focus.
    await page.keyboard.press('Alt');
    await app.electronApp.evaluate(
        async ({ BrowserWindow, WebContentsView }) => {
            const main = BrowserWindow.getAllWindows().find((window) =>
                window.isVisible()
            );
            if (!main) throw new Error('the window of the app is not shown');
            const other = new WebContentsView();
            other.setBounds({ x: 0, y: 0, width: 1, height: 1 });
            main.contentView.addChildView(other);
            await other.webContents.loadURL('about:blank');
            Object.assign(globalThis, { heroMain: main, heroOther: other });
            // Only what has the focus of the window can lose it.
            main.webContents.focus();
            other.webContents.focus();
        }
    );
    await showRealWindowState(page);
    await expect
        .poll(() => page.evaluate(() => document.hasFocus()))
        .toBe(false);

    // …and back: the window gets its focus, then gives the dot its own.
    await dots.nth(target).evaluate((dot) => {
        const given: string[] = [];
        (globalThis as { heroGiven?: string[] }).heroGiven = given;
        window.addEventListener('focus', () => given.push('window'));
        dot.addEventListener('focusin', () => given.push('dot'));
    });
    await emulateFocusAgain(page);
    await expect
        .poll(() =>
            page.evaluate(
                () => (globalThis as { heroGiven?: string[] }).heroGiven
            )
        )
        .toEqual(['window', 'dot']);
    // The other page goes once this one is back, never in the middle of a
    // switch: a window destroyed there crashed Electron on Windows in 3 runs
    // out of 15 (24 Nov 2026: exit code 0xC000041D,
    // STATUS_FATAL_USER_CALLBACK_EXCEPTION).
    await app.electronApp.evaluate(() => {
        const { heroMain, heroOther } = globalThis as unknown as {
            heroMain: Electron.BrowserWindow;
            heroOther: Electron.WebContentsView;
        };
        heroMain.contentView.removeChildView(heroOther);
        heroOther.webContents.close();
    });
    await expect(dots.nth(target)).toBeFocused();

    await expect(hero).not.toHaveClass(/hero--paused/);
    const back = await activeDotIndex(page);
    await expect
        .poll(() => activeDotIndex(page), { timeout: 3_000 })
        .not.toBe(back);
}

/** Ce que le témoin a vu de la vitrine, en millisecondes de l'horloge de la page. */
type Vitrine = {
    /** Les images où la vitrine était sur la page, sous l'intro. */
    under: number;
    /** Parmi elles, celles où elle tournait. */
    running: number;
    /** Les points actifs vus sous l'intro. */
    dots: number[];
    /** La première image d'après l'intro où la vitrine est là, et son point. */
    afterAt: number | null;
    afterDot: number | null;
    /** Le premier changement de titre d'après l'intro. */
    changeAt: number | null;
    count: number;
};

/**
 * La vitrine de l'Accueil attend la fin de l'intro, dans la vraie fenêtre d'Electron (Hugo, 18 nov. 2026 à 02:13 :
 * « il ne commence pas au premier […] il attend pas que l'intro se fini ou que j'atteris sur accueil des que je lance
 * l'app les 6sec demarre direct »). L'app démarre sous l'intro : la vitrine y tournait sans être vue. Le témoin
 * (`e2e-intro-witness.preload.cjs`, avec `IPTVNATOR_E2E_INTRO=play`) la regarde image par image, avant même que
 * l'essai tienne la fenêtre. À lancer sur un dossier qui a déjà un portail : ses titres récents donnent plusieurs
 * diapositives à la vitrine.
 */
async function waitsForTheIntro(dataDir: string): Promise<void> {
    // Le lancement que Hugo voit : l'intro joue par-dessus l'Accueil.
    const app = await launchElectronApp(dataDir, {
        env: { IPTVNATOR_E2E_INTRO: 'play' },
    });
    const page = app.mainWindow;
    const lire = (): Promise<Vitrine | null> =>
        page.evaluate(() =>
            JSON.parse(
                sessionStorage.getItem('aurora:e2e-intro:hero') ?? 'null'
            )
        );
    try {
        await expect
            .poll(async () => (await lire())?.changeAt ?? null, {
                timeout: 30000,
            })
            .not.toBeNull();
        const v = (await lire()) as Vitrine;
        const premierTitreMs = Number(v.changeAt) - Number(v.afterAt);
        console.log(
            `vitrine sous l'intro : ${JSON.stringify({ ...v, premierTitreMs })}`
        );

        // La vitrine était déjà là sous l'intro : la preuve n'est pas vide.
        expect(v.under).toBeGreaterThan(0);
        expect(v.running).toBe(0);
        expect(v.dots).toEqual([0]);
        expect(v.afterDot).toBe(0);
        expect(v.count).toBeGreaterThan(1);
        // Ses 6 s comptent de la fin de l'intro : ni moins, ni bien plus.
        expect(premierTitreMs).toBeGreaterThan(5500);
        expect(premierTitreMs).toBeLessThan(7000);
    } finally {
        await closeElectronApp(app);
    }
}

test.describe('Dashboard hero rotation', () => {
    // The unit tests dispatch `animationend` by hand. This drives the real
    // CSS fill animation of the active dot's fill span, whose `animationend`
    // must reach the span's handler.
    test('@electron @intro advances when the dot fill animation ends, holds while paused, keeps its pace under the pointer, after a click on a dot and after Alt+Tab, ends each title on time, and waits for the end of the intro', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;

        try {
            // Xtream "recently added" titles alone give the hero several slides.
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await goToDashboard(page);

            const hero = page.getByTestId('dashboard-hero');
            await expect(hero).toBeVisible();
            await expect
                .poll(() => page.getByTestId('dashboard-hero-dot').count())
                .toBeGreaterThanOrEqual(3);
            // Off the hero, as the next part puts it on.
            await page.mouse.move(1, 1);
            // A short interval so the test does not wait out 6 s per slide.
            await hero.evaluate((element) =>
                (element as HTMLElement).style.setProperty(
                    '--hero-rotation-ms',
                    '600ms'
                )
            );

            const first = await activeDotIndex(page);
            expect(first).toBeGreaterThanOrEqual(0);
            await expect
                .poll(() => activeDotIndex(page), { timeout: 10_000 })
                .not.toBe(first);

            const pause = page.getByTestId('dashboard-hero-pause');
            await pause.click();
            await expect(pause).toHaveAttribute('aria-pressed', 'true');
            await page.mouse.move(1, 1);
            const paused = await activeDotIndex(page);
            // Several intervals: a running fill would have advanced by now.
            await page.waitForTimeout(2_000);
            expect(await activeDotIndex(page)).toBe(paused);

            await pause.click();
            await expect(pause).toHaveAttribute('aria-pressed', 'false');
            await page.mouse.move(1, 1);
            await expect
                .poll(() => activeDotIndex(page), { timeout: 10_000 })
                .not.toBe(paused);

            // Hugo, 18 Nov 2026 at 00:01: « il ne dure pas 6s mais plus car
            // la barre s'arrete quelques secondes puis repart » — the pointer
            // crossing the hero held its fill. His choice for the old Aurora
            // (C1012 B, 30 Oct 2026): no pause under the pointer; the ⏸
            // button gives it.
            // The pointer on the middle of the showcase, and left there.
            const box = await hero.boundingBox();
            expect(box).not.toBeNull();
            await page.mouse.move(
                (box?.x ?? 0) + (box?.width ?? 0) / 2,
                (box?.y ?? 0) + (box?.height ?? 0) / 3
            );
            await expect(hero).not.toHaveClass(/hero--paused/);
            const under = await activeDotIndex(page);
            // Five intervals: a fill held by the pointer would never end.
            await expect
                .poll(() => activeDotIndex(page), { timeout: 3_000 })
                .not.toBe(under);

            // A click leaves the focus on the dot: the rotation goes on.
            const dots = page.getByTestId('dashboard-hero-dot');
            const target =
                ((await activeDotIndex(page)) + 1) % (await dots.count());
            await dots.nth(target).click();
            await expect(dots.nth(target)).toHaveAttribute(
                'aria-current',
                'true'
            );
            await expect(hero).not.toHaveClass(/hero--paused/);
            await expect
                .poll(() => activeDotIndex(page), { timeout: 3_000 })
                .not.toBe(target);

            // The second cause, measured in the live window on 18 Nov 2026 at
            // 00:16: no frame drawn for 1.3 s, the fill stood still and its
            // title lasted 7.2 s. Here the real fill is set back by 1.5 s
            // halfway through, as such a stall leaves it: the title must
            // still last its own time.
            await page.mouse.move(1, 1);
            const lasted = await hero.evaluate(async (element) => {
                const host = element as HTMLElement;
                host.style.setProperty('--hero-rotation-ms', '3000ms');
                const activeDot = () =>
                    host.querySelector(
                        '[data-test-id=dashboard-hero-dot][aria-current=true]'
                    );
                const nextTitle = (from: Element | null) =>
                    new Promise<number>((resolve) => {
                        const observer = new MutationObserver(() => {
                            if (activeDot() !== from) {
                                observer.disconnect();
                                resolve(performance.now());
                            }
                        });
                        observer.observe(host, {
                            subtree: true,
                            attributes: true,
                            attributeFilter: ['aria-current'],
                        });
                    });
                // A fresh title: its fill and its clock start together.
                const start = await nextTitle(activeDot());
                const dot = activeDot();
                await new Promise((resolve) => setTimeout(resolve, 1500));
                const fill = host.querySelector(
                    '.hero__dot--active .hero__dot-fill'
                ) as HTMLElement;
                const animation = fill.getAnimations()[0];
                animation.currentTime = Math.max(
                    0,
                    Number(animation.currentTime) - 1500
                );
                return (await nextTitle(dot)) - start;
            });
            // Without the guard: about 4.5 s.
            expect(lasted).toBeGreaterThan(2_900);
            expect(lasted).toBeLessThan(3_700);

            await keepsRotatingAfterAltTab(app);
        } finally {
            await closeElectronApp(app);
        }

        await waitsForTheIntro(dataDir);
    });
});
