import type { CDPSession } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// UNE MESURE JETABLE, jamais commitée (la 6, 31 déc. 2026) : où passent les trois gestes lents du téléphone. Modèle : la trace et le
// profil de la 5 (notes/fenetre-5-travail/ouvrir-chaine/parts). UN PROFIL DIT OÙ, JAMAIS COMBIEN : tout y est ralenti quatre fois.
interface Pile {
    functionName: string;
    lineNumber: number;
}
interface Evenement {
    name: string;
    ph: string;
    ts: number;
    dur?: number;
    pid: number;
    tid: number;
    args: {
        elementCount?: number;
        beginData?: {
            dirtyObjects?: number;
            totalObjects?: number;
            stackTrace?: Pile[];
        };
        data?: {
            functionName?: string;
            type?: string;
            stackTrace?: Pile[];
        };
    };
}

/** Le geste (posé au clic ou au premier toucher) et chaque image de la page : des marques, lues dans la trace. */
export const GESTE = 'f6-geste';
export const IMAGE = 'f6-image';
/** Le nom de la fonction qui entoure element.click() dans la page. */
export const CLIC = 'f6Clic';

const FAMILLES = [
    'devtools.timeline',
    'disabled-by-default-devtools.timeline',
    'disabled-by-default-devtools.timeline.stack',
    'blink.user_timing',
    'v8.execute',
    'v8',
    'disabled-by-default-v8.gc',
    'disabled-by-default-v8.compile',
];
const DESSIN = [
    'PrePaint',
    'Paint',
    'Layerize',
    'Commit',
    'HitTest',
    'IntersectionObserverController::computeIntersections',
];
const SCRIPTS = [
    'EventDispatch',
    'FireAnimationFrame',
    'FireIdleCallback',
    'TimerFire',
    'XHRReadyStateChange',
    'XHRLoad',
    'RunMicrotasks',
    'FunctionCall',
    'EvaluateScript',
    'v8.compile',
    'MinorGC',
    'MajorGC',
    'V8.GCScavenger',
    'ParseHTML',
];

/** Les premières fonctions de l'app dans la pile, la plus proche d'abord. */
const pile = (p?: Pile[]) =>
    (p ?? [])
        .map(({ functionName }) => functionName)
        .filter((n) => n && !/^(get |set )/.test(n))
        .slice(0, 6)
        .join(' < ');

const long = (e: Evenement) => (e.dur ?? 0) / 1000;
const fin = (e: Evenement) => e.ts + (e.dur ?? 0);

/** Le temps de chaque sorte d'évènement, sans ce qu'il contient ; et le plus long, entier. */
function enPropre(
    evenements: Evenement[]
): [string, { soi: number; pire: number; fois: number }][] {
    const sommes = new Map<
        string,
        { soi: number; pire: number; fois: number }
    >();
    const ouverts: { e: Evenement; enfants: number }[] = [];
    const fermer = () => {
        const x = ouverts.pop();
        if (!x) return;
        const s = sommes.get(x.e.name) ?? { soi: 0, pire: 0, fois: 0 };
        s.soi += Math.max(0, long(x.e) - x.enfants);
        s.pire = Math.max(s.pire, long(x.e));
        s.fois++;
        sommes.set(x.e.name, s);
    };
    for (const e of evenements) {
        if (e.ph !== 'X') continue;
        while (ouverts.length && fin(ouverts[ouverts.length - 1].e) <= e.ts)
            fermer();
        if (ouverts.length) ouverts[ouverts.length - 1].enfants += long(e);
        ouverts.push({ e, enfants: 0 });
    }
    while (ouverts.length) fermer();
    return [...sommes].sort((a, b) => b[1].soi - a[1].soi);
}

/** La préparation du code (V8) sur le fil de la page : le temps couvert, un évènement dans un autre compté une fois. */
export const PREPARE =
    /^(v8\.compile|V8\.(Compile|Parse|PreParse|Finalize|Deserialize|Optimize|Baseline|GetLazy|LazyCompile))/;
