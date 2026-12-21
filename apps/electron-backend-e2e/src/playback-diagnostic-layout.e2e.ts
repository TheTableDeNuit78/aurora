import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator } from '@playwright/test';
import {
    buildM3uContent,
    channelItemByTitle,
    closeElectronApp,
    createMutableTextServer,
    expect,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    test,
    workspaceRoot,
} from './electron-test-fixtures';

import { pageCopies } from './e2e-locks';

/**
 * Layout of the playback diagnostic banner in the M3U inline player, which
 * sits above the EPG panel and is about 400px tall in the default window.
 *
 * Each locale's panel text and card labels are written into the rendered
 * banner instead of being reached through the cards. Since
 * 3R-LECTEURS-HTML5-SEUL-F5 no card opens MPV or VLC: their labels, then the
 * "player started" line under the hint, left this measure with their texts
 * (3R-TRADUCTIONS-MORTES-F4).
 */

const I18N_DIR = join(workspaceRoot, 'apps/web/src/assets/i18n');

/** Every label the view util can put on a card (playback-recommendation-view.util.ts). */
const CARD_LABEL_KEYS = ['ACTION_RETRY'] as const;

type LocaleTexts = {
    locale: string;
    /** Every label a card can show, in this locale. */
    labels: string[];
    /** English panel strings paired with this locale's translation. */
    translations: [english: string, translated: string][];
};

type CardLayout = {
    /** Text nodes on the banner that have a translation key. */
    translatedNodes: number;
    /** Translated text nodes inside the card hints. */
    translatedHints: number;
    /** Labels whose text is wider than their box (ellipsized or overflowing). */
    truncated: string[];
    /** Texts whose banner content leaves the visible banner box. */
    clipped: string[];
    /** Texts whose content was taller than the player, so the banner scrolled. */
    scrolled: number;
};

/** The diagnostics strings of one locale file, keyed by their dotted path. */
function readDiagnosticStrings(file: string): Map<string, string> {
    const strings = new Map<string, string>();
    const collect = (value: unknown, path: string): void => {
        if (typeof value === 'string') {
            strings.set(path, value);
        } else if (value && typeof value === 'object') {
            for (const [key, child] of Object.entries(value)) {
                collect(child, path ? `${path}.${key}` : key);
            }
        }
    };
    collect(
        JSON.parse(readFileSync(join(I18N_DIR, file), 'utf8'))
            .PLAYBACK_DIAGNOSTICS,
        ''
    );
    return strings;
}

function localeTexts(): LocaleTexts[] {
    const english = readDiagnosticStrings('en.json');
    return readdirSync(I18N_DIR)
        .filter((file) => file.endsWith('.json'))
        .map((file) => {
            const strings = readDiagnosticStrings(file);
            return {
                locale: file.replace(/\.json$/, ''),
                // U1: the one player name a card can say (« Embedded MPV »
                // stood in for the longest before).
                labels: CARD_LABEL_KEYS.map((key) =>
                    (strings.get(key) ?? '').replace('{{player}}', 'HTML5')
                ),
                translations: [...english].map(([key, value]) => [
                    value,
                    strings.get(key) ?? value,
                ]),
            };
        });
}

/**
 * Translates the banner into each locale, puts every card label of that
 * locale into every card, and reports truncated labels and any content
 * outside the banner's visible box at the top of the scroll range and, when
 * the banner scrolls, at its end.
 */
