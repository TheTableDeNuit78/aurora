import type { Locator, Page, TestInfo } from '@playwright/test';
import { pictureForCase } from './case-picture.helpers';
import { setSwitch } from './e2e-helpers';
import { expect, test } from './fixtures';
import { showStalkerPortals, STALKER_METHOD } from './stalker-portals.helpers';
import {
    closeBarMore,
    openBarMore,
    showM3uPlaylists,
} from './workspace-bar.helpers';

/**
 * « Portails Stalker » (C546 D, 3R-STALKER-REGLAGE-D-F1 — Hugo, 14 Dec 2026
 * at 13:28: « Est-ce qu'il n'y a pas moyen juste de le désactiver? Et comme
 * ça, je sais pas, dans un paramètre ou quoi, je vais le réactiver. Hop,
 * c'est bon. »; 13:35: « Je valide pour Stalker »). Off by default, Stalker
 * is hidden wherever an account is added — the Welcome's link, the add
 * dialog's pill — until the row in Settings → General switches it on (or a
 * portal is already there: jest, `portal-account-playlist.utils.spec.ts`).
 * The backup's « remove all » counts portals only when there are some.
 * « Playlists M3U » the same (Hugo, 30 Dec 2026, #3309: « cache les trucs M3U
 * et le reactiver dans les reglages et tout s'affiche »): the Welcome's two
 * kinds, the dialog's three methods, « ⋯ »; a playlist there is never hidden.
 *
 * The screens are captured before each check (the old code's « before »
 * shots come from the same steps): checks of what is hidden are soft, so a
 * run on the old code still reaches every screen.
 */

test.use({ serviceWorkers: 'block', testIdAttribute: 'data-test-id' });

const PC = { width: 1280, height: 800 };
const TELEPHONE = { width: 390, height: 844 };
/** The settings that hide a kind of account, both off by default. */
const HIDDEN_KINDS = [
    { id: 'show-stalker-portals', search: 'stalker', title: 'Stalker portals' },
    { id: 'show-m3u-playlists', search: 'm3u', title: 'M3U playlists' },
] as const;
type HiddenKind = (typeof HIDDEN_KINDS)[number]['id'];

const toggleOf = (page: Page, id: HiddenKind) =>
    page.locator(`[data-test-id="${id}-toggle"] [role="switch"]`);

async function shoot(page: Page, testInfo: TestInfo, name: string) {
    await page.screenshot({
        animations: 'disabled',
        path: testInfo.outputPath(name),
    });
}

async function welcome(page: Page): Promise<void> {
    await page.route(/^https:\/\//, (route) => route.abort());
    await page.goto('/workspace/dashboard');
    await expect(page.getByTestId('welcome-account')).toBeVisible({
        timeout: 30_000,
    });
}

/**
 * The add dialog by the Welcome's own door with no account: the M3U kind,
 * then « a file » (`openDialog('file')`), which offers every method.
 */
async function openFromWelcome(page: Page, touch = false): Promise<Locator> {
    const kind = page.getByTestId('welcome-kind-m3u');
    const press = (target: Locator) => (touch ? target.tap() : target.click());
    if ((await kind.getAttribute('aria-pressed')) !== 'true') {
        await press(kind);
    }
    await press(page.getByTestId('welcome-m3u-file'));
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('radio').first()).toBeVisible();
    return dialog;
}

async function closeDialog(page: Page, dialog: Locator): Promise<void> {
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
}

/** Settings → General, the switch off and saved. */
async function switchOff(page: Page, id: HiddenKind): Promise<void> {
    await page.goto('/workspace/settings/general');
    await setSwitch(toggleOf(page, id), false);
    const save = page.getByTestId('save-settings');
    await save.click({ noWaitAfter: true });
    await expect(save).toBeHidden();
}

/**
 * Every method's pill whole: its words not cut, none off the track's sides,
 * each at least `least` px high.
 *
 * The dialog's surface scales in as it opens (Material's opening
 * animation): a box read before its end comes out smaller (the 16 Dec 2026
 * run). So: the dialog open (as `xtream.e2e.ts` waits for it), every finite
 * animation inside it over, then every box read in one go.
 */
