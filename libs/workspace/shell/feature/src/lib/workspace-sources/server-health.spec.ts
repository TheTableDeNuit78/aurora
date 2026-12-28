import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { AccountFacts, CHECKING_FACTS } from './account-poster';
import {
    BackupAnswer,
    minutesSince,
    ServerHealthRow,
    serverHealthRows,
    SLOW_SERVER_MS,
} from './server-health';

// 4-19 « Santé des serveurs », the mock-up's four accounts
// (`sante-serveurs.html`, A).
const NOW = Date.UTC(2026, 11, 18, 12);
const DAY = 86_400;

function account(id: string, backups: string[] = []): PlaylistMeta {
    return {
        _id: id,
        title: id,
        serverUrl: `http://${id}.example.test`,
        username: 'u',
        password: 'p',
        backupServerUrls: backups,
    } as unknown as PlaylistMeta;
}

const ok = (
    days: number,
    latencyMs: number,
    extra: Partial<AccountFacts> = {}
): AccountFacts => ({
    reach: 'ok',
    expiresAtSeconds: NOW / 1000 + (days - 0.5) * DAY,
    reportedExpired: false,
    disabled: false,
    connections: { active: 0, max: 2 },
    latencyMs,
    ...extra,
});

const B1 = 'http://b1.example.test';
const B2 = 'http://b2.example.test';
const B3 = 'http://b3.example.test';

function rowsOf(
    accounts: PlaylistMeta[],
    facts: Record<string, AccountFacts>,
    answers: Record<string, BackupAnswer[]> = {},
    openId: string | null = null
): ServerHealthRow[] {
    return serverHealthRows(
        accounts,
        openId,
        ({ _id }) => facts[_id] ?? CHECKING_FACTS,
        ({ _id }) => answers[_id] ?? null,
        NOW
    );
}

const oneRow = (
    facts: AccountFacts,
    backups: string[] = [],
    answers?: BackupAnswer[]
) =>
    rowsOf(
        [account('a', backups)],
        { a: facts },
        answers ? { a: answers } : {}
    )[0];

