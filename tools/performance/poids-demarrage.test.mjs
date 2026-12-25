// THROWAWAY (window 6, 25 Dec 2026), GitHub only, never on master: builds the
// web once, with the fix, and says its weight.
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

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
// The runner keeps the name of a failed test, not its message.
for (const said of [`POIDS pile ${fixed}`])
    test(said.replaceAll('#', ' '), () => {
        throw new Error(said);
    });
