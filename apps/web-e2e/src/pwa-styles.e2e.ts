import { expect, test } from './fixtures';

// eslint-disable-next-line playwright/no-skipped-test -- Static PWA assertions require the built service worker artifact.
test.skip(
    process.env['IPTVNATOR_E2E_STATIC_PWA'] !== '1',
    'Static PWA stylesheet regression test only runs against the built PWA output.'
);

test('@pwa @pwa-static PWA build applies the full stylesheet under CSP', async ({
    page,
}) => {
    const cspConsoleErrors: string[] = [];
    page.on('console', (message) => {
        if (
            message.type() === 'error' &&
            /content security policy|inline event handler|onload/i.test(
                message.text()
            )
        ) {
            cspConsoleErrors.push(message.text());
        }
    });

    await page.goto('/');

    const stylesheetLinks = page.locator('link[rel="stylesheet"]');
    await expect(stylesheetLinks.first()).toBeAttached();

    const stylesheetMedia = await stylesheetLinks.evaluateAll((links) =>
        links.map((link) => ({
            href: link.getAttribute('href'),
            media: link.getAttribute('media'),
        }))
    );

    const appStylesheet = stylesheetMedia.find((link) =>
        /(?:^|\/)styles-.*\.css$/.test(link.href ?? '')
    );
    expect(appStylesheet).toBeDefined();
    expect(appStylesheet?.media).not.toBe('print');

    // C99 A (Hugo, 20 Nov 2026): no icon font. Each <mat-icon> draws the
    // lucide <svg> of the registry (libs/ui/icons), under the same CSP.
    const icon = page.locator('mat-icon[data-mat-icon-type="svg"]').first();
    await expect(icon).toBeVisible();
    const drawing = icon.locator(':scope > svg');
    await expect(drawing).toHaveCount(1);
    await expect
        .poll(() =>
            drawing.evaluate((svg) => {
                const box = svg.getBoundingClientRect();
                return Math.min(box.width, box.height);
            })
        )
        .toBeGreaterThan(0);
    await expect(
        drawing.locator('path, circle, rect, line, polyline').first()
    ).toBeAttached();

    const fontFamilies = await page.evaluate(() => {
        const families: string[] = [];
        document.fonts.forEach((face) =>
            families.push(face.family.replace(/["']/g, '').toLowerCase())
        );
        return families;
    });
    expect(fontFamilies).not.toContain('material icons');
    await expect(
        page.locator('.material-icons, .mat-ligature-font')
    ).toHaveCount(0);

    const ngswResponse = await page.request.get('/ngsw.json');
    await expect(ngswResponse).toBeOK();

    const ngswManifest = (await ngswResponse.json()) as {
        assetGroups?: Array<{ urls?: string[] }>;
    };
    const cachedUrls = ngswManifest.assetGroups?.flatMap(
        (assetGroup) => assetGroup.urls ?? []
    );

    expect(cachedUrls).toEqual(
        expect.arrayContaining([expect.stringMatching(/^(?:\.\/|\/)media\//)])
    );
    expect(cspConsoleErrors).toEqual([]);
});
