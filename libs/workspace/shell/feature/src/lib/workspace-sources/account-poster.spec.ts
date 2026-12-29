import {
    accountBigLine,
    accountBackupCount,
    accountConnectionsLine,
    accountServerLine,
    AccountFacts,
    accountInitials,
    accountPill,
    accountState,
    accountTimeLeft,
    accountTimeline,
    AccountTimeLeft,
    CHECKING_FACTS,
    compareByUrgency,
    isAccount,
    isUrgent,
    showsAccountPoster,
    splitBold,
} from './account-poster';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';

// T19 « Comptes » (mock-up validated by Hugo on 17 Nov 2026 at 13:22,
// notes/maquettes-validees/comptes.html). Dates at noon UTC: no time zone
// moves their day.
const NOW = Date.UTC(2026, 10, 20, 10);
const seconds = (ms: number) => ms / 1000;
const MARCH_20 = seconds(Date.UTC(2027, 2, 20, 12));
const FEB_1 = seconds(Date.UTC(2027, 1, 1, 12));
const NOV_2 = seconds(Date.UTC(2026, 10, 2, 12));

function facts(overrides: Partial<AccountFacts>): AccountFacts {
    return {
        reach: 'ok',
        expiresAtSeconds: null,
        reportedExpired: false,
        disabled: false,
        connections: null,
        latencyMs: null,
        ...overrides,
    };
}

function daysLeft(days: number): AccountTimeLeft {
    return accountTimeLeft(
        facts({ expiresAtSeconds: seconds(NOW) + days * 86_400 - 60 }),
        NOW
    );
}

