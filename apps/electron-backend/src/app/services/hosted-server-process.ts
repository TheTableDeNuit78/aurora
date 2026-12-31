import { utilityProcess, type UtilityProcess } from 'electron';
import {
    HOSTED_SERVER_PORT,
    type HostedServerParentMessage,
} from '@iptvnator/shared/interfaces';
import { hostedServerDataDir, hostedServerPaths } from './hosted-server-paths';

/**
 * The process of the PC's own server. Started at the click on « Démarrer »,
 * its whole code and its database were waited for, a quarter of a second
 * (5-REGLAGES-DEMARRER-SERVEUR-314MS-F8): it now starts when its page opens
 * on a stopped server, or when the pointer reaches the button, and the click
 * only tells it to listen. Until then no port is open.
 */

/** Prepared and never asked for, it goes. */
export const PREPARED_SERVER_MS = 30_000;

let prepared:
    { worker: UtilityProcess; code: string; timer: NodeJS.Timeout } | undefined;

function forkServer(
    code: string,
    env: { IPTVNATOR_HOSTED_LAN: string; IPTVNATOR_HOSTED_PREPARE?: string }
): UtilityProcess {
    const { entry, assets } = hostedServerPaths();
    return utilityProcess.fork(entry, [], {
        env: {
            ...process.env,
            IPTVNATOR_STORAGE: 'server',
            IPTVNATOR_DATA_DIR: hostedServerDataDir(),
            // The E2E data root would take precedence over the hosted directory.
            IPTVNATOR_E2E_DATA_DIR: '',
            IPTVNATOR_ACCESS_TOKEN: code,
            IPTVNATOR_HOSTED_ASSETS: assets,
            PORT: String(HOSTED_SERVER_PORT),
            ...env,
        },
        stdio: 'ignore',
        serviceName: 'IPTVnator Hosted Server',
    });
}

/** The start is about to be asked. */
export function prepareServerProcess(code: string): void {
    if (prepared) {
        prepared.timer.refresh();
        return;
    }
    const worker = forkServer(code, {
        IPTVNATOR_HOSTED_LAN: '',
        IPTVNATOR_HOSTED_PREPARE: '1',
    });
    prepared = {
        worker,
        code,
        timer: setTimeout(dropPreparedServer, PREPARED_SERVER_MS),
    };
    worker.once('exit', () => {
        if (prepared?.worker === worker) dropPreparedServer();
    });
}

/** Not asked for in time, or the app quits. */
export function dropPreparedServer(): void {
    const unused = prepared;
    if (!unused) return;
    prepared = undefined;
    clearTimeout(unused.timer);
    unused.worker.kill();
}

/** The server this start waits for: the one prepared, or a new one. */
export function hostedServerProcess(
    code: string,
    lanHost: string
): UtilityProcess {
    if (prepared?.code !== code) {
        dropPreparedServer();
        return forkServer(code, { IPTVNATOR_HOSTED_LAN: lanHost });
    }
    const { worker, timer } = prepared;
    prepared = undefined;
    clearTimeout(timer);
    worker.postMessage({ listen: lanHost } satisfies HostedServerParentMessage);
    return worker;
}
