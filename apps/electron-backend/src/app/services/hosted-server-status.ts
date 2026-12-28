import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import type { HostedServerStatus } from '@iptvnator/shared/interfaces';
import { lanMacFor, privateAddresses } from './hosted-lan-address-change';
import { hostedServerPaths } from './hosted-server-paths';
import {
    HOSTED_SERVER_ENABLED,
    HOSTED_SERVER_LAN_ADDRESS,
    HOSTED_SERVER_PREVIOUS_LAN_ADDRESS,
    store,
} from './store.service';

/** The server's built files are there. */
export function hostedServerBuilt(): boolean {
    const { entry, assets } = hostedServerPaths();
    return existsSync(entry) && existsSync(join(assets, 'index.html'));
}

/**
 * What the PC's page shows of its server: the worker's `state`, with what the
 * machine and the store say now — unavailable without its built files, the
 * shared address only while it is still on the network.
 */
export function hostedServerStatus(
    state: HostedServerStatus
): HostedServerStatus {
    if (!hostedServerBuilt()) return { state: 'unavailable' };
    const interfaces = networkInterfaces();
    const availableAddresses = privateAddresses(interfaces);
    const lanAddress = store.get(HOSTED_SERVER_LAN_ADDRESS, '') || undefined;
    const lanUrl =
        lanAddress && availableAddresses.includes(lanAddress)
            ? state.lanUrl
            : undefined;
    return {
        ...state,
        autoStart: store.get(HOSTED_SERVER_ENABLED, false),
        availableAddresses,
        lanAddress,
        lanUrl,
        // 3R-TEL-ADRESSE-CHANGE: the address the phone still knows, kept since
        // the server moved to another one (none: nothing to tell).
        previousLanAddress:
            store.get(HOSTED_SERVER_PREVIOUS_LAN_ADDRESS, '') || undefined,
        lanMac:
            lanUrl && lanAddress
                ? lanMacFor(lanAddress, interfaces) || undefined
                : undefined,
    };
}
