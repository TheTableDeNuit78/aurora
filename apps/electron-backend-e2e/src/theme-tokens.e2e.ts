import type { Locator, Page } from '@playwright/test';
import {
    closeElectronApp,
    createMutableTextServer,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    test,
} from './electron-test-fixtures';

const epgFixtureXml = `<?xml version="1.0" encoding="UTF-8"?>
<tv>
  <channel id="guide-news">
    <display-name>Guide News</display-name>
  </channel>
  <programme start="20260328070000 +0000" stop="20260328080000 +0000" channel="guide-news">
    <title>Guide Bulletin</title>
  </programme>
</tv>
`;

/** The surface, hairline and corner of a framed element. */
async function frame(locator: Locator) {
    return locator.evaluate((el) => {
        const style = getComputedStyle(el);
        return {
            background: style.backgroundColor,
            border: style.borderTopColor,
            radius: style.borderTopLeftRadius,
        };
    });
}

/**
 * WCAG contrast between an element's outline colour and the fill inside it,
 * both composited over the backgrounds behind the field.
 */
async function outlineContrast(
    outline: Locator,
    fillSelector: string
): Promise<number> {
    return outline.evaluate((el, selector) => {
        const ctx = document.createElement('canvas').getContext('2d')!;
        const field = el.closest('mat-form-field')!;
        const layers = [
            getComputedStyle(field.querySelector(selector)!).backgroundColor,
        ];
        for (let node = field.parentElement; node; node = node.parentElement) {
            layers.unshift(getComputedStyle(node).backgroundColor);
        }
        const paint = (colors: string[]) => {
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, 1, 1);
            for (const color of colors) {
                ctx.fillStyle = color;
                ctx.fillRect(0, 0, 1, 1);
            }
            const [r, g, b] = Array.from(
                ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)
            ).map((channel) => {
                const c = channel / 255;
                return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const fill = paint(layers);
        const line = paint([...layers, getComputedStyle(el).borderTopColor]);
        return (Math.max(fill, line) + 0.05) / (Math.min(fill, line) + 0.05);
    }, fillSelector);
}

/**
 * Resolves a CSS color (including var() and color-mix()) the way the given
 * property serializes it, so it compares with a computed `color` or
 * `backgroundColor`.
 */
async function resolveColor(
    page: Page,
    value: string,
    property: 'color' | 'backgroundColor' = 'color'
): Promise<string> {
    return page.evaluate(
        ({ css, prop }) => {
            const probe = document.createElement('div');
            probe.style[prop] = css;
            document.body.appendChild(probe);
            const color = getComputedStyle(probe)[prop];
            probe.remove();
            return color;
        },
        { css: value, prop: property }
    );
}

async function systemVariable(page: Page, name: string): Promise<string> {
    return page.evaluate(
        (variable) =>
            getComputedStyle(document.body).getPropertyValue(variable).trim(),
        name
    );
}

test.describe('Theme tokens', () => {
    test('@theme @electron declares Material system variables and applies app token overrides in Aurora', async ({
        dataDir,
    }) => {
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await openSettings(page);

            await openSettingsSection(page, 'general');

            // The legacy define-theme config never emits these; app
            // styles that read them used to resolve to nothing.
            for (const variable of [
                '--mat-sys-surface',
                '--mat-sys-on-surface',
                '--mat-sys-outline-variant',
                '--mat-sys-error',
                '--mat-sys-corner-medium',
                '--mat-sys-body-medium',
            ]) {
                expect(
                    await systemVariable(page, variable),
                    `${variable} in Aurora`
                ).not.toBe('');
            }

            // The dark surface belongs to the app host. A component that
            // carries `dark-theme` for its tokens (the diagnostic's
            // alternative sources) keeps its own.
            const backgrounds = await page.evaluate(() => {
                const nested = document.createElement('div');
                nested.className = 'dark-theme';
                nested.style.background = 'rgb(22, 27, 36)';
                document.body.appendChild(nested);
                const result = {
                    nested: getComputedStyle(nested).backgroundColor,
                    body: getComputedStyle(document.body).backgroundColor,
                };
                nested.remove();
                return result;
            });
            expect(backgrounds.nested, 'nested in Aurora').toBe(
                'rgb(22, 27, 36)'
            );
            expect(backgrounds.body).toBe(
                await resolveColor(page, 'var(--mat-sys-surface)')
            );

            // Form-field overrides must reach Material's --mat-* tokens
            // (the retired --mdc-* names were ignored): the outline takes
            // the app's 10px shape instead of the 4px M3 default. A
            // typed field draws its own line (`_text-field.scss`): the
            // settings selects keep Material's.
            const outline = page
                .locator(
                    'mat-form-field.mat-form-field-appearance-outline:has(mat-select) .mdc-notched-outline__leading'
                )
                .first();
            await expect(outline).toBeVisible();
            await expect
                .poll(() =>
                    outline.evaluate(
                        (el) => getComputedStyle(el).borderTopLeftRadius
                    )
                )
                .toBe('10px');
            // The outline is the field's only boundary (WCAG 1.4.11).
            await expect
                .poll(
                    () =>
                        outlineContrast(outline, '.mat-mdc-text-field-wrapper'),
                    'field outline contrast in Aurora'
                )
                .toBeGreaterThanOrEqual(3);

            // Material renders a floated label at 75% of the field's
            // text; the name over a typed field (`_text-field.scss`) must
            // stay legible, in use or not. A row title names the settings
            // selects and the TMDB key: the Firebase fields, side by
            // side, keep their own.
            await openSettingsSection(page, 'backup');
            const field = page
                .locator('#firebase-backup mat-form-field')
                .first();
            const name = field.locator('.mdc-floating-label');
            const nameSize = () =>
                name.evaluate((el) => {
                    const style = getComputedStyle(el);
                    const scale = new DOMMatrixReadOnly(style.transform).a;
                    return parseFloat(style.fontSize) * scale;
                });
            await expect(name).toBeVisible();
            await expect
                .poll(nameSize, 'field name size in Aurora')
                .toBeGreaterThanOrEqual(11);
            await field.locator('input').focus();
            await expect(name).toHaveClass(/mdc-floating-label--float-above/);
            await expect
                .poll(nameSize, 'name in use in Aurora')
                .toBeGreaterThanOrEqual(11);

            // The typography tokens carry the font stack through
            // --app-font-family. A dangling var() voids the whole `font`
            // shorthand; body text would still inherit the same family,
            // so check the token's own size and weight.
            expect(
                await page.evaluate(() => {
                    const probe = document.createElement('span');
                    probe.style.font = 'var(--mat-sys-label-small)';
                    document.body.appendChild(probe);
                    const style = getComputedStyle(probe);
                    const font = {
                        family: style.fontFamily,
                        size: Math.round(parseFloat(style.fontSize)),
                        weight: style.fontWeight,
                    };
                    probe.remove();
                    return font;
                }),
                'label-small typography in Aurora'
            ).toEqual({
                family: expect.stringMatching(/^"?Familjen Grotesk"?,/),
                size: 11,
                weight: '500',
            });
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@theme @electron destructive actions name the action and use the danger tint', async ({
        dataDir,
    }) => {
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await openSettings(page);
            await openSettingsSection(page, 'epg');

            const dangerText = await resolveColor(
                page,
                'var(--app-danger-text)'
            );
            const dangerSurface = await resolveColor(
                page,
                'var(--app-danger-surface)',
                'backgroundColor'
            );
            const trigger = page.getByRole('button', {
                name: 'Clear EPG data',
                exact: true,
            });
            // The `warn` color input was a no-op with M3: the trigger
            // rendered in the primary color. The kit draws a destructive
            // button as a red tint, never a solid error fill, and the
            // outlined trigger carries the same tint as a filled one.
            await expect
                .poll(() =>
                    trigger.evaluate((el) => getComputedStyle(el).color)
                )
                .toBe(dangerText);
            await expect
                .poll(() =>
                    trigger.evaluate(
                        (el) => getComputedStyle(el).backgroundColor
                    )
                )
                .toBe(dangerSurface);
            await trigger.click();

            const dialog = page.locator('mat-dialog-container');
            await expect(dialog).toBeVisible();
            await expect(
                dialog.getByRole('button', { name: 'Yes' })
            ).toHaveCount(0);
            const confirm = dialog.getByTestId('confirm-dialog-confirm');
            await expect(confirm).toHaveText('Clear EPG data');
            await expect(confirm).toHaveClass(/app-destructive-button/);
            await expect
                .poll(() =>
                    confirm.evaluate(
                        (el) => getComputedStyle(el).backgroundColor
                    )
                )
                .toBe(dangerSurface);
            await expect
                .poll(() =>
                    confirm.evaluate((el) => getComputedStyle(el).color)
                )
                .toBe(dangerText);

            await dialog
                .getByRole('button', { name: 'Cancel', exact: true })
                .click();
            await expect(dialog).toBeHidden();
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@theme @electron toasts share the dialog frame in Aurora', async ({
        dataDir,
    }) => {
        const epgServer = await createMutableTextServer(epgFixtureXml, {
            contentType: 'application/xml; charset=utf-8',
            resourcePath: '/guide.xml',
        });
        try {
            await withFloatingSurfaces(dataDir, epgServer.resourceUrl);
        } finally {
            await epgServer.close();
        }
    });
});

