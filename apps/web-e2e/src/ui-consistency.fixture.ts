import type { Locator, Page } from '@playwright/test';
import sharp from 'sharp';
import { expect } from './fixtures';

export async function applyUiTheme(page: Page, dark: boolean) {
    await page.evaluate((dark) => {
        document.body.dataset['appTheme'] = dark ? 'dark' : 'light';
        document.body.classList.toggle('dark-theme', dark);
        document.body.classList.toggle('light-theme', !dark);
    }, dark);
}

/** Sample the real gradient behind the text, then composite its foreground
 * opacity. Hiding only the text preserves the row's current/hover background. */
export async function rasterTextContrast(text: Locator): Promise<number> {
    await expect(text).toBeVisible();
    const style = await text.evaluate((element) => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = getComputedStyle(element).color;
        ctx.fillRect(0, 0, 1, 1);
        const color = Array.from(ctx.getImageData(0, 0, 1, 1).data);
        for (
            let node: Element | null = element;
            node;
            node = node.parentElement
        ) {
            color[3] *= Number(getComputedStyle(node).opacity);
        }
        const inline = element.getAttribute('style');
        (element as HTMLElement).style.visibility = 'hidden';
        return { color, inline };
    });
    let screenshot: Buffer;
    try {
        const clip = await text.boundingBox();
        if (!clip) throw new Error('Text has no layout box');
        screenshot = await text
            .page()
            .screenshot({ clip, animations: 'disabled' });
    } finally {
        await text.evaluate((element, inline) => {
            if (inline === null) element.removeAttribute('style');
            else element.setAttribute('style', inline);
        }, style.inline);
    }
    const { data, info } = await sharp(screenshot)
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
    const luminance = (rgb: number[]) => {
        const linear = rgb.map((v) => {
            const s = v / 255;
            return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        });
        return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
    };
    const ratios: number[] = [];
    for (const fraction of [0.2, 0.5, 0.8]) {
        const offset =
            (Math.floor(info.height / 2) * info.width +
                Math.floor(info.width * fraction)) *
            info.channels;
        const background = Array.from(data.subarray(offset, offset + 3));
        const alpha = style.color[3] / 255;
        const foreground = background.map(
            (v, i) => style.color[i] * alpha + v * (1 - alpha)
        );
        const a = luminance(foreground),
            b = luminance(background);
        ratios.push((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05));
    }
    return Math.min(...ratios);
}

/** Every visible action and segment label must fit; clipped translated copy
 * is a failure even when its button's outer box happens to fit the header. */
export async function expectCollectionFits(page: Page) {
    const problems = await page
        .locator('.collection-header')
        .evaluate((header) => {
            const bounds = header.getBoundingClientRect();
            const errors: string[] = [];
            // A red names what is too wide: the header's widths, then each
            // part's (R3-web-avant, 30 Nov 2026).
            if (header.scrollWidth > header.clientWidth + 1)
                errors.push(
                    `header overflow: ${header.scrollWidth} > ${header.clientWidth} (${[
                        ...header.querySelectorAll(
                            ':scope > *, .collection-header-actions > *'
                        ),
                    ]
                        .map(
                            (part) =>
                                `${part.className || part.tagName} ${Math.round(part.getBoundingClientRect().width)}`
                        )
                        .join(', ')})`
                );
            // The page's title keeps its whole word: C200's field squeezed
            // « Favorites » to 0 px at 390 px (R3-web-avant, 30 Nov 2026).
            const title = header.querySelector('.collection-title');
            if (title && title.scrollWidth > title.clientWidth + 1)
                errors.push(
                    `title clipped: ${title.scrollWidth} > ${title.clientWidth}`
                );
            for (const element of header.querySelectorAll(
                'button, .mat-button-toggle-label-content'
            )) {
                const box = element.getBoundingClientRect();
                if (!box.width || !box.height) continue;
                if (box.left < bounds.left - 1 || box.right > bounds.right + 1)
                    errors.push(`outside: ${element.textContent?.trim()}`);
                // Material icon buttons have an invisible touch target;
                // only text labels must fit their own content box.
                if (
                    element.matches('.mat-button-toggle-label-content') &&
                    element.scrollWidth > element.clientWidth + 1
                )
                    errors.push(`clipped: ${element.textContent?.trim()}`);
            }
            return errors;
        });
    expect(problems).toEqual([]);
}

/** The bar's search fits the window at every width (R3-loupe-620, 30 Nov
 * 2026). A red names each box that leaves the window and its parents' edges.
 * Judged once settled: crossing 640 px unfolds the field over 220 ms (its
 * width and margin transitions), and a capture taken meanwhile showed it
 * 46 px past the edge, its folded margin, the palette's bolt cut. */
export async function expectWorkspaceHeaderFits(page: Page) {
    await page.evaluate(() =>
        Promise.all(
            document
                .getAnimations()
                .filter((animation) => animation instanceof CSSTransition)
                .map((animation) => animation.finished.catch(() => undefined))
        )
    );
    const problems = await page.evaluate(() => {
        const errors: string[] = [];
        const limit = document.documentElement.clientWidth;
        const field = document.querySelector(
            'app-workspace-shell-header .search-field'
        );
        if (!field) return errors;
        const edges = (node: Element) => {
            const box = node.getBoundingClientRect();
            const name = String(node.className).split(' ')[0];
            return `${node.tagName.toLowerCase()}${name ? `.${name}` : ''} ${Math.round(box.left)}-${Math.round(box.right)}`;
        };
        for (const node of [
            field,
            ...field.querySelectorAll('.search-box, input, button'),
        ]) {
            const box = node.getBoundingClientRect();
            if (!box.width || (box.left >= -1 && box.right <= limit + 1))
                continue;
            const chain: string[] = [];
            for (
                let parent: Element | null = node;
                parent && parent !== document.body;
                parent = parent.parentElement
            )
                chain.push(edges(parent));
            errors.push(`outside ${limit} px: ${chain.join(' < ')}`);
        }
        return errors;
    });
    expect(problems).toEqual([]);
}

export async function selectUiLanguage(
    page: Page,
    // Aurora ships English and French only (Hugo, 16 nov. 2026).
    language: 'en' | 'fr'
) {
    await page.goto('/workspace/settings/general');
    await page.locator('[data-test-id="select-language"]').click();
    const option = page.locator(`[data-test-id="${language}"]`);
    // The form decides whether saving is needed, not <html lang>: until
    // Angular bootstraps, which can end after `load` (a connected source
    // server loads its sync runtime first), the document still carries
    // index.html's static lang, French since Aurora's first-start language.
    const alreadySelected =
        (await option.getAttribute('aria-selected')) === 'true';
    await option.click();
    const save = page.locator('[data-test-id="save-settings"]');
    if (!alreadySelected) {
        await expect(save).toBeEnabled();
        await save.click();
        await expect(save).toBeHidden();
    }
    await expect(page.locator('html')).toHaveAttribute('lang', language);
}
