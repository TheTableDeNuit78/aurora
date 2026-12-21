import { join } from 'node:path';
import { app } from 'electron';
import { getIptvnatorDataRoot } from '@iptvnator/shared/database/path-utils';

/**
 * Where the PC's own server lives: its data, its entry and its PWA. Moved as
 * they were out of `hosted-server.service.ts` (which reached its 400 lines
 * with 3R-TEL-CATEGORIES-GERER-F5), nothing changed; its essays there still
 * cover them (`hosted-server.service.spec.ts`: the packaged app and the
 * build's, the data directory).
 */

/** The server's data, under the PC's data root. */
export const hostedServerDataDir = () =>
    join(getIptvnatorDataRoot(), 'hosted-server');

/** The server's entry and its PWA: in the packaged app, or the build's. */
export function hostedServerPaths() {
    const root = app.getAppPath();
    return app.isPackaged
        ? {
              entry: join(root, 'hosted-backend/main.cjs'),
              assets: join(root, 'hosted-pwa'),
          }
        : {
              entry: join(root, '../web-backend/main.cjs'),
              assets: join(root, '../hosted-pwa/browser'),
          };
}
