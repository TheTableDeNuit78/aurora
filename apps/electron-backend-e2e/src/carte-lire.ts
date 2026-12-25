// THROWAWAY (window 4, Dec 25): never on master. What a launch's own trace says of the graphics card (carte.ts starts the app).
// Nothing of the app is imported: tried on a trace of the PC by essai-lire.cjs before it is sent.
import { readFileSync } from 'node:fs';

export const median = (values: number[]) => {
    const sorted = values
        .filter((value) => Number.isFinite(value))
        .sort((a, b) => a - b);
    if (!sorted.length) return NaN;
    const middle = sorted.length >> 1;
    return sorted.length % 2
        ? sorted[middle]
        : (sorted[middle - 1] + sorted[middle]) / 2;
};

export interface TraceEvent {
    name: string;
    cat?: string;
    ph: string;
    ts: number;
    dur?: number;
    pid: number;
    tid: number;
    args?: Record<string, unknown> & { data?: Record<string, unknown> };
}

export interface CardRead {
    /** All in ms from the start of the page. */
    montree: number;
    creee: number;
    corps: number;
    introPartie: number;
    introFinie: number;
    accueilContenu: number;
    accueilComplet: number;
    /** The first picture the page sends. */
    premiere: number;
    /** The longest time without one, from the first to 1 000 ms, then from the first to the home page + 300 ms. */
    trou1000: number;
    trouAccueil: number;
    trouOu: string;
    /** Programs prepared: before the app's code, up to the home page, to the end of the intro, at rest, down the page. */
    programmes: number[];
    /** The time the card's main thread spends on them, the same slices. */
    temps: number[];
    /** ANGLE's own preparations, the same slices. */
    preparations: number[];
    /** From when the trace sees the card's process, and the page's (ms from the page's start; negative: before it). */
    vuCarte: number;
    vuPage: number;
    /** What Skia says in the card's process, for the list. */
    noms: string;
    puce: string;
    descente: string;
    /** For the list: who asks for them. */
    taches: string[];
}

const SLICES = ['avant le code', 'jusqu’à l’Accueil', 'intro', 'repos', 'descente'];
export const slices = () => SLICES.join(' / ');

/**
 * The page's start, found again from its own marks (each one says its time in the page): 'navigationStart' was in none of the fifteen
 * traces of f4-carte-liste-0313, nor in the eleven of the PC. The page is the one that set the witness's marks; all its marks must agree.
 */
export function pageStart(
    events: TraceEvent[],
    witnessMark = 'carte-descente'
): { pid: number; tid: number; ts: number } {
    const marks = events.filter(
        ({ args, cat, ph }) =>
            ph !== 'E' &&
            /blink\.user_timing/.test(cat ?? '') &&
            Number(args?.data?.['startTime']) > 0 &&
            !!args?.data?.['navigationId']
    );
    const own = marks.find(({ name }) => name === witnessMark);
    if (!own) {
        const names = [...new Set(marks.map(({ name }) => name))].slice(0, 8);
        throw new Error(
            `no mark of the page in the trace: ${events.length} events, ${marks.length} marks (${names.join(', ')})`
        );
    }
    const begun = marks
        .filter(
            ({ args, pid }) =>
                pid === own.pid &&
                args?.data?.['navigationId'] ===
                    own.args?.data?.['navigationId']
        )
        .map(({ args, ts }) => ts - Number(args?.data?.['startTime']) * 1000)
        .sort((a, b) => a - b);
    if (begun[begun.length - 1] - begun[0] > 2000)
        throw new Error('the marks of the page do not agree on its start');
    return { pid: own.pid, tid: own.tid, ts: begun[begun.length >> 1] };
}

