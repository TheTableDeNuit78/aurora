// ESSAI (la 4, 26 déc. 2026) : l'app CONSTRUITE servie sur le port 4200, comme le relevé du site, pour les tours de la voie courte.
import { execSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const DIST = 'dist/apps/web-e2e-statique';
const browser = path.join(DIST, 'browser');
const run = (c) => execSync(c, { stdio: 'inherit' });
const adresse = (f) =>
    /BACKEND_URL:\s*'([^']+)'/.exec(
        readFileSync(`apps/web/src/environments/${f}`, 'utf8')
    )[1];
if (!existsSync(path.join(DIST, 'pret'))) {
    run(
        `pnpm exec nx run web:build:pwa --outputPath=${DIST} --excludeTaskDependencies --skip-nx-cache --output-style=static`
    );
    const [prod, dev] = [
        adresse('environment.prod.ts'),
        adresse('environment.ts'),
    ];
    for (const f of readdirSync(browser, { recursive: true }).map(String)) {
        if (!f.endsWith('.js')) continue;
        const t = readFileSync(path.join(browser, f), 'utf8');
        if (t.includes(prod))
            writeFileSync(path.join(browser, f), t.replaceAll(prod, dev));
    }
    writeFileSync(path.join(DIST, 'pret'), '');
}
run(
    `pnpm nx run web:serve-static --port=4200 --buildTarget= --watch=false --staticFilePath=${browser.replaceAll('\\', '/')}`
);
