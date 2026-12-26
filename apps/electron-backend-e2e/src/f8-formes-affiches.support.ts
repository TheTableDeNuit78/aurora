// THROWAWAY (window 8, 26 Dec 2026), never on master. On Hugo's PC the first
// wheel down Films, after each launch, holds one picture for 75 to 122 ms: the
// graphics card prepares two drawing programs while it paints one tile. Which
// drawing asks for them? His posters are all one kind (lossy WebP, 4:2:0): only
// their shape changes. One shape at a time here, on a freshly opened app, and
// ANGLE writes the text of every program it is given (dumpShaderSource).
import { mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { APIRequestContext, CDPSession, Page } from '@playwright/test';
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
import { ecrire, milieu, pause } from './f8-mesures.support';

/** No graphics card at GitHub's: Windows' software one, behind the same ANGLE. */
const CARD = [
    '--ignore-gpu-blocklist',
    '--enable-gpu-rasterization',
    '--use-angle=d3d11-warp',
    // The text of each program, once, in ANGLE_SHADER_DUMP_PATH: the graphics
    // process may write there only out of its sandbox.
    '--enable-angle-features=dumpShaderSource',
    '--disable-gpu-sandbox',
];
const CATEGORIES = [
    'toplevel',
    'blink.user_timing',
    'gpu',
    'disabled-by-default-skia.gpu',
    'disabled-by-default-skia.shaders',
    // `RasterTask`, and the layer each one paints.
    'cc',
];
/** The two programs still without a name on Hugo's card size. */
const CIBLES = ['17969720', '30660573'];
const TOURS = 3;
const ZERO = 'f8-zero';
const CRANS = 45;
/** Steps of 3 notches: as far down as the whole wheel goes. */
const PAS = 15;
/** The posters of the first screen and of the rows just under it: all alike. */
const PREMIERES = 24;

type Forme = readonly [large: number, haut: number, profil?: true];
const COURANTE: Forme = [342, 513];

interface Facon {
    /** The other shapes, each in its turn. */
    readonly formes: readonly Forme[];
    /** One poster in so many has one of them. */
    readonly une: number;
    readonly aucune?: true;
    /** The remedy tried: one poster of each shape painted at rest, in a box nobody sees. */
    readonly boite?: true;
    /** Hugo's card size (« petites », the toolbar's second button). */
    readonly petite?: true;
    /** What Films never shows this time: one thing at a time. */
    readonly ote?: string;
    /** Each card has this quality tag: the mock's films have none. */
    readonly etiquette?: '4K' | 'HDR';
    /** The page opened, nothing more. */
    readonly ouvre?: true;
    /** Down by small steps: where, and what is on screen, when a target comes. */
    readonly pas?: true;
    /** The app draws its own box at rest (`poster-paint-ahead.ts`). */
    readonly remede?: true;
}
const cache = (quoi: string) => `${quoi}{visibility:hidden!important}`;

// Read in the cache of a copy of his profile (sortes-affiches.txt).
const PLUS_COURTES: readonly Forme[] = [
    [342, 456],
    [342, 465],
    [342, 482],
    [342, 453],
];
const A_PEU_PRES: readonly Forme[] = [
    [342, 512],
    [342, 514],
    [342, 507],
];
const PROFIL: Forme = [342, 513, true];
const CHEZ_LUI: readonly Forme[] = [...PLUS_COURTES, ...A_PEU_PRES, PROFIL];
/**
 * The page's scrollbar thumb (`_page-scrollbar.scss`) is round, in a clear
 * frame: Blink cuts it round, then paints its colour in a group of its own.
 * The same drawing without a group: a shadow inside that frame, wide enough to
 * fill it.
 */
const CURSEUR =
    '::-webkit-scrollbar-thumb{background-color:transparent!important;box-shadow:inset 0 0 0 8px var(--app-scroll-thumb,#75757f)!important}';
const SANS_CURSEUR =
    '::-webkit-scrollbar-thumb{background-color:transparent!important;box-shadow:none!important}';
const FACONS: Readonly<Record<string, Facon>> = {
    'toutes pareilles': { formes: [], une: 1 },
    'comme chez lui': { formes: CHEZ_LUI, une: 9 },
    'comme chez lui, boîte': { formes: CHEZ_LUI, une: 9, boite: true },
    'petites cartes': { formes: CHEZ_LUI, une: 9, petite: true },
    'petites cartes, boîte': {
        formes: CHEZ_LUI,
        une: 9,
        boite: true,
        petite: true,
    },
    // Both causes: the programs asked for at rest, and the scrollbar's thumb.
    'comme chez lui, remède entier': {
        formes: CHEZ_LUI,
        une: 9,
        remede: true,
        ote: CURSEUR,
    },
    'petites cartes, remède entier': {
        formes: CHEZ_LUI,
        une: 9,
        petite: true,
        remede: true,
        ote: CURSEUR,
    },
    'plus courtes': { formes: PLUS_COURTES, une: 6 },
    'à peu près': { formes: A_PEU_PRES, une: 6 },
    'avec profil': { formes: [PROFIL], une: 6 },
    'sans affiche': { formes: [], une: 1, aucune: true },
    // 30660573 comes with no poster at all, and while Films opens with the
    // middle size: what is left out when it does not come is what asks for it.
    ouverture: { formes: [], une: 1, ouvre: true },
    'petites, pas à pas': { formes: [], une: 1, petite: true, pas: true },
    'petites, sans note': {
        formes: [],
        une: 1,
        petite: true,
        ote: cache('app-grid-list .rating,app-grid-list .rating *'),
    },
    'petites, sans étiquettes': {
        formes: [],
        une: 1,
        petite: true,
        ote: cache(
            'app-grid-list .grid-card-tags *,app-grid-list .grid-card-new,app-grid-list .grid-card-seen,app-grid-list .grid-card-language'
        ),
    },
    'curseur caché': { formes: [], une: 1, ouvre: true, ote: SANS_CURSEUR },
    'curseur en ombre': { formes: [], une: 1, ouvre: true, ote: CURSEUR },
    'petites, curseur en ombre': {
        formes: CHEZ_LUI,
        une: 9,
        petite: true,
        ote: CURSEUR,
    },
    // 17969720, asked for on the way down once the thumb has no group left.
    'petites, ombre, pas à pas': {
        formes: CHEZ_LUI,
        une: 9,
        petite: true,
        pas: true,
        ote: CURSEUR,
    },
    'petites, ombre, sans survol': {
        formes: CHEZ_LUI,
        une: 9,
        petite: true,
        ote: `${CURSEUR}app-grid-list mat-card,app-grid-list mat-card *{pointer-events:none!important}`,
    },
    'petites, ombre, boîte': {
        formes: CHEZ_LUI,
        une: 9,
        boite: true,
        petite: true,
        ote: CURSEUR,
    },
    'petites, étiquettes HDR': {
        formes: CHEZ_LUI,
        une: 9,
        petite: true,
        etiquette: 'HDR',
    },
    'petites, étiquettes 4K': {
        formes: CHEZ_LUI,
        une: 9,
        petite: true,
        etiquette: '4K',
    },
};

/** What the app's box says of itself, in this throwaway build only. */
interface Boite {
    readonly a: number;
    readonly de: number;
    readonly fini: boolean;
    readonly pire: number;
    readonly rates: number;
    readonly sans: boolean;
}
const lireBoite = (page: Page) =>
    page.evaluate(
        () => (globalThis as unknown as { __f8Boite?: Boite }).__f8Boite ?? null
    );

interface TraceEvent {
    readonly name: string;
    readonly ph: string;
    readonly pid: number;
    readonly tid: number;
    readonly ts: number;
    readonly dur?: number;
    readonly args?: Readonly<Record<string, unknown>>;
}

const images = new Map<string, Promise<Buffer>>();
function image(graine: string, [large, haut, profil]: Forme): Promise<Buffer> {
    const cle = [graine, large, haut, profil].join('/');
    let faite = images.get(cle);
    if (!faite) {
        let n = 0;
        for (const c of graine) n = (n * 31 + c.charCodeAt(0)) >>> 0;
        const teinte = n % 360;
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${large}" height="${haut}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${teinte},60%,45%)"/><stop offset="1" stop-color="hsl(${(teinte + 90) % 360},55%,25%)"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="${n % large}" cy="40%" r="28%" fill="hsl(${(teinte + 180) % 360},70%,60%)"/></svg>`;
        const dessin = sharp(Buffer.from(svg)).flatten();
        faite = (profil ? dessin.withIccProfile('p3') : dessin)
            .webp({ quality: 82 })
            .toBuffer();
        images.set(cle, faite);
    }
    return faite;
}