async function measureLocales(
    banner: Locator,
    locales: LocaleTexts[]
): Promise<CardLayout> {
    return banner.evaluate((element, entries) => {
        const cards = Array.from(
            element.querySelectorAll<HTMLElement>(
                '.web-player-diagnostic__player-card'
            )
        );
        const labels = cards.map(
            (card) =>
                card.querySelector<HTMLElement>(
                    '.web-player-diagnostic__player-label'
                ) as HTMLElement
        );
        const originalLabels = labels.map((label) => label.textContent);
        // The rest of the banner's text, rendered in English by the app.
        const panelText: { node: Text; english: string; original: string }[] =
            [];
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const text = node as Text;
            const english = text.data.trim();
            if (english && !labels.some((label) => label.contains(text))) {
                panelText.push({ node: text, english, original: text.data });
            }
        }
        const content = element.querySelector(
            '.web-player-diagnostic__content'
        ) as HTMLElement;
        const isInside = (): boolean => {
            const box = element.getBoundingClientRect();
            const rect = content.getBoundingClientRect();
            return rect.top >= box.top - 0.5 && rect.bottom <= box.bottom + 0.5;
        };
        const isLastLineVisible = (): boolean => {
            const box = element.getBoundingClientRect();
            const last = content.lastElementChild as HTMLElement;
            return last.getBoundingClientRect().bottom <= box.bottom + 0.5;
        };

        const layout = {
            clipped: [] as string[],
            scrolled: 0,
            translatedNodes: Number.POSITIVE_INFINITY,
            translatedHints: Number.POSITIVE_INFINITY,
            truncated: [] as string[],
        };
        for (const entry of entries.flatMap((locale) =>
            locale.labels.map((label) => ({ ...locale, label }))
        )) {
            const translations = new Map(entry.translations);
            let translatedNodes = 0;
            let translatedHints = 0;
            for (const text of panelText) {
                const translated = translations.get(text.english);
                if (translated === undefined) continue;
                text.node.data = translated;
                translatedNodes += 1;
                if (
                    text.node.parentElement?.closest(
                        '.web-player-diagnostic__player-hint'
                    )
                ) {
                    translatedHints += 1;
                }
            }
            layout.translatedNodes = Math.min(
                layout.translatedNodes,
                translatedNodes
            );
            layout.translatedHints = Math.min(
                layout.translatedHints,
                translatedHints
            );
            const name = `${entry.locale}: ${entry.label}`;
            labels.forEach((label) => (label.textContent = entry.label));
            element.scrollTop = 0;
            if (labels.some((label) => label.scrollWidth > label.clientWidth)) {
                layout.truncated.push(name);
            }
            const scrolls = element.scrollHeight > element.clientHeight;
            if (!scrolls) {
                if (!isInside()) layout.clipped.push(name);
                continue;
            }
            layout.scrolled += 1;
            const topVisible =
                content.getBoundingClientRect().top >=
                element.getBoundingClientRect().top - 0.5;
            element.scrollTop = element.scrollHeight;
            if (!topVisible || !isLastLineVisible()) {
                layout.clipped.push(name);
            }
        }

        element.scrollTop = 0;
        panelText.forEach((text) => (text.node.data = text.original));
        labels.forEach(
            (label, index) => (label.textContent = originalLabels[index])
        );
        return layout;
    }, locales);
}

/** The EPG panel animates its height when the viewport height changes. */
async function waitForStableBox(locator: Locator): Promise<void> {
    await expect
        .poll(() =>
            locator.evaluate(async (element) => {
                const before = element.getBoundingClientRect();
                await new Promise((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(resolve))
                );
                const after = element.getBoundingClientRect();
                return (
                    before.width === after.width &&
                    before.height === after.height
                );
            })
        )
        .toBe(true);
}

