import { Locator, Page } from '@playwright/test';
import { toggleFavoriteForChannel } from './dashboard-e2e-flows';
import {
    closeElectronApp,
    expect,
    goToDashboard,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    test,
    waitForM3uCatalog,
    writeTemporaryM3uFile,
} from './electron-test-fixtures';

// The live favorites rail: the Home page has no « Recently used sources »
// rail any more (Hugo, 17 Nov 2026 at 21:13), and every rail is the same
// `lib-dashboard-rail`, with the same focus handling and test hooks.
const railId = 'dashboard-live-favorites-rail';
const cardCount = 4;
/** The rail's stable `data-test-id` hooks, as CSS selectors. */
const hooks = {
    viewport: `[data-test-id="${railId}-viewport"]`,
    track: `[data-test-id="${railId}-track"]`,
    card: `[data-test-id="${railId}-card"]`,
    cardLink: `[data-test-id="${railId}-card-link"]`,
};

/**
 * Sizes the rail's cards so the last one is half visible: the rail
 * overflows by less than a card, and Chromium skips its own focus scroll for
 * an element that already shows 32px or more. Returns the card width.
 */
async function makeLastCardHalfVisible(rail: Locator): Promise<number> {
    const width = await rail.evaluate(
        (section, { count, selectors }) => {
            const host = section.parentElement as HTMLElement;
            const viewport = section.querySelector(
                selectors.viewport
            ) as HTMLElement;
            const track = section.querySelector(selectors.track) as HTMLElement;
            const gap = parseFloat(getComputedStyle(track).columnGap) || 0;
            // count cards + (count - 1) gaps = viewport + half a card.
            const cardWidth = Math.floor(
                (viewport.clientWidth - gap * (count - 1)) / (count - 0.5)
            );
            // The card width itself: the cover-size setting is scaled down
            // to the old Aurora's 132px (×132/172) before it becomes one.
            // A channel track redefines it on itself (224px,
            // `channel-track-tokens`), so it is set on the track as well.
            host.style.setProperty('--rail-card-width', `${cardWidth}px`);
            track.style.setProperty('--rail-card-width', `${cardWidth}px`);
            track.scrollTo({ left: 0, behavior: 'auto' });
            return cardWidth;
        },
        { count: cardCount, selectors: hooks }
    );
    await expect
        .poll(() => lastCardVisibleWidth(rail))
        .toBeGreaterThan(Math.min(64, width / 4));
    return width;
}

/** Pixels of the last card inside the rail's visible viewport. */
function lastCardVisibleWidth(rail: Locator): Promise<number> {
    return rail.evaluate((section, selectors) => {
        const viewport = section
            .querySelector(selectors.viewport)
            ?.getBoundingClientRect();
        const cards = section.querySelectorAll(selectors.card);
        const card = cards[cards.length - 1]?.getBoundingClientRect();
        if (!viewport || !card) return 0;
        return (
            Math.min(card.right, viewport.right) -
            Math.max(card.left, viewport.left)
        );
    }, hooks);
}

async function lastCardFullyVisible(rail: Locator): Promise<boolean> {
    return rail.evaluate((section, selectors) => {
        const viewport = section
            .querySelector(selectors.viewport)
            ?.getBoundingClientRect();
        const cards = section.querySelectorAll(selectors.card);
        const card = cards[cards.length - 1]?.getBoundingClientRect();
        if (!viewport || !card) return false;
        return (
            card.left >= viewport.left - 1 && card.right <= viewport.right + 1
        );
    }, hooks);
}

function lastCardLinkFocused(page: Page): Promise<boolean> {
    return page.evaluate((selector) => {
        const links = document.querySelectorAll(selector);
        return document.activeElement === links[links.length - 1];
    }, hooks.cardLink);
}

/**
 * The old Aurora's channel card (`.chaineCard`,
 * `notes/ecrans-ancien/accueil.md`): `flex: 0 0 224px` with a 12px / 14px
 * padding, under `* { box-sizing: border-box }` — 224px in all, padding
 * included. Seen in the exe on 21 Nov 2026 at 18:35: 252px (224 + 2 × 14), the
 * cards of « En direct » and « Chaînes favorites » 28px wider than the old
 * ones.
 */
async function drawsCardsAsTheOldAuroraDid(cards: Locator): Promise<void> {
    const box = await cards.first().evaluate((card) => {
        const edges = () => {
            const r = card.getBoundingClientRect();
            const text = (
                card.querySelector('.rail__channel-meta') as HTMLElement
            ).getBoundingClientRect();
            return { r, text };
        };
        const plain = edges();
        const next = (
            card.nextElementSibling as HTMLElement
        ).getBoundingClientRect();
        const logo = (
            card.querySelector('.rail__channel-logo') as HTMLElement
        ).getBoundingClientRect();
        // A recently watched channel carries a ⋮ (30px, 4px from the
        // right edge): the same card, with its actions.
        card.classList.add('rail__card--has-actions');
        const withActions = edges();
        card.classList.remove('rail__card--has-actions');
        return {
            width: plain.r.width,
            gap: next.left - plain.r.right,
            logo: logo.width,
            textLeft: plain.text.left - plain.r.left,
            textRight: plain.r.right - plain.text.right,
            textRightWithActions: withActions.r.right - withActions.text.right,
        };
    });

    expect(box).toEqual({
        width: 224,
        gap: 18,
        logo: 40,
        // 14px of padding, the 40px logo, then 12px.
        textLeft: 14 + 40 + 12,
        // The padding alone; with the ⋮, its 4px + 30px and no more.
        textRight: 14,
        textRightWithActions: 4 + 30,
    });
}