/** Posters as his: lossy WebP, 4:2:0; the Home's and Films' first ones alike, then this way's. */
async function servir(page: Page, { aucune, formes, une }: Facon) {
    const places = new Map<string, number>();
    const servies = new Map<string, number>();
    const suivi = { films: false, servies };
    await page.route(
        (url) => url.hostname === 'picsum.photos',
        async (route) => {
            const match = new URL(route.request().url()).pathname.match(
                /\/seed\/([^/]+)\/(\d+)\/(\d+)/
            );
            if (!match) return route.fulfill({ body: '', status: 404 });
            const [, graine, large, haut] = match;
            let forme: Forme = [Number(large), Number(haut)];
            if (Number(haut) > Number(large)) {
                if (aucune) return route.fulfill({ body: '', status: 404 });
                const place = places.get(graine) ?? places.size;
                if (suivi.films) places.set(graine, place);
                const autre = place - PREMIERES;
                forme =
                    formes.length > 0 &&
                    suivi.films &&
                    autre >= 0 &&
                    autre % une === 0
                        ? formes[(autre / une) % formes.length]
                        : COURANTE;
                const dit = forme.join('x');
                servies.set(dit, (servies.get(dit) ?? 0) + 1);
            }
            return route.fulfill({
                body: await image(graine, forme),
                contentType: 'image/webp',
                status: 200,
            });
        }
    );
    return suivi;
}

/**
 * What a card draws for the first time on the way down, one thing at a time:
 * its poster's frame as `grid-list-aurora.scss` has it (1px, 14px corners).
 */
interface Peinture {
    readonly forme?: Forme;
    readonly opacite?: number;
    readonly fondu?: true;
    /** No round corner: what a tile sees that falls in the middle of a card. */
    readonly carre?: true;
    /** The frame's height (px), its corners then in other tiles than its middle. */
    readonly haut?: number;
    /** A quality tag's own background (`.grid-card-tag--4k`, `--hdr`). */
    readonly etiquette?: string;
    /** The tag where the app has it: on the card, outside its poster's frame. */
    readonly dehors?: true;
    /** Two things half seen together: painted apart, then laid down as one picture. */
    readonly groupe?: true;
    /** The poster with no loss: its colours in one plane, and no profile. */
    readonly sansPerte?: true;
    /**
     * Six stroked concave paths beside it: from six on, Chromium paints the
     * whole layer with multisampling (`GetMSAASampleCountForRaster`), and Skia
     * then draws each rectangle with another program (`FillRRectOp`).
     */
    readonly traits?: true;
}
const PEINTURES: Readonly<Record<string, Peinture>> = {
    dégradé: { traits: true },
    // 17969720: a whole picture, its colours in one plane, nothing cut apart.
    'un groupe à demi transparent': { groupe: true, traits: true },
    '513 sans perte': { forme: [342, 513], sansPerte: true, traits: true },
    '456 sans perte': { forme: [342, 456], sansPerte: true, traits: true },
    'affiche 456': { forme: [342, 456], traits: true },
    'affiche 465': { forme: [342, 465], traits: true },
    'affiche 453': { forme: [342, 453], traits: true },
    // 18004448, a poster cut on its sides, its colours in one plane.
    'affiche 456 à profil': { forme: [342, 456, true], traits: true },
    'affiche 513 à profil': { forme: [342, 513, true], traits: true },
    'étiquette HDR': { etiquette: '#f0902c,#ffca5c', traits: true },
    'étiquette HDR hors du cadre': {
        etiquette: '#f0902c,#ffca5c',
        dehors: true,
        traits: true,
    },
    'étiquette 4K hors du cadre': {
        etiquette: '#6a5cff,#cd3d80',
        dehors: true,
        traits: true,
    },
};