describe('serverHealthRows (4-19)', () => {
    it('puts the account that goes wrong first, with the colours of the cards', () => {
        const rows = rowsOf(
            [
                account('Mon'),
                account('Bureau'),
                account('Salon'),
                account('Chalet'),
            ],
            {
                Mon: ok(56, 762, { connections: { active: 1, max: 1 } }),
                Bureau: ok(225, 203, { connections: { active: 0, max: 3 } }),
                Salon: ok(9, 418),
                Chalet: ok(-40, 300, { reportedExpired: true }),
            },
            {},
            'Mon'
        );

        expect(
            rows.map(({ title, avatar, open, urgent }) => [
                title,
                avatar,
                open,
                urgent,
            ])
        ).toEqual([
            ['Chalet', 'grey', false, true],
            ['Salon', 'blue', false, true],
            ['Mon', 'open', true, false],
            ['Bureau', 'amber', false, false],
        ]);
        expect(
            rows.map(({ latencyMs, connections }) => [latencyMs, connections])
        ).toEqual([
            // Over: it plays nothing, its numbers would mislead.
            [null, null],
            [418, '0 / 2'],
            [762, '1 / 1'],
            [203, '0 / 3'],
        ]);
    });

    it('says why an account cannot play', () => {
        const cause = (facts: AccountFacts, backups?: string[]) =>
            oneRow(facts, backups).cause;

        expect(cause(ok(-3, 10, { reportedExpired: true }))).toEqual({
            key: 'CAUSE_EXPIRED',
        });
        // Past its date, still accepted: the server does not refuse it.
        const late = oneRow(ok(-3, 10));
        expect([late.left.kind, late.cause, late.usable, late.urgent]).toEqual([
            'overdue',
            null,
            true,
            true,
        ]);
        expect(cause(ok(30, 10, { disabled: true }))).toEqual({
            key: 'CAUSE_DISABLED',
        });
        const silent: AccountFacts = {
            ...CHECKING_FACTS,
            reach: 'unreachable',
        };
        expect(cause(silent)).toEqual({ key: 'CAUSE_DOWN' });
        expect(cause(silent, [B1, B2])).toEqual({
            key: 'CAUSE_ALL_DOWN',
            params: { count: 3 },
        });
        expect(cause(ok(30, 10))).toBeNull();
        expect(cause(CHECKING_FACTS)).toBeNull();
        expect(oneRow(silent).usable).toBe(false);
        expect(oneRow(ok(30, 10)).usable).toBe(true);
        // The date read last time is no answer: nothing to measure yet.
        const { expiresAtSeconds } = ok(30, 10);
        const asked = oneRow({ ...CHECKING_FACTS, expiresAtSeconds });
        expect([asked.left.kind, asked.usable]).toEqual(['active', false]);
    });

    it('marks the principal: green, slow, silent with a backup serving, grey while read', () => {
        const main = (facts: AccountFacts) => {
            const { tone, text } = oneRow(facts, [B1]).main;
            return [tone, text.key];
        };

        expect(main(ok(30, SLOW_SERVER_MS - 1))).toEqual(['ok', 'MAIN']);
        expect(main(ok(30, SLOW_SERVER_MS))).toEqual(['slow', 'MAIN_SLOW']);
        expect(main(ok(30, 9_000, { servedByBackup: true }))).toEqual([
            'down',
            'MAIN_DOWN',
        ]);
        expect(main(CHECKING_FACTS)).toEqual(['unknown', 'MAIN']);
        // A portal answers without a time: up, not silent.
        expect(main({ ...ok(30, 0), latencyMs: null })).toEqual(['ok', 'MAIN']);
    });

    it('marks each backup, grey and « pas testé » until asked', () => {
        const backups = (urls: string[], times?: (number | null)[]) => {
            const row = oneRow(
                ok(30, 100),
                urls,
                times?.map((latencyMs, at) => ({ url: urls[at], latencyMs }))
            );
            return (
                row.backups && [
                    row.backups.tones.join(' '),
                    row.backups.text.key,
                    row.backups.text.params ?? null,
                ]
            );
        };

        expect(backups([])).toBeNull();
        expect(backups([B1])).toEqual(['unknown', 'BACKUP_UNTESTED', null]);
        expect(backups([B1, B2])).toEqual([
            'unknown unknown',
            'BACKUPS_UNTESTED',
            { count: 2 },
        ]);
        expect(backups([B1], [50])).toEqual(['ok', 'BACKUP', null]);
        expect(backups([B1], [SLOW_SERVER_MS])).toEqual([
            'slow',
            'BACKUP_SLOW',
            null,
        ]);
        expect(backups([B1], [null])).toEqual(['down', 'BACKUP_DOWN', null]);
        expect(backups([B1, B2], [50, 60])).toEqual([
            'ok ok',
            'BACKUPS',
            { count: 2 },
        ]);
        expect(backups([B1, B2], [50, 5_000])).toEqual([
            'ok slow',
            'BACKUPS_ONE_SLOW',
            { count: 2, slow: 1 },
        ]);
        // A silent one is said before a slow one.
        expect(backups([B1, B2, B3], [null, 5_000, 60])).toEqual([
            'down slow ok',
            'BACKUPS_ONE_DOWN',
            { count: 3, down: 1 },
        ]);
        expect(backups([B1, B2, B3], [null, null, 60])).toEqual([
            'down down ok',
            'BACKUPS_DOWN',
            { count: 3, down: 2 },
        ]);
    });

    it('gives the backup’s own time when it serves, not the wait for the principal', () => {
        const served = ok(30, 12_400, { servedByBackup: true });

        expect(
            oneRow(
                served,
                [B1, B2],
                [
                    { url: B1, latencyMs: null },
                    { url: B2, latencyMs: 240 },
                ]
            ).latencyMs
        ).toBe(240);
        expect(oneRow(served, [B1]).latencyMs).toBe(12_400);
    });
});

describe('minutesSince (4-19)', () => {
    it('counts whole minutes since the oldest read, and nothing before any', () => {
        expect(minutesSince([], NOW)).toBeNull();
        expect(minutesSince([null, null], NOW)).toBeNull();
        expect(minutesSince([NOW - 59_000, null], NOW)).toBe(0);
        expect(minutesSince([NOW - 10_000, NOW - 125_000], NOW)).toBe(2);
        // A clock brought back never prints « il y a -3 min ».
        expect(minutesSince([NOW + 180_000], NOW)).toBe(0);
    });
});