function preparation(evenements: Evenement[]): string {
    const noms = new Map<string, { ms: number; fois: number }>();
    let bout = -Infinity;
    let total = 0;
    for (const e of evenements) {
        if (e.ph !== 'X' || !PREPARE.test(e.name)) continue;
        const s = noms.get(e.name) ?? { ms: 0, fois: 0 };
        s.ms += long(e);
        s.fois++;
        noms.set(e.name, s);
        total += Math.max(0, fin(e) - Math.max(bout, e.ts)) / 1000;
        bout = Math.max(bout, fin(e));
    }
    const dits = [...noms]
        .sort((a, b) => b[1].ms - a[1].ms)
        .slice(0, 8)
        .map(([n, s]) => `${n} ${s.ms.toFixed(1)} (${s.fois})`);
    return `CODE PRÉPARÉ : ${total.toFixed(1)} ms ; ${dits.join(', ')}`;
}

export interface Trace {
    /** Le temps passé à préparer le code, sur le fil de la page. */
    prepare: string;
    lignes: string[];
    compte: string;
    /** Les plus longs trous entre deux images, et ce que la page y faisait. */
    trous: string[];
    /** Où passe le temps, par sorte de travail : la page, puis les autres fils. */
    sommes: string[];
}

/** `gros` : ce qui se dit ligne à ligne, multiplié (un défilement en a trop). */
export async function tracer(
    cdp: CDPSession,
    duree: number,
    gros: number,
    geste: () => Promise<unknown>
): Promise<Trace> {
    const tous: Evenement[] = [];
    const garder = ({ value }: { value: unknown[] }) => {
        for (const x of value) tous.push(x as Evenement);
    };
    cdp.on('Tracing.dataCollected', garder);
    await cdp.send('Tracing.start', {
        transferMode: 'ReportEvents',
        traceConfig: {
            recordMode: 'recordAsMuchAsPossible',
            includedCategories: FAMILLES,
        },
    });
    try {
        await geste();
    } finally {
        const fini = new Promise<void>((ok) =>
            cdp.once('Tracing.tracingComplete', () => ok())
        );
        await cdp.send('Tracing.end');
        await fini;
        cdp.off('Tracing.dataCollected', garder);
    }
    tous.sort((a, b) => a.ts - b.ts || (b.dur ?? 0) - (a.dur ?? 0));
    const clic = tous.find(({ name }) => name === GESTE);
    if (!clic)
        return {
            lignes: ['pas de geste dans la trace'],
            compte: `rien (${tous.length} évènements)`,
            trous: [],
            sommes: [],
            prepare: 'CODE PRÉPARÉ : rien',
        };
    const ms = (e: Evenement) => (e.ts - clic.ts) / 1000;
    const dedans = tous.filter((e) => ms(e) + long(e) >= 0 && ms(e) <= duree);
    const ici = dedans.filter((e) => e.pid === clic.pid && e.tid === clic.tid);
    const script = ici.filter(
        (e) => e.ph === 'X' && SCRIPTS.includes(e.name) && long(e) > 0
    );
    const force = (e: Evenement) =>
        script.some((s) => s !== e && s.ts <= e.ts && fin(s) >= fin(e));
    const lignes: string[] = [];
    const compte = {
        styles: 0,
        stylesMs: 0,
        elements: 0,
        places: 0,
        placesMs: 0,
        forcees: 0,
        forceesMs: 0,
        dessinMs: 0,
    };
    /** Un évènement en une ligne, ou rien s'il ne dit rien. */
    const dire = (e: Evenement, seuil: number): string | null => {
        const quand = `${ms(e).toFixed(1).padStart(6)} +${long(e).toFixed(1)}`;
        if (e.name === 'UpdateLayoutTree' || e.name === 'Layout') {
            if (long(e) < seuil) return null;
            const b = e.args.beginData;
            const quoi =
                e.name === 'Layout'
                    ? `PLACE ${b?.dirtyObjects ?? '?'} sur ${b?.totalObjects ?? '?'}`
                    : `STYLE ${e.args.elementCount ?? '?'} éléments`;
            return `${quand}     ${quoi}${force(e) ? ` FORCÉ par ${pile(b?.stackTrace) || '?'}` : ''}`;
        }
        if (DESSIN.includes(e.name))
            return long(e) >= seuil * 2 ? `${quand}     dessin ${e.name}` : null;
        if (e.name === 'RunTask')
            return long(e) >= seuil * 8 ? `${quand} === TÂCHE` : null;
        if (e.ph === 'X' && SCRIPTS.includes(e.name) && long(e) >= seuil * 4)
            return `${quand}   ${e.name} ${e.args.data?.type ?? ''}${e.args.data?.functionName ?? ''}`;
        return null;
    };
    let sale = false;
    for (const e of ici) {
        if (e.name === 'UpdateLayoutTree' || e.name === 'Layout') {
            if (e.name === 'UpdateLayoutTree') {
                compte.styles++;
                compte.stylesMs += long(e);
                compte.elements += e.args.elementCount ?? 0;
            } else {
                compte.places++;
                compte.placesMs += long(e);
            }
            if (force(e)) {
                compte.forcees++;
                compte.forceesMs += long(e);
            }
            sale = false;
        } else if (
            e.name === 'InvalidateLayout' ||
            e.name === 'ScheduleStyleRecalculation'
        ) {
            // Le premier après chaque mise en page : ce qui la rend à refaire.
            if (sale) continue;
            sale = true;
            const qui = pile(e.args.data?.stackTrace);
            if (qui && gros <= 1)
                lignes.push(
                    `${ms(e).toFixed(1).padStart(6)}       à refaire : ${qui}`
                );
            continue;
        } else if (DESSIN.includes(e.name)) compte.dessinMs += long(e);
        const ligne = dire(e, gros);
        if (ligne) lignes.push(ligne);
    }
    const n = (x: number) => x.toFixed(1);

    // La dernière image d'avant le geste compte : le trou qu'on cherche part d'elle.
    const images = tous.filter(
        (e) =>
            e.name === IMAGE &&
            e.pid === clic.pid &&
            e.tid === clic.tid &&
            ms(e) <= duree
    );
    const trous = images
        .slice(1)
        .map((e, i) => ({ de: images[i].ts, a: e.ts }))
        .filter(({ a }) => a >= clic.ts)
        .sort((x, y) => y.a - y.de - (x.a - x.de))
        .slice(0, 6)
        .flatMap(({ de, a }) => {
            const pendant = (e: Evenement) => fin(e) > de && e.ts < a;
            const page = ici
                .filter((e) => pendant(e))
                .flatMap((e) => dire(e, 0.8) ?? [])
                .slice(0, 14);
            const ailleurs = enPropre(
                dedans.filter(
                    (e) =>
                        pendant(e) &&
                        !(e.pid === clic.pid && e.tid === clic.tid) &&
                        e.name !== 'RunTask'
                )
            )
                .slice(0, 4)
                .map(([nom, s]) => `${nom} ${n(s.soi)}`)
                .join(', ');
            return [
                `--- ${n((a - de) / 1000)} ms sans image, de ${n((de - clic.ts) / 1000)} à ${n((a - clic.ts) / 1000)} ; les autres fils : ${ailleurs || 'rien'}`,
                ...page,
            ];
        });

    const table = (quoi: string, l: Evenement[], combien: number) => [
        `${quoi} (ms en propre, le plus long entier, fois) :`,
        ...enPropre(l)
            .slice(0, combien)
            .map(
                ([nom, s]) =>
                    `  ${n(s.soi).padStart(7)} ${n(s.pire).padStart(6)} ${String(s.fois).padStart(5)} ${nom}`
            ),
    ];
    return {
        prepare: preparation(ici),
        lignes,
        trous,
        sommes: [
            ...table('LA PAGE', ici, 18),
            ...table(
                'LES AUTRES FILS',
                dedans.filter(
                    (e) => !(e.pid === clic.pid && e.tid === clic.tid)
                ),
                12
            ),
        ],
        compte: `styles ${compte.styles} (${n(compte.stylesMs)} ms, ${compte.elements} éléments), mises en page ${compte.places} (${n(compte.placesMs)} ms), dont forcées ${compte.forcees} (${n(compte.forceesMs)} ms) ; dessin ${n(compte.dessinMs)} ms ; images ${images.filter((e) => ms(e) >= 0).length}`,
    };
}

