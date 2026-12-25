import type { CDPSession } from '@playwright/test';

// UNE MESURE JETABLE, jamais commitée (la 5, 25 déc. 2026) : la trace de
// Chromium d'un geste, du clic à `duree` ms : chaque tâche de la page, chaque
// style et chaque mise en page, sa taille, et la fonction qui l'a forcée.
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

const FAMILLES = [
    'devtools.timeline',
    'disabled-by-default-devtools.timeline',
    'disabled-by-default-devtools.timeline.stack',
    'blink.user_timing',
    'v8.execute',
    'v8',
    'disabled-by-default-v8.gc',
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
        .slice(0, 5)
        .join(' < ');

export interface Trace {
    lignes: string[];
    compte: string;
}

export async function tracer(
    cdp: CDPSession,
    duree: number,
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
    const clic = tous.find(({ name }) => name === 'f5-clic');
    if (!clic) return { lignes: ['pas de clic dans la trace'], compte: '-' };
    const ms = (e: Evenement) => (e.ts - clic.ts) / 1000;
    const long = (e: Evenement) => (e.dur ?? 0) / 1000;
    const ici = tous
        .filter(
            (e) =>
                e.pid === clic.pid &&
                e.tid === clic.tid &&
                ms(e) + long(e) >= 0 &&
                ms(e) <= duree
        )
        .sort((a, b) => a.ts - b.ts || (b.dur ?? 0) - (a.dur ?? 0));
    const script = ici.filter(
        (e) => e.ph === 'X' && SCRIPTS.includes(e.name) && long(e) > 0
    );
    const force = (e: Evenement) =>
        script.some(
            (s) =>
                s !== e &&
                s.ts <= e.ts &&
                s.ts + (s.dur ?? 0) >= e.ts + (e.dur ?? 0)
        );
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
    let sale = false;
    for (const e of ici) {
        const quand = `${ms(e).toFixed(1).padStart(6)} +${long(e).toFixed(1)}`;
        if (e.name === 'UpdateLayoutTree' || e.name === 'Layout') {
            const style = e.name === 'UpdateLayoutTree';
            const f = force(e);
            if (style) {
                compte.styles++;
                compte.stylesMs += long(e);
                compte.elements += e.args.elementCount ?? 0;
            } else {
                compte.places++;
                compte.placesMs += long(e);
            }
            if (f) {
                compte.forcees++;
                compte.forceesMs += long(e);
            }
            sale = false;
            if (long(e) < 0.15) continue;
            const b = e.args.beginData;
            lignes.push(
                `${quand}     ${style ? `STYLE ${e.args.elementCount ?? '?'} éléments` : `PLACE ${b?.dirtyObjects ?? '?'} sur ${b?.totalObjects ?? '?'}`}${f ? ` FORCÉ par ${pile(b?.stackTrace) || '?'}` : ''}`
            );
        } else if (
            e.name === 'InvalidateLayout' ||
            e.name === 'ScheduleStyleRecalculation'
        ) {
            // Le premier après chaque mise en page : ce qui la rend à refaire.
            if (sale) continue;
            sale = true;
            const qui = pile(e.args.data?.stackTrace);
            if (qui) lignes.push(`${quand}       à refaire : ${qui}`);
        } else if (DESSIN.includes(e.name)) {
            compte.dessinMs += long(e);
            if (long(e) >= 0.4) lignes.push(`${quand}     dessin ${e.name}`);
        } else if (e.name === 'RunTask') {
            if (long(e) >= 2) lignes.push(`${quand} === TÂCHE`);
        } else if (e.ph === 'X' && SCRIPTS.includes(e.name)) {
            if (long(e) >= 1)
                lignes.push(
                    `${quand}   ${e.name} ${e.args.data?.type ?? ''}${e.args.data?.functionName ?? ''}`
                );
        }
    }
    const n = (x: number) => x.toFixed(1);
    return {
        lignes,
        compte: `styles ${compte.styles} (${n(compte.stylesMs)} ms, ${compte.elements} éléments), mises en page ${compte.places} (${n(compte.placesMs)} ms), dont forcées ${compte.forcees} (${n(compte.forceesMs)} ms) ; dessin ${n(compte.dessinMs)} ms`,
    };
}

/** Ce que Chromium compte lui-même, pour voir si un compte se tient. */
export async function compteurs(
    cdp: CDPSession
): Promise<Record<string, number>> {
    const { metrics } = await cdp.send('Performance.getMetrics');
    return Object.fromEntries(metrics.map(({ name, value }) => [name, value]));
}
export const ECARTS = [
    'LayoutCount',
    'RecalcStyleCount',
    'LayoutDuration',
    'RecalcStyleDuration',
    'ScriptDuration',
    'TaskDuration',
];