/**
 * Launches the app with one guide source and measures the dialog and a toast
 * in Aurora.
 */
async function withFloatingSurfaces(
    dataDir: string,
    guideUrl: string
): Promise<void> {
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await openSettings(page);
        await openSettingsSection(page, 'epg');
        await page.getByRole('button', { name: 'Add EPG source' }).click();
        await page.locator('.epg-source-row input').first().fill(guideUrl);

        // The old app's box and toast (`_theme-palettes.scss`): the same
        // surface and line, each its own corner.
        const surface = await resolveColor(
            page,
            'var(--app-dialog-bg)',
            'backgroundColor'
        );
        const hairline = await resolveColor(page, 'var(--app-dialog-edge)');

        // The dialog, and the toast its confirmation leaves behind.
        await page
            .getByRole('button', {
                name: 'Clear EPG data',
                exact: true,
            })
            .click();
        const dialogSurface = page.locator(
            'mat-dialog-container .mat-mdc-dialog-surface'
        );
        await expect(dialogSurface).toBeVisible();
        await expect
            .poll(() => frame(dialogSurface), {
                message: 'dialog frame in Aurora',
            })
            .toEqual({
                background: surface,
                border: hairline,
                radius: '18px',
            });
        await page
            .locator('mat-dialog-container')
            .getByTestId('confirm-dialog-confirm')
            .click();

        const toast = page.locator(
            '.mat-mdc-snack-bar-container .mat-mdc-snackbar-surface'
        );
        await expect(toast).toBeVisible();
        await expect
            .poll(() => frame(toast), {
                message: 'toast frame in Aurora',
            })
            .toEqual({
                background: surface,
                border: hairline,
                radius: '9px',
            });
        expect(
            await toast
                .locator('.mdc-snackbar__label')
                .evaluate((el) => getComputedStyle(el).fontSize)
        ).toBe('13.5px');
        await expect(toast).toBeHidden({ timeout: 10_000 });
    } finally {
        await closeElectronApp(app);
    }
}
