import { DEFAULT_SETTINGS } from '@iptvnator/services';
import type { PhoneBackupSetting } from '@iptvnator/shared/firebase-backup/phone';
import type { Settings } from '@iptvnator/shared/interfaces';
import {
    forgetPhoneMemory,
    keepPhoneMemory,
    readPhoneMemory,
    type PhoneMemory,
} from './phone-backup-memory';
import { phoneSettings } from './phone-backup-settings';

/**
 * The settings the phone takes from Hugo's Firebase backup, his TMDB key
 * first (the mobile app, 4.2 and 4.9), and what it remembers of a reading.
 */

const DAY = Date.parse('2026-12-20T10:00:00.000Z');
const LATER = DAY + 3_600_000;

const setting = (
    name: string,
    value: unknown,
    at = DAY
): PhoneBackupSetting => ({ name, at, json: JSON.stringify(value) });
const phone = (over: Partial<Settings> = {}): Partial<Settings> => ({
    ...DEFAULT_SETTINGS,
    ...over,
});
const taken = (
    theirs: readonly PhoneBackupSetting[],
    here = phone(),
    before = {}
) => phoneSettings(theirs, here, before).settings;

describe('The settings of the backup', () => {
    it('come where the phone never chose, and leave its own choices', () => {
        expect(
            taken(
                [
                    setting('app.coverSize', 'large'),
                    setting('app.epgOffsetMinutes', 60),
                ],
                phone({ epgOffsetMinutes: -30 })
            )
        ).toEqual({ epgUrls: [], values: { coverSize: 'large' } });
    });

    // 4.43: a PC holds both periods, and never chose the phone's.
    it("never bring a PC's « Nouveautés » over the phone's own", () => {
        const theirs = [
            setting('app.xtreamUpdatePeriod', '1h'),
            setting('app.phoneUpdatePeriod', '24h'),
        ];
        // Never chosen here: the day too, not the hour of the PC.
        expect(taken(theirs)).toBeNull();
        expect(taken(theirs, phone({ phoneUpdatePeriod: '6h' }))).toBeNull();
        expect(
            taken([setting('app.xtreamUpdatePeriod', '12h')])?.values
        ).toEqual({ xtreamUpdatePeriod: '12h' });
        // His own, chosen on this phone before it was set up again.
        expect(taken([setting('app.phoneUpdatePeriod', '6h')])?.values).toEqual(
            { phoneUpdatePeriod: '6h' }
        );
    });

    it('stay as put back here, until a PC changes them again', () => {
        const theirs = setting('app.coverSize', 'large');
        const { seen } = phoneSettings([theirs], phone(), {});
        expect(taken([theirs], phone(), seen)).toBeNull();
        expect(
            taken([setting('app.coverSize', 'small', LATER)], phone(), seen)
        ).toEqual({ epgUrls: [], values: { coverSize: 'small' } });
    });

    it('follow the PC when all the devices share them', () => {
        const mine = phone({ showFrenchContentOnly: false });
        const theirs = setting('app.showFrenchContentOnly', true);
        expect(taken([theirs], mine)).toEqual({
            epgUrls: [],
            values: { showFrenchContentOnly: true },
        });
        // Changed here since: the PC said nothing new.
        const { seen } = phoneSettings([theirs], mine, {});
        expect(taken([theirs], mine, seen)).toBeNull();
    });

    it('bring the TMDB key to a phone without one, whatever it remembers', () => {
        const tmdb = { enabled: true, apiKey: 'key-of-the-pc' };
        const theirs = setting('app.tmdb', tmdb);
        const { seen } = phoneSettings([theirs], phone(), {});
        for (const apiKey of [undefined, '', ' '])
            expect(
                taken(
                    [theirs],
                    phone({ tmdb: { enabled: true, apiKey } }),
                    seen
                )
            ).toEqual({ epgUrls: [], values: { tmdb } });
        expect(
            taken(
                [setting('app.tmdb', tmdb, LATER)],
                phone({ tmdb: { enabled: true, apiKey: 'typed-here' } }),
                seen
            )
        ).toBeNull();
    });

    it('never switch TMDB back for a backup without a key', () => {
        const theirs = setting('app.tmdb', { enabled: true, apiKey: '' });
        const { seen } = phoneSettings([theirs], phone(), {});
        expect(
            taken(
                [theirs],
                phone({ tmdb: { enabled: false, apiKey: '' } }),
                seen
            )
        ).toBeNull();
    });

    it("leave out the PC's own folder, and what this app does not know", () => {
        expect(
            taken([
                setting('app.downloadFolder', 'D:/Films'),
                setting('app.theme', 'dark'),
                setting('other.coverSize', 'large'),
                { name: 'app.coverSize', at: DAY, json: '{broken' },
            ])
        ).toBeNull();
    });

    it('add the guide addresses, but never one taken off here', () => {
        const one = 'http://epg.example/hugo/secret.xml';
        const two = 'http://epg.example/two.xml';
        const first = phoneSettings(
            [setting('app.epgUrl', [one])],
            phone(),
            {}
        );
        expect(first.settings).toEqual({ epgUrls: [one] });
        expect(JSON.stringify(first.seen)).not.toMatch(/http|secret|hugo/);
        expect(
            taken(
                [setting('app.epgUrl', [one, two], LATER)],
                phone(),
                first.seen
            )
        ).toEqual({ epgUrls: [two] });
    });

    it('take the same value for the same, whatever the order of its fields', () => {
        const { dashboardRails } = DEFAULT_SETTINGS;
        const turned: Record<string, unknown> = {};
        for (const key of Object.keys(dashboardRails).reverse())
            turned[key] = (
                dashboardRails as unknown as Record<string, unknown>
            )[key];
        expect(taken([setting('app.dashboardRails', turned)])).toBeNull();
    });

    it("hand the window's lists over by their name", () => {
        const { lists, settings } = phoneSettings(
            [setting('lists.homeHidden', '{"a":1}')],
            phone(),
            {}
        );
        expect(settings).toBeNull();
        expect(lists).toEqual({ homeHidden: '{"a":1}' });
    });
});