/** The box, on the Home page at rest: the worst picture the page had meanwhile. */
async function peindreAuRepos(
    page: Page,
    {
        carre,
        dehors,
        etiquette,
        fondu,
        forme,
        groupe,
        haut,
        opacite,
        sansPerte,
        traits,
    }: Peinture,
    largeur: number
): Promise<number> {
    const donnees = forme && (await image('boite', forme));
    const source = donnees
        ? `data:image/webp;base64,${(sansPerte ? await sharp(donnees).webp({ lossless: true }).toBuffer() : donnees).toString('base64')}`
        : null;
    return page.evaluate(
        async ({
            carre,
            dehors,
            etiquette,
            fondu,
            groupe,
            haut,
            largeur,
            opacite,
            source,
            traits,
        }) => {
            const boite = document.createElement('div');
            boite.style.cssText = `width:${largeur}px;position:fixed;left:0;top:0;opacity:.001;will-change:opacity;pointer-events:none;z-index:2147483647;contain:layout paint`;
            const cadre = document.createElement('div');
            cadre.style.cssText = `position:relative;box-sizing:border-box;width:100%;${haut ? `height:${haut}px` : 'aspect-ratio:2/3'};border:1px solid #24242e;border-radius:${carre ? 0 : 14}px;overflow:hidden;isolation:isolate;background:#1a1a22`;
            boite.append(cadre);
            if (etiquette) {
                const mot = document.createElement('span');
                mot.textContent = '4K';
                mot.style.cssText = `position:absolute;top:6px;right:6px;padding:2px 5px;border-radius:4px;color:#fff;font-size:9.5px;font-weight:700;letter-spacing:.04em;line-height:1;background:linear-gradient(120deg,${etiquette})`;
                (dehors ? boite : cadre).append(mot);
            } else if (groupe) {
                const ensemble = document.createElement('span');
                ensemble.style.cssText =
                    'position:absolute;inset:30px;opacity:.5';
                for (const teinte of ['#f0902c', '#6a5cff']) {
                    const un = document.createElement('span');
                    un.style.cssText = `position:absolute;inset:${ensemble.childElementCount * 12}px;background:${teinte}`;
                    ensemble.append(un);
                }
                cadre.append(ensemble);
            } else if (source) {
                const img = new Image();
                const visible = fondu ? 0 : (opacite ?? 1);
                img.style.cssText = `width:100%;height:100%;object-fit:cover;display:block;opacity:${visible};${fondu ? 'transition:opacity 130ms ease -16ms' : ''}`;
                img.src = source;
                await img.decode();
                cadre.append(img);
            } else {
                const fond = document.createElement('span');
                fond.style.cssText =
                    'position:absolute;inset:0;z-index:-1;background:linear-gradient(140deg,hsl(210 45% 24%),hsl(250 45% 16%))';
                cadre.append(fond);
            }
            if (traits) {
                const SVG = 'http://www.w3.org/2000/svg';
                const dessin = document.createElementNS(SVG, 'svg');
                dessin.setAttribute('viewBox', '0 0 8 8');
                dessin.style.cssText =
                    'position:absolute;right:0;bottom:0;width:8px;height:8px';
                for (let n = 0; n < 6; n++) {
                    const trait = document.createElementNS(SVG, 'path');
                    trait.setAttribute('d', 'M1 1H7L4 4L7 7H1');
                    trait.setAttribute('fill', 'none');
                    trait.setAttribute('stroke', '#fff');
                    dessin.append(trait);
                }
                boite.append(dessin);
            }
            await new Promise((ok) => requestIdleCallback(ok));
            const tour = () =>
                new Promise<number>((ok) => requestAnimationFrame(ok));
            let avant = await tour();
            document.body.append(boite);
            let pire = 0;
            for (let n = 0; n < 24; n++) {
                const t = await tour();
                pire = Math.max(pire, t - avant);
                avant = t;
                if (n === 1 && fondu)
                    cadre
                        .querySelector('img')
                        ?.style.setProperty('opacity', '1');
            }
            boite.remove();
            return pire;
        },
        {
            carre,
            dehors,
            etiquette,
            fondu,
            groupe,
            haut,
            largeur,
            opacite,
            source,
            traits,
        }
    );
}

/** A command of a layer's own log (`LayerTree.snapshotCommandLog`). */
interface Commande {
    readonly method: string;
    readonly params?: {
        readonly path?: {
            readonly bounds?: Readonly<Record<string, number>>;
            readonly convexity?: string;
        };
        readonly paint?: Readonly<Record<string, unknown>>;
    };
}

/** Each group a layer paints apart: what comes just before, and all it holds. */
function groupes(journal: readonly Commande[]): string[] {
    return journal.flatMap(({ method }, n) => {
        if (method !== 'saveLayer') return [];
        let fin = n;
        for (let fond = 0; fin < journal.length; fin++) {
            if (/^save/.test(journal[fin].method)) fond++;
            else if (journal[fin].method === 'restore' && --fond === 0) break;
        }
        const de = Math.max(0, n - 12);
        return [
            `  LE GROUPE ${n}, jusqu'à ${fin} sur ${journal.length} :`,
            ...journal
                .slice(de, Math.min(fin + 4, n + 28))
                .map(
                    ({ method: quoi, params }, i) =>
                        `    ${de + i} ${quoi} ${JSON.stringify(params ?? {}).slice(0, 300)}`
                ),
        ];
    });
}

/**
 * Of each layer, the paths that count towards the six (Chromium's own rule,
 * `DrawPathOp::CountSlowPaths`): concave, and stroked or 64px or more.
 */