async function pillsWhole(dialog: Locator, least = 0): Promise<void> {
    await expect(dialog).toHaveClass(/(^|\s)mdc-dialog--open(\s|$)/);
    await expect(dialog).not.toHaveClass(/mdc-dialog--opening/);
    const { track, pills } = await dialog.evaluate(async (root) => {
        const finite = root.getAnimations({ subtree: true }).filter((a) => {
            const end = a.effect?.getComputedTiming().endTime;
            return typeof end === 'number' && Number.isFinite(end);
        });
        await Promise.all(finite.map((a) => a.finished.catch(() => null)));
        const box = (el: Element) => {
            const r = el.getBoundingClientRect();
            return {
                left: r.left,
                right: r.right,
                height: r.height,
                cut: el.scrollWidth > el.clientWidth,
            };
        };
        const trackElement = root.querySelector('.apd-method-grid');
        return {
            track: trackElement ? box(trackElement) : null,
            pills: Array.from(root.querySelectorAll('[role="radio"]'), box),
        };
    });
    if (!track) throw new Error('no method track');
    if (pills.length === 0) throw new Error('no method pill');
    for (const pill of pills) {
        expect.soft(pill.cut).toBe(false);
        expect.soft(pill.left).toBeGreaterThanOrEqual(track.left);
        expect.soft(pill.right).toBeLessThanOrEqual(track.right);
        expect.soft(pill.height).toBeGreaterThanOrEqual(least);
    }
}

/** An M3U pasted as text: the backup's « remove all » then counts a list. */
async function addTextPlaylist(page: Page): Promise<void> {
    const dialog = await openFromWelcome(page);
    await dialog.getByRole('radio', { name: /Raw m3u text/i }).click();
    await dialog
        .getByLabel('Insert m3u(8) playlist as text')
        .fill('#EXTM3U\n#EXTINF:-1,Stalker off\nhttps://e2e.invalid/live.m3u8');
    await Promise.all([
        page.waitForURL(/\/workspace\/playlists\/.+\/all$/),
        dialog
            .getByRole('button', { name: 'Add playlist', exact: true })
            .click(),
    ]);
}

test.describe('@stalker « Portails Stalker » (C546 D)', () => {
    test('au PC, éteints : Stalker et M3U cachés partout où l’on ajoute, leurs lignes dans Général ; allumés : les genres, puis le lien qui ouvre Stalker, six façons, gardé au rechargement ; éteints à nouveau : la sauvegarde ne compte pas Stalker, une liste déjà là garde « ⋯ »', async ({
        page,
    }, testInfo) => {
        test.setTimeout(120_000);
        await page.setViewportSize(PC);
        await welcome(page);

        await test.step('éteints : à l’accueil, ni lien Stalker ni genres, Xtream seul', async () => {
            await shoot(page, testInfo, 'stalker-accueil-pc.png');
            await pictureForCase(page, 'IDEE-M3U-CACHE-REGLAGE-F5');
            for (const hidden of [
                'welcome-stalker',
                'welcome-kind-m3u',
                'welcome-kind-xtream',
            ]) {
                await expect.soft(page.getByTestId(hidden)).toHaveCount(0);
            }
            await expect.soft(page.getByTestId('welcome-server')).toBeVisible();
        });

        for (const { id, search: words, title } of HIDDEN_KINDS) {
            await test.step(`éteint : la ligne « ${title} » dans Général, et la recherche y mène`, async () => {
                // Settings → General: the row, after « Channels », switched off.
                await page.goto('/workspace/settings/general');
                await expect(
                    page.locator('[data-setting-id]').first()
                ).toBeVisible({ timeout: 15_000 });
                const row = page.locator(`[data-setting-id="${id}"]`);
                // The old code has no row: the page is shot as it is.
                if ((await row.count()) > 0) await row.scrollIntoViewIfNeeded();
                await shoot(page, testInfo, `${id}-general-pc.png`);
                await expect(row).toBeVisible();
                await expect(row.locator('h4')).toHaveText(title);
                await expect(toggleOf(page, id)).toHaveAttribute(
                    'aria-checked',
                    'false'
                );
                await expect(
                    page.getByTestId('account-kinds-setting')
                ).toContainText('Account types');

                // Settings search finds it from another section, and leads to it.
                await page.goto('/workspace/settings/playback');
                await page.getByTestId('settings-page-search').fill(words);
                const result = page.getByTestId(`settings-search-result-${id}`);
                await expect(result).toBeVisible();
                await result.click();
                await expect(page).toHaveURL(/\/workspace\/settings\/general$/);
                await expect(row).toBeFocused();
                await expect(row).toHaveClass(/setting-item--revealed/);
            });
        }

        await test.step('M3U allumé : les deux genres, la fenêtre à cinq façons, aucune Stalker', async () => {
            await welcome(page);
            await showM3uPlaylists(page);
            await expect(page.getByTestId('welcome-kind-m3u')).toBeVisible();

            const dialog = await openFromWelcome(page);
            await shoot(page, testInfo, 'stalker-dialogue-pc.png');
            await expect
                .soft(dialog.getByRole('radio', { name: STALKER_METHOD }))
                .toHaveCount(0);
            await expect.soft(dialog.getByRole('radio')).toHaveCount(5);
            await pillsWhole(dialog);
            await closeDialog(page, dialog);
        });

        await test.step('Stalker allumé : le lien ouvre Stalker, six façons, gardé au rechargement', async () => {
            await welcome(page);
            await showStalkerPortals(page);

            const link = page.getByTestId('welcome-stalker');
            await expect(link).toBeVisible();
            await page.reload();
            await expect(link).toBeVisible({ timeout: 30_000 });
            await link.click();
            const dialog = page.getByRole('dialog');
            const stalker = dialog.getByRole('radio', { name: STALKER_METHOD });
            await expect(stalker).toHaveAttribute('aria-checked', 'true');
            await expect(dialog.getByRole('radio')).toHaveCount(6);
            await pillsWhole(dialog);
            await closeDialog(page, dialog);
        });

        await test.step('éteints à nouveau : Stalker caché, et la sauvegarde ne le compte pas ; la liste déjà là garde « ⋯ »', async () => {
            await switchOff(page, 'show-stalker-portals');
            await page.goto('/workspace/dashboard');
            await expect(page.getByTestId('welcome-account')).toBeVisible({
                timeout: 30_000,
            });
            await expect(page.getByTestId('welcome-stalker')).toHaveCount(0);

            // Settings → Backup, with an M3U list and no portal: « remove all »
            // counts M3U and Xtream only.
            await addTextPlaylist(page);

            // M3U off with that list there: nothing of it hides (#3309).
            await switchOff(page, 'show-m3u-playlists');
            await openBarMore(page);
            await expect(page.getByTestId('rail-more-tab-m3u')).toBeVisible();
            await closeBarMore(page);

            await page.goto('/workspace/settings/backup');
            const removeAll = page.locator(
                '[data-setting-id="remove-all-playlists"]'
            );
            await expect(removeAll).toBeVisible({ timeout: 15_000 });
            await removeAll.scrollIntoViewIfNeeded();
            await shoot(page, testInfo, 'stalker-sauvegarde-pc.png');
            await expect
                .soft(page.getByTestId('remove-all-stalker-count'))
                .toHaveCount(0);
            await expect
                .soft(removeAll.locator('.danger-zone__summary-pill'))
                .toHaveCount(2);

            // « Delete all » opened, nothing confirmed: what it says goes too
            // is never the downloads (DEFAUT-TOUT-SUPPRIMER-TELECHARGEMENTS-F2).
            await removeAll
                .getByRole('button', { name: 'Delete all', exact: true })
                .click();
            const box = page.getByRole('dialog');
            await expect(box).toContainText('Saved playback positions');
            await expect(box).not.toHaveClass(/mdc-dialog--opening/);
            await pictureForCase(
                page,
                'DEFAUT-TOUT-SUPPRIMER-TELECHARGEMENTS-F2'
            );
            await expect(box).not.toContainText(/download/i);
        });
    });
});

