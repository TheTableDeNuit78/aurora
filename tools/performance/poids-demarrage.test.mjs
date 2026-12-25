// THROWAWAY (window 6, 25 Dec 2026), GitHub only, never on master: builds the
// web twice, with the fix then with the line it removes, and says both weights.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';

const INDEX = 'libs/portal/xtream/data-access/src/index.ts';
const LINE = `export { XtreamLiveVersionsService } from './lib/services/xtream-live-versions.service';\n`;
const run = (command) => {
    const r = spawnSync(command, {
        encoding: 'utf8',
        shell: true,
        maxBuffer: 1 << 27,
        env: { ...process.env, NX_DAEMON: 'false' },
    });
    return { code: r.status, text: `${r.stdout ?? ''}${r.stderr ?? ''}` };
};
const weigh = () => {
    const built = run(
        'pnpm exec nx run web:build --configuration=production --output-style=static --skip-nx-cache'
    );
    if (built.code)
        return `build ${built.code} ${built.text.slice(-600).replace(/\s+/g, ' ')}`;
    const { text } = run('node tools/performance/measure-initial-bytes.mjs');
    const of = (re) => re.exec(text)?.[1];
    return `${of(/initialBytes = ([\d,]+)/)} (main ${of(/main-\S+\s+script\s+([\d,]+)/)}, styles ${of(/styles-\S+\s+stylesheet\s+([\d,]+)/)})`;
};
const fixed = weigh();
const index = readFileSync(INDEX, 'utf8');
writeFileSync(INDEX, `${index}${LINE}`);
const faulty = weigh();
writeFileSync(INDEX, index);
// The runner keeps the name of a failed test, not its message.
for (const said of [`POIDS corrige ${fixed}`, `POIDS avec la ligne ${faulty}`])
    test(said.replaceAll('#', ' '), () => {
        throw new Error(said);
    });