async function tracesDifficiles(
    cdp: CDPSession,
    suivi: Couches
): Promise<string[]> {
    if (!suivi.enRoute) {
        suivi.enRoute = true;
        await cdp.send('LayerTree.enable');
        await pause(700);
    }
    const couches = suivi.actuelles.map(([id, taille]) => ({ id, taille }));
    const dits: string[] = [];
    for (const { id, taille } of couches) {
        try {
            const { snapshotId } = await cdp.send('LayerTree.makeSnapshot', {
                layerId: id,
            });
            const { commandLog } = await cdp.send(
                'LayerTree.snapshotCommandLog',
                { snapshotId }
            );
            await cdp.send('LayerTree.releaseSnapshot', { snapshotId });
            const traces = (commandLog as unknown as Commande[]).filter(
                ({ method }) => method === 'drawPath'
            );
            const durs = traces.filter(({ params }) => {
                if (params?.path?.convexity === 'Convex') return false;
                const bords: Readonly<Record<string, number>> =
                    params?.path?.bounds ?? {};
                const { bottom, left, right, top } = bords;
                return (
                    params?.paint?.['styleName'] !== 'Fill' ||
                    right - left >= 64 ||
                    bottom - top >= 64
                );
            });
            const montre = (durs.length > 0 ? durs : traces)
                .slice(0, 3)
                .map(({ params }) =>
                    JSON.stringify({
                        b: params?.path?.bounds,
                        c: params?.path?.convexity,
                        p: params?.paint,
                    }).slice(0, 260)
                );
            const decoupes = (commandLog as unknown as Commande[]).filter(
                ({ method }) => method === 'clipPath'
            ).length;
            dits.push(
                `couche ${id}, ${taille} : ${commandLog.length} dessins, ${traces.length} tracés, ${durs.length} difficiles, ${decoupes} découpes par un tracé ; ${montre.join(' | ')}`
            );
            // What a program with one picture and an opacity may come from.
            const rares = new Map<string, number>();
            for (const {
                method,
                params,
            } of commandLog as unknown as Commande[])
                if (
                    /^(saveLayer|drawImage|drawPicture|drawAtlas|drawVert|drawPatch|drawDRRect|drawSpecial)/.test(
                        method
                    )
                ) {
                    const dit = `${method} ${JSON.stringify(params ?? {})
                        .replace(
                            /"(left|top|right|bottom|x|y|uniqueID)":-?[\d.e-]+,?/g,
                            ''
                        )
                        .slice(0, 230)}`;
                    rares.set(dit, (rares.get(dit) ?? 0) + 1);
                }
            dits.push(
                ...[...rares].slice(0, 9).map(([dit, n]) => `  ${n} × ${dit}`)
            );
            if (taille === '1440x860')
                dits.push(...groupes(commandLog as unknown as Commande[]));
        } catch (erreur) {
            dits.push(
                `couche ${id}, ${taille} : ${String(erreur).slice(0, 120)}`
            );
        }
    }
    return dits;
}

/** The page's layers, by the number the card's tasks name them with. */
interface Couches {
    /** Those of now that draw something. */
    actuelles: (readonly [id: string, taille: string])[];
    readonly toutes: Map<string, string>;
    enRoute: boolean;
}

function suivreCouches(cdp: CDPSession): Couches {
    const suivi: Couches = { actuelles: [], enRoute: false, toutes: new Map() };
    cdp.on('LayerTree.layerTreeDidChange', ({ layers }) => {
        if (!layers) return;
        const dites = layers.map(
            ({ drawsContent, height, layerId, width }) =>
                [layerId, `${width}x${height}`, drawsContent] as const
        );
        for (const [id, taille] of dites) suivi.toutes.set(id, taille);
        suivi.actuelles = dites
            .filter(([, , dessine]) => dessine)
            .map(([id, taille]) => [id, taille]);
    });
    return suivi;
}

/** What is see-through, masked, filtered, or a picture, on screen now. */
const inventaire = (page: Page) =>
    page.evaluate(() => {
        const vus = new Map<string, number>();
        for (const el of document.querySelectorAll('*')) {
            const r = el.getBoundingClientRect();
            if (
                r.width < 1 ||
                r.height < 1 ||
                r.bottom < 0 ||
                r.right < 0 ||
                r.top > innerHeight ||
                r.left > innerWidth ||
                !el.checkVisibility({
                    opacityProperty: true,
                    visibilityProperty: true,
                } as CheckVisibilityOptions)
            )
                continue;
            const nom = `${el.localName}.${(el.getAttribute('class') ?? '').trim().split(/\s+/).slice(0, 3).join('.')}`;
            const noter = (dit: string) =>
                vus.set(`${nom}${dit}`, (vus.get(`${nom}${dit}`) ?? 0) + 1);
            for (const pseudo of ['', '::before', '::after']) {
                const s = getComputedStyle(el, pseudo || undefined);
                if (pseudo && /^(none|normal)$/.test(s.content)) continue;
                if (s.visibility === 'hidden' || s.display === 'none') continue;
                const opacite = Number(s.opacity);
                if (opacite > 0 && opacite < 1)
                    noter(`${pseudo} opacité ${opacite.toFixed(2)}`);
                if (s.maskImage && s.maskImage !== 'none')
                    noter(`${pseudo} masque ${s.maskImage.slice(0, 60)}`);
                if (s.filter !== 'none') noter(`${pseudo} filtre ${s.filter}`);
                if (s.mixBlendMode !== 'normal')
                    noter(`${pseudo} mélange ${s.mixBlendMode}`);
                if (s.backgroundImage.includes('url('))
                    noter(`${pseudo} fond ${s.backgroundImage.slice(0, 60)}`);
                else if (
                    s.backgroundImage !== 'none' &&
                    s.backgroundSize !== 'auto'
                )
                    noter(`${pseudo} dégradé en ${s.backgroundSize}`);
            }
            if (el instanceof HTMLImageElement)
                noter(
                    ` image ${el.naturalWidth}x${el.naturalHeight} ${el.currentSrc.replace(/\d+/g, 'n').slice(0, 50)}`
                );
            if (/^(canvas|video|image)$/.test(el.localName)) noter('');
        }
        return [...vus].map(([dit, n]) => `${n} × ${dit}`);
    });

interface Programme {
    readonly cle: string;
    /** On the wall clock, as `performance.timeOrigin`. */
    readonly quand: number;
    readonly sommets: boolean;
    readonly texte: string;
}

/** What ANGLE wrote since the last time, in its order. */
function neufs(dossier: string, vus: Set<string>): Programme[] {
    return readdirSync(dossier)
        .filter((nom) => !vus.has(nom))
        .map((nom) => {
            vus.add(nom);
            const texte = readFileSync(join(dossier, nom), 'utf8');
            return {
                cle: nom.replace(/\..*$/, ''),
                quand: statSync(join(dossier, nom)).birthtimeMs,
                sommets: texte.includes('gl_Position'),
                texte,
            };
        })
        .sort((a, b) => a.quand - b.quand);
}

interface Roule {
    /** The gesture's start, on the wall clock. */
    readonly depart: number;
    /** Each picture: its time after the start, and how far down. */
    readonly images: readonly (readonly [number, number])[];
}

