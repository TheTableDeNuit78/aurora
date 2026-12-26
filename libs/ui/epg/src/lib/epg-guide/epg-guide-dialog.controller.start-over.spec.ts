import { TestBed } from '@angular/core/testing';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { of } from 'rxjs';
import { EpgProgrammeDialogService } from '../epg-programme-dialog.service';
import { TimelineRenderBlock } from '../epg-timeline/epg-timeline-render.util';
import {
    EpgGuideDialogController,
    EpgGuideDialogHost,
} from './epg-guide-dialog.controller';
import { EpgGuideSheetService } from './epg-guide-sheet.service';
import { EpgGuideCatchUp, EpgGuideChannel } from './epg-guide-source';

// Idea 17 (CHOISIES.md:82; window 4's request, 22 Nov 2026 at 19:17): a
// programme on air that the archive still holds from its start offers
// « Revoir depuis le début » beside « Regarder <chaîne> », which stays the
// main action. The host says when (`canStartOver`) and plays it
// (`startOver`), as `watch` plays back a past one.

const MINUTE_MS = 60_000;
const START_MS = Date.UTC(2026, 0, 15, 20, 0);

const CHANNELS: EpgGuideChannel[] = [
    { id: 'a', number: 1, name: 'Channel a', logoUrl: null, epgKey: 'a' },
    { id: 'b', number: 2, name: 'Channel b', logoUrl: null, epgKey: 'b' },
];

const PROGRAM: EpgProgram = {
    start: new Date(START_MS).toISOString(),
    stop: new Date(START_MS + 30 * MINUTE_MS).toISOString(),
    channel: 'a',
    title: 'Programme',
    desc: null,
    category: null,
};

function block(
    when: 'past' | 'now' | 'future',
    canCatchUp = false
): TimelineRenderBlock {
    return {
        kind: 'block',
        key: 'k',
        block: {
            program: PROGRAM,
            key: 'k',
            startMs: START_MS,
            stopMs: START_MS + 30 * MINUTE_MS,
            when,
            offsetMin: 0,
            durationMin: 30,
        },
        leftPx: 0,
        widthPx: 100,
        tier: 'wide',
        nowFillPercent: 0,
        canCatchUp,
    };
}

function resumable(can = true) {
    const canStartOver = jest.fn(() => can);
    const startOver = jest.fn();
    const watch = jest.fn();
    const ahead = jest.fn();
    const catchUp: EpgGuideCatchUp = {
        canWatch: () => true,
        watch,
        canStartOver,
        startOver,
        ahead,
    };
    return { canStartOver, startOver, watch, ahead, catchUp };
}

function harness(
    catchUp: EpgGuideCatchUp | undefined,
    sheet?: EpgGuideSheetService
) {
    const open = jest.fn(() => of<string | undefined>(undefined));
    const activate = jest.fn();
    const host: EpgGuideDialogHost = {
        rows: () => CHANNELS,
        offsetMinutes: () => 0,
        focusRow: jest.fn(),
        activate,
        catchUp: () => catchUp,
    };
    return {
        open,
        activate,
        controller: new EpgGuideDialogController(
            { open } as unknown as EpgProgrammeDialogService,
            host,
            sheet
        ),
    };
}

describe('EpgGuideDialogController, « Revoir depuis le début » (idea 17)', () => {
    afterEach(() => TestBed.resetTestingModule());

    it('offers it on a programme on air the host can replay, and plays it from its start', () => {
        const host = resumable();
        const test = harness(host.catchUp);
        test.open.mockReturnValueOnce(of('start-over'));
        const item = block('now');

        test.controller.openDetails(CHANNELS[1], item);

        expect(host.canStartOver).toHaveBeenCalledWith(
            CHANNELS[1],
            item.block.program
        );
        expect(test.open).toHaveBeenCalledWith(
            expect.objectContaining({ primaryAction: 'live', startOver: true }),
            expect.any(AbortSignal)
        );
        expect(host.startOver).toHaveBeenCalledWith(
            CHANNELS[1],
            item.block.program,
            CHANNELS
        );
        expect(host.watch).not.toHaveBeenCalled();
        expect(test.activate).not.toHaveBeenCalled();
    });

    it('keeps « Regarder » alone when the host says no or cannot replay at all', () => {
        const hosts: (EpgGuideCatchUp | undefined)[] = [
            resumable(false).catchUp,
            { canWatch: () => true, watch: jest.fn() },
            // Asked, but nothing to play it with.
            {
                canWatch: () => true,
                watch: jest.fn(),
                canStartOver: () => true,
            },
            undefined,
        ];
        for (const catchUp of hosts) {
            const test = harness(catchUp);
            test.open.mockReturnValueOnce(of('start-over'));
            test.controller.openDetails(CHANNELS[0], block('now'));
            expect(test.open).toHaveBeenCalledWith(
                expect.objectContaining({
                    primaryAction: 'live',
                    startOver: false,
                }),
                expect.any(AbortSignal)
            );
            expect(test.activate).not.toHaveBeenCalled();
        }
    });

    it('never offers it on a programme that is over or still to come', () => {
        const host = resumable();
        const test = harness(host.catchUp);

        test.controller.openDetails(CHANNELS[0], block('past', true));
        test.controller.openDetails(CHANNELS[0], block('future'));

        expect(host.canStartOver).not.toHaveBeenCalled();
        for (const call of [1, 2]) {
            expect(test.open).toHaveBeenNthCalledWith(
                call,
                expect.objectContaining({ startOver: false }),
                expect.any(AbortSignal)
            );
        }
    });

    it('answers from the sheet beside the image the same way', () => {
        TestBed.configureTestingModule({});
        const sheet = TestBed.inject(EpgGuideSheetService);
        sheet.attach();
        const host = resumable();
        const test = harness(host.catchUp, sheet);
        const item = block('now');

        test.controller.openDetails(CHANNELS[0], item);
        expect(test.open).not.toHaveBeenCalled();
        expect(sheet.entry()?.data.startOver).toBe(true);
        // As the button goes down on it (5-EMISSION-PASSEE-DEMARRE-F5).
        const press = new MouseEvent('pointerdown') as PointerEvent;
        sheet.entry()?.data.ahead?.(press);
        expect(host.ahead.mock.calls).toEqual([
            [press, CHANNELS[0], item.block.program],
        ]);
        expect(host.startOver).not.toHaveBeenCalled();
        sheet.entry()?.choose('start-over');

        expect(host.startOver).toHaveBeenCalledWith(
            CHANNELS[0],
            item.block.program,
            CHANNELS
        );
        expect(sheet.entry()).toBeNull();
    });
});