test.describe('@telephone @stalker « Portails Stalker » au téléphone', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({ viewport: TELEPHONE, hasTouch: true, isMobile: true });

    test('éteint : cinq façons au doigt, la ligne dans Général ; allumé : six', async ({
        page,
    }, testInfo) => {
        await welcome(page);
        await expect.soft(page.getByTestId('welcome-stalker')).toHaveCount(0);

        // Its two kinds show with « M3U playlists » (#3309).
        await showM3uPlaylists(page);
        let dialog = await openFromWelcome(page, true);
        await shoot(page, testInfo, 'stalker-dialogue-telephone.png');
        await expect.soft(dialog.getByRole('radio')).toHaveCount(5);
        await pillsWhole(dialog, 44);
        await closeDialog(page, dialog);

        await page.goto('/workspace/settings/general');
        await expect(page.locator('[data-setting-id]').first()).toBeVisible({
            timeout: 15_000,
        });
        const row = page.locator('[data-setting-id="show-stalker-portals"]');
        if ((await row.count()) > 0) await row.scrollIntoViewIfNeeded();
        await shoot(page, testInfo, 'stalker-general-telephone.png');
        await expect(row).toBeVisible();
        await expect(row.locator('h4')).toHaveText('Stalker portals');
        // Nothing runs off the side.
        await expect
            .poll(() =>
                page.evaluate(() => document.documentElement.scrollWidth)
            )
            .toBeLessThanOrEqual(TELEPHONE.width);

        await page.goto('/workspace/dashboard');
        await expect(page.getByTestId('welcome-account')).toBeVisible({
            timeout: 30_000,
        });
        await showStalkerPortals(page);
        await expect(page.getByTestId('welcome-stalker')).toBeVisible();
        dialog = await openFromWelcome(page, true);
        await expect(dialog.getByRole('radio')).toHaveCount(6);
        await pillsWhole(dialog, 44);
    });
});