/** Les sources de l'app bâtie, pour nommer une fonction sans nom par son début. */
function lecteur(bati: string) {
    const lus = new Map<string, string[]>();
    return (url: string, ligne: number, colonne: number): string => {
        const nom = url.split('/').pop()?.split('?')[0] ?? '';
        if (!lus.has(nom)) {
            const f = join(bati, nom);
            lus.set(
                nom,
                nom && existsSync(f) ? readFileSync(f, 'utf8').split('\n') : []
            );
        }
        return (lus.get(nom)?.[ligne] ?? '')
            .slice(Math.max(0, colonne - 24), colonne + 60)
            .replace(/\s+/g, ' ');
    };
}

/**
 * Le temps de chaque fonction après le geste, en ms PAR GESTE : en propre, puis avec ce qu'elle appelle, sans le cœur d'Angular.
 * Le temps part du clic (la fonction CLIC, posée par l'essai autour de element.click()), pas du début du profil : un geste attend 700 ms
 * avant de cliquer.
 */
export async function profiler(
    cdp: CDPSession,
    quoi: string,
    duree: number,
    tours: number,
    bati: string,
    geste: () => Promise<unknown>,
    apres: () => Promise<unknown>
): Promise<string[]> {
    const source = lecteur(bati);
    let sansClic = 0;
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
    const propre = new Map<string, number>();
    const total = new Map<string, number>();
    for (let i = 0; i < tours; i++) {
        await cdp.send('Profiler.start');
        await geste();
        const { profile } = await cdp.send('Profiler.stop');
        const par = new Map(profile.nodes.map((n) => [n.id, n]));
        const pere = new Map<number, number>();
        for (const n of profile.nodes)
            for (const c of n.children ?? []) pere.set(c, n.id);
        const coeur = profile.nodes.find(
            ({ callFrame }) => callFrame.functionName === 'synchronizeOnce'
        )?.callFrame.url;
        const noms = new Map<number, string>();
        const nom = (id: number) => {
            const deja = noms.get(id);
            if (deja !== undefined) return deja;
            const f = par.get(id)?.callFrame;
            const ou = f
                ? f.url === coeur && coeur
                    ? 'Angular'
                    : (f.url.split('/').pop() ?? '')
                : '';
            const dit = !f
                ? '?'
                : f.functionName
                  ? `${f.functionName} ${ou}:${f.lineNumber + 1}:${f.columnNumber}`
                  : `«${source(f.url, f.lineNumber, f.columnNumber)}» ${ou}`;
            noms.set(id, dit);
            return dit;
        };
        const sousLeClic = (id: number) => {
            for (
                let j: number | undefined = id;
                j !== undefined;
                j = pere.get(j)
            )
                if (par.get(j)?.callFrame.functionName === CLIC) return true;
            return false;
        };
        let t = 0;
        // Un défilement n'a pas de clic : son profil part de son début.
        let clic: number | null = (profile.samples ?? []).some(sousLeClic)
            ? null
            : 0;
        if (clic === 0) sansClic++;
        (profile.samples ?? []).forEach((id, k) => {
            const pas = profile.timeDeltas?.[k] ?? 0;
            t += pas;
            if (clic === null && sousLeClic(id)) clic = t;
            if (clic === null || t > clic + duree * 1000) return;
            const part = pas / 1000 / tours;
            propre.set(nom(id), (propre.get(nom(id)) ?? 0) + part);
            const vus = new Set<string>();
            for (
                let j: number | undefined = id;
                j !== undefined;
                j = pere.get(j)
            )
                vus.add(nom(j));
            for (const v of vus) total.set(v, (total.get(v) ?? 0) + part);
        });
        await apres();
    }
    const tete = (m: Map<string, number>, combien: number, coeur: boolean) =>
        [...m]
            .filter(
                ([k]) =>
                    !/^\((idle|root)/.test(k) &&
                    (coeur || !k.includes(' Angular:'))
            )
            .sort((a, b) => b[1] - a[1])
            .slice(0, combien)
            .map(([k, v]) => `  ${v.toFixed(1).padStart(5)} ${k.slice(0, 130)}`);
    return [
        `=== PROFIL de « ${quoi} », ${duree} ms après le geste, ms PAR GESTE (${tours} gestes${sansClic ? `, ${sansClic} compté(s) du début, sans clic` : ''}) — en propre :`,
        ...tete(propre, 22, true),
        "avec ce qu'elles appellent, sans le cœur d'Angular :",
        ...tete(total, 60, false),
    ];
}
