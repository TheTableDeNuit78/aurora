/**
 * T3 step 3: every write of a favourite, a view or a resume point by the PC
 * page tells the PC's server mirror (`pcActivityChanged`), once the worker
 * answered; a read never does (a pass for nothing).
 */
const mockRegistered = new Map<string, unknown>();
const mockHeldAtQuit = new Map<string, unknown>();

jest.mock('./worker-events.utils', () => ({
    handleWorkerRequest: (
        channel: string,
        _build: unknown,
        _before?: unknown,
        after?: unknown,
        heldAtQuit?: unknown
    ) => {
        mockRegistered.set(channel, after);
        mockHeldAtQuit.set(channel, heldAtQuit);
    },
}));
jest.mock('../../services/source-server-config', () => ({
    readSourceServerConfig: jest.fn(),
}));

import {
    pcActivityChanged,
    pcPositionSaved,
} from '../../services/hosted-mirror-signal';
import './favorites.events';
import './recently-viewed.events';
import './playback-position.events';

const WRITES = [
    'DB_ADD_FAVORITE',
    'DB_REMOVE_FAVORITE',
    'DB_RESTORE_XTREAM_FAVORITES',
    'DB_CLEAR_RECENTLY_VIEWED',
    'DB_ADD_RECENT_ITEM',
    'DB_CLEAR_PLAYLIST_RECENT_ITEMS',
    'DB_REMOVE_RECENT_ITEM',
    'DB_REMOVE_RECENT_ITEMS_BATCH',
    'DB_SAVE_PLAYBACK_POSITION',
    'DB_CLEAR_ALL_PLAYBACK_POSITIONS',
    'DB_CLEAR_PLAYBACK_POSITION',
    'DB_SAVE_PLAYBACK_POSITIONS_BATCH',
    'DB_CLEAR_PLAYBACK_POSITIONS_BATCH',
    'DB_REPLACE_ALL_PLAYBACK_POSITIONS',
];

describe('the PC’s writes reach its server mirror (T3 step 3)', () => {
    it('each favourite, view and resume point write signals the mirror — a played resume point, gathered', () => {
        for (const channel of WRITES)
            expect([channel, mockRegistered.get(channel)]).toEqual([
                channel,
                channel === 'DB_SAVE_PLAYBACK_POSITION'
                    ? pcPositionSaved
                    : pcActivityChanged,
            ]);
    });

    it('no read signals it', () => {
        const reads = [...mockRegistered.keys()].filter(
            (channel) => !WRITES.includes(channel)
        );
        expect(reads).toEqual(
            expect.arrayContaining([
                'DB_GET_FAVORITES',
                'DB_GET_RECENT_ITEMS',
                'DB_GET_ALL_PLAYBACK_POSITIONS',
                'DB_GET_PLAYBACK_POSITION',
            ])
        );
        for (const channel of reads)
            expect([channel, mockRegistered.get(channel)]).toEqual([
                channel,
                undefined,
            ]);
    });
});

describe('quitting waits for a resume point on its way (3R-POSITION-ARRET)', () => {
    it('holds the quit for each resume point and watched mark, and for nothing else', () => {
        const held = [...mockHeldAtQuit.entries()]
            .filter(([, heldAtQuit]) => heldAtQuit === true)
            .map(([channel]) => channel)
            .sort();
        expect(held).toEqual([
            'DB_CLEAR_PLAYBACK_POSITION',
            'DB_CLEAR_PLAYBACK_POSITIONS_BATCH',
            'DB_SAVE_PLAYBACK_POSITION',
            'DB_SAVE_PLAYBACK_POSITIONS_BATCH',
        ]);
        // A read, a favourite or a whole-list replace never holds it.
        for (const channel of [
            'DB_GET_PLAYBACK_POSITION',
            'DB_ADD_FAVORITE',
            'DB_REPLACE_ALL_PLAYBACK_POSITIONS',
        ])
            expect([channel, mockHeldAtQuit.get(channel)]).toEqual([
                channel,
                undefined,
            ]);
    });
});
