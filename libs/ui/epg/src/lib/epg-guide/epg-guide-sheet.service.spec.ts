import { TestBed } from '@angular/core/testing';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import type { EpgItemDialogData } from '../epg-item-description/epg-item-description.component';
import { EpgGuideSheetService } from './epg-guide-sheet.service';

function data(title: string): EpgItemDialogData {
    return {
        start: '2026-11-19T20:45:00.000Z',
        stop: '2026-11-19T22:15:00.000Z',
        channel: 'nova',
        title,
        desc: null,
        category: null,
        channelName: 'Nova Info',
        primaryAction: 'live',
    };
}

const SCHEDULE: EpgProgram[] = [data('Nova Soir')];

// C65 A (4): the programme picked in the guide opens its sheet beside the
// image; this service is where the guide and that sheet meet.
describe('EpgGuideSheetService', () => {
    let sheet: EpgGuideSheetService;

    beforeEach(() => {
        TestBed.configureTestingModule({});
        sheet = TestBed.inject(EpgGuideSheetService);
    });

    afterEach(() => TestBed.resetTestingModule());

    it('is available only while a tall sheet is on screen', () => {
        expect(sheet.available()).toBe(false);
        const first = sheet.attach();
        const second = sheet.attach();
        expect(sheet.available()).toBe(true);
        first();
        // Detaching twice counts once.
        first();
        expect(sheet.available()).toBe(true);
        second();
        expect(sheet.available()).toBe(false);
    });

    it('shows the opened programme with its channel schedule, and hands back the action chosen on it', () => {
        sheet.attach();
        const seen: unknown[] = [];
        let done = false;
        sheet.open(data('Le Grand Débat'), SCHEDULE).subscribe({
            next: (action) => seen.push(action),
            complete: () => (done = true),
        });
        const entry = sheet.entry();
        expect(entry?.data.title).toBe('Le Grand Débat');
        expect(entry?.schedule).toBe(SCHEDULE);
        entry?.choose('live');
        expect(seen).toEqual(['live']);
        expect(done).toBe(true);
        expect(sheet.entry()).toBeNull();
        // A stale entry can no longer answer.
        entry?.choose('timeshift');
        expect(seen).toEqual(['live']);
    });

    it('ends the previous programme without an action when another one opens, or on close', () => {
        sheet.attach();
        const ends: string[] = [];
        const seen: unknown[] = [];
        const watch = (title: string) =>
            sheet.open(data(title), []).subscribe({
                next: (action) => seen.push(action),
                complete: () => ends.push(title),
            });
        watch('A');
        watch('B');
        expect(ends).toEqual(['A']);
        expect(sheet.entry()?.data.title).toBe('B');
        sheet.close();
        expect(ends).toEqual(['A', 'B']);
        expect(seen).toEqual([]);
        expect(sheet.entry()).toBeNull();
    });

    it('closes the open programme when its owner aborts, when it is unsubscribed, or when the last sheet leaves', () => {
        const leave = sheet.attach();
        const owner = new AbortController();
        let done = false;
        sheet
            .open(data('A'), [], owner.signal)
            .subscribe({ complete: () => (done = true) });
        owner.abort();
        expect(done).toBe(true);
        expect(sheet.entry()).toBeNull();

        const subscription = sheet.open(data('B'), []).subscribe();
        subscription.unsubscribe();
        expect(sheet.entry()).toBeNull();

        let lastDone = false;
        sheet.open(data('C'), []).subscribe({
            complete: () => (lastDone = true),
        });
        leave();
        expect(lastDone).toBe(true);
        expect(sheet.entry()).toBeNull();
    });

    it('never opens for an owner that already gave up', () => {
        sheet.attach();
        const owner = new AbortController();
        owner.abort();
        let done = false;
        sheet
            .open(data('A'), [], owner.signal)
            .subscribe({ complete: () => (done = true) });
        expect(done).toBe(true);
        expect(sheet.entry()).toBeNull();
    });

    it('remembers where the focus was, to give it back when the sheet closes from its own buttons', () => {
        sheet.attach();
        const card = document.createElement('button');
        document.body.appendChild(card);
        card.focus();
        sheet.open(data('A'), []).subscribe();
        expect(sheet.entry()?.returnFocus).toBe(card);
        card.remove();
    });

    // #27: what plays replays with the rows the guide shows, as its I key
    // does; a guide that goes takes only its own rows away.
    it('hands the strip the rows the open guide shows, until that guide goes', () => {
        const nova = {
            id: 'nova',
            number: 1,
            name: 'Nova Info',
            logoUrl: null,
            epgKey: 'nova',
        };
        const horizon = { ...nova, id: 'horizon', number: 2 };
        expect(sheet.displayedRows()).toBeNull();

        let shown = [nova, horizon];
        const leaveFirst = sheet.showRows(() => shown);
        expect(sheet.displayedRows()).toEqual([nova, horizon]);
        // Read when asked: the filters typed since are in.
        shown = [horizon];
        expect(sheet.displayedRows()).toEqual([horizon]);

        // A guide that opens before the last one went: the older one's
        // leaving does not take the newer one's rows.
        const leaveSecond = sheet.showRows(() => [nova]);
        leaveFirst();
        expect(sheet.displayedRows()).toEqual([nova]);
        leaveSecond();
        expect(sheet.displayedRows()).toBeNull();
    });
});