describe('What the phone remembers', () => {
    const memory: PhoneMemory = {
        accounts: { a1: { account: DAY, 'favorite/movie/1': DAY } },
        settings: { 'setting/coverSize': DAY },
    };
    const NOTHING: PhoneMemory = { accounts: {}, settings: {} };

    beforeEach(() => localStorage.clear());

    it('is kept for each Firebase account, until it is forgotten', () => {
        expect(keepPhoneMemory(localStorage, 'uid-1', memory)).toBe(true);
        expect(readPhoneMemory(localStorage, 'uid-1')).toEqual(memory);
        expect(readPhoneMemory(localStorage, 'uid-2')).toEqual(NOTHING);
        forgetPhoneMemory(localStorage, 'uid-1');
        expect(readPhoneMemory(localStorage, 'uid-1')).toEqual(NOTHING);
    });

    it('is nothing once torn: both sides stay whole', () => {
        keepPhoneMemory(localStorage, 'uid-1', memory);
        const key = localStorage.key(0) as string;
        for (const torn of ['{"acc', 'null', '[]', '{"accounts":[1]}']) {
            localStorage.setItem(key, torn);
            expect(readPhoneMemory(localStorage, 'uid-1')).toEqual(NOTHING);
        }
        localStorage.setItem(key, '{"settings":{"a":"x","b":2}}');
        expect(readPhoneMemory(localStorage, 'uid-1')).toEqual({
            accounts: {},
            settings: { b: 2 },
        });
    });

    it('goes when the new one does not fit, never half of a memory', () => {
        keepPhoneMemory(localStorage, 'uid-1', memory);
        const full = {
            getItem: (key: string) => localStorage.getItem(key),
            removeItem: (key: string) => localStorage.removeItem(key),
            setItem: () => {
                throw new Error('QuotaExceededError');
            },
        } as unknown as Storage;
        expect(keepPhoneMemory(full, 'uid-1', memory)).toBe(false);
        expect(readPhoneMemory(localStorage, 'uid-1')).toEqual(NOTHING);
    });
});
