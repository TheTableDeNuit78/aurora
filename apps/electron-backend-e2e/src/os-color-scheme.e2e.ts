import type { Locator, Page, TestInfo } from '@playwright/test';
import {
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    openSources,
    test,
} from './electron-test-fixtures';
import { measureBackdropTextContrast } from './theme-contrast';

// Aurora is the app's only theme (C99 A, Hugo, 20 Nov 2026 at 20:49), where
// IPTVnator offered Dark and Light: each surface keeps Aurora's colours
// whatever Windows' colour scheme says.
type Theme = 'aurora';
type OsScheme = 'light' | 'dark';

const THEMES: readonly Theme[] = ['aurora'];
const COLOR_PROPERTIES = [
    'color',
    'background-color',
    'background-image',
    'border-top-color',
    'fill',
    'stroke',
    'box-shadow',
];

/** Every colour the subtree paints, keyed by element and pseudo-element. */
async function paintedColors(scope: Locator): Promise<Record<string, string>> {
    return scope.evaluate((root, properties) => {
        const colors: Record<string, string> = {};
        [root, ...Array.from(root.querySelectorAll('*'))].forEach(
            (element, index) => {
                const name = `${index}:${element.tagName.toLowerCase()}.${(
                    element.getAttribute('class') ?? ''
                )
                    .trim()
                    .replace(/\s+/g, '.')}`;
                for (const pseudo of ['', '::before']) {
                    const style = getComputedStyle(element, pseudo || null);
                    for (const property of properties) {
                        colors[`${name}${pseudo} ${property}`] =
                            style.getPropertyValue(property);
                    }
                }
            }
        );
        return colors;
    }, COLOR_PROPERTIES);
}

/** Lets entrance fades finish, so contrast reads the settled page. */
async function settleAnimations(page: Page): Promise<void> {
    await page.mouse.move(1, 1);
    await finishTransitions(page);
}

/** Waits for the finite animations and transitions now running. */
async function finishTransitions(page: Page): Promise<void> {
    await page.evaluate(() =>
        Promise.all(
            document
                .getAnimations()
                .filter(
                    (animation) =>
                        animation.effect?.getComputedTiming().iterations !==
                        Infinity
                )
                .map((animation) => animation.finished.catch(() => undefined))
        )
    );
}

/**
 * 3B-SAUVEGARDE-FICHIER, 3B-SAUVEGARDE-1ER-ECRAN: the one backup line of a
 * first screen sits inside it, never cut by its overflow: hidden.
 */
async function expectRestoreLineInside(
    page: Page,
    screen: Locator
): Promise<Locator> {
    const restore = screen.locator('.welcome-restore');
    await expect(restore).toHaveCount(1);
    await expect(restore).toBeVisible();
    await finishTransitions(page);
    const [frame, line] = await Promise.all([
        screen.boundingBox(),
        restore.boundingBox(),
    ]);
    expect(frame && line).toBeTruthy();
    if (frame && line) {
        expect(line.y).toBeGreaterThanOrEqual(frame.y);
        expect(line.y + line.height).toBeLessThanOrEqual(
            frame.y + frame.height
        );
    }
    return restore;
}

interface Surface {
    name: string;
    scope: Locator;
    /**
     * Text measured against the rendered pixels under it, so gradient cards,
     * tinted chips and filled buttons all count.
     */
    texts: Locator[];
    /** Cards whose hover changes their fill, with the text to re-measure. */
    hovered?: { card: Locator; texts: Locator[] }[];
}

/**
 * The app's theme, Aurora: nothing to pick in Settings any more, and no
 * System theme whose OS listener would rewrite the theme class.
 */
async function chooseAppTheme(page: Page, theme: Theme): Promise<void> {
    await expect(page.locator('body')).toHaveAttribute('data-app-theme', theme);
    await expect(page.locator('body')).toHaveClass(/dark-theme/);
}

/**
 * The surface takes its colours from the app theme alone: flipping the OS
 * colour scheme changes nothing, and text stays legible where the app and
 * the OS disagree. Returns the colours for the cross-theme comparison.
 */
