import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { openAddPlaylist } from './workspace-bar.helpers';

/**
 * L'intro « Allumage » au démarrage (Hugo, 17 nov. 2026 à 04:03 ; l'ancien Aurora, D764, D767, D781, adaptés), dans un
 * vrai Chromium. Sous Playwright, `navigator.webdriver` la coupe : ces essais la forcent par
 * `sessionStorage['aurora:intro'] = 'on'`, posé avant tout script de la page.
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium --grep @intro`
 * (avec `PLAYWRIGHT_BROWSERS_PATH=.outils/ms-playwright` sur ce PC).
 */

const INTRO = '[data-test-id="startup-intro"]';

/** Ce que le témoin a vu de l'intro, en millisecondes de l'horloge de la page. */
type Temoin = {
    vueA: number | null;
    partieA: number | null;
    departA: number | null;
    /** Le temps des animations de l'intro à l'instant où sa chauffe finit (D764 : zéro). */
    tempsAuDepart: number | null;
    cachee: string | null;
    /** L'écart entre deux images, du départ à la fin. */
    ecarts: number[];
};

/**
 * Posé avant tout script de la page : l'interrupteur de l'intro, et un témoin qui note quand elle paraît, quand sa
 * chauffe finit, quand elle s'en va, et l'écart entre chaque image entre les deux.
 */
function temoin(interrupteur: string | null): void {
    if (window.top !== window) return;
    try {
        if (interrupteur) sessionStorage.setItem('aurora:intro', interrupteur);
    } catch {
        // about:blank n'a pas de stockage.
    }
    const t = {
        vueA: null,
        partieA: null,
        departA: null,
        tempsAuDepart: null,
        cachee: null,
        ecarts: [],
    } as Temoin;
    (window as unknown as { __intro: Temoin }).__intro = t;
    let racine: HTMLElement | null = null;
    let derniere = 0;
    const image = (maintenant: number): void => {
        if (!racine?.isConnected) return;
        if (t.departA !== null) t.ecarts.push(maintenant - derniere);
        derniere = maintenant;
        requestAnimationFrame(image);
    };
    new MutationObserver((changes) => {
        for (const c of changes) {
            if (c.type === 'childList') {
                for (const n of c.addedNodes) {
                    if (
                        n instanceof HTMLElement &&
                        n.classList.contains('aurora-intro')
                    ) {
                        racine = n;
                        t.vueA = performance.now();
                        t.cachee = n.getAttribute('aria-hidden');
                        requestAnimationFrame(image);
                    }
                }
                for (const n of c.removedNodes) {
                    if (n === racine) t.partieA = performance.now();
                }
            } else if (
                c.target === racine &&
                t.departA === null &&
                racine.classList.contains('is-ready') &&
                !racine.classList.contains('is-warming')
            ) {
                t.departA = performance.now();
                t.tempsAuDepart = Math.max(
                    ...racine
                        .getAnimations({ subtree: true })
                        .map((a) => Number(a.currentTime ?? 0))
                );
            }
        }
    }).observe(document, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class'],
    });
}

const lire = (page: Page): Promise<Temoin> =>
    page.evaluate(() => (window as unknown as { __intro: Temoin }).__intro);

/** Les frères de l'intro gardent-ils une trace d'elle (origine, will-change, animation) ? */
const restes = (page: Page): Promise<string[]> =>
    page.evaluate(() =>
        [...document.body.children]
            .filter((e) => !e.classList.contains('aurora-intro'))
            .flatMap((e) => {
                const s = (e as HTMLElement).style;
                const n = e.getAnimations().length;
                return s.transformOrigin || s.willChange || n
                    ? [
                          `${e.tagName}: ${s.transformOrigin}|${s.willChange}|${n}`,
                      ]
                    : [];
            })
    );

// L'app est prête quand sa barre l'est : sa roue y est toujours (« ⋯ », lui,
// se cache quand il n'a rien à montrer).
const roue = (page: Page) => page.locator('[data-test-id="bar-settings"]');

test.use({ serviceWorkers: 'block' });

