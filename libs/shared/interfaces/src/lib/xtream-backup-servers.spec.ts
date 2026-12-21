import {
    formatXtreamBackupServerUrls,
    parseXtreamBackupServerUrls,
    validateXtreamBackupServerUrlsControl,
    xtreamServerCandidates,
} from './xtream-backup-servers';

describe('parseXtreamBackupServerUrls', () => {
    it('reads one address per line, or several split by commas or spaces', () => {
        expect(
            parseXtreamBackupServerUrls(
                'http://b.example:8080\nhttps://c.example, d.example:80  e.example/'
            )
        ).toEqual({
            urls: [
                'http://b.example:8080',
                'https://c.example',
                'http://d.example',
                'http://e.example',
            ],
            invalid: [],
        });
    });

    it('drops the principal address and the doubles, whatever their spelling', () => {
        expect(
            parseXtreamBackupServerUrls(
                'HTTP://A.example:8080/player_api.php b.example b.example/ http://B.EXAMPLE',
                'http://a.example:8080'
            )
        ).toEqual({ urls: ['http://b.example'], invalid: [] });
    });

    it('keeps what cannot be an Xtream server apart, so the form can say it', () => {
        expect(
            parseXtreamBackupServerUrls(
                'ftp://x.example http://user:pw@y.example http://z.example'
            )
        ).toEqual({
            urls: ['http://z.example'],
            invalid: ['ftp://x.example', 'http://user:pw@y.example'],
        });
    });

    // Defect #21 (seen by window 5 in the app on 20 Nov 2026 at 22:32, case
    // « Comptes » 4): « pas une adresse » was taken as three backups.
    it('refuses words typed without a scheme, and quotes the phrase whole', () => {
        expect(parseXtreamBackupServerUrls('pas une adresse')).toEqual({
            urls: [],
            invalid: ['pas une adresse'],
        });
        expect(parseXtreamBackupServerUrls('pas, une; adresse')).toEqual({
            urls: [],
            invalid: ['pas', 'une', 'adresse'],
        });
        expect(
            parseXtreamBackupServerUrls(
                'pas une b.example adresse ftp://x.example'
            )
        ).toEqual({
            urls: ['http://b.example'],
            invalid: ['pas une', 'adresse', 'ftp://x.example'],
        });
    });

    it('keeps what looks like a host without a scheme, and any word given one', () => {
        expect(
            parseXtreamBackupServerUrls(
                'nas http://nas nas:8080 localhost [::1]:8080 192.168.1.2 mirror.example/'
            )
        ).toEqual({
            urls: [
                'http://nas',
                'http://nas:8080',
                'http://localhost',
                'http://[::1]:8080',
                'http://192.168.1.2',
                'http://mirror.example',
            ],
            invalid: ['nas'],
        });
    });

    it('reads nothing from an empty field', () => {
        expect(parseXtreamBackupServerUrls('  \n , ')).toEqual({
            urls: [],
            invalid: [],
        });
        expect(parseXtreamBackupServerUrls(undefined)).toEqual({
            urls: [],
            invalid: [],
        });
    });
});

describe('validateXtreamBackupServerUrlsControl', () => {
    it('accepts an empty field and good addresses, and names the bad ones', () => {
        expect(validateXtreamBackupServerUrlsControl({ value: '' })).toBeNull();
        expect(
            validateXtreamBackupServerUrlsControl({ value: null })
        ).toBeNull();
        expect(
            validateXtreamBackupServerUrlsControl({
                value: 'b.example\nhttp://c.example:8080',
            })
        ).toBeNull();
        expect(
            validateXtreamBackupServerUrlsControl({
                value: 'b.example ftp://x.example rtmp://y.example',
            })
        ).toEqual({
            xtreamBackupServerUrls: {
                invalid: 'ftp://x.example, rtmp://y.example',
            },
        });
        // Defect #21: the error quotes what was typed, whole.
        expect(
            validateXtreamBackupServerUrlsControl({ value: 'pas une adresse' })
        ).toEqual({ xtreamBackupServerUrls: { invalid: 'pas une adresse' } });
    });
});

describe('formatXtreamBackupServerUrls', () => {
    it('writes one address per line, and nothing for none', () => {
        expect(
            formatXtreamBackupServerUrls([
                'http://b.example',
                'http://c.example',
            ])
        ).toBe('http://b.example\nhttp://c.example');
        expect(formatXtreamBackupServerUrls(undefined)).toBe('');
    });
});

describe('xtreamServerCandidates', () => {
    it('puts the principal first, then each backup once', () => {
        expect(
            xtreamServerCandidates('http://a.example/', [
                'http://b.example',
                'http://a.example',
                'not a url',
                'http://b.example/',
            ])
        ).toEqual(['http://a.example', 'http://b.example']);
    });

    it('is the principal alone without backups', () => {
        expect(xtreamServerCandidates('http://a.example:8080')).toEqual([
            'http://a.example:8080',
        ]);
    });
});