async function expectFollowsAppTheme(
    page: Page,
    testInfo: TestInfo,
    theme: Theme,
    surface: Surface
): Promise<Record<string, string>> {
    // Aurora is dark: a dark OS matches it, a light one does not.
    const osScheme: OsScheme = 'light';
    await page.emulateMedia({ colorScheme: 'dark' });
    const underMatchingOs = await paintedColors(surface.scope);
    await page.emulateMedia({ colorScheme: osScheme });
    expect(
        await paintedColors(surface.scope),
        `${surface.name}: app ${theme} theme on a ${osScheme} OS`
    ).toEqual(underMatchingOs);

    await settleAnimations(page);
    const shot = testInfo.outputPath(
        `${surface.name}-app-${theme}-os-${osScheme}.png`
    );
    await page.screenshot({ path: shot });
    await testInfo.attach(`${surface.name} app ${theme} on ${osScheme} OS`, {
        path: shot,
        contentType: 'image/png',
    });
    for (const [index, text] of surface.texts.entries()) {
        expect(
            await measureBackdropTextContrast(page, text),
            `${surface.name}: text ${index} in the ${theme} theme`
        ).toBeGreaterThanOrEqual(4.5);
    }
    for (const { card, texts } of surface.hovered ?? []) {
        await card.hover();
        await finishTransitions(page);
        for (const [index, text] of texts.entries()) {
            expect(
                await measureBackdropTextContrast(page, text),
                `${surface.name}: hovered card text ${index} in the ${theme} theme`
            ).toBeGreaterThanOrEqual(4.5);
        }
        await page.mouse.move(1, 1);
    }
    return underMatchingOs;
}

/** Starts (or, with `drop`, finishes) a file drag over the workspace. */
async function dragFileOverWorkspace(
    page: Page,
    fileName: string,
    drop = false
): Promise<void> {
    await page.evaluate(
        ({ name, dropFile }) => {
            const target = document.querySelector('.workspace-shell');
            if (!target) throw new Error('Workspace drop target not found.');
            const dataTransfer = new DataTransfer();
            dataTransfer.items.add(new File(['#EXTM3U'], name));
            const types = dropFile
                ? ['dragenter', 'dragover', 'drop']
                : ['dragenter', 'dragover'];
            for (const type of types) {
                target.dispatchEvent(
                    new DragEvent(type, {
                        bubbles: true,
                        cancelable: true,
                        dataTransfer,
                    })
                );
            }
        },
        { name: fileName, dropFile: drop }
    );
}

