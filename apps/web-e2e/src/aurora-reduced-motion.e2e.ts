import type { Page, Request } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { createPwaMockIdentity } from './pwa-mock-state';
import {
    addXtreamPortal,
    interceptXtreamRequests,
} from './xtream-series-playback.fixture';

/**
 * When Windows turns its animations off, nothing moves on the four screens
 * (C162 c, Hugo, 28 Nov 2026 at 01:30: « 162 C »). The rule is
 * `apps/web/src/styles.scss` (« prefers-reduced-motion »): the old Aurora's
 * one rule (`styles.css:318-330`), better — the pseudo-elements, one
 * iteration, no smooth scroll. 54 of the 132 sheets that animate have no rule
 * of their own, so without it a hover on a card, a category's reload or a
 * sheet's rows still move.
 *
 * Every animation frame, the page lists `document.getAnimations()` — CSS
 * animations, CSS transitions and the ones the code starts — and keeps each
 * running one that lasts more than 1 ms. Under the rule every CSS one lasts
 * 0.001 ms; the code's own (head-glide, season-fade, layout-slide, the hero)
 * never start under prefers-reduced-motion. Its mutant: the rule taken out of
 * styles.scss, this test falls (28 Nov 2026, the 5th window).
 *
 * 5-TEMOIN-SANS-ANIMATIONS-PLUS-LENT-F3 (25 Dec 2026): under that rule every
 * element started a transition at each change of its style. Only those that name
 * one do now.
 *
 * 5-FAVORIS-RANGER-SANS-ANIMATIONS-CASSE-F6 (26 Dec 2026): under that rule a
 * channel dragged in Favoris stayed in the air, its new place lost. One is
 * dragged there, and lands.
 */
test.use({
    serviceWorkers: 'block',
    testIdAttribute: 'data-test-id',
    reducedMotion: 'reduce',
    viewport: { width: 1600, height: 900 },
});

type Moved = {
    type: string;
    name: string;
    target: string;
    ms: string;
};

