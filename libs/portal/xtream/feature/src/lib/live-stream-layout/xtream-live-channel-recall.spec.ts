import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { eachRowItsLine } from './live-lines.test-fixture';
import type { XtreamLiveChannelItem } from './xtream-live-channel-navigation.service';
import {
    LIVE_CHANNEL_MEMORY_SIZE,
    LiveChannelMemory,
    XtreamLiveChannelRecall,
} from './xtream-live-channel-recall';

// Idea 34 (CHOISIES.md:161-164): « les 12 dernières chaînes retenues ; la
// touche ⌫ ou un bouton du lecteur bascule entre les deux dernières ». Read
// in the old Aurora (`src/renderer/src/play.ts:615-648`, its `liveHistory`),
// adapted to IPTVnator's Direct, one account at a time.
const channel = (id: number, title = `Channel ${id}`): XtreamLiveChannelItem =>
    ({ xtream_id: id, title }) as XtreamLiveChannelItem;

describe('LiveChannelMemory', () => {
    let memory: LiveChannelMemory;

    beforeEach(() => {
        memory = TestBed.inject(LiveChannelMemory);
    });

    it('keeps the last 12 channels of an account, the latest last', () => {
        for (let id = 1; id <= 14; id++) memory.record('a', channel(id));

        expect(LIVE_CHANNEL_MEMORY_SIZE).toBe(12);
        expect(memory.channels('a').map((kept) => kept.xtream_id)).toEqual([
            3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14,
        ]);
        expect(memory.previous('a')?.xtream_id).toBe(13);
    });

    it('moves a channel tuned again to the end, never twice in the list', () => {
        memory.record('a', channel(1));
        memory.record('a', channel(2));
        memory.record('a', channel(3));
        memory.record('a', channel(1));
        memory.record('a', channel(1));

        expect(memory.channels('a').map((kept) => kept.xtream_id)).toEqual([
            2, 3, 1,
        ]);
        expect(memory.previous('a')?.xtream_id).toBe(3);
    });

    it('keeps each account apart', () => {
        memory.record('a', channel(1));
        memory.record('a', channel(2));
        memory.record('b', channel(9));

        expect(memory.previous('a')?.xtream_id).toBe(1);
        expect(memory.previous('b')).toBeNull();
        expect(memory.previous('c')).toBeNull();
    });
});