async function rouler(page: Page, sens: 1 | -1, crans = CRANS): Promise<Roule> {
    await page.evaluate((zero) => {
        let boite = document.elementFromPoint(innerWidth / 2, 400);
        while (
            boite &&
            !(
                boite.scrollHeight > boite.clientHeight + 4 &&
                /auto|scroll/.test(getComputedStyle(boite).overflowY)
            )
        )
            boite = boite.parentElement;
        if (!boite) throw new Error('nothing scrolls here');
        const debut = performance.mark(zero).startTime;
        const suivi = {
            depart: performance.timeOrigin + debut,
            fini: false,
            images: [] as [number, number][],
        };
        Object.assign(globalThis, { __f8formes: suivi });
        const liste = boite;
        const tour = (t: number) => {
            suivi.images.push([t - debut, liste.scrollTop]);
            if (!suivi.fini) requestAnimationFrame(tour);
        };
        requestAnimationFrame(tour);
    }, ZERO);
    await page.mouse.move(720, 400);
    const envois: Promise<void>[] = [];
    for (let cran = 0; cran < crans; cran++) {
        envois.push(page.mouse.wheel(0, sens * 100));
        await pause(25);
    }
    await Promise.all(envois);
    await pause(900);
    return finir(page);
}

const finir = (page: Page) =>
    page.evaluate((): Roule => {
        const { __f8formes: s } = globalThis as unknown as {
            __f8formes: {
                depart: number;
                fini: boolean;
                images: [number, number][];
            };
        };
        s.fini = true;
        return { depart: s.depart, images: s.images };
    });

const ajouter = (page: Page, regle: string) =>
    page.evaluate((une) => {
        const feuille = new CSSStyleSheet();
        feuille.replaceSync(une);
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, feuille];
    }, regle);

/** As the template has it: on the card, outside its poster's frame. */
const etiqueter = (page: Page, mot: string) =>
    page.evaluate((dit) => {
        const poser = () => {
            for (const carte of document.querySelectorAll(
                'app-grid-list mat-card'
            )) {
                if (carte.querySelector('.grid-card-tags')) continue;
                const faire = (classe: string) => {
                    const element = document.createElement('span');
                    // Angular's own mark, or its styles pass it by.
                    for (const nom of carte.getAttributeNames())
                        if (nom.startsWith('_ngcontent'))
                            element.setAttribute(nom, '');
                    element.className = classe;
                    return element;
                };
                const groupe = faire(
                    `grid-card-tags${carte.querySelector('.rating') ? ' grid-card-tags--under-rating' : ''}`
                );
                const une = faire(
                    `grid-card-tag grid-card-tag--${dit.toLowerCase()}`
                );
                une.textContent = dit;
                groupe.append(une);
                carte.append(groupe);
            }
        };
        poser();
        new MutationObserver(poser).observe(document.body, {
            childList: true,
            subtree: true,
        });
    }, mot);

/**
 * The page's scrollbar as it is, then drawn as a shadow: the same pixels? Twice
 * the same first (the noise), without it last (this picture does show it).
 */
async function comparerCurseur(page: Page): Promise<string[]> {
    const prendre = async (regle?: string) => {
        if (regle) await ajouter(page, regle);
        await pause(500);
        return page.screenshot({
            clip: { height: 860, width: 20, x: 1420, y: 0 },
        });
    };
    const avant = await prendre();
    const encore = await prendre();
    const ombre = await prendre(CURSEUR);
    const sans = await prendre(SANS_CURSEUR);
    const [a, b, c, d] = await Promise.all(
        [avant, encore, ombre, sans].map((png) =>
            sharp(png).removeAlpha().raw().toBuffer()
        )
    );
    let haut = 860;
    const comparer = (quoi: string, autre: Buffer) => {
        let pire = 0;
        let combien = 0;
        a.forEach((valeur, n) => {
            const ecart = Math.abs(valeur - autre[n]);
            if (ecart === 0) return;
            combien++;
            pire = Math.max(pire, ecart);
            if (autre === d) haut = Math.min(haut, Math.floor(n / 60));
        });
        return `LE CURSEUR, ${quoi} : ${combien} valeurs autres sur ${a.length}, ${pire} sur 255 au pire`;
    };
    const dits = [
        comparer('deux fois le même', b),
        comparer('en ombre', c),
        comparer('sans lui', d),
    ];
    const morceaux = await Promise.all(
        [avant, ombre].map((png) =>
            sharp(png)
                .extract({
                    height: 60,
                    left: 0,
                    top: Math.min(Math.max(0, haut - 10), 800),
                    width: 20,
                })
                .resize({ height: 720, kernel: 'nearest', width: 240 })
                .png()
                .toBuffer()
        )
    );
    await sharp({
        create: { background: '#fff', channels: 3, height: 720, width: 500 },
    })
        .composite([
            { input: morceaux[0], left: 0, top: 0 },
            { input: morceaux[1], left: 260, top: 0 },
        ])
        .png()
        .toFile(test.info().outputPath('curseur.png'));
    return dits;
}

async function ouvrir(page: Page, { etiquette, ote }: Facon): Promise<Roule> {
    await page.evaluate((zero) => {
        const debut = performance.mark(zero).startTime;
        Object.assign(globalThis, {
            __f8formes: {
                depart: performance.timeOrigin + debut,
                fini: false,
                images: [],
            },
        });
    }, ZERO);
    await page.locator('[data-test-id="bar-tab-movies"]').click();
    if (ote) await ajouter(page, ote);
    if (etiquette) await etiqueter(page, etiquette);
    await expect(page.locator('app-grid-list mat-card').first()).toBeVisible({
        timeout: 30_000,
    });
    await pause(5000);
    if (etiquette)
        await expect(
            page.locator('app-grid-list mat-card .grid-card-tag').first()
        ).toHaveCSS('background-image', /^linear-gradient/);
    return finir(page);
}

interface Lu {
    readonly neufs: readonly Programme[];
    readonly roule: Roule;
    /** The card's tasks that prepared a program: when, how long, what they drew. */
    readonly taches: readonly string[];
    /** Around each target: the layers painted just before, and the card's own words. */
    readonly autour: readonly string[];
}