test('@electron @m3u @playback diagnostic cards keep every locale label visible in short inline players', async ({
    dataDir,
}) => {
    const server = await createMutableTextServer(
        'This fixture declares Matroska without playable media bytes.\n',
        { contentType: 'video/x-matroska', resourcePath: '/broken.mkv' }
    );
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;

    try {
        const playlist = join(dataDir, 'diagnostic-layout.m3u');
        writeFileSync(
            playlist,
            buildM3uContent([
                { name: 'Unsupported MKV', url: server.resourceUrl },
            ])
        );
        await importM3uPlaylistFromNativeDialog(app, playlist);
        await channelItemByTitle(page, 'Unsupported MKV').first().click();

        const banner = page.getByTestId('playback-diagnostic-banner');
        // 3R-DIAG-CONTENEUR-PAR-EXTENSION-F5: a file never read keeps the
        // container verdict, told without a guess and without MPV, VLC or
        // IINA, which the app no longer has.
        await expect(banner).toContainText('This file could not be opened', {
            timeout: 20_000,
        });
        await expect(banner).not.toContainText(/MPV|VLC|IINA/);
        // 3R-LECTEURS-HTML5-SEUL-F5: no MPV or VLC card; the retry card
        // (`playback-retry`) is the only card left (no other source in this
        // playlist), measured below.
        await expect(banner.getByTestId('playback-fallback-mpv')).toHaveCount(
            0
        );
        await expect(banner.getByTestId('playback-fallback-vlc')).toHaveCount(
            0
        );
        await expect(
            banner.getByTestId('playback-alternative-sources')
        ).toHaveCount(0);
        await expect(banner.getByTestId('playback-retry')).toBeVisible();
        await expect(
            banner.locator('.web-player-diagnostic__player-card')
        ).toHaveCount(1);

        const locales = localeTexts();
        const textCount = locales.length * CARD_LABEL_KEYS.length;
        expect(locales.length).toBeGreaterThan(1);

        // 1280x720 is the default window (a 760x404 player beside the channel
        // list); 1440 leaves the player just past the 760px breakpoint, where
        // window-sized padding used to squeeze the content until it overflowed.
        for (const viewport of [
            { width: 1280, height: 720 },
            { width: 1440, height: 720 },
        ]) {
            await page.setViewportSize(viewport);
            await waitForStableBox(banner);
            const box = await banner.boundingBox();
            expect(box?.height ?? 0).toBeLessThan(420);
            if (viewport.width === 1440) {
                expect(box?.width ?? 0).toBeGreaterThan(760);
            }

            // Aurora's look (3R-ECRANS-IPTVNATOR-TOUS-SUPPRIMER-OU-REFAIRE-F5):
            // centred in the player, the button in the app's own typeface.
            const look = await banner.evaluate((element) => {
                const part = (name: string) =>
                    element.querySelector(
                        `.web-player-diagnostic__${name}`
                    ) as HTMLElement;
                const font = (name: string) =>
                    getComputedStyle(part(name)).fontFamily;
                const around = element.getBoundingClientRect();
                const content = part('content').getBoundingClientRect();
                return {
                    left: content.left - around.left,
                    right: around.right - content.right,
                    top: content.top - around.top,
                    bottom: around.bottom - content.bottom,
                    retryFont: font('player-label'),
                    textFont: font('description'),
                };
            });
            expect(Math.abs(look.left - look.right)).toBeLessThanOrEqual(1);
            expect(Math.abs(look.top - look.bottom)).toBeLessThanOrEqual(1);
            expect(look.retryFont).toBe(look.textFont);

            const layout = await measureLocales(banner, locales);
            // The retry card's hint is one PLAYBACK_DIAGNOSTICS text, swapped
            // for each locale's (English when a locale lacks the key).
            expect(layout.translatedHints).toBe(1);
            // Badge, headline, description, the retry hint, three utilities
            // and at least the « Diagnostic code » detail label.
            expect(layout.translatedNodes).toBeGreaterThanOrEqual(8);
            expect(layout.truncated, `${viewport.width}px`).toEqual([]);
            expect(layout.clipped, `${viewport.width}px`).toEqual([]);
            // Short players get the compact layout, so all of it fits.
            expect(layout.scrolled, `${viewport.width}px`).toBe(0);
        }

        // A player shorter than its content scrolls from the top: nothing is
        // pushed above the scroll origin or left below the scroll range.
        await page.setViewportSize({ width: 1440, height: 460 });
        await waitForStableBox(banner);
        expect((await banner.boundingBox())?.width ?? 0).toBeGreaterThan(760);
        const shortLayout = await measureLocales(banner, locales);
        expect(shortLayout.truncated).toEqual([]);
        expect(shortLayout.clipped).toEqual([]);
        expect(shortLayout.scrolled).toBe(textCount);
    } finally {
        await closeElectronApp(app);
        await server.close();
    }
});