describe('account poster (T19 Comptes)', () => {
    it('counts the days left as the Home badge does, a started day counting', () => {
        const left = accountTimeLeft(
            facts({ expiresAtSeconds: MARCH_20 }),
            NOW
        );
        expect(left).toEqual({
            kind: 'active',
            days: 121,
            ends: new Date(MARCH_20 * 1000),
        });
        expect(accountState(left)).toBe('ok');
    });

    it('says a date gone by on an account the provider still accepts: it plays, in red', () => {
        const late = accountTimeLeft(facts({ expiresAtSeconds: NOV_2 }), NOW);
        expect(late).toEqual({
            kind: 'overdue',
            since: new Date(NOV_2 * 1000),
        });
        expect(accountState(late)).toBe('ok');
        expect(accountBigLine(late)).toEqual({ key: 'OVERDUE' });
        expect(accountTimeline(late)).toBeNull();
        expect(isUrgent(late)).toBe(true);
    });

    it('says expired or disabled as the provider says it — never active', () => {
        expect(
            accountTimeLeft(
                facts({ expiresAtSeconds: FEB_1, reportedExpired: true }),
                NOW
            )
        ).toEqual({ kind: 'expired', since: new Date(FEB_1 * 1000) });
        expect(accountTimeLeft(facts({ reportedExpired: true }), NOW)).toEqual({
            kind: 'expired',
            since: null,
        });
        const disabled = accountTimeLeft(
            facts({ expiresAtSeconds: FEB_1, disabled: true }),
            NOW
        );
        expect(disabled).toEqual({ kind: 'disabled' });
        expect(accountState(disabled)).toBe('ko');
    });

    it('invents no date: no date stays « no date », a read in flight stays grey', () => {
        const noDate = accountTimeLeft(facts({ expiresAtSeconds: 0 }), NOW);
        expect(noDate).toEqual({ kind: 'no-date' });
        expect(accountState(noDate)).toBe('ok');
        const checking = accountTimeLeft(CHECKING_FACTS, NOW);
        expect(checking).toEqual({ kind: 'checking' });
        expect(accountState(checking)).toBe('neutral');
        const down = accountTimeLeft(
            facts({ reach: 'unreachable', expiresAtSeconds: FEB_1 }),
            NOW
        );
        expect(down).toEqual({ kind: 'unreachable' });
        expect(accountState(down)).toBe('ko');
    });

    it('counts from the date read last time while the provider is asked, its pill still grey; a date gone by since says nothing', () => {
        const waiting = { ...CHECKING_FACTS, expiresAtSeconds: MARCH_20 };
        const left = accountTimeLeft(waiting, NOW);
        expect(left).toEqual({
            kind: 'active',
            days: 121,
            ends: new Date(MARCH_20 * 1000),
        });
        expect(accountState(accountPill(waiting, left))).toBe('neutral');
        const answered = facts({ expiresAtSeconds: MARCH_20 });
        expect(accountState(accountPill(answered, left))).toBe('ok');
        expect(
            accountTimeLeft({ ...CHECKING_FACTS, expiresAtSeconds: NOV_2 }, NOW)
        ).toEqual({ kind: 'checking' });
    });

    it('writes months from 60 days on (« 4 mois. »), days below', () => {
        expect(
            accountBigLine(
                accountTimeLeft(facts({ expiresAtSeconds: MARCH_20 }), NOW)
            )
        ).toEqual({ key: 'MONTHS', count: 4 });
        expect(accountBigLine(daysLeft(60))).toEqual({
            key: 'MONTHS',
            count: 2,
        });
        expect(accountBigLine(daysLeft(59))).toEqual({
            key: 'DAYS',
            count: 59,
        });
        expect(accountBigLine(daysLeft(1))).toEqual({ key: 'DAYS', count: 1 });
        expect(accountBigLine({ kind: 'expired', since: null })).toEqual({
            key: 'EXPIRED',
        });
        expect(accountBigLine({ kind: 'no-date' })).toEqual({
            key: 'NO_DATE',
        });
    });

    it('marks the warning day on the timeline, 7 days before the end', () => {
        expect(
            accountTimeline(
                accountTimeLeft(facts({ expiresAtSeconds: MARCH_20 }), NOW)
            )
        ).toEqual({ warnAtPercent: 94.2, warningDays: 7 });
        // The warning day has come: no mark ahead any more.
        expect(accountTimeline(daysLeft(7))).toEqual({
            warnAtPercent: null,
            warningDays: 7,
        });
        // A portal the home page never asks: no warning is promised.
        expect(accountTimeline(daysLeft(30), false)).toEqual({
            warnAtPercent: null,
            warningDays: 7,
        });
        expect(accountTimeline({ kind: 'expired', since: null })).toBeNull();
        expect(accountTimeline({ kind: 'no-date' })).toBeNull();
    });

    it('reads the connections as the mock-up: « 1 / 1 », one at a time', () => {
        expect(accountConnectionsLine({ active: 1, max: 1 })).toEqual({
            value: '1 / 1',
            detail: 'ONLY_ONE',
        });
        expect(accountConnectionsLine({ active: 0, max: 2 })).toEqual({
            value: '0 / 2',
            detail: 'FREE',
            free: 2,
        });
        expect(accountConnectionsLine({ active: 3, max: 3 })).toEqual({
            value: '3 / 3',
            detail: 'ALL_TAKEN',
        });
        expect(accountConnectionsLine({ active: 2, max: 0 })).toEqual({
            value: '2',
            detail: 'NO_LIMIT',
        });
        expect(accountConnectionsLine(null)).toBeNull();
    });

    it('ranks the cards from the most urgent to the calmest', () => {
        const cards = [
            { title: 'Bureau', left: daysLeft(225) },
            { title: 'Lu', left: { kind: 'checking' } as const },
            { title: 'Salon', left: daysLeft(9) },
            {
                title: 'Garage',
                left: { kind: 'overdue', since: new Date(NOV_2) } as const,
            },
            { title: 'Sans', left: { kind: 'no-date' } as const },
            {
                title: 'Chalet',
                left: { kind: 'expired', since: null } as const,
            },
        ];
        expect([...cards].sort(compareByUrgency).map((c) => c.title)).toEqual([
            'Chalet',
            'Garage',
            'Salon',
            'Bureau',
            'Sans',
            'Lu',
        ]);
    });

    it('turns a card red under two weeks: « 9 jours » red, « 225 jours » plain', () => {
        expect(isUrgent(daysLeft(9))).toBe(true);
        expect(isUrgent(daysLeft(13))).toBe(true);
        expect(isUrgent(daysLeft(14))).toBe(false);
        expect(isUrgent(daysLeft(225))).toBe(false);
        expect(isUrgent({ kind: 'expired', since: null })).toBe(false);
    });

    it('draws two letters per avatar', () => {
        expect(accountInitials('Salon')).toBe('SA');
        expect(accountInitials('Bureau')).toBe('BU');
        expect(accountInitials('Mon abonnement')).toBe('MA');
        expect(accountInitials('été tv')).toBe('ÉT');
        expect(accountInitials('  ')).toBe('?');
    });

    it('draws the poster on « Comptes » from one Xtream or Stalker account, never on « Playlists M3U »', () => {
        const m3u = { _id: 'a', url: 'http://l.example/a.m3u' };
        const xtream = {
            _id: 'b',
            serverUrl: 'http://p.example',
            username: 'u',
            password: 'p',
        };
        const stalker = {
            _id: 'c',
            portalUrl: 'http://p.example/c/',
            macAddress: '00:1A:79:00:00:01',
        };
        const as = (...p: object[]) => p as PlaylistMeta[];
        expect(isAccount(as(m3u)[0])).toBe(false);
        expect(isAccount(as(xtream)[0])).toBe(true);
        expect(isAccount(as(stalker)[0])).toBe(true);
        expect(showsAccountPoster(as(m3u), 'all')).toBe(false);
        expect(showsAccountPoster(as(m3u, xtream), 'all')).toBe(true);
        expect(showsAccountPoster(as(m3u, stalker), 'stalker')).toBe(true);
        expect(showsAccountPoster(as(m3u, xtream), 'm3u')).toBe(false);
    });

    it('sets the date of a sentence apart, to bold it without HTML', () => {
        expect(
            splitBold(
                'Votre abonnement est actif jusqu’au <b>1er février 2027</b>.'
            )
        ).toEqual({
            before: 'Votre abonnement est actif jusqu’au ',
            bold: '1er février 2027',
            after: '.',
        });
        expect(splitBold('Lecture de l’abonnement…')).toEqual({
            before: 'Lecture de l’abonnement…',
            bold: '',
            after: '',
        });
    });
});

