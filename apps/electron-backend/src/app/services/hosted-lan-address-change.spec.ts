import type { networkInterfaces } from 'node:os';
import {
    lanMacFor,
    previousLanAddressAfterStart,
    privateAddresses,
} from './hosted-lan-address-change';

// 3R-TEL-ADRESSE-CHANGE (3 Dec 2026: 192.168.1.94 at 15:08, 192.168.1.28
// at 16:45): the address the phone knows, kept until Hugo clicks
// « C’est fait » or the box gives it back.
describe('the address the phone knows, after the box changed the PC’s', () => {
    it('keeps the oldest one the phone knows, and forgets it when the box gives it back', () => {
        // First start without a network: nothing shared before.
        expect(previousLanAddressAfterStart('', '', '')).toBe('');
        // First shared on the network: nothing shared before, no notice.
        expect(previousLanAddressAfterStart('', '192.168.1.28', '')).toBe('');
        // Nothing saved before, a notice already there: it stays.
        expect(
            previousLanAddressAfterStart('', '192.168.1.35', '192.168.1.94')
        ).toBe('192.168.1.94');
        // The same address as before.
        expect(
            previousLanAddressAfterStart('192.168.1.94', '192.168.1.94', '')
        ).toBe('');
        // The box gave another one.
        expect(
            previousLanAddressAfterStart('192.168.1.94', '192.168.1.28', '')
        ).toBe('192.168.1.94');
        // Twice before « C’est fait »: still the phone's, never the middle one.
        expect(
            previousLanAddressAfterStart(
                '192.168.1.28',
                '192.168.1.35',
                '192.168.1.94'
            )
        ).toBe('192.168.1.94');
        // The box gave the old one back: the phone works again.
        expect(
            previousLanAddressAfterStart(
                '192.168.1.28',
                '192.168.1.94',
                '192.168.1.94'
            )
        ).toBe('');
        // No network at start: nothing new is known.
        expect(previousLanAddressAfterStart('192.168.1.94', '', '')).toBe('');
        expect(
            previousLanAddressAfterStart('192.168.1.28', '', '192.168.1.94')
        ).toBe('192.168.1.94');
        // Shared again on the same address: a notice already there stays.
        expect(
            previousLanAddressAfterStart(
                '192.168.1.40',
                '192.168.1.40',
                '192.168.1.94'
            )
        ).toBe('192.168.1.94');
        // The phone's address again, whoever asked: the notice goes.
        expect(
            previousLanAddressAfterStart(
                '192.168.1.94',
                '192.168.1.94',
                '192.168.1.94'
            )
        ).toBe('');
    });

    it('gives the MAC of the IPv4 entry with that address, never a zero one', () => {
        const interfaces: ReturnType<typeof networkInterfaces> = {
            lo: undefined,
            wifi: [
                {
                    address: 'fe80::1',
                    netmask: 'ffff:ffff:ffff:ffff::',
                    family: 'IPv6',
                    mac: 'aa:bb:cc:dd:ee:ff',
                    internal: false,
                    cidr: 'fe80::1/64',
                    scopeid: 12,
                },
                {
                    address: '192.168.1.28',
                    netmask: '255.255.255.0',
                    family: 'IPv4',
                    mac: 'aa:bb:cc:dd:ee:ff',
                    internal: false,
                    cidr: '192.168.1.28/24',
                },
            ],
            vpn: [
                {
                    address: '10.8.0.2',
                    netmask: '255.255.255.0',
                    family: 'IPv4',
                    mac: '00:00:00:00:00:00',
                    internal: false,
                    cidr: '10.8.0.2/24',
                },
                {
                    address: '192.168.1.40',
                    netmask: '255.255.255.0',
                    family: 'IPv4',
                    mac: '00:00:00:00:00:00',
                    internal: false,
                    cidr: '192.168.1.40/24',
                },
            ],
            ethernet: [
                {
                    address: '192.168.1.40',
                    netmask: '255.255.255.0',
                    family: 'IPv4',
                    mac: '11:22:33:44:55:66',
                    internal: false,
                    cidr: '192.168.1.40/24',
                },
            ],
        };
        expect(lanMacFor('192.168.1.28', interfaces)).toBe('aa:bb:cc:dd:ee:ff');
        expect(lanMacFor('192.168.1.40', interfaces)).toBe('11:22:33:44:55:66');
        expect(lanMacFor('fe80::1', interfaces)).toBe('');
        expect(lanMacFor('10.8.0.2', interfaces)).toBe('');
        expect(lanMacFor('192.168.1.94', interfaces)).toBe('');
        expect(lanMacFor('', interfaces)).toBe('');
    });

    it('lists the private IPv4 addresses once each: 10/8, 172.16/12, 192.168/16 only', () => {
        const ipv4 = (address: string, internal = false) => ({
            address,
            netmask: '255.255.255.0',
            family: 'IPv4' as const,
            mac: 'aa:bb:cc:dd:ee:ff',
            internal,
            cidr: `${address}/24`,
        });
        const interfaces: ReturnType<typeof networkInterfaces> = {
            lo: undefined,
            loopback: [ipv4('127.0.0.1', true), ipv4('192.168.56.1', true)],
            wifi: [
                ipv4('192.168.1.28'),
                ipv4('172.15.0.1'),
                ipv4('172.16.0.1'),
                {
                    ...ipv4('192.168.1.60'),
                    family: 'IPv6' as const,
                    netmask: 'ffff:ffff:ffff:ffff::',
                    cidr: '192.168.1.60/64',
                    scopeid: 0,
                },
            ],
            vpn: [
                ipv4('10.8.0.2'),
                ipv4('172.31.255.1'),
                ipv4('172.32.0.1'),
                ipv4('100.64.0.1'),
                { ...ipv4('192.168.1.50'), cidr: null },
                ipv4('172.19.0.1'),
                ipv4('172.20.0.1'),
                ipv4('172.29.0.1'),
                ipv4('172.30.0.1'),
                ipv4('81.10.0.1'),
                ipv4('192.169.0.1'),
            ],
            ethernet: [ipv4('192.168.1.28')],
        };
        expect(privateAddresses(interfaces)).toEqual([
            '192.168.1.28',
            '172.16.0.1',
            '10.8.0.2',
            '172.31.255.1',
            '172.19.0.1',
            '172.20.0.1',
            '172.29.0.1',
            '172.30.0.1',
        ]);
    });
});
