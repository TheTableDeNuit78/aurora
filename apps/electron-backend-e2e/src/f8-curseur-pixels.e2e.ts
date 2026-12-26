// THROWAWAY (window 8, 26 Dec 2026), never on master. The page's scrollbar thumb
// drawn as a shadow inside its clear border: the same picture as its round
// background, at rest, hovered and held? The first try (f8-formes-curseur-0231)
// saw no thumb at all: a thumb already there may keep its old style. So the bar
// is made anew for each drawing, and « sans lui » must see many pixels change.
import type { Page } from '@playwright/test';
import sharp = require('sharp');
import {
    addXtreamPortal,
    closeElectronAppAndConfirmExit,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { ecrire, pause } from './f8-mesures.support';

/** As on Hugo's PC, painted by the graphics card: Windows' software one here. */
const CARD = [
    '--ignore-gpu-blocklist',
    '--enable-gpu-rasterization',
    '--use-angle=d3d11-warp',
];
const X = 1420;
const LARGE = 20;
const HAUT = 860;
const T = '::-webkit-scrollbar-thumb';
const ombre = (couleur: string) =>
    `box-shadow:inset 0 0 0 8px ${couleur}!important`;
const DESSINS = {
    'aujourd’hui': '',
    'deux fois le même': '',
    'en ombre': `${T}{background:none!important;${ombre('var(--app-scroll-thumb,#75757f)')}}${T}:hover{${ombre('var(--app-muted-color,#9494a4)')}}${T}:active{${ombre('var(--app-iris-focus-ring,var(--app-selection-color,#7c5cff))')}}`,
    'sans lui': `${T}{background:none!important;box-shadow:none!important}`,
} as const;
const ETATS = ['au repos', 'survolé', 'tenu'] as const;

/** Draws the bar so, on a scrollbar made anew, the list where it was. */
const dessiner = (page: Page, regle: string) =>
    page.evaluate((une) => {
        let boite = document.elementFromPoint(innerWidth / 2, 400);
        while (
            boite &&
            !(
                boite.scrollHeight > boite.clientHeight + 4 &&
                /auto|scroll/.test(getComputedStyle(boite).overflowY)
            )
        )
            boite = boite.parentElement;
        if (!(boite instanceof HTMLElement)) throw new Error('nothing scrolls');
        const feuille = new CSSStyleSheet();
        feuille.replaceSync(une);
        const w = globalThis as { __f8dessin?: CSSStyleSheet };
        document.adoptedStyleSheets = [
            ...document.adoptedStyleSheets.filter((f) => f !== w.__f8dessin),
            feuille,
        ];
        w.__f8dessin = feuille;
        boite.style.overflowY = 'hidden';
        void boite.offsetHeight;
        boite.style.overflowY = '';
        void boite.offsetHeight;
        boite.scrollTop = 600;
        return {
            barre: boite.offsetWidth - boite.clientWidth,
            droite: Math.round(boite.getBoundingClientRect().right),
            haute: boite.scrollHeight,
            y: boite.scrollTop,
        };
    }, regle);

test('@electron @xtream the page scrollbar thumb as a shadow: the same pixels', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(10 * 60_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir, { args: CARD });
    const page = app.mainWindow;
    try {
        await addXtreamPortal(page);
        await waitForXtreamWorkspaceReady(page);
        await page.setViewportSize({ width: 1440, height: HAUT });
        await page.locator('[data-test-id="bar-tab-movies"]').click();
        await expect(
            page.locator('app-grid-list mat-card').first()
        ).toBeVisible({ timeout: 30_000 });
        await pause(4000);
        // Down there once first: the list may still grow, and its thumb shrink.
        await dessiner(page, '');
        await pause(3000);
        const { haute } = await dessiner(page, '');

        /** The middle of the thumb, once « sans lui » has shown where it is. */
        let milieuDuCurseur = 0;
        const prendre = async (
            etat: (typeof ETATS)[number],
            regle: string
        ): Promise<Buffer> => {
            await page.mouse.move(720, 830);
            const vu = await dessiner(page, regle);
            expect(vu, 'the list, its bar at the edge').toEqual({
                barre: 16,
                droite: 1440,
                haute,
                y: 600,
            });
            await pause(400);
            if (etat !== 'au repos') {
                await page.mouse.move(1430, milieuDuCurseur - 2);
                await page.mouse.move(1432, milieuDuCurseur);
            }
            if (etat === 'tenu') await page.mouse.down();
            await pause(400);
            const png = await page.screenshot({
                clip: { height: HAUT, width: LARGE, x: X, y: 0 },
            });
            if (etat === 'tenu') await page.mouse.up();
            return sharp(png).removeAlpha().raw().toBuffer();
        };

        const lignes: string[] = [];
        const vus: number[] = [];
        const bandes: { image: Buffer; haut: number }[] = [];
        for (const etat of ETATS) {
            const images = new Map<string, Buffer>();
            for (const [nom, regle] of Object.entries(DESSINS))
                images.set(nom, await prendre(etat, regle));
            const a = images.get('aujourd’hui');
            if (!a) throw new Error('no picture');
            let haut = 0;
            for (const nom of ['sans lui', 'deux fois le même', 'en ombre']) {
                const b = images.get(nom);
                if (!b) throw new Error(`no picture: ${nom}`);
                const autres: { x: number; y: number; ecart: number }[] = [];
                for (let n = 0; n < a.length; n += 3) {
                    const ecart = Math.max(
                        ...[0, 1, 2].map((c) => Math.abs(a[n + c] - b[n + c]))
                    );
                    if (ecart > 0)
                        autres.push({
                            ecart,
                            x: (n / 3) % LARGE,
                            y: Math.floor(n / 3 / LARGE),
                        });
                }
                const nets = autres.filter(({ ecart }) => ecart > 2);
                const bord = (l: number[]) =>
                    l.length ? `${Math.min(...l)} à ${Math.max(...l)}` : '-';
                if (nom === 'sans lui') {
                    const ys = nets.map(({ y }) => y);
                    haut = ys.length ? Math.min(...ys) : 0;
                    vus.push(nets.length);
                    if (etat === 'au repos' && ys.length)
                        milieuDuCurseur = Math.round(
                            (Math.min(...ys) + Math.max(...ys)) / 2
                        );
                }
                const pires = [...autres]
                    .sort((p, q) => q.ecart - p.ecart)
                    .slice(0, 6)
                    .map(({ ecart, x, y }) => {
                        const n = (y * LARGE + x) * 3;
                        return `${x}/${y - haut} ${ecart} (${[...a.subarray(n, n + 3)].join(' ')} > ${[...b.subarray(n, n + 3)].join(' ')})`;
                    });
                lignes.push(
                    `${etat}, ${nom} : ${autres.length} points autres sur ${a.length / 3}, ${nets.length} de plus de 2, ${autres.reduce((p, { ecart }) => Math.max(p, ecart), 0)} sur 255 au pire ; ceux de plus de 2 : x ${bord(nets.map(({ x }) => x))}, y ${bord(nets.map(({ y }) => y))}`,
                    ...(nom === 'sans lui'
                        ? []
                        : [
                              `  les pires (x/y dans le curseur, écart) : ${pires.join(' ; ') || 'aucun'}`,
                          ])
                );
            }
            for (const nom of ['aujourd’hui', 'en ombre'])
                bandes.push({ haut, image: images.get(nom) as Buffer });
        }
        console.log(lignes.join('\n'));
        await ecrire(test.info().outputPath('carte.png'), lignes);
        // The thumb's top, 12 times bigger: today then as a shadow, three times.
        const morceaux = await Promise.all(
            bandes.map(({ haut, image }) =>
                sharp(image, {
                    raw: { channels: 3, height: HAUT, width: LARGE },
                })
                    .extract({
                        height: 40,
                        left: 0,
                        top: Math.min(Math.max(0, haut - 6), HAUT - 40),
                        width: LARGE,
                    })
                    .resize({ height: 480, kernel: 'nearest', width: 240 })
                    .png()
                    .toBuffer()
            )
        );
        await sharp({
            create: {
                background: '#fff',
                channels: 3,
                height: 480,
                width: 250 * morceaux.length,
            },
        })
            .composite(
                morceaux.map((input, n) => ({ input, left: 250 * n, top: 0 }))
            )
            .png()
            .toFile(test.info().outputPath('curseur.png'));
        for (const [n, etat] of ETATS.entries())
            expect(
                vus[n],
                `the picture shows the thumb, ${etat}`
            ).toBeGreaterThan(300);
    } finally {
        await closeElectronAppAndConfirmExit(app);
    }
});