// C96-2 B: the « Serveur » box says what the mock-up says when the account
// has backups (« le principal répond · 2 de secours », comptes.html:100).
describe('accountServerLine', () => {
    const ok: AccountFacts = {
        ...CHECKING_FACTS,
        reach: 'ok',
        latencyMs: 762,
    };

    it('keeps the old words for an account without backups', () => {
        expect(accountServerLine(ok, 0)).toEqual({
            value: '762 ms',
            key: 'SERVER_ANSWERS',
        });
        expect(accountServerLine({ ...ok, reach: 'unreachable' }, 0)).toEqual({
            value: '—',
            key: 'SERVER_DOWN',
        });
        expect(accountServerLine(CHECKING_FACTS, 2)).toEqual({
            value: '…',
            key: 'SERVER_CHECKING',
        });
    });

    it('counts the backups while the principal answers', () => {
        expect(accountServerLine(ok, 1)).toEqual({
            value: '762 ms',
            key: 'SERVER_MAIN_ANSWERS_BACKUPS_ONE',
        });
        expect(accountServerLine(ok, 2)).toEqual({
            value: '762 ms',
            key: 'SERVER_MAIN_ANSWERS_BACKUPS_OTHER',
            params: { count: 2 },
        });
    });

    it('says when a backup answers instead, and when none does', () => {
        expect(accountServerLine({ ...ok, servedByBackup: true }, 2)).toEqual({
            value: '762 ms',
            key: 'SERVER_BACKUP_ANSWERS',
        });
        expect(accountServerLine({ ...ok, reach: 'unreachable' }, 2)).toEqual({
            value: '—',
            key: 'SERVER_ALL_DOWN',
            params: { count: 3 },
        });
    });

    it('shows « — » when the time is unknown', () => {
        expect(accountServerLine({ ...ok, latencyMs: null }, 0)).toEqual({
            value: '—',
            key: 'SERVER_ANSWERS',
        });
    });
});

describe('accountBackupCount', () => {
    it("counts an Xtream account's usable backups, never a portal's", () => {
        expect(
            accountBackupCount({
                _id: 'xc',
                serverUrl: 'http://main.example',
                username: 'u',
                password: 'p',
                backupServerUrls: [
                    'http://b.example',
                    'http://main.example/',
                    'http://b.example',
                ],
            } as PlaylistMeta)
        ).toBe(1);
        expect(
            accountBackupCount({
                _id: 'st',
                portalUrl: 'http://p.example/c',
                macAddress: '00:1A:79:00:00:01',
                backupServerUrls: ['http://b.example'],
            } as PlaylistMeta)
        ).toBe(0);
    });
});
