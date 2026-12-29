import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    test,
} from './electron-test-fixtures';
import {
    expectRendererReloadedOnRoute,
    reloadFromRenderer,
} from './renderer-reload.support';
import { openActiveAccount } from './support/open-active-account';

// ---------------------------------------------------------------------------
// app.config.ts does not provide the Angular animations module: nothing
// declares an animation trigger, and Material 22 animates its overlays with
// CSS, reading prefers-reduced-motion itself. These checks keep the overlays'
// enter and exit motion, and the close paths that wait for it, working
// without the module, and off under reduced motion.
// ---------------------------------------------------------------------------

interface MotionEvent {
    type: string;
    name: string;
    /** The class attribute of the element the event fired on. */
    target: string;
    /** How long the animation or transition has run. */
    seconds: number;
    /** Whether that element is out of sight as the event fires. */
    hidden: boolean;
}

type MotionWindow = Window & {
    __motionEvents?: MotionEvent[];
    /** The name, the duration and the delay of the last watched exit. */
    __exit?: string[];
};

/** Records every CSS animation and transition event of the document. */
async function recordMotion(page: Page): Promise<void> {
    await page.evaluate(() => {
        const events: MotionEvent[] = [];
        (window as MotionWindow).__motionEvents = events;
        for (const type of [
            'animationstart',
            'animationend',
            'transitionrun',
            'transitionend',
        ]) {
            document.addEventListener(
                type,
                (event) => {
                    const target = event.target;
                    events.push({
                        type,
                        name:
                            (event as AnimationEvent).animationName ??
                            (event as TransitionEvent).propertyName,
                        target:
                            target instanceof Element
                                ? (target.getAttribute('class') ?? '')
                                : '',
                        // A transition's event has it too.
                        seconds: (event as AnimationEvent).elapsedTime,
                        hidden:
                            target instanceof Element &&
                            getComputedStyle(target).visibility === 'hidden',
                    });
                },
                true
            );
        }
    });
}

async function motionEvents(page: Page): Promise<MotionEvent[]> {
    return page.evaluate(() => (window as MotionWindow).__motionEvents ?? []);
}

/**
 * Waits for an event of that type and name, on an element wearing
 * `targetClass` when given, among the events recorded from `since` on.
 */
async function expectMotion(
    page: Page,
    type: string,
    name: string,
    { targetClass, since = 0 }: { targetClass?: string; since?: number } = {}
): Promise<void> {
    await expect
        .poll(
            async () =>
                (await motionEvents(page))
                    .slice(since)
                    .some(
                        (event) =>
                            event.type === type &&
                            event.name === name &&
                            (targetClass === undefined ||
                                event.target.split(/\s+/).includes(targetClass))
                    ),
            `${type} ${name}${targetClass ? ` on .${targetClass}` : ''}`
        )
        .toBe(true);
}

/**
 * Keeps the exit animation the open panel is given, read as Material sets
 * its exit class: in the very task that closes it, before any image.
 */
async function watchExit(
    page: Page,
    panelClass: string,
    exitClass: string
): Promise<void> {
    await page.locator(`.${panelClass}`).evaluate((panel, leaving) => {
        const motion = window as MotionWindow;
        motion.__exit = undefined;
        new MutationObserver((_, watch) => {
            if (!panel.classList.contains(leaving)) {
                return;
            }
            watch.disconnect();
            const style = getComputedStyle(panel);
            motion.__exit = [
                style.animationName,
                style.animationDuration,
                style.animationDelay,
            ];
        }).observe(panel, { attributes: true, attributeFilter: ['class'] });
    }, exitClass);
}

/**
 * The panel closed after `since` left at once (styles.scss): its exit, 0s
 * long, is what Material waits for to take it away. The exit starts with the
 * next image, and Material's own timer of 200ms takes the panel away before
 * it when that image is late (two apps on one busy machine): nothing starts
 * then. So the exit is read where it is asked (`watchExit`), and its end
 * judged only when it did start. Since the closing only: a menu's panel is
 * born in its exit state, which ends at once too, as the menu opens.
 */