test('@intro elle paraît avant l’app, part de zéro, s’en va seule et rend l’app telle qu’elle était', async ({
    page,
}, info) => {
    await page.addInitScript(temoin, 'on');
    await page.goto('/');
    await expect(roue(page)).toBeVisible({ timeout: 20000 });
    // L'intro vient avant l'app : la vérification « jamais » des essais d'en bas tient.
    expect((await lire(page)).vueA).not.toBeNull();

    await expect
        .poll(async () => (await lire(page)).partieA, { timeout: 15000 })
        .not.toBeNull();
    const t = await lire(page);
    const duree = Number(t.partieA) - Number(t.vueA);
    const tries = [...t.ecarts].sort((a, b) => a - b);
    const mesure = {
        dureeMs: Math.round(duree),
        images: t.ecarts.length,
        ecartMedianMs: tries[Math.floor(tries.length / 2)],
        ecartMaxMs: tries[tries.length - 1],
        ecartsDePlusDe50Ms: t.ecarts.filter((e) => e > 50).length,
    };
    await info.attach('intro-mesure.json', {
        body: JSON.stringify({ ...mesure, ecarts: t.ecarts }, null, 1),
        contentType: 'application/json',
    });
    console.log(`intro : ${JSON.stringify(mesure)}`);

    expect(t.cachee).toBe('true');
    // D764 : l'intro repart de zéro quand elle s'allume, pas de l'instant de sa chauffe (1 640 ms).
    expect(t.tempsAuDepart).toBeLessThanOrEqual(1);
    expect(t.ecarts.length).toBeGreaterThan(10);
    // Bornée par son code : police 700 ms, chauffe 700 ms, puis 1,8 s + 0,78 s ; une seconde de plus pour un PC chargé.
    expect(duree).toBeLessThan(700 + 700 + 2580 + 1000);
    await expect(page.locator(INTRO)).toHaveCount(0);
    expect(await restes(page)).toEqual([]);
    // L'app répond, à sa taille.
    await openAddPlaylist(page);
    await expect(
        page.getByRole('radiogroup', { name: 'Connection method' })
    ).toBeVisible();
});

// Choix C60 (Hugo, 18 nov. 2026 à 12:55 : « pour aucune touche, coupe l'intro ou quoi » ; 12:57 : « Oui pour les
// clic ») : avant, un clic ou une touche la passait en fondu ; elle joue maintenant ses 2,6 s quoi qu'on fasse.
test('@intro ni un clic, ni Échap, ni Entrée, ni Espace ne la coupent : elle joue jusqu’au bout', async ({
    page,
}) => {
    await page.addInitScript(temoin, 'on');
    await page.goto('/');
    await expect.poll(async () => (await lire(page)).departA).not.toBeNull();
    for (const [geste, faire] of [
        ['un clic', (page: Page) => page.mouse.click(640, 360)],
        ['Échap', (page: Page) => page.keyboard.press('Escape')],
        [
            'Entrée et Espace',
            async (page: Page) => {
                await page.keyboard.press('Enter');
                await page.keyboard.press('Space');
            },
        ],
    ] as const) {
        await test.step(geste, async () => {
            await faire(page);
            // Toujours là, l'app encore dans l'écran du logo (ses frères gardent leur croissance).
            await expect(page.locator(INTRO)).toHaveCount(1);
            // read once: juste après le geste, pendant que l’intro joue encore
            expect(await restes(page)).not.toEqual([]);
        });
    }
    await expect
        .poll(async () => (await lire(page)).partieA, { timeout: 10000 })
        .not.toBeNull();
    const t = await lire(page);
    // Jouée jusqu'au bout : 1,8 s puis 0,78 s depuis son départ (coupée, elle partait 0,4 s après le geste).
    expect(Number(t.partieA) - Number(t.departA)).toBeGreaterThanOrEqual(2400);
    expect(await restes(page)).toEqual([]);
    // Le geste n'appuie sur rien dans l'app.
    await expect(
        page.getByRole('radiogroup', { name: 'Connection method' })
    ).toHaveCount(0);
    await expect(roue(page)).toBeVisible({ timeout: 20000 });
});

test('@intro jamais sous « moins d’animations », même forcée', async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(temoin, 'on');
    await page.goto('/');
    await expect(roue(page)).toBeVisible({ timeout: 20000 });
    expect((await lire(page)).vueA).toBeNull();
    await expect(page.locator(INTRO)).toHaveCount(0);
});

test('@intro jamais sous Playwright sans l’interrupteur (navigator.webdriver)', async ({
    page,
}) => {
    await page.addInitScript(temoin, null);
    await page.goto('/');
    await expect(roue(page)).toBeVisible({ timeout: 20000 });
    expect((await lire(page)).vueA).toBeNull();
    await expect(page.locator(INTRO)).toHaveCount(0);
});
