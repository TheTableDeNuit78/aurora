import { createSocket } from 'node:dgram';
import { networkInterfaces } from 'node:os';

/**
 * The address of this PC that a TV reads the relay from (C228 d).
 *
 * Hugo's PC, 1 Dec. 2026 at 16:16: its cable (192.168.1.28) and its Wi-Fi
 * (192.168.1.94) on the same home network, the Wi-Fi listed first by Node.
 * The Edenwood read a stream from either (`tele-cast/sonde-1619-wifi.txt`
 * and `sonde-1619-coupe.txt`), but the relay listens on one address for the
 * whole film: the Wi-Fi dropping would end it. So the address is the one
 * Windows itself sends from to reach that TV (its route: the cable, metric
 * 25 against 30), when it is on the TV's network; the first one otherwise.
 */

/** `192.168.1.20` with mask `255.255.255.0` holds `192.168.1.167`. */
function sameSubnet(a: string, b: string, mask: string): boolean {
    const parts = (ip: string) => ip.split('.').map(Number);
    const [x, y, m] = [parts(a), parts(b), parts(mask)];
    if (x.length !== 4 || y.length !== 4 || m.length !== 4) return false;
    return x.every((value, i) => (value & m[i]) === (y[i] & m[i]));
}

/**
 * The PC's IPv4 address on the TV's subnet; the loopback for a TV on this
 * PC (the essays' fake one); null when no interface reaches it. `routed`,
 * the address the system's route gives, wins when it is one of them.
 */
export function localAddressForTv(
    tvHost: string,
    interfaces = networkInterfaces(),
    routed: string | null = null
): string | null {
    if (tvHost.startsWith('127.')) return '127.0.0.1';
    const onSubnet: string[] = [];
    for (const entries of Object.values(interfaces)) {
        for (const entry of entries ?? []) {
            if (entry.family !== 'IPv4' || entry.internal) continue;
            if (sameSubnet(entry.address, tvHost, entry.netmask)) {
                onSubnet.push(entry.address);
            }
        }
    }
    if (routed && onSubnet.includes(routed)) return routed;
    return onSubnet[0] ?? null;
}

/**
 * The address the system would send from to reach `host`. A UDP socket
 * « connected » to it sends nothing (nothing goes to the TV: Hugo, 30 Nov.
 * 2026 at 18:28, « il faut rien envoye a la tele »); it only asks for the
 * route. Null when there is none, or past `timeoutMs`.
 */
export function routeAddressTo(
    host: string,
    timeoutMs = 1000
): Promise<string | null> {
    return new Promise((resolve) => {
        let settled = false;
        const socket = createSocket('udp4');
        const finish = (address: string | null) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            try {
                socket.close();
            } catch {
                // Already closed by its error.
            }
            resolve(address);
        };
        const timer = setTimeout(() => finish(null), timeoutMs);
        socket.once('error', () => finish(null));
        try {
            socket.connect(9, host, () => {
                // A name that does not resolve still calls back here, the
                // socket left unconnected and bound to 0.0.0.0 (Node 24, seen
                // on 1 Dec. 2026): `remoteAddress` throws then.
                try {
                    socket.remoteAddress();
                    finish(socket.address().address);
                } catch {
                    finish(null);
                }
            });
        } catch {
            finish(null);
        }
    });
}

/** The TV's address of this PC: its route first, then its subnet. */
export async function tvFacingAddress(tvHost: string): Promise<string | null> {
    const routed = tvHost.startsWith('127.') ? null : await routeAddressTo(tvHost);
    return localAddressForTv(tvHost, networkInterfaces(), routed);
}
