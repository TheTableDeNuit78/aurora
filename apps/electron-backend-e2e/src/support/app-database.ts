import { join } from 'node:path';
import {
    type LaunchedElectronApp,
    workspaceRoot,
} from '../electron-test-fixtures';

/** One statement on the app's database, beside its worker (WAL). */
export async function sql(
    app: LaunchedElectronApp,
    dataDir: string,
    statement: string
): Promise<unknown> {
    return app.electronApp.evaluate(
        (_electron, { file, dependency, statement }) => {
            const Database = process
                    .getBuiltinModule('module')
                    .createRequire(dependency)(dependency),
                db = new Database(file);
            try {
                return db.prepare(statement).reader
                    ? db.prepare(statement).all()
                    : db.prepare(statement).run();
            } finally {
                db.close();
            }
        },
        {
            file: join(dataDir, 'databases/iptvnator.db'),
            dependency: join(workspaceRoot, 'node_modules/better-sqlite3'),
            statement,
        }
    );
}
