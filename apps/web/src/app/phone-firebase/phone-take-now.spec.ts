import { Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    XTREAM_USER_DATA_KEYS,
    XtreamPendingRestoreService,
} from '@iptvnator/services';
import { observeActivityChanges } from '@iptvnator/services/activity-changes';
import { hiddenPhoneCategories } from '@iptvnator/services/xtream-phone-categories';
import type { PhoneBackupAccount } from '@iptvnator/shared/firebase-backup/phone';
import {
    connected,
    DAY,
    eachOnAFreshPhone,
    favorite,
    SIGN_IN,
} from './test-stubs/phone-backup-reading.stub';

const { gesturesOwner, noteGestures } = await import('./phone-gestures');
const { takeNow } = await import('./phone-take-now');

type Child = PhoneBackupAccount['children'][number];
const HOUR = 3_600_000;
const OWNER = gesturesOwner(SIGN_IN);
const iso = (at: number): string => new Date(at).toISOString();
/** As a PC writes it: UTC, to the second. */
const pcText = (at: number): string => iso(at).slice(0, 19).replace('T', ' ');

// DEFAUT-TELEPHONE-REPRENDRE-A-ZERO-F1 (Hugo, 30 Dec 2026 at 15:34):
// « faudrait l’avoir instant comme entre 2 pc ».
describe('What his PCs just did, each thing put in the app by itself', () => {
    eachOnAFreshPhone();

    const KEYS = XTREAM_USER_DATA_KEYS;
    const taken = jest.fn();
    let uid: string;

    beforeEach(async () => {
        taken.mockReset();
        ({ uid } = (await connected()).session);
    });

    const put = (key: string, list: readonly unknown[]) =>
        localStorage.setItem(
            key,
            JSON.stringify({ 'phone-1': list, other: ['movie:9'] })
        );
    const listsOf = (key: string): Record<string, unknown[]> =>
        JSON.parse(localStorage.getItem(key) ?? '{}');
    const place = (at: number, seconds: number): Child => ({
        kind: 'position',
        type: 'vod',
        id: '7',
        at,
        value: { position_seconds: seconds, updated_at: pcText(at) },
    });
    /** @param here what he does on this phone right before the writing. */
    const takes = (
        children: readonly Child[],
        {
            here = () => undefined,
            partly = false,
            account = 'hash of account-1',
        }: {
            here?: () => void;
            partly?: boolean;
            account?: string;
        } = {}
    ) =>
        takeNow(TestBed.inject(Injector), () => {
            here();
            const all = new Map([[account, children]]);
            const news = { children: all, partly, taken };
            return { uid, owner: OWNER, news };
        });

    it('puts it in the app with no reading, and leaves what he does here at that moment', async () => {
        const mine = {
            playlistId: 'phone-1',
            contentType: 'vod',
            contentXtreamId: 8,
            positionSeconds: 5,
            updatedAt: iso(DAY),
        };
        put(KEYS.favorites, ['movie:1']);
        put(KEYS.playbackPositions, [mine]);
        const seventhAt = () => listsOf(KEYS.playbackPositions)['phone-1'][0];
        const told: string[] = [];
        const favorites = 'iptvnator-favorites-changed';
        const hear = () => told.push(favorites);
        window.addEventListener(favorites, hear);
        const stop = observeActivityChanges(() => told.push('positions'));
        const written = jest.spyOn(Storage.prototype, 'setItem');
        try {
            // A film plays there: that list alone is written.
            expect(await takes([place(DAY + HOUR, 641)])).toBe(true);
            expect(taken).toHaveBeenCalledTimes(1);
            expect(listsOf(KEYS.playbackPositions)).toEqual({
                'phone-1': [
                    expect.objectContaining({
                        contentXtreamId: 7,
                        positionSeconds: 641,
                    }),
                    mine,
                ],
                other: ['movie:9'],
            });
            expect(written.mock.calls.map(([key]) => key)).toEqual([
                KEYS.playbackPositions,
                `aurora:phone-firebase-seen:${uid}`,
            ]);
            expect(told).toEqual(['positions']);

            // It goes on there; a stream opened anew says it again.
            const next = place(DAY + HOUR + 30_000, 671);
            await takes([next]);
            expect(seventhAt()).toMatchObject({ positionSeconds: 671 });
            written.mockClear();
            expect(await takes([next])).toBe(true);
            expect(written).not.toHaveBeenCalled();
            // Gone on here since: his last word stays.
            const later = {
                ...mine,
                contentXtreamId: 7,
                positionSeconds: 900,
                updatedAt: iso(DAY + 3 * HOUR),
            };
            await takes([place(DAY + 2 * HOUR, 700)], {
                here: () => put(KEYS.playbackPositions, [later]),
            });
            expect(seventhAt()).toEqual(later);
            expect(told).toEqual(['positions', 'positions']);
        } finally {
            written.mockRestore();
            stop();
        }

        const did = (
            before: readonly string[],
            after: readonly string[],
            at: number
        ) => {
            put(KEYS.favorites, after);
            noteGestures(
                OWNER,
                {
                    key: KEYS.favorites,
                    before: { 'phone-1': before },
                    after: { 'phone-1': after },
                },
                at
            );
        };
        told.length = 0;
        const hides: Child = {
            kind: 'category',
            type: 'live',
            id: '7',
            at: DAY + HOUR,
            value: { type: 'live', xtream_id: 7, hidden: 1 },
        };
        await takes([favorite(2), hides], {
            here: () => did(['movie:1'], ['movie:3', 'movie:1'], DAY + HOUR),
        });
        const all = listsOf(KEYS.favorites)['phone-1'] as string[];
        expect([...all].sort()).toEqual(['movie:1', 'movie:2', 'movie:3']);
        expect(hiddenPhoneCategories(localStorage, 'phone-1')).toEqual([
            { categoryType: 'live', xtreamId: 7 },
        ]);
        expect(told).toEqual([favorites]);
        window.removeEventListener(favorites, hear);

        // One taken off here, not sent yet; the other, off there.
        const at = DAY + 2 * HOUR;
        did(all, ['movie:2', 'movie:3'], at + HOUR);
        await takes([
            { ...favorite(1), at },
            { ...favorite(2), at, value: null },
        ]);
        expect(listsOf(KEYS.favorites)).toMatchObject({
            'phone-1': ['movie:3'],
            other: ['movie:9'],
        });
    });

    it('leaves the rest to a reading: an account it did not know, a branch it lost, a restore still waiting, no room', async () => {
        const film = place(DAY + HOUR, 641);
        const none = () =>
            expect(localStorage.getItem(KEYS.playbackPositions)).toBeNull();
        const injector = TestBed.inject(Injector);
        expect(await takeNow(injector, () => null)).toBe(false);
        expect(await takes([film], { account: 'of another' })).toBe(false);
        none();

        const restores = TestBed.inject(XtreamPendingRestoreService);
        restores.set('phone-1', {
            hiddenCategories: [],
            favorites: [],
            recentlyViewed: [],
            playbackPositions: [],
        });
        expect(await takes([film])).toBe(false);
        none();
        restores.clear('phone-1');

        const full = jest
            .spyOn(Storage.prototype, 'setItem')
            .mockImplementationOnce(() => {
                throw new DOMException('full', 'QuotaExceededError');
            });
        expect(await takes([film])).toBe(false);
        full.mockRestore();
        none();

        // Not remembered as taken: it comes with the next one.
        expect(await takes([film], { partly: true })).toBe(false);
        expect(listsOf(KEYS.playbackPositions)['phone-1']).toEqual([
            expect.objectContaining({ positionSeconds: 641 }),
        ]);
        expect(taken).not.toHaveBeenCalled();
        expect(await takes([film])).toBe(true);
        expect(taken).toHaveBeenCalledTimes(1);
    });
});
