import type { NetworkInterfaceInfo } from 'node:os';
import { localAddressForTv, routeAddressTo, tvFacingAddress } from './tv-address';

/**
 * The PC's address a TV reads the relay from. Hugo's PC, 1 Dec. 2026 at
 * 16:16: Node lists its Wi-Fi (192.168.1.94) before its cable
 * (192.168.1.28), both on 192.168.1.0/24; Windows reaches the TVs by the
 * cable (metric 25 against 30).
 */
function card(address: string, netmask = '255.255.255.0', internal = false): NetworkInterfaceInfo {
    return {
        address,
        netmask,
        family: 'IPv4',
        mac: '00:00:00:00:00:00',
        internal,
        cidr: null,
    } as NetworkInterfaceInfo;
}

const hugoPc: NodeJS.Dict<NetworkInterfaceInfo[]> = {
    'Loopback Pseudo-Interface 1': [card('127.0.0.1', '255.0.0.0', true)],
    'Wi-Fi': [card('192.168.1.94')],
    Ethernet: [
        { ...card('fe80::1'), family: 'IPv6' } as NetworkInterfaceInfo,
        card('192.168.1.28'),
    ],
    vEthernet: [card('172.20.0.1', '255.255.240.0')],
};

describe('tv-address', () => {
    it('the route Windows gives wins when it is on the TV\'s network: the cable, not the Wi-Fi listed first', () => {
        expect(localAddressForTv('192.168.1.198', hugoPc, '192.168.1.28')).toBe('192.168.1.28');
        expect(localAddressForTv('192.168.1.198', hugoPc, '192.168.1.94')).toBe('192.168.1.94');
    });

    it('without a route, or a route off the TV\'s network, or one that is no card here: the first card on its subnet', () => {
        expect(localAddressForTv('192.168.1.198', hugoPc)).toBe('192.168.1.94');
        expect(localAddressForTv('192.168.1.198', hugoPc, '172.20.0.1')).toBe('192.168.1.94');
        expect(localAddressForTv('192.168.1.198', hugoPc, '192.168.1.50')).toBe('192.168.1.94');
        expect(localAddressForTv('172.20.3.4', hugoPc)).toBe('172.20.0.1');
    });

    it('no card on its network: null; a TV on this PC (the essays\' fake one): the loopback', () => {
        expect(localAddressForTv('10.0.0.7', hugoPc, '192.168.1.28')).toBeNull();
        expect(localAddressForTv('127.0.0.1', hugoPc)).toBe('127.0.0.1');
        expect(localAddressForTv('127.4.5.6', {}, '192.168.1.28')).toBe('127.0.0.1');
        expect(localAddressForTv('192.168.1.198', {})).toBeNull();
    });

    it('routeAddressTo asks the system\'s route without sending a byte: to 127.0.0.1, 127.0.0.1; to a name that cannot be, null', async () => {
        await expect(routeAddressTo('127.0.0.1')).resolves.toBe('127.0.0.1');
        await expect(routeAddressTo('not an address', 500)).resolves.toBeNull();
        await expect(tvFacingAddress('127.0.0.1')).resolves.toBe('127.0.0.1');
    });
});