async function expectLeftAtOnce(
    page: Page,
    exit: string,
    since: number
): Promise<void> {
    expect(await page.evaluate(() => (window as MotionWindow).__exit)).toEqual([
        exit,
        '0s',
        '0s',
    ]);
    const played = (await motionEvents(page))
        .slice(since)
        .filter(({ name }) => name === exit);
    const started = played.some(({ type }) => type === 'animationstart');
    expect(
        played
            .filter(({ type }) => type === 'animationend')
            .map(({ seconds }) => seconds)
    ).toEqual(started ? [0] : []);
}

async function recordedCount(page: Page): Promise<number> {
    return (await motionEvents(page)).length;
}

/** Opens the Clear EPG data confirmation from the EPG settings section. */
async function openClearEpgDialog(page: Page) {
    await openSettingsSection(page, 'epg');
    await page
        .getByRole('button', { name: 'Clear EPG data', exact: true })
        .click();
    const dialog = page.locator('mat-dialog-container');
    await expect(dialog).toBeVisible();
    return dialog;
}

test.describe('Material motion without the animations module', () => {
    test('@theme @electron overlays animate in and out and close after their exit motion; reduced motion turns it off', async ({
        dataDir,
    }) => {
        test.setTimeout(120_000);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await addXtreamPortal(page);
            // Live TV's categories column, for its sort menu: since S2-6 the
            // sources' one lives on « Playlists M3U » only (C167 b).
            await openActiveAccount(page, 'live');
            await recordMotion(page);

            // Tooltip: keyframes on show and on hide.
            const settingsLink = page.locator('a[href$="/workspace/settings"]');
            await settingsLink.hover();
            // Scoped to the one tooltip: the rail link hovered on the way
            // to Sources may still be fading out.
            const tooltip = page.locator('.mat-mdc-tooltip', {
                hasText: 'Settings',
            });
            await expect(tooltip).toBeVisible();
            await expect(tooltip).not.toHaveClass(/_mat-animation-noopable/);
            await expectMotion(page, 'animationstart', 'mat-mdc-tooltip-show');
            await expectMotion(page, 'animationend', 'mat-mdc-tooltip-show');
            await page.mouse.move(640, 360);
            await expectMotion(page, 'animationstart', 'mat-mdc-tooltip-hide');
            await expect(tooltip).toHaveCount(0);
            // Out of sight from the start of that animation, whose end has
            // Material take the tooltip away (styles.scss).
            const leavings = (await motionEvents(page)).filter(
                ({ type, name }) =>
                    type === 'animationstart' && name === 'mat-mdc-tooltip-hide'
            );
            expect(leavings.map(({ hidden }) => hidden)).not.toContain(false);

            // Menu: the categories' sort menu.
            await page
                .getByRole('button', { name: 'Sort categories', exact: true })
                .click();
            const menu = page.locator('.mat-mdc-menu-panel');
            await expect(menu).toBeVisible();
            await expect(menu).not.toHaveClass(
                /mat-menu-panel-animations-disabled/
            );
            await expectMotion(page, 'animationstart', '_mat-menu-enter');
            // Dismissed only once the enter animation is over: a swap while
            // it still runs cancels it, and Material treats the cancelled
            // enter as the exit's end and detaches the panel at once.
            await expectMotion(page, 'animationend', '_mat-menu-enter');
            const beforeMenuCloses = await recordedCount(page);
            await watchExit(
                page,
                'mat-mdc-menu-panel',
                'mat-menu-panel-exit-animation'
            );
            await page.keyboard.press('Escape');
            await expect(menu).toHaveCount(0);
            await expectLeftAtOnce(page, '_mat-menu-exit', beforeMenuCloses);

            // Select: the language list, opened and dismissed unchanged.
            await openSettings(page);
            await openSettingsSection(page, 'general');
            await page.getByTestId('select-language').click();
            const panel = page.locator('.mat-mdc-select-panel');
            await expect(panel).toBeVisible();
            await expect(panel).toHaveClass(
                /mat-select-panel-animations-enabled/
            );
            await expectMotion(page, 'animationstart', '_mat-select-enter');
            await expectMotion(page, 'animationend', '_mat-select-enter');
            const beforeListCloses = await recordedCount(page);
            await watchExit(
                page,
                'mat-mdc-select-panel',
                'mat-select-panel-exit'
            );
            await page.keyboard.press('Escape');
            await expect(panel).toHaveCount(0);
            await expectLeftAtOnce(page, '_mat-select-exit', beforeListCloses);

            // Dialog: Material drives it with transitions whose duration it
            // writes on the container; the surface scales in. Confirming
            // closes it at once and shows a snack-bar.
            const beforeDialog = await recordedCount(page);
            const dialog = await openClearEpgDialog(page);
            await expect(dialog).not.toHaveClass(/_mat-animation-noopable/);
            await expect(dialog).toHaveClass(/mdc-dialog--open/);
            expect(
                await dialog.evaluate((el) =>
                    el.style.getPropertyValue(
                        '--mat-dialog-transition-duration'
                    )
                )
            ).toMatch(/^[1-9]\d*ms$/);
            // The surface scales in while opening.
            await expectMotion(page, 'transitionend', 'transform', {
                targetClass: 'mat-mdc-dialog-surface',
                since: beforeDialog,
            });
            const beforeClose = await recordedCount(page);
            await dialog.getByTestId('confirm-dialog-confirm').click();
            await expect(dialog).toHaveCount(0);
            // Closed, the box and its veil go together, with no fade
            // (dialog-size.ts, styles.scss).
            // read once: a retry would wait the fade of a veil out
            expect(
                await page.locator('.cdk-overlay-dark-backdrop').count()
            ).toBe(0);
            expect(
                (await motionEvents(page))
                    .slice(beforeClose)
                    .filter(
                        ({ type, target }) =>
                            type === 'transitionrun' &&
                            /mat-mdc-dialog-inner-container|cdk-overlay-dark-backdrop/.test(
                                target
                            )
                    )
            ).toEqual([]);

            const snackBar = page.locator('.mat-mdc-snack-bar-container');
            await expect(snackBar).toBeVisible();
            await expect(snackBar).toHaveClass(
                /mat-snack-bar-container-animations-enabled/
            );
            await expectMotion(page, 'animationstart', '_mat-snack-bar-enter');
            // The confirmation toast lasts 2s, then leaves at once
            // (styles.scss): on a page where nothing moves any more, still at
            // the end of its exit animation, never on Material's own timer of
            // 200ms, which tells no end.
            await expectMotion(page, 'animationend', '_mat-snack-bar-exit');
            await expect(snackBar).toHaveCount(0);

            // Reduced motion turns the overlay motion off.
            // Material reads the preference once per document, so a fresh
            // document must start under the emulated media.
            await page.emulateMedia({ reducedMotion: 'reduce' });
            await reloadFromRenderer(app);
            await expectRendererReloadedOnRoute(page, /\/workspace/);
            await openSettings(page);
            await openSettingsSection(page, 'general');
            await recordMotion(page);

            await page.getByTestId('select-language').click();
            await expect(panel).toBeVisible();
            await expect(panel).not.toHaveClass(
                /mat-select-panel-animations-enabled/
            );
            await page.keyboard.press('Escape');
            await expect(panel).toHaveCount(0);

            await openClearEpgDialog(page);
            await expect(dialog).toHaveClass(/_mat-animation-noopable/);
            // Material writes the transition duration only when it animates.
            expect(
                await dialog.evaluate((el) =>
                    el.style.getPropertyValue(
                        '--mat-dialog-transition-duration'
                    )
                )
            ).toBe('');
            await dialog.getByTestId('confirm-dialog-confirm').click();
            await expect(dialog).toHaveCount(0);

            await expect(snackBar).toBeVisible();
            await expect(snackBar).not.toHaveClass(
                /mat-snack-bar-container-animations-enabled/
            );
            await expect(snackBar).toHaveCount(0, { timeout: 10_000 });

            const names = (await motionEvents(page))
                .filter((event) => event.type === 'animationstart')
                .map((event) => event.name);
            expect(names.filter((name) => /^_mat-/.test(name))).toEqual([]);
        } finally {
            await closeElectronApp(app);
        }
    });
});