export function readTrace(file: string, said: Record<string, never>): CardRead {
    const events = (
        JSON.parse(readFileSync(file, 'utf8')) as { traceEvents: TraceEvent[] }
    ).traceEvents;
    const start = pageStart(events);
    const at = (ts: number) => (ts - start.ts) / 1000;
    const processes = new Map<number, string>();
    const threads = new Map<string, string>();
    for (const { args, name, pid, tid } of events) {
        if (name === 'process_name') processes.set(pid, String(args?.['name']));
        if (name === 'thread_name')
            threads.set(`${pid}/${tid}`, String(args?.['name']));
    }
    const card = [...processes].find(([, name]) => /GPU/.test(name))?.[0];
    const mark = (name: string) => {
        const event = events.find((one) => one.name === name && one.ph !== 'E');
        return event ? at(event.ts) : NaN;
    };
    const times = said as unknown as {
        corps: number;
        origine: number;
        demarrage: Record<
            'introPartie' | 'introFinie' | 'accueilContenu' | 'accueilComplet',
            number | null
        >;
        heures: Record<string, number>;
        descente: number[];
        fenetre: string;
        puce: Record<string, string>;
    };
    const time = (name: keyof typeof times.demarrage) =>
        times.demarrage[name] ?? NaN;
    const edges = [
        -Infinity,
        times.corps,
        time('accueilContenu') + 300,
        Math.max(time('introFinie'), time('accueilContenu') + 300) + 100,
        mark('carte-descente'),
        Infinity,
    ];
    const slice = (ms: number) => {
        let n = 0;
        while (n < 4 && ms >= edges[n + 1]) n++;
        return n;
    };
    const misses = events.filter(
        ({ name, ph, pid }) => pid === card && name === 'cache_miss' && ph !== 'E'
    );
    const programmes = [0, 0, 0, 0, 0];
    for (const { ts } of misses) programmes[slice(at(ts))]++;
    const temps = [0, 0, 0, 0, 0];
    for (const { dur, name, pid, ts } of events)
        if (pid === card && name === 'shader_compile')
            temps[slice(at(ts))] += (dur ?? 0) / 1000;

    // The same preparations seen by ANGLE itself, about six for one program: they stay when Skia says nothing.
    const preparations = [0, 0, 0, 0, 0];
    for (const { name, pid, ts } of events)
        if (pid === card && name === 'ANGLEPlatformImpl::RunWorkerTask')
            preparations[slice(at(ts))]++;
    // From when the trace sees each process: what came before is missing, not absent.
    const seenFrom = (one: number | undefined) =>
        at(
            events.reduce(
                (first, { ph, pid, ts }) =>
                    pid === one && ph !== 'M' && ts > 0 && ts < first
                        ? ts
                        : first,
                Infinity
            )
        );
    const names = new Map<string, number>();
    for (const { cat, name, pid } of events)
        if (pid === card && /skia/.test(cat ?? ''))
            names.set(name, (names.get(name) ?? 0) + 1);

    const draws = events
        .filter(
            ({ name, pid, ts }) =>
                pid === start.pid && name === 'DrawFrame' && at(ts) >= 0
        )
        .map(({ ts }) => at(ts))
        .sort((a, b) => a - b);
    const hole = (until: number) => {
        // The hole still open at the end counts: a picture that never came is not a good one.
        const seen = [...draws.filter((ms) => ms < until), until];
        let longest = [NaN, NaN];
        for (let i = 1; i < seen.length; i++)
            if (!(seen[i] - seen[i - 1] <= longest[1] - longest[0]))
                longest = [seen[i - 1], seen[i]];
        return longest;
    };
    const [from, to] = hole(1000);
    const [from2, to2] = hole(time('accueilContenu') + 300);

    // The tasks of the card's main thread that prepared something, with the names of what they drew.
    const main = [...threads].find(
        ([key, name]) => key.startsWith(`${card}/`) && name === 'CrGpuMain'
    )?.[0];
    const own = events
        .filter(
            ({ dur, ph, pid, tid }) =>
                ph === 'X' && dur !== undefined && `${pid}/${tid}` === main
        )
        .sort((a, b) => a.ts - b.ts || (b.dur ?? 0) - (a.dur ?? 0));
    const tasks: { end: number; from: number; inside: TraceEvent[] }[] = [];
    for (const event of own) {
        const last = tasks.at(-1);
        if (last && event.ts < last.end) last.inside.push(event);
        else
            tasks.push({
                end: event.ts + (event.dur ?? 0),
                from: event.ts,
                inside: [event],
            });
    }
    const taches = tasks
        .map((task) => ({
            ...task,
            missed: task.inside.filter(({ name }) => name === 'cache_miss')
                .length,
        }))
        .filter(({ missed }) => missed > 0)
        .map(({ end, from: begun, inside, missed }) => {
            const drawn = new Map<string, number>();
            for (const { args, name } of inside) {
                if (!/^SurfaceDrawContext::draw|^SurfaceFillContext::|GaussianBlur/.test(name))
                    continue;
                const said = name.replace(/^Surface(Draw|Fill)Context::/, '');
                const key =
                    name === 'GaussianBlur'
                        ? `flou ${Number(args?.['sigmaX']).toFixed(1)}`
                        : said;
                drawn.set(key, (drawn.get(key) ?? 0) + 1);
            }
            const screen = inside.some(({ name }) =>
                /SkiaOutputSurfaceImplOnGpu/.test(name)
            );
            return `${at(begun).toFixed(0)} ms, ${((end - begun) / 1000).toFixed(0)} long, ${missed} prog., ${screen ? 'écran' : 'page'} : ${[...drawn].map(([name, n]) => `${name} ${n}`).join(', ')}`;
        });

    return {
        montree: (times.heures['montree'] ?? NaN) - times.origine,
        creee: (times.heures['creee'] ?? NaN) - times.origine,
        corps: times.corps,
        introPartie: time('introPartie'),
        introFinie: time('introFinie'),
        accueilContenu: time('accueilContenu'),
        accueilComplet: time('accueilComplet'),
        premiere: draws[0] ?? NaN,
        trou1000: to - from,
        trouAccueil: to2 - from2,
        trouOu: `${from2?.toFixed(0)}-${to2?.toFixed(0)}`,
        programmes,
        temps,
        preparations,
        vuCarte: seenFrom(card),
        vuPage: seenFrom(start.pid),
        noms: [...names]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 14)
            .map(([name, n]) => `${name} ${n}`)
            .join(', '),
        puce: `compositing ${times.puce['gpu_compositing']}, raster ${times.puce['rasterization']}, ${times.fenetre}`,
        descente: times.descente.join('-'),
        taches,
    };
}