/** Installed before every page: the running animations longer than 1 ms. */
function watchAnimations(): void {
    const w = window as unknown as { __moved: Moved[] };
    w.__moved = [];
    const seen = new Set<string>();
    const describeTarget = (el: Element | null | undefined): string => {
        if (!el) return '?';
        const cls =
            typeof el.className === 'string' && el.className.trim()
                ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.')
                : '';
        return el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + cls;
    };
    const tick = (): void => {
        for (const a of document.getAnimations()) {
            if (a.playState !== 'running') continue;
            const effect = a.effect as KeyframeEffect | null;
            const timing = effect?.getComputedTiming();
            const active = Number(timing?.activeDuration ?? 0);
            if (!(active > 1)) continue;
            const anim = a as Animation & {
                animationName?: string;
                transitionProperty?: string;
            };
            const name =
                anim.animationName ?? anim.transitionProperty ?? a.id ?? '';
            const target =
                describeTarget(effect?.target) + (effect?.pseudoElement ?? '');
            const key = `${a.constructor.name}|${name}|${target}`;
            if (seen.has(key)) continue;
            seen.add(key);
            w.__moved.push({
                type: a.constructor.name,
                name,
                target,
                ms: Number.isFinite(active) ? String(Math.round(active)) : '∞',
            });
        }
        requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
}

/**
 * Every request of the screen over — its lists, its posters, its fonts —
 * before the hunt: a poster that lands late starts its own fade, and no one
 * element says « all of it is in ». One that never ends is named: once out
 * of three, two tests at a time, the 180 s ran out here without a word.
 */
async function settled(page: Page): Promise<void> {
    try {
        // eslint-disable-next-line playwright/no-networkidle -- the screen's every request, not one element (see above)
        await page.waitForLoadState('networkidle', { timeout: 30_000 });
    } catch {
        const urls = [...(waiting.get(page) ?? [])].map((r) => r.url());
        const silent = urls.length ? await unanswered(page, urls) : ['nothing'];
        if (silent.length) {
            throw new Error(`still waited for: ${silent.join(' ')}`);
        }
    }
}

/**
 * Those the server leaves without an answer when the page asks again. Twice
 * (29 Dec 2026) the browser counted as never over a request the server and the
 * page answered at once: that count alone is no reason to fall.
 */
async function unanswered(page: Page, urls: string[]): Promise<string[]> {
    return page.evaluate(async (asked) => {
        const answers = await Promise.allSettled(
            asked.map((url) =>
                fetch(url, {
                    cache: 'no-store',
                    mode: 'no-cors',
                    signal: AbortSignal.timeout(5_000),
                })
            )
        );
        return asked.filter((_, i) => answers[i].status === 'rejected');
    }, urls);
}

/** What each page asked and has not had yet. */
const waiting = new WeakMap<Page, Set<Request>>();

/** Asked for before the page opens. */
function watchRequests(page: Page): void {
    const asked = new Set<Request>();
    waiting.set(page, asked);
    page.on('request', (request) => asked.add(request));
    page.on('requestfinished', (request) => asked.delete(request));
    page.on('requestfailed', (request) => asked.delete(request));
}

async function moved(page: Page): Promise<Moved[]> {
    return page.evaluate(
        () => (window as unknown as { __moved?: Moved[] }).__moved ?? []
    );
}

type Transitions = { started: string[]; ended: string[] };

/**
 * Two elements change colour, one that names no transition and one that names
 * its own: what starts on them, and what ends.
 */
async function transitions(page: Page): Promise<Transitions> {
    return page.evaluate(async () => {
        const told: Transitions = { started: [], ended: [] };
        const box = document.createElement('div');
        const add = (name: string): HTMLElement => {
            const el = document.createElement('p');
            el.textContent = name;
            return box.appendChild(el);
        };
        const tell = (list: string[], event: TransitionEvent): void => {
            const { textContent } = event.target as Element;
            list.push(`${textContent}: ${event.propertyName}`);
        };
        const images = async (count: number): Promise<void> => {
            for (let i = 0; i < count; i++) {
                await new Promise(requestAnimationFrame);
            }
        };
        const none = add('names none');
        const one = add('names one');
        one.style.transition = 'color 120ms';
        box.addEventListener('transitionrun', (e) => tell(told.started, e));
        box.addEventListener('transitionend', (e) => tell(told.ended, e));
        document.body.append(box);
        await images(2);
        for (const el of [none, one]) el.style.color = 'rgb(1, 2, 3)';
        await images(10);
        box.remove();
        return told;
    });
}

/** Hovers the first visible cards one by one: their lift, their shade. */
async function hoverCards(page: Page, selector: string): Promise<void> {
    const cards = page.locator(selector);
    const n = Math.min(await cards.count(), 4);
    for (let i = 0; i < n; i++) {
        const card = cards.nth(i);
        if (!(await card.isVisible())) continue;
        await card.hover();
        await page.waitForTimeout(250);
    }
    await page.mouse.move(2, 2);
    await page.waitForTimeout(250);
}

/** What follows the pointer while a row is dragged. */
const DRAGGED = '.cdk-drag-preview';

/** Takes the last channel of the list by its grip, lets it go over the first. */
async function dragLastOverFirst(page: Page): Promise<void> {
    const rows = page.locator('app-global-favorites-list .channel-list-item');
    const first = await rows.first().boundingBox();
    if (!first) throw new Error('the first row has no box');
    await rows.last().locator('.drag-icon').hover();
    await page.mouse.down();
    await page.mouse.move(first.x + 20, first.y + first.height / 2, {
        steps: 15,
    });
    await expect(page.locator(DRAGGED)).toHaveCount(1);
    await page.mouse.up();
}

const CATEGORY = 'app-workspace-context-panel .category-item:visible';

test('@xtream nothing moves on the four screens when Windows turns animations off', async ({
    page,
}, testInfo) => {
    test.setTimeout(180_000);
    const { username, password } = createPwaMockIdentity(
        testInfo.parallelIndex
    );
    watchRequests(page);
    await page.addInitScript(watchAnimations);
    await configureMockProviderBackend(page);
    await page.goto('/');
    await interceptXtreamRequests(page);
    await addXtreamPortal(page, { username, password });
    const base = page.url().replace(/\/vod(?:[/?#].*)?$/, '');
    expect(base).toMatch(/\/xtreams\/[^/]+$/);
    expect(
        await page.evaluate(
            () => matchMedia('(prefers-reduced-motion: reduce)').matches
        )
    ).toBe(true);

    const found: Record<string, Moved[]> = {};

    await test.step('Accueil', async () => {
        await page.goto('/workspace/dashboard');
        await expect(page.locator('main').first()).toBeVisible({
            timeout: 20_000,
        });
        await settled(page);
        await hoverCards(page, 'main mat-card, main a[href*="/xtreams/"]');
        found['Accueil'] = await moved(page);
    });

    for (const [screen, path] of [
        ['Films', 'vod'],
        ['Séries', 'series'],
    ] as const) {
        await test.step(screen, async () => {
            await page.goto(`${base}/${path}`);
            await page.locator(CATEGORY).first().click({ timeout: 20_000 });
            const cards = page.locator('.category-content-layout mat-card');
            await expect(cards.first()).toBeVisible({ timeout: 20_000 });
            await settled(page);
            await hoverCards(page, '.category-content-layout mat-card');
            // a category's reload, then the sheet and its rows
            await page.locator(CATEGORY).nth(1).click();
            await expect(cards.first()).toBeVisible({ timeout: 20_000 });
            await cards.first().click();
            await expect(
                page.locator('app-portal-detail-shell').first()
            ).toBeVisible({ timeout: 20_000 });
            await settled(page);
            await page.waitForTimeout(500);
            await hoverCards(
                page,
                'app-portal-detail-shell button:visible, app-portal-detail-shell mat-card'
            );
            found[screen] = await moved(page);
        });
    }

    await test.step('Direct', async () => {
        await page.goto(`${base}/live`);
        await page.locator(CATEGORY).first().click({ timeout: 20_000 });
        const tiles = page.locator('#live-channel-tiles mat-card');
        await expect(tiles.first()).toBeVisible({ timeout: 20_000 });
        await settled(page);
        await hoverCards(page, '#live-channel-tiles mat-card');
        await page.locator(CATEGORY).nth(1).click();
        await expect(tiles.first()).toBeVisible({ timeout: 20_000 });
        await page.waitForTimeout(500);
        found['Direct'] = await moved(page);
    });

    await test.step('Favoris: a channel dragged to another place', async () => {
        const tiles = page.locator('#live-channel-tiles mat-card');
        for (const nth of [0, 1, 2]) {
            const star = tiles.nth(nth).getByTestId('grid-card-fav');
            await tiles.nth(nth).hover();
            await star.click();
            await expect(star).toHaveAttribute('aria-pressed', 'true');
        }
        await page.goto(`${base}/favorites`);
        await page
            .locator('.fav-pill[data-pill="live"]')
            .click({ timeout: 20_000 });
        const names = page.locator('app-global-favorites-list .channel-name');
        await expect(names).toHaveCount(3, { timeout: 20_000 });
        await settled(page);
        const before = await names.allTextContents();
        await dragLastOverFirst(page);
        await expect(page.locator(DRAGGED)).toHaveCount(0);
        await expect(names).toHaveText([
            ...before.slice(2),
            ...before.slice(0, 2),
        ]);
        found['Favoris'] = await moved(page);
    });

    await test.step('named transitions alone start', async () => {
        expect(await transitions(page)).toEqual({
            started: ['names one: color'],
            ended: ['names one: color'],
        });
    });

    await testInfo.attach('animations-vues.json', {
        body: JSON.stringify(found, null, 2),
        contentType: 'application/json',
    });
    expect(found).toEqual({
        Accueil: [],
        Films: [],
        Séries: [],
        Direct: [],
        Favoris: [],
    });
});