for (const engine of ['html5']) {
    test(`@electron @playback ${engine} diagnostics keep utilities readable in Aurora`, async ({
        dataDir,
    }, testInfo) => {
        const server = await createMutableTextServer('Unplayable fixture', {
            contentType: 'video/mp4',
            resourcePath: '/broken.mp4',
        });
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await openSettings(page);
            await openSettingsSection(page, 'playback');
            const playlist = join(dataDir, 'utility-contrast.m3u');
            writeFileSync(
                playlist,
                buildM3uContent([
                    { name: 'Broken fixture', url: server.resourceUrl },
                ])
            );
            await importM3uPlaylistFromNativeDialog(app, playlist);
            await channelItemByTitle(page, 'Broken fixture').first().click();
            if (engine === 'html5') {
                // Inject a native failure after HTML5's listeners attach;
                // codec support and error timing differ across platforms.
                await page
                    .locator('app-html-video-player video')
                    .evaluate((video) => {
                        Object.defineProperty(video, 'error', {
                            configurable: true,
                            value: {
                                code: 4,
                                message: 'E2E unsupported media',
                            },
                        });
                        video.dispatchEvent(new Event('error'));
                    });
            }
            const banner = page.getByTestId('playback-diagnostic-banner');
            await expect(banner).toBeVisible({ timeout: 20000 });
            const utilities = [
                banner.getByTestId('playback-copy-diagnostic'),
                banner.getByTestId('playback-copy-url'),
                banner.locator('summary'),
            ];
            // The app's own empty-screen button (libs/ui/styles/_empty-state.scss).
            await expect(
                page.getByRole('button', {
                    name: 'Open EPG settings',
                    exact: true,
                })
            ).toHaveCSS('border-top-left-radius', '9px');
            for (const utility of utilities) {
                await utility.scrollIntoViewIfNeeded();
                // Conservative upper bound for the panel's near-black and
                // the faint violet glow at its top.
                const ratio = await utility.evaluate((el) => {
                    const values = (
                        getComputedStyle(el).color.match(/[\d.]+/g) ?? []
                    ).map(Number);
                    const alpha = values[3] ?? 1;
                    const luminance = (rgb: number[]) =>
                        rgb
                            .map((v) => {
                                const s = v / 255;
                                return s <= 0.04045
                                    ? s / 12.92
                                    : ((s + 0.055) / 1.055) ** 2.4;
                            })
                            .reduce(
                                (sum, v, i) =>
                                    sum + v * [0.2126, 0.7152, 0.0722][i],
                                0
                            );
                    const bg = [40, 40, 40];
                    const fg = values
                        .slice(0, 3)
                        .map((v, i) => alpha * v + (1 - alpha) * bg[i]);
                    return (luminance(fg) + 0.05) / (luminance(bg) + 0.05);
                });
                expect(ratio).toBeGreaterThanOrEqual(4.5);
            }
            await page.screenshot({
                path: testInfo.outputPath('aurora-utilities.png'),
            });
            await utilities[0].click();
            await expect(
                banner.getByTestId('playback-copy-diagnostic-status')
            ).toContainText(/copied/i);
            // The report stayed in the page, off the machine's clipboard that
            // the person at it shares (e2e-clipboard.preload.cjs).
            const copies = await pageCopies(page);
            expect(copies).toHaveLength(1);
            expect(JSON.parse(copies[0])).toMatchObject({ app: 'Aurora' });
            await utilities[2].press('Enter');
            await expect(banner.locator('details')).toHaveAttribute('open', '');
            await page.setViewportSize({ width: 1280, height: 460 });
            await utilities[1].scrollIntoViewIfNeeded();
            await expect(utilities[1]).toBeInViewport();
        } finally {
            await closeElectronApp(app);
            await server.close();
        }
    });
}
