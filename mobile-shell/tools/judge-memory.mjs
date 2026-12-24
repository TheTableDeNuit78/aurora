/** Does the app take more memory than the nights before? (APK-MOBILE.md, 3.33)
 * node mobile-shell/tools/judge-memory.mjs <nights.json> <log of tonight's passes>...
 *
 * One reading lies: a night is twelve passes of tests/android-counts.mjs (three new emulators, four
 * passes each), their « SEEN memory » lines, the middle one kept. It is held against the middle of the
 * ten nights before: 8 MB more warns, 12 MB more two nights in a row refuses (exit 1). Fewer passes:
 * nothing is judged nor kept (exit 2).
 *
 * <nights.json> is the history, written here. A night too heavy never becomes the measure of the next
 * ones. A rise we want: write why in that night's "wanted", and the measure starts again from it.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const PASSES = 12;
export const WARN_MB = 8;
export const REFUSE_MB = 12;
/** How many nights are looked back at, and how many it takes to judge. */
export const NIGHTS = 10;
export const NIGHTS_NEEDED = 3;

const middle = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    const half = sorted.length >> 1;
    return sorted.length % 2
        ? sorted[half]
        : (sorted[half - 1] + sorted[half]) / 2;
};

/** Every « SEEN memory » line of a log: megabytes at each moment, the app and its page together. */
export const readPasses = (log) =>
    [...log.matchAll(/SEEN memory (\{.*?\}\})/g)].map(([, said]) =>
        Object.fromEntries(
            Object.entries(JSON.parse(said)).map(([moment, held]) => [
                moment,
                held.app + held.page,
            ])
        )
    );

export const tonight = (passes) =>
    Object.fromEntries(
        Object.keys(passes[0]).map((moment) => [
            moment,
            middle(passes.map((pass) => pass[moment])),
        ])
    );

/** Tonight against the nights before: one line for each moment, and what becomes of the version. */
export function judge(nights, held) {
    const wanted = nights.findLastIndex((night) => night.wanted);
    const measure = nights
        .slice(Math.max(wanted, 0))
        .filter((night) => night.wanted || !night.over?.length)
        .slice(-NIGHTS);
    const over = [];
    const refused = [];
    const lines = Object.entries(held).map(([moment, now]) => {
        const known = measure
            .map((night) => night.held[moment])
            .filter(Number.isFinite);
        if (!known.length || (known.length < NIGHTS_NEEDED && wanted < 0)) {
            return `SEEN ${moment}: ${now} MB, not judged yet (${known.length} of ${NIGHTS_NEEDED} nights)`;
        }
        const usual = middle(known);
        const more = now - usual;
        const said = `${moment}: ${now} MB, ${usual} usually (${more < 0 ? '' : '+'}${more})`;
        if (more < WARN_MB) return `PASS ${said}`;
        if (more < REFUSE_MB) return `WARN ${said}`;
        over.push(moment);
        const last = nights.at(-1);
        if (last.wanted || !last.over?.includes(moment)) {
            return `WARN ${said}, refused if it is there again tomorrow`;
        }
        refused.push(moment);
        return `FAIL ${said}, two nights in a row`;
    });
    return { lines, over, refused };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const [history, ...logs] = process.argv.slice(2);
    assert.ok(history && logs.length, 'Pass the history, then the logs.');
    const passes = logs.flatMap((log) => readPasses(readFileSync(log, 'utf8')));
    if (passes.length < PASSES) {
        console.log(
            `Not judged: ${passes.length} passes, ${PASSES} are needed.`
        );
        process.exit(2);
    }
    const nights = existsSync(history)
        ? JSON.parse(readFileSync(history, 'utf8'))
        : [];
    const held = tonight(passes);
    const { lines, over, refused } = judge(nights, held);
    console.log(lines.join('\n'));
    nights.push({
        at: new Date().toISOString(),
        passes: passes.length,
        held,
        ...(over.length && { over }),
    });
    writeFileSync(history, `${JSON.stringify(nights, null, 4)}\n`);
    process.exitCode = refused.length ? 1 : 0;
}
