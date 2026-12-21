import type { Locator } from '@playwright/test';
import {
    buildM3uContent,
    channelItemByTitle,
    closeElectronApp,
    createMutableTextServer,
    expect,
    importM3uPlaylistFromUrl,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    openWorkspaceSection,
    test,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// The dialog shell's heading often carries provider text: a channel name, an
// episode's file name. Such a string may have no break opportunity at all,
// and a heading that cannot wrap runs under the close button at the header's
// end. The shell wraps its heading anywhere instead.
// ---------------------------------------------------------------------------

const UNBREAKABLE_NAME =
    'Channel_name_with_no_spaces_at_all_as_some_providers_write_them_1080p';
const UNBREAKABLE_URL = `https://example.com/live/${'0123456789abcdef'.repeat(12)}.m3u8`;

/**
 * Imports a one-channel playlist and opens that channel's details, in a
 * narrow window unless told otherwise: there the heading and the address of
 * the stream have no room on one line.
 */
async function openChannelDetails(
    app: Awaited<ReturnType<typeof launchElectronApp>>,
    resourceUrl: string,
    viewport = { width: 560, height: 760 }
): Promise<Locator> {
    const page = app.mainWindow;
    await page.route('https://example.com/**', (route) => route.abort());
    await importM3uPlaylistFromUrl(page, resourceUrl);
    await page.setViewportSize(viewport);
    await openWorkspaceSection(page, 'Live TV');
    // The menu is the list's: it comes beside the channel that plays.
    await channelItemByTitle(page, UNBREAKABLE_NAME).click();
    await expect(page.getByTestId('channel-item')).toBeVisible();
    await channelItemByTitle(page, UNBREAKABLE_NAME).click({
        button: 'right',
    });
    await page.getByRole('menuitem', { name: 'Show channel details' }).click();
    const dialog = page.locator('mat-dialog-container').filter({
        has: page.locator('app-channel-details-dialog'),
    });
    // The Material container can be visible before the dialog component's
    // heading is mounted. Wait for the content measured by the layout tests.
    await expect(dialog.locator('.app-dialog__title')).toHaveText(
        UNBREAKABLE_NAME
    );
    await expect(dialog.locator('.app-dialog__close')).toBeVisible();
    await expect(dialog.locator('.app-dialog__header')).toBeVisible();
    await expect(dialog.locator('.mat-mdc-dialog-surface')).toHaveCSS(
        'transform',
        'none'
    );
    return dialog;
}

async function serveUnbreakableChannel() {
    return createMutableTextServer(
        buildM3uContent([
            {
                name: UNBREAKABLE_NAME,
                url: UNBREAKABLE_URL,
            },
        ]),
        {
            contentType: 'application/x-mpegurl; charset=utf-8',
            resourcePath: '/unbreakable.m3u',
        }
    );
}

test.describe('Dialog shell', () => {
    test('draws every shell dialog as the old modal in Aurora (C531)', async ({
        dataDir,
    }) => {
        // Aurora, the default theme, draws the kit's shell as the old modal
        // (`notes/ecrans-ancien/communs.md` § D): a black 55 % veil without
        // blur, the raised #15151c box with its #24242e line, 18px corners
        // and the 2nd shadow; a 14px 16px head with a 15px bold title and
        // no icon tile; the grey 16px cross 16px under the head's top and
        // 19px in from the box's edge (the old 1px line, 16px padding, 2px),
        // in a 24px target; a 16px body and the buttons 14px under it with
        // no line; the opening in 130ms on the old ease.
        test.setTimeout(150_000);
        const m3u = await serveUnbreakableChannel();
        let app: Awaited<ReturnType<typeof launchElectronApp>> | undefined;
        try {
            app = await launchElectronApp(dataDir);
            const page = app.mainWindow;
            const dialog = await openChannelDetails(app, m3u.resourceUrl, {
                width: 1024,
                height: 720,
            });
            // The cross is measured at rest, the pointer away from it.
            await page.mouse.move(5, 5);
            // The captures come first and the checks are soft: on the code
            // before the shell took the old modal, the test still runs to its
            // end and keeps both captures, then fails.
            await page.screenshot({
                animations: 'disabled',
                path: test.info().outputPath('coque-chaine.png'),
            });
            const look = await dialog.evaluate((container) => {
                const css = (element: Element) => getComputedStyle(element);
                const pick = (selector: string) =>
                    container.querySelector(selector) as HTMLElement;
                const surface = pick('.mat-mdc-dialog-surface');
                const header = pick('.app-dialog__header');
                const title = pick('.app-dialog__title');
                const close = pick('.app-dialog__close');
                const cross = close.querySelector('mat-icon') as HTMLElement;
                const veil = document.querySelector(
                    '.cdk-overlay-dark-backdrop'
                ) as HTMLElement;
                const frame = surface.getBoundingClientRect();
                const head = header.getBoundingClientRect();
                const target = close.getBoundingClientRect();
                const icon = cross.getBoundingClientRect();
                return {
                    veil: css(veil).backgroundColor,
                    veilFilter: css(veil).backdropFilter,
                    radius: css(surface).borderTopLeftRadius,
                    background: css(surface).backgroundColor,
                    edge: css(surface).borderTopColor,
                    shadow: css(surface).boxShadow,
                    opening: css(surface).transitionDuration,
                    ease: css(surface).transitionTimingFunction,
                    headPadding: css(header).padding,
                    headLine: css(header).borderBottomColor,
                    tile: css(pick('.app-dialog__icon')).display,
                    titleSize: css(title).fontSize,
                    titleWeight: css(title).fontWeight,
                    target: [
                        Math.round(target.width),
                        Math.round(target.height),
                    ],
                    icon: [Math.round(icon.width), Math.round(icon.height)],
                    crossColor: css(close).color,
                    // The target 12px under the head's top, 15px in from the
                    // box's outer edge; the icon in its middle: 16px and 19px.
                    targetTop: Math.round(target.top - head.top),
                    targetEnd: Math.round(frame.right - target.right),
                    iconCentred:
                        Math.abs(
                            icon.top +
                                icon.height / 2 -
                                (target.top + target.height / 2)
                        ) <= 1 &&
                        Math.abs(
                            icon.left +
                                icon.width / 2 -
                                (target.left + target.width / 2)
                        ) <= 1,
                };
            });
            expect.soft(look).toEqual({
                veil: 'rgba(0, 0, 0, 0.55)',
                veilFilter: 'none',
                radius: '18px',
                background: 'rgb(21, 21, 28)',
                edge: 'rgb(36, 36, 46)',
                shadow: 'rgba(0, 0, 0, 0.6) 0px 18px 50px 0px',
                opening: '0.13s',
                ease: 'cubic-bezier(0.2, 0.7, 0.3, 1)',
                headPadding: '14px 38px 14px 16px',
                headLine: 'rgb(36, 36, 46)',
                tile: 'none',
                titleSize: '15px',
                titleWeight: '700',
                target: [24, 24],
                icon: [16, 16],
                crossColor: 'rgb(139, 139, 148)',
                targetTop: 12,
                targetEnd: 15,
                iconCentred: true,
            });
            await page.keyboard.press('Escape');
            await expect(dialog).toBeHidden();

            // A dialog with buttons: the confirmation of « Clear EPG data ».
            await openSettings(page);
            await openSettingsSection(page, 'epg');
            await page
                .getByRole('button', { name: 'Clear EPG data', exact: true })
                .click();
            const confirm = page.locator('mat-dialog-container');
            await expect(confirm.locator('.app-dialog__footer')).toBeVisible();
            await expect(confirm.locator('.mat-mdc-dialog-surface')).toHaveCSS(
                'transform',
                'none'
            );
            await page.screenshot({
                animations: 'disabled',
                path: test.info().outputPath('coque-confirmation.png'),
            });
            expect
                .soft(
                    await confirm.evaluate((container) => {
                        const css = (selector: string) =>
                            getComputedStyle(
                                container.querySelector(selector) as HTMLElement
                            );
                        return {
                            body: css('.app-dialog__body').padding,
                            footer: css('.app-dialog__footer').padding,
                            footerLine: css('.app-dialog__footer')
                                .borderTopStyle,
                        };
                    })
                )
                .toEqual({
                    body: '16px 16px 0px',
                    footer: '14px 16px 16px',
                    footerLine: 'none',
                });
            await confirm
                .getByRole('button', { name: 'Cancel', exact: true })
                .click();
            await expect(confirm).toHaveCount(0);
        } finally {
            if (app) await closeElectronApp(app);
            await m3u.close();
        }
    });

    test('wraps an unbreakable heading before it reaches the close button', async ({
        dataDir,
    }) => {
        const m3u = await serveUnbreakableChannel();
        let app: Awaited<ReturnType<typeof launchElectronApp>> | undefined;
        try {
            app = await launchElectronApp(dataDir);
            const dialog = await openChannelDetails(app, m3u.resourceUrl);
            await expect(dialog.locator('.app-dialog__title')).toBeVisible();
            await expect(dialog.locator('.mat-mdc-dialog-surface')).toHaveCSS(
                'transform',
                'none'
            );
            const geometry = await dialog.evaluate((container) => {
                const title = container.querySelector(
                    '.app-dialog__title'
                ) as HTMLElement;
                const close = container.querySelector(
                    '.app-dialog__close'
                ) as HTMLElement;
                const header = container.querySelector(
                    '.app-dialog__header'
                ) as HTMLElement;
                const titleBox = title.getBoundingClientRect();
                return {
                    lines: Math.round(
                        titleBox.height /
                            parseFloat(getComputedStyle(title).lineHeight)
                    ),
                    titleRight: titleBox.right,
                    closeLeft: close.getBoundingClientRect().left,
                    headerRight: header.getBoundingClientRect().right,
                    overflows: title.scrollWidth > title.clientWidth + 1,
                };
            });

            expect(geometry.lines).toBeGreaterThan(1);
            expect(geometry.overflows).toBe(false);
            expect(geometry.titleRight).toBeLessThanOrEqual(geometry.closeLeft);
            expect(geometry.titleRight).toBeLessThanOrEqual(
                geometry.headerRight
            );
        } finally {
            if (app) await closeElectronApp(app);
            await m3u.close();
        }
    });

    test('breaks an unbreakable address inside its frame in a narrow window', async ({
        dataDir,
    }) => {
        // The address of a stream is one word of two hundred letters: it wraps
        // inside its frame, « Copy » stays in the box beside it, and nothing
        // scrolls sideways. « Copy » is never pressed: the clipboard is the
        // one of whoever runs the test.
        const m3u = await serveUnbreakableChannel();
        let app: Awaited<ReturnType<typeof launchElectronApp>> | undefined;
        try {
            app = await launchElectronApp(dataDir);
            const dialog = await openChannelDetails(app, m3u.resourceUrl);
            const row = dialog
                .locator('.channel-dialog__row')
                .filter({ hasText: UNBREAKABLE_URL });
            await expect(row).toHaveCount(1);
            await expect(
                row.getByRole('button', { name: 'Copy stream URL' })
            ).toBeVisible();

            const geometry = await row.evaluate((element) => {
                const pick = (selector: string) =>
                    element.querySelector(selector) as HTMLElement;
                const body = element.closest(
                    'mat-dialog-content'
                ) as HTMLElement;
                const value = pick('dd');
                const frame = (
                    element.parentElement as HTMLElement
                ).getBoundingClientRect();
                return {
                    lines: Math.round(
                        value.getBoundingClientRect().height /
                            parseFloat(getComputedStyle(value).lineHeight)
                    ),
                    valueOverflows: value.scrollWidth > value.clientWidth + 1,
                    bodyOverflows: body.scrollWidth > body.clientWidth + 1,
                    buttonInside:
                        pick('button').getBoundingClientRect().right <=
                        frame.right,
                };
            });
            expect(geometry.lines).toBeGreaterThan(1);
            expect(geometry).toMatchObject({
                valueOverflows: false,
                bodyOverflows: false,
                buttonInside: true,
            });
        } finally {
            if (app) await closeElectronApp(app);
            await m3u.close();
        }
    });
});