/** For each target, asked at `t` ms: which layer was painted, and by what. */
function lireAutour(
    events: readonly TraceEvent[],
    cibles: readonly (readonly [cle: string, t: number])[],
    couches: ReadonlyMap<string, string>
): string[] {
    const mark = events.find(({ name, ph }) => name === ZERO && ph !== 'E');
    if (!mark || cibles.length === 0) return [];
    const at = (ts: number) => (ts - mark.ts) / 1000;
    const carte = events.find(
        ({ args, name }) =>
            name === 'thread_name' && args?.['name'] === 'CrGpuMain'
    );
    return cibles.flatMap(([cle, t]) => {
        const peintes = new Map<string, number[]>();
        for (const { args, name, ph, ts } of events) {
            const quand = at(ts);
            if (name !== 'RasterTask' || ph === 'E') continue;
            if (quand < t - 450 || quand > t + 5) continue;
            const { layerId } = (args?.['tileData'] ?? {}) as {
                layerId?: number;
            };
            const id = String(layerId);
            peintes.set(id, [...(peintes.get(id) ?? []), quand - t]);
        }
        const surLaCarte = events
            .filter(
                ({ dur, ph, pid, tid, ts }) =>
                    ph === 'X' &&
                    pid === carte?.pid &&
                    tid === carte.tid &&
                    at(ts) <= t + 3 &&
                    at(ts) + (dur ?? 0) / 1000 >= t - 60
            )
            .sort((a, b) => a.ts - b.ts);
        const noms = new Map<string, number>();
        for (const { name } of surLaCarte)
            noms.set(name, (noms.get(name) ?? 0) + 1);
        return [
            `  ${cle} à ${t.toFixed(0)} ms ; couches peintes juste avant : ${
                [...peintes]
                    .map(
                        ([id, quand]) =>
                            `${id} (${couches.get(id) ?? '?'}) ${quand.map((q) => q.toFixed(0)).join('/')}`
                    )
                    .join(', ') || 'aucune'
            }`,
            `  sur la carte : ${[...noms].map(([nom, n]) => `${nom} ${n}`).join(', ')}`,
            `  juste avant : ${surLaCarte
                .slice(-14)
                .map(
                    ({ args, name, ts }) =>
                        `${name} ${(at(ts) - t).toFixed(1)}${args && Object.keys(args).length > 0 ? ` ${JSON.stringify(args).slice(0, 90)}` : ''}`
                )
                .join(' > ')}`,
        ];
    });
}

function lireTaches(events: readonly TraceEvent[]): string[] {
    const mark = events.find(({ name, ph }) => name === ZERO && ph !== 'E');
    if (!mark) throw new Error('no mark in the trace');
    const at = (ts: number) => (ts - mark.ts) / 1000;
    const threads = new Map<string, string>();
    for (const { args, name, pid, tid } of events)
        if (name === 'thread_name')
            threads.set(`${pid}/${tid}`, String(args?.['name']));
    const carte = [...threads].find(([, nom]) => nom === 'CrGpuMain')?.[0];
    if (!carte) throw new Error('no card thread in the trace');
    const own = events
        .filter(({ ph, pid, tid }) => ph === 'X' && `${pid}/${tid}` === carte)
        .sort((a, b) => a.ts - b.ts || (b.dur ?? 0) - (a.dur ?? 0));
    const tasks: { de: number; a: number; dedans: TraceEvent[] }[] = [];
    for (const event of own) {
        const last = tasks.at(-1);
        const de = at(event.ts);
        if (last && de < last.a) last.dedans.push(event);
        else
            tasks.push({
                de,
                a: de + (event.dur ?? 0) / 1000,
                dedans: [event],
            });
    }
    const workers = events
        .filter(({ name, ph }) => ph === 'X' && /RunWorkerTask$/.test(name))
        .map(({ dur, ts }) => ({ de: at(ts), ms: (dur ?? 0) / 1000 }));
    return tasks
        .filter(
            ({ a, dedans }) =>
                a >= 0 && dedans.some(({ name }) => name === 'cache_miss')
        )
        .map(({ a, de, dedans }) => {
            const vus = new Map<string, number>();
            for (const { args, name } of dedans) {
                const nom = /GaussianBlur/.test(name)
                    ? `flou ${Number(args?.['sigmaX']).toFixed(1)}`
                    : /^Surface(Draw|Fill)Context::(draw|fill)/.test(name)
                      ? name.replace(/^Surface(Draw|Fill)Context::/, '')
                      : '';
                if (nom && !/^(drawShape$|drawFilledQuad)/.test(nom))
                    vus.set(nom, (vus.get(nom) ?? 0) + 1);
            }
            const combien = dedans.filter(
                ({ name }) => name === 'cache_miss'
            ).length;
            const prepare = workers
                .filter(({ de: quand }) => quand >= de && quand <= a)
                .map(({ ms }) => ms.toFixed(0));
            return `${de.toFixed(0)} +${(a - de).toFixed(0)} ${combien} prog. (préparés en ${prepare.join('+') || '?'}) : ${[...vus].map(([nom, n]) => `${nom} ${n}`).join(', ')}`;
        });
}

async function mesurer(
    cdp: CDPSession,
    dossier: string,
    vus: Set<string>,
    couches: Couches,
    geste: () => Promise<Roule>
): Promise<Lu> {
    const events: TraceEvent[] = [];
    const noter = ({ value }: { value: unknown[] }) => {
        for (const e of value) events.push(e as TraceEvent);
    };
    cdp.on('Tracing.dataCollected', noter);
    await cdp.send('Tracing.start', {
        transferMode: 'ReportEvents',
        traceConfig: {
            recordMode: 'recordAsMuchAsPossible',
            includedCategories: CATEGORIES,
        },
    });
    const roule = await geste();
    const fini = new Promise<void>((ok) =>
        cdp.once('Tracing.tracingComplete', () => ok())
    );
    await cdp.send('Tracing.end');
    await fini;
    cdp.off('Tracing.dataCollected', noter);
    const faits = neufs(dossier, vus);
    const cibles = faits
        .filter(({ cle, sommets }) => !sommets && estCible(cle))
        .map(({ cle, quand }) => [court(cle), quand - roule.depart] as const);
    return {
        autour: lireAutour(events, cibles, couches.toutes),
        neufs: faits,
        roule,
        taches: lireTaches(events),
    };
}

