import type { App } from 'electron';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Which Aurora this is, for the journal of errors (IDEE-199): the version
 * never moves, the commit it was built from does (written beside the app by
 * the build of his PC; absent elsewhere).
 */
export function auroraBuild(app: Pick<App, 'getVersion'>): string {
    const version = `Aurora ${app.getVersion()}`;
    try {
        const commit = readFileSync(
            join(process.resourcesPath, 'aurora-commit.txt'),
            'utf8'
        ).trim();
        return commit ? `${version} (${commit})` : version;
    } catch {
        return version;
    }
}