test.describe('Dashboard channel rail', () => {
    test('@dashboard @electron draws a channel card 224px wide in all, reveals a partly hidden card on keyboard and programmatic focus, and keeps mouse clicks on it', async ({
        dataDir,
    }) => {
        const app = await launchElectronApp(dataDir);

        try {
            const names = Array.from(
                { length: cardCount },
                (_, index) => `Rail Focus Channel ${index + 1}`
            );
            const filePath = writeTemporaryM3uFile(
                dataDir,
                'rail-focus-channels.m3u',
                names.map((name, index) => ({
                    groupTitle: 'News',
                    name,
                    url: `https://streams.example.test/rail-${index + 1}.m3u8`,
                }))
            );
            await importM3uPlaylistFromNativeDialog(app, filePath);
            await waitForM3uCatalog(app.mainWindow);
            for (const name of names) {
                await toggleFavoriteForChannel(app.mainWindow, name);
            }

            await goToDashboard(app.mainWindow);
            const rail = app.mainWindow.getByTestId(railId);
            await expect(rail.locator(hooks.card)).toHaveCount(cardCount, {
                timeout: 20000,
            });
            const cardLinks = rail.locator(hooks.cardLink);

            // At their own width, before the focus part changes it.
            await drawsCardsAsTheOldAuroraDid(rail.locator(hooks.card));

            // Tab from the first card to the last card's link.
            await makeLastCardHalfVisible(rail);
            await cardLinks.first().focus();
            for (
                let presses = 0;
                presses < cardCount * 3 &&
                !(await lastCardLinkFocused(app.mainWindow));
                presses++
            ) {
                await app.mainWindow.keyboard.press('Tab');
            }
            expect(await lastCardLinkFocused(app.mainWindow)).toBe(true);
            await expect.poll(() => lastCardFullyVisible(rail)).toBe(true);

            // `focus()` from script after a mouse click elsewhere, starting
            // at the rail's start again.
            await rail.getByRole('heading').click();
            await rail.evaluate((section, selector) => {
                (document.activeElement as HTMLElement | null)?.blur();
                section
                    .querySelector(selector)
                    ?.scrollTo({ left: 0, behavior: 'auto' });
            }, hooks.track);
            await expect.poll(() => lastCardFullyVisible(rail)).toBe(false);
            await cardLinks.last().evaluate((link) => {
                (link as HTMLElement).focus();
            });
            await expect.poll(() => lastCardFullyVisible(rail)).toBe(true);

            // A mouse press focuses the link too; the rail must not slide it
            // away from under the pointer before the click lands.
            await rail.evaluate((section, selector) => {
                (document.activeElement as HTMLElement | null)?.blur();
                section
                    .querySelector(selector)
                    ?.scrollTo({ left: 0, behavior: 'auto' });
            }, hooks.track);
            await expect.poll(() => lastCardFullyVisible(rail)).toBe(false);
            // A point of the link that nothing covers: on a channel rail the
            // « Scroll right » chevron lies over the half-visible card.
            const pointer = await cardLinks.last().evaluate((link) => {
                const rect = link.getBoundingClientRect();
                const y = rect.top + rect.height / 2;
                for (let x = rect.left + 4; x < rect.right; x += 4) {
                    if (link.contains(document.elementFromPoint(x, y))) {
                        return { x, y };
                    }
                }
                throw new Error('No uncovered point on the last card link');
            });
            await app.mainWindow.mouse.move(pointer.x, pointer.y);
            await app.mainWindow.mouse.down();
            // What the press landed on and what took the focus, if not the link.
            const pressed = await app.mainWindow.evaluate(({ x, y }) => {
                const outline = (element: Element | null) =>
                    element ? element.outerHTML.slice(0, 160) : 'none';
                return `under the pointer: ${outline(
                    document.elementFromPoint(x, y)
                )} | focused: ${outline(document.activeElement)}`;
            }, pointer);
            expect(await lastCardLinkFocused(app.mainWindow), pressed).toBe(
                true
            );
            expect(
                await rail
                    .locator(hooks.track)
                    .evaluate((track) => track.scrollLeft)
            ).toBe(0);
            await app.mainWindow.mouse.up();
            await expect(app.mainWindow).not.toHaveURL(
                /\/workspace\/dashboard$/
            );
        } finally {
            await closeElectronApp(app);
        }
    });
});