test.describe('App theme over the OS colour scheme', () => {
    test('@theme @electron welcome screens and the drop overlay follow the app theme, not the OS', async ({
        dataDir,
    }, testInfo) => {
        test.setTimeout(150_000);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const colors: Record<string, Partial<Record<Theme, unknown>>> = {};
        const record = (name: string, theme: Theme, value: unknown) => {
            colors[name] = { ...colors[name], [theme]: value };
        };
        try {
            for (const theme of THEMES) {
                await page.emulateMedia({ colorScheme: 'dark' });
                await chooseAppTheme(page, theme);

                await goToDashboard(page);
                const dashboard = page.locator(
                    'app-empty-state .welcome-dashboard'
                );
                await expect(dashboard).toBeVisible();
                const dashboardRestore = await expectRestoreLineInside(
                    page,
                    dashboard
                );
                record(
                    'welcome-dashboard',
                    theme,
                    await expectFollowsAppTheme(page, testInfo, theme, {
                        name: 'welcome-dashboard',
                        scope: dashboard,
                        texts: [
                            dashboardRestore.locator(
                                '.welcome-restore__question'
                            ),
                            dashboardRestore.locator('.welcome-restore__link'),
                            dashboardRestore.locator('.welcome-restore__hint'),
                            dashboard.locator('.welcome-dashboard__tagline'),
                            dashboard.locator(
                                '.welcome-dashboard__description'
                            ),
                            dashboard.locator('.feature-card__title').first(),
                            dashboard.locator('.feature-card__desc').first(),
                            dashboard.locator(
                                '.welcome-dashboard__cta .mdc-button__label'
                            ),
                        ],
                        hovered: [
                            {
                                card: dashboard
                                    .locator('.feature-card')
                                    .first(),
                                texts: [
                                    dashboard
                                        .locator('.feature-card__title')
                                        .first(),
                                    dashboard
                                        .locator('.feature-card__desc')
                                        .first(),
                                ],
                            },
                        ],
                    })
                );

                await openSources(page);
                const sources = page.locator(
                    'app-empty-state .welcome-sources'
                );
                await expect(sources).toBeVisible();
                const sourcesRestore = await expectRestoreLineInside(
                    page,
                    sources
                );
                record(
                    'welcome-sources',
                    theme,
                    await expectFollowsAppTheme(page, testInfo, theme, {
                        name: 'welcome-sources',
                        scope: sources,
                        texts: [
                            sourcesRestore.locator(
                                '.welcome-restore__question'
                            ),
                            sourcesRestore.locator('.welcome-restore__link'),
                            sourcesRestore.locator('.welcome-restore__hint'),
                            sources.locator('.welcome-sources__body'),
                            sources.locator('.source-card__name').first(),
                            sources.locator('.source-card__needs').first(),
                            sources.locator('.source-card__chip').first(),
                            sources
                                .locator('.source-card__cta .mdc-button__label')
                                .first(),
                        ],
                        hovered: [
                            {
                                card: sources.locator('.source-card').first(),
                                texts: [
                                    sources
                                        .locator('.source-card__name')
                                        .first(),
                                    sources
                                        .locator('.source-card__needs')
                                        .first(),
                                    sources
                                        .locator('.source-card__chip')
                                        .first(),
                                ],
                            },
                        ],
                    })
                );

                const overlay = page.locator('app-playlist-drop-overlay');
                const card = overlay.locator('.drop-overlay__card');
                await dragFileOverWorkspace(page, 'channels.m3u');
                await expect(card).toBeVisible();
                record(
                    'drop-overlay',
                    theme,
                    await expectFollowsAppTheme(page, testInfo, theme, {
                        name: 'drop-overlay',
                        scope: overlay,
                        texts: [
                            card.locator('.drop-overlay__title'),
                            card.locator('.drop-overlay__body'),
                        ],
                    })
                );
                await page.keyboard.press('Escape');
                await expect(card).toBeHidden();

                // The rejection dismisses itself after 1.8s. Both reads must
                // see it, so a slow runner that loses it between them drops
                // again; a colour that follows the OS fails every attempt.
                await expect(async () => {
                    await page.emulateMedia({ colorScheme: 'dark' });
                    await dragFileOverWorkspace(page, 'notes.txt', true);
                    await expect(card).toHaveClass(/is-rejected/, {
                        timeout: 1_000,
                    });
                    const rejected = await paintedColors(overlay);
                    await page.emulateMedia({ colorScheme: 'light' });
                    const underOtherOs = await paintedColors(overlay);
                    expect(
                        await card.getAttribute('class'),
                        'rejection still shown after both reads'
                    ).toMatch(/is-rejected/);
                    expect(
                        underOtherOs,
                        `rejected drop: app ${theme} theme`
                    ).toEqual(rejected);
                    record('rejected drop', theme, rejected);
                }).toPass({ timeout: 20_000 });
                await page.keyboard.press('Escape');
                await expect(card).toBeHidden();
            }
            // Every surface was read in Aurora (IPTVnator compared its light
            // and dark themes here; Aurora has no other theme to compare).
            expect(
                Object.entries(colors).map(([name, byTheme]) => [
                    name,
                    Object.keys(byTheme),
                ])
            ).toEqual([
                ['welcome-dashboard', ['aurora']],
                ['welcome-sources', ['aurora']],
                ['drop-overlay', ['aurora']],
                ['rejected drop', ['aurora']],
            ]);
        } finally {
            await page.emulateMedia({ colorScheme: null });
            await closeElectronApp(app);
        }
    });
});