const estCible = (cle: string) => CIBLES.some((un) => cle.startsWith(un));

const court = (cle: string) => cle.slice(0, 8);
/** The text without what every program has, on one line. */
const serrer = (texte: string) =>
    texte
        .replace(/^\s*(#|precision ).*$/gm, '')
        .replace(/\s+/g, ' ')
        .replace(/ ?([{}();,=+*/<>?:-]) ?/g, '$1')
        .trim();

export async function jouer(
    dataDir: string,
    request: APIRequestContext,
    NOMS: readonly string[] = Object.keys(FACONS),
    voulus = TOURS
): Promise<void> {
    test.setTimeout(19 * 60_000);
    const depuis = Date.now();
    await resetMockServers(request, ['xtream']);
    const premiere = await launchElectronApp(dataDir, { args: CARD });
    await addXtreamPortal(premiere.mainWindow);
    await waitForXtreamWorkspaceReady(premiere.mainWindow);
    await closeElectronAppAndConfirmExit(premiere);

    const lignes: string[] = [
        `FILMS, l'app relancée à chaque façon ; ${PREMIERES} premières affiches pareilles`,
    ];
    const textes = new Map<string, Programme>();
    /** Of each fragment program, the gesture that first asked for it, turn by turn. */
    const quand = new Map<string, Map<string, string>>();
    const longues = new Map<string, number[]>();
    let plusLong = 0;
    let journalDit = false;
    let tours = 0;
    for (let tour = 0; tour < voulus; tour++) {
        const debutDuTour = Date.now();
        if (debutDuTour - depuis + plusLong > 17 * 60_000) break;
        for (const nom of NOMS.map((_, n) => NOMS[(n + tour) % NOMS.length])) {
            const dossier = test
                .info()
                .outputPath(`programmes-${tour}-${NOMS.indexOf(nom)}`);
            mkdirSync(dossier, { recursive: true });
            const app = await launchElectronApp(dataDir, {
                args: CARD,
                env: { ANGLE_SHADER_DUMP_PATH: dossier },
            });
            const page = app.mainWindow;
            try {
                const suivi = await servir(page, FACONS[nom]);
                await page.setViewportSize({ width: 1440, height: 860 });
                await page.emulateMedia({ reducedMotion: 'no-preference' });
                await pause(3000);
                const vus = new Set<string>();
                const note = (geste: string, faits: readonly Programme[]) => {
                    for (const fait of faits) {
                        if (!textes.has(fait.cle)) textes.set(fait.cle, fait);
                        if (fait.sommets) continue;
                        const par = quand.get(fait.cle) ?? new Map();
                        par.set(`${nom}/${tour}`, geste);
                        quand.set(fait.cle, par);
                    }
                };
                await page.evaluate(
                    (__f8Ordre) => Object.assign(globalThis, { __f8Ordre }),
                    FACONS[nom].remede ? 'avec' : 'sans'
                );
                await expect
                    .poll(async () => (await lireBoite(page))?.fini ?? false, {
                        timeout: 60_000,
                    })
                    .toBe(true);
                const repos = await lireBoite(page);
                expect(repos?.sans, nom).toBe(!FACONS[nom].remede);
                expect(repos?.rates, 'drawings that failed').toBe(0);
                lignes.push(
                    `-- au repos, ${nom} (tour ${tour + 1}) : de ${repos?.de.toFixed(0)} à ${repos?.a.toFixed(0)} ms, pire image ${repos?.pire.toFixed(0)} ms`
                );
                const debut = neufs(dossier, vus);
                note('d', debut);
                if (FACONS[nom].petite)
                    await page.evaluate(() => {
                        document.documentElement.dataset['coverSize'] = 'small';
                    });
                // One machine paints them in this order, the other backwards: a
                // program is only ever new once, whoever asks first is named.
                const peintures = Object.entries(PEINTURES);
                if (NOMS[0].endsWith('boîte') && tour % 2 === 0)
                    peintures.reverse();
                const largeur = FACONS[nom].petite ? 155 : 196;
                if (FACONS[nom].boite)
                    for (const [quoi, peinture] of peintures) {
                        const pire = await peindreAuRepos(
                            page,
                            peinture,
                            largeur
                        );
                        await pause(400);
                        const faits = neufs(dossier, vus);
                        note('r', faits);
                        const dits = faits
                            .filter(({ sommets }) => !sommets)
                            .map(({ cle }) => court(cle));
                        lignes.push(
                            `-- ${largeur} px, ${quoi} (tour ${tour + 1}) : ${dits.join(', ') || 'rien de neuf'} ; pire image ${pire.toFixed(0)} ms`
                        );
                    }
                suivi.films = true;
                suivi.servies.clear();
                const cdp = await app.electronApp.context().newCDPSession(page);
                const lus: [string, Lu][] = [];
                const { ouvre, pas } = FACONS[nom];
                const couches = suivreCouches(cdp);
                // Never in a way whose pictures are timed.
                if (ouvre || pas) {
                    couches.enRoute = true;
                    await cdp.send('LayerTree.enable');
                }
                const gestes = [
                    ['ouvre', () => ouvrir(page, FACONS[nom])],
                    ['bas', () => rouler(page, 1)],
                    ['haut', () => rouler(page, -1)],
                ] as const;
                for (const [geste, faire] of ouvre || pas
                    ? gestes.slice(0, 1)
                    : gestes) {
                    const lu = await mesurer(cdp, dossier, vus, couches, faire);
                    note(geste[0], lu.neufs);
                    lus.push([geste, lu]);
                    if (geste === 'ouvre')
                        lignes.push(
                            `une carte : ${await page.evaluate(() =>
                                [
                                    ...document.querySelectorAll(
                                        '.card-thumbnail-container'
                                    ),
                                ]
                                    .slice(0, 2)
                                    .map((c) =>
                                        c
                                            .getBoundingClientRect()
                                            .width.toFixed(2)
                                    )
                                    .join(', ')
                            )} px ; écran × ${await page.evaluate(() => devicePixelRatio)}`
                        );
                    await page.mouse.move(1, 1);
                    await pause(700);
                }
                lignes.push(
                    `== ${nom}, tour ${tour + 1} : ${debut.length} textes au démarrage ; ${[...suivi.servies].map(([f, n]) => `${f} ${n}`).join(', ') || 'aucune affiche'}`
                );
                for (const [
                    geste,
                    { autour, neufs: faits, roule, taches },
                ] of lus) {
                    const { depart, images: vues } = roule;
                    const ou = (t: number) =>
                        (vues.find(([a]) => a >= t) ?? vues.at(-1))?.[1] ?? 0;
                    if (geste !== 'ouvre') {
                        const ecarts = vues
                            .slice(1)
                            .map(([t], n) => t - vues[n][0]);
                        const pire = Math.max(...ecarts);
                        const cle = `${geste} | ${nom}`;
                        longues.set(cle, [...(longues.get(cle) ?? []), pire]);
                        // Not the longest one alone: every tile the thumb is in.
                        const lentes = `${cle}, images de plus de 25 ms`;
                        longues.set(lentes, [
                            ...(longues.get(lentes) ?? []),
                            ecarts.filter((ecart) => ecart > 25).length,
                        ]);
                        expect(
                            Math.max(...vues.map(([, y]) => y)),
                            'the list went down'
                        ).toBeGreaterThan(300);
                    }
                    lignes.push(
                        `${geste} : ${
                            faits
                                .filter(({ sommets }) => !sommets)
                                .map(({ cle, quand: a }) => {
                                    const t = a - depart;
                                    return `${court(cle)} à ${t.toFixed(0)} ms${geste === 'ouvre' ? '' : ` y ${ou(t).toFixed(0)}`}`;
                                })
                                .join(' ; ') || 'aucun'
                        }`
                    );
                    if (tour === 0 && geste !== 'ouvre')
                        lignes.push(...taches.map((t) => `  ${t}`));
                    if (tour === 0 || ouvre || pas) lignes.push(...autour);
                }
                if (tour === 0 && (nom === 'ouverture' || pas))
                    lignes.push(
                        'À L’ÉCRAN, OUVERT :',
                        ...(await inventaire(page)).map((d) => `  ${d}`)
                    );
                if (pas) {
                    let avant = new Set(await inventaire(page));
                    for (let n = 1; n <= PAS; n++) {
                        const lu = await mesurer(
                            cdp,
                            dossier,
                            vus,
                            couches,
                            () => rouler(page, 1, 3)
                        );
                        note('b', lu.neufs);
                        const ici = await inventaire(page);
                        const dits = lu.neufs
                            .filter(({ sommets }) => !sommets)
                            .map(
                                ({ cle, quand: a }) =>
                                    `${court(cle)} à ${(a - lu.roule.depart).toFixed(0)} ms`
                            );
                        if (dits.length > 0)
                            lignes.push(
                                `pas ${n}, y ${lu.roule.images.at(-1)?.[1].toFixed(0)} : ${dits.join(' ; ')}`,
                                ...lu.autour
                            );
                        if (lu.autour.length > 0)
                            lignes.push(
                                '  neuf à l’écran :',
                                ...ici
                                    .filter((d) => !avant.has(d))
                                    .map((d) => `    ${d}`),
                                // Once: the first turn it comes in.
                                ...(journalDit
                                    ? []
                                    : await tracesDifficiles(cdp, couches))
                            );
                        if (lu.autour.length > 0) journalDit = true;
                        avant = new Set(ici);
                    }
                }
                // Last: nothing measured comes after it.
                if (
                    tour === 0 &&
                    !pas &&
                    (!ouvre || /^(ouverture|curseur)/.test(nom))
                )
                    lignes.push(...(await tracesDifficiles(cdp, couches)));
                if (tour === 0 && nom === 'ouverture')
                    lignes.push(...(await comparerCurseur(page)));
                expect(vus.size, 'ANGLE wrote its programs').toBeGreaterThan(5);
            } finally {
                await closeElectronAppAndConfirmExit(app);
            }
        }
        tours++;
        plusLong = Math.max(plusLong, Date.now() - debutDuTour);
    }
    // En tête : l'image du relevé est coupée quand il est trop long (la comparaison de 02:17 y a perdu ses temps).
    const temps = [
        `${tours} tours sur ${voulus}, ${Math.round(plusLong / 1000)} s le plus long`,
        'LA PLUS LONGUE IMAGE (ms de cette machine) :',
        ...[...longues].map(
            ([cle, ms]) =>
                `${cle} : ${milieu(ms).toFixed(0)} (${ms.map((n) => n.toFixed(0)).join(', ')})`
        ),
        ...lignes.filter((l) => l.startsWith('-- au repos')),
    ];
    // Who first asks for each fragment program: at the start, opening, down, up.
    const tableau = [...quand]
        .map(([cle, par]) => ({
            cle,
            dit: NOMS.map((nom) =>
                Array.from(
                    { length: tours },
                    (_, tour) => par.get(`${nom}/${tour}`) ?? '-'
                ).join('')
            ),
        }))
        .filter(({ dit }) => dit.some((d) => /[obh]/.test(d)));
    const resume = [
        ...temps,
        `QUI, LE PREMIER, DEMANDE CHAQUE PROGRAMME (d démarrage, r la boîte au repos, o ouvrir, b bas, h haut, - jamais) : ${NOMS.join(' | ')}`,
        ...tableau.map(({ cle, dit }) => `${court(cle)} ${dit.join(' ')}`),
    ];
    console.log([...resume, ...lignes].join('\n'));
    await ecrire(test.info().outputPath('carte.png'), [...resume, ...lignes]);

    // The texts of those first asked on the way down or up, with the vertex
    // program given at the same moment.
    const cites = tableau
        .filter(({ dit }) => dit.some((d) => /[bh]/.test(d)))
        .map(({ cle }) => textes.get(cle))
        .filter((un): un is Programme => un !== undefined);
    const sommets = [...textes.values()].filter((un) => un.sommets);
    const dits = cites.map((un) => {
        const avec = sommets.find((s) => Math.abs(s.quand - un.quand) < 12);
        return `### ${court(un.cle)}\n${serrer(un.texte)}\n# ses sommets : ${avec ? serrer(avec.texte) : 'déjà vus'}`;
    });
    console.log(dits.join('\n'));
    for (const n of [0, 1, 2, 3])
        await ecrire(
            test.info().outputPath(`textes-${n + 1}.png`),
            dits.filter((_, i) => i % 4 === n)
        );
}
