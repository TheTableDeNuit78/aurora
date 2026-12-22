import { networkInterfaces } from 'node:os';

/**
 * The PC's private IPv4 addresses (10/8, 172.16/12, 192.168/16), once each,
 * leaving out internal ones and those without a `cidr`: the ones the hosted
 * server can be shared on.
 */
export function privateAddresses(
    interfaces: ReturnType<typeof networkInterfaces> = networkInterfaces()
): string[] {
    return [
        ...new Set(
            Object.values(interfaces).flatMap((entries) =>
                (entries ?? [])
                    .filter(
                        ({ family, internal, address, cidr }) =>
                            family === 'IPv4' &&
                            !internal &&
                            cidr &&
                            /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(
                                address
                            )
                    )
                    .map(({ address }) => address)
            )
        ),
    ];
}

/**
 * C233 a (Hugo, 30 Nov 2026): the address the server was shared on — or,
 * once the box gave the PC another one, the private address closest to it
 * (the most leading parts in common: its network first). The server keeps
 * reaching the house's devices without anybody choosing again. None shared
 * before, or none left: local only.
 */
export function hostedLanAddressFor(
    saved: string,
    available: readonly string[]
): string {
    if (!saved || available.length === 0) return '';
    if (available.includes(saved)) return saved;
    const parts = saved.split('.');
    const common = (address: string) => {
        const other = address.split('.');
        let count = 0;
        while (count < 4 && other[count] === parts[count]) count++;
        return count;
    };
    return available.reduce((best, address) =>
        common(address) > common(best) ? address : best
    );
}

/**
 * 3R-TEL-ADRESSE-CHANGE (3 Dec 2026: 192.168.1.94 at 15:08, 192.168.1.28 at
 * 16:45): the phone's shortcut keeps the address it was given. Once the
 * server is ready, what the PC keeps of the address the phone knows —
 * `sharedBefore` the one shared before this start (saved; '': none), `taken`
 * the one shared now ('': none), `previous` the one kept ('': none). The
 * oldest one stays until « C’est fait », never a middle one; the box
 * giving it back ends the notice.
 */
export function previousLanAddressAfterStart(
    sharedBefore: string,
    taken: string,
    previous: string
): string {
    // No network: nothing new is known.
    if (taken === '') return previous;
    // The box gave the old address back: the phone works again.
    if (taken === previous) return '';
    // The shared address changed: the oldest one the phone knows (none
    // shared before: that is `previous`).
    if (taken !== sharedBefore) return previous || sharedBefore;
    // The same address again: nothing new; a notice already there stays.
    return previous;
}

const NO_MAC = '00:00:00:00:00:00';

/**
 * 3R-TEL-ADRESSE-CHANGE (B): the MAC of the IPv4 entry with `address`, for
 * Hugo to reserve that address in his box; '' when unknown.
 */
export function lanMacFor(
    address: string,
    interfaces: ReturnType<typeof networkInterfaces>
): string {
    if (!address) return '';
    for (const entries of Object.values(interfaces)) {
        const entry = (entries ?? []).find(
            ({ family, address: candidate, mac }) =>
                family === 'IPv4' && candidate === address && mac !== NO_MAC
        );
        if (entry) return entry.mac;
    }
    return '';
}
