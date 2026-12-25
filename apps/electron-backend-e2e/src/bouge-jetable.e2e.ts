// JETABLE (window 8, 25 Dec 2026): never on master. After a click has answered, what still changes on the page, element by element and when.
import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronAppAndConfirmExit,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { routeDeterministicArtwork } from './performance/compositing-probe';

type Dit = { quoi: string; de: number; a: number; fois: number; texte: string };

/** Clicks, then notes every visible change until 900 ms go by without one. */
function guetter(page: Page, sur: string): Promise<Dit[]> {
    return page.evaluate(
        (vise) =>
            new Promise<Dit[]>((fin, rate) => {
                const element = [
                    ...document.querySelectorAll<HTMLElement>(vise),
                ].find((e) => e.checkVisibility());
                if (!element) return rate(new Error(`nothing at ${vise}`));
                const vus = new Map<string, Dit>();
                let t0 = 0;
                let dernier = 0;
                const nommer = (e: Element): string => {
                    const noms: string[] = [];
                    for (
                        let p: Element | null = e;
                        p && p !== document.body && noms.length < 3;
                        p = p.parentElement
                    ) {
                        const id = p.getAttribute('data-test-id');
                        const classe = [...p.classList]
                            .filter((c) => !/^(ng-|mat-ripple|cdk-)/.test(c))
                            .slice(0, 2)
                            .join('.');
                        if (id || classe || p.tagName.includes('-'))
                            noms.push(
                                `${p.tagName.toLowerCase()}${id ? `[${id}]` : classe ? `.${classe}` : ''}`
                            );
                    }
                    return noms.join(' < ');
                };
                const noter = (n: Node, sorte: string) => {
                    const e =
                        n.nodeType === 1 ? (n as Element) : n.parentElement;
                    if (!e || !e.checkVisibility()) return;
                    const t = performance.now() - t0;
                    dernier = t;
                    const quoi = `${sorte} ${nommer(e)}`;
                    const deja = vus.get(quoi);
                    const texte = (n.textContent ?? '').trim().slice(0, 40);
                    if (deja) {
                        deja.a = t;
                        deja.fois++;
                    } else vus.set(quoi, { quoi, de: t, a: t, fois: 1, texte });
                };
                const guet = new MutationObserver((liste) => {
                    for (const m of liste) {
                        if (m.type === 'characterData') noter(m.target, 'txt');
                        if (m.type === 'attributes')
                            noter(m.target, `@${m.attributeName}`);
                        for (const n of m.addedNodes)
                            if (n.nodeType === 1 || n.textContent?.trim())
                                noter(n, '+');
                        if (m.removedNodes.length && !m.addedNodes.length)
                            noter(m.target, '-');
                    }
                });
                guet.observe(document.body, {
                    subtree: true,
                    childList: true,
                    characterData: true,
                    attributes: true,
                    attributeFilter: [
                        'aria-pressed',
                        'aria-checked',
                        'aria-expanded',
                        'aria-selected',
                        'src',
                    ],
                });
                t0 = performance.now();
                element.click();
                const tour = () => {
                    const t = performance.now() - t0;
                    if (t - dernier > 900 || t > 6000) {
                        guet.disconnect();
                        fin([...vus.values()]);
                    } else requestAnimationFrame(tour);
                };
                requestAnimationFrame(tour);
            }),
        sur
    );
}

/** The text over the page, in a picture: the run's public page keeps it. */
async function montrer(page: Page, nom: string, lignes: readonly string[]) {
    await page.evaluate((dit) => {
        const place = document.createElement('pre');
        place.id = 'mesures';
        place.textContent = dit;
        place.style.cssText =
            'position:fixed;inset:0;z-index:99999;margin:0;padding:8px;background:#fff;color:#000;font:11px/13px monospace;white-space:pre';
        document.body.append(place);
    }, lignes.join('\n'));
    await page.screenshot({
        path: test.info().outputPath(nom),
        clip: { x: 0, y: 0, width: 900, height: 400 },
    });
    await page.evaluate(() => document.getElementById('mesures')?.remove());
}

const CARTE = 'app-grid-list mat-card';
/** Name, what is clicked, what must be there after. */
const GESTES: readonly (readonly [string, string, string])[] = [
    ['films', '[data-test-id="bar-tab-movies"]', CARTE],
    ['film-fiche', CARTE, '.details__title'],
    ['series', '[data-test-id="bar-tab-series"]', CARTE],
    ['serie-fiche', CARTE, '.details__title'],
    ['direct', '[data-test-id="bar-tab-live"]', CARTE],
];

test('@electron @xtream what still moves after a click has answered', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(240_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await page.setViewportSize({ width: 1264, height: 681 });
        await routeDeterministicArtwork(page);
        await addXtreamPortal(page, { username: 'marketing' });
        await waitForXtreamWorkspaceReady(page);
        await page.getByTestId('bar-tab-home').click();
        // The catalogue read ahead during the Accueil's rest is done by then.
        await page.waitForTimeout(4000);
        for (const [nom, sur, attendu] of GESTES) {
            const dits = await guetter(page, sur);
            await expect.soft(page.locator(attendu).first(), nom).toBeVisible();
            await montrer(page, `bouge-${nom}.png`, [
                `${nom} : ce qui change encore 80 ms apres le clic, du premier au dernier (ms), combien de fois ; ${dits.length} sortes en tout`,
                ...dits
                    .filter((d) => d.a > 80)
                    .sort((a, b) => b.a - a.a)
                    .slice(0, 26)
                    .map(
                        (d) =>
                            `${d.de.toFixed(0).padStart(5)} → ${d.a.toFixed(0).padStart(5)}  ${String(d.fois).padStart(4)}  ${d.quoi.slice(0, 96)}  « ${d.texte.replace(/\s+/g, ' ').slice(0, 18)} »`
                    ),
            ]);
        }
    } finally {
        await closeElectronAppAndConfirmExit(app);
    }
});
