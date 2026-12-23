import { app } from 'electron';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DownloadDirectoryAuthorizer } from './download-directory-authorization';

function getDownloadAuthorizationPath(): string {
    return join(
        app.getPath('userData'),
        'download-directory-authorization.json'
    );
}

/** The folder he chose for his downloads, for this PC's page and its phone. */
export const downloadDirectoryAuthorizer = new DownloadDirectoryAuthorizer({
    getDefaultDirectory: () => app.getPath('downloads'),
    loadSelectedDirectory: async () => {
        try {
            const stored = JSON.parse(
                await readFile(getDownloadAuthorizationPath(), 'utf-8')
            ) as { directory?: unknown };
            return typeof stored.directory === 'string'
                ? stored.directory
                : null;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
                console.warn(
                    '[Downloads] Ignoring invalid folder authorization:',
                    error
                );
            }
            return null;
        }
    },
    saveSelectedDirectory: async (directory) => {
        const authorizationPath = getDownloadAuthorizationPath();
        const temporaryPath = `${authorizationPath}.${process.pid}.tmp`;
        await mkdir(app.getPath('userData'), { recursive: true });
        await writeFile(
            temporaryPath,
            JSON.stringify({ directory, version: 1 }),
            'utf-8'
        );
        await rename(temporaryPath, authorizationPath);
    },
});