describe('XtreamLiveChannelRecall — Direct’s « previous channel »', () => {
    const account = signal<{ id: string } | null>({ id: 'a' });
    let recall: XtreamLiveChannelRecall;
    let tune: jest.Mock;
    let host: HTMLElement;
    /** The numbers of one channel's versions, sharing one line. */
    let versions: number[];

    beforeEach(() => {
        account.set({ id: 'a' });
        versions = [];
        const lines = eachRowItsLine({
            rowsOf: <T extends { xtream_id: number }>(row: T) =>
                versions.includes(row.xtream_id)
                    ? versions.map((xtream_id) => ({ ...row, xtream_id }))
                    : [row],
        });
        TestBed.configureTestingModule({
            providers: [
                XtreamLiveChannelRecall,
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: account,
                        liveLines: () => lines,
                    },
                },
            ],
        });
        recall = TestBed.inject(XtreamLiveChannelRecall);
        tune = jest.fn((tuned: XtreamLiveChannelItem) => recall.record(tuned));
        recall.tuneWith(tune);
        host = document.createElement('div');
        document.body.appendChild(host);
    });

    afterEach(() => host.remove());

    const backspace = (
        init: KeyboardEventInit = {},
        target: EventTarget = document.body
    ) => {
        const event = new KeyboardEvent('keydown', {
            key: 'Backspace',
            cancelable: true,
            ...init,
        });
        Object.defineProperty(event, 'target', { value: target });
        return event;
    };

    it('offers nothing before two channels were tuned', () => {
        expect(recall.previousName()).toBeNull();
        recall.record(channel(1));
        expect(recall.previousName()).toBeNull();

        recall.goBack();
        expect(tune).not.toHaveBeenCalled();
    });

    it('names the previous channel as the player writes it, without its frames', () => {
        recall.record(channel(1, 'FR - TF1 FHD ◉'));
        recall.record(channel(2));

        expect(recall.previousName()).toBe('FR - TF1 FHD');
    });

    it('goes back to the previous channel, and a second press comes back', () => {
        recall.record(channel(1));
        recall.record(channel(2));

        recall.goBack();
        expect(tune).toHaveBeenLastCalledWith(
            expect.objectContaining({ xtream_id: 1 })
        );
        expect(recall.previousName()).toBe('Channel 2');

        recall.goBack();
        expect(tune).toHaveBeenLastCalledWith(
            expect.objectContaining({ xtream_id: 2 })
        );
        expect(recall.previousName()).toBe('Channel 1');

        // DEFAUT-CHAINE-PRECEDENTE-MEME-CHAINE (25 Dec 2026): another version
        // of the channel playing is that channel still. The one before stays
        // the one before, and coming back gives the version picked.
        versions = [2, 22];
        recall.record(channel(22));
        expect(recall.previousName()).toBe('Channel 1');
        recall.goBack();
        expect(recall.previousName()).toBe('Channel 22');
    });

    // DEFAUT-CHAINE-SUIVANTE-EN-RAFALE-F6: ⌫ gave back the last but one he
    // walked past, a channel nobody had watched.
    describe('« suivant » pressed in a row', () => {
        const press = (quick: boolean, tuned: number) => {
            recall.zapping(quick);
            recall.record(channel(tuned));
        };

        beforeEach(() => {
            recall.record(channel(1));
            recall.record(channel(2));
        });

        it('keeps the way back to the channel he watched', () => {
            press(false, 3);
            press(true, 4);
            press(true, 5);
            expect(recall.previousName()).toBe('Channel 2');

            // Pressed slowly, each one was watched.
            press(false, 6);
            expect(recall.previousName()).toBe('Channel 5');
        });

        it('round to the channel he watched, keeps the one before it', () => {
            press(false, 3);
            press(true, 2);
            expect(recall.previousName()).toBe('Channel 1');
            press(true, 3);
            expect(recall.previousName()).toBe('Channel 2');
        });

        it('loses nothing while the first start still waits for a place', () => {
            recall.zapping(false);
            press(true, 4);
            expect(recall.previousName()).toBe('Channel 2');
        });
    });

    it('follows the account Direct shows', () => {
        recall.record(channel(1));
        recall.record(channel(2));

        account.set({ id: 'b' });
        expect(recall.previousName()).toBeNull();
        recall.record(channel(7));
        expect(recall.previousName()).toBeNull();

        account.set({ id: 'a' });
        expect(recall.previousName()).toBe('Channel 1');

        account.set(null);
        recall.record(channel(3));
        expect(recall.previousName()).toBeNull();
    });

    it('goes back on ⌫, outside a text field and an inert page', () => {
        recall.record(channel(1));
        recall.record(channel(2));

        const pressed = backspace();
        expect(recall.handleKey(pressed, host)).toBe(true);
        expect(pressed.defaultPrevented).toBe(true);
        expect(tune).toHaveBeenCalledWith(
            expect.objectContaining({ xtream_id: 1 })
        );
    });

    it('leaves ⌫ alone in a field, with a modifier, under an inert page, or with nothing to go back to', () => {
        const field = document.createElement('input');
        host.appendChild(field);
        const cases: Array<[string, KeyboardEvent, HTMLElement]> = [
            ['a text field', backspace({}, field), host],
            ['Ctrl', backspace({ ctrlKey: true }), host],
            ['Alt', backspace({ altKey: true }), host],
            ['Shift', backspace({ shiftKey: true }), host],
            ['Meta', backspace({ metaKey: true }), host],
            ['another key', backspace({ key: 'Delete' }), host],
        ];

        expect(recall.handleKey(backspace(), host)).toBe(false);

        recall.record(channel(1));
        recall.record(channel(2));
        const inert = document.createElement('div');
        inert.setAttribute('inert', '');
        const inside = document.createElement('div');
        inert.appendChild(inside);
        cases.push(['an inert page', backspace(), inside]);
        // A dialog or a menu above Direct (the shortcuts sheet, a confirm)
        // holds the focus in the overlay container: ⌫ is theirs.
        const overlay = document.createElement('div');
        overlay.className = 'cdk-overlay-container';
        const dialogButton = document.createElement('button');
        overlay.appendChild(dialogButton);
        document.body.appendChild(overlay);
        cases.push(['an open dialog', backspace({}, dialogButton), host]);

        for (const [label, event, page] of cases) {
            expect({ label, handled: recall.handleKey(event, page) }).toEqual({
                label,
                handled: false,
            });
            expect({ label, prevented: event.defaultPrevented }).toEqual({
                label,
                prevented: false,
            });
        }
        expect(tune).not.toHaveBeenCalled();
        overlay.remove();
    });
});
