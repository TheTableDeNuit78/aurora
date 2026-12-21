import { TestBed } from '@angular/core/testing';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { NEVER, of } from 'rxjs';
import { EpgProgrammeDialogService } from '../epg-programme-dialog.service';
import { TimelineRenderBlock } from '../epg-timeline/epg-timeline-render.util';
import {
    EpgGuideDialogController,
    EpgGuideDialogHost,
} from './epg-guide-dialog.controller';
import { EpgGuideSheetService } from './epg-guide-sheet.service';
import { EpgGuideCatchUp, EpgGuideChannel } from './epg-guide-source';

const MINUTE_MS = 60_000;
const START_MS = Date.UTC(2026, 0, 15, 20, 0);

const CHANNELS: EpgGuideChannel[] = [
    { id: 'a', number: 1, name: 'Channel a', logoUrl: null, epgKey: 'a' },
    { id: 'b', number: 2, name: 'Channel b', logoUrl: 'logo.png', epgKey: 'b' },
];

function program(overrides: Partial<EpgProgram> = {}): EpgProgram {
    return {
        start: new Date(START_MS).toISOString(),
        stop: new Date(START_MS + 30 * MINUTE_MS).toISOString(),
        channel: 'a',
        title: 'Programme',
        desc: null,
        category: null,
        ...overrides,
    };
}

function block(
    when: 'past' | 'now' | 'future',
    canCatchUp = false
): TimelineRenderBlock {
    return {
        kind: 'block',
        key: 'k',
        block: {
            program: program(),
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

interface Harness {
    controller: EpgGuideDialogController;
    open: jest.Mock;
    focusRow: jest.Mock;
    activate: jest.Mock;
    watch: jest.Mock;
    offsetMinutes: number;
}

function harness(
    offsetMinutes = 0,
    isChannelVisible?: (epgKey: string) => boolean
): Harness {
    const open = jest.fn(() => of(undefined));
    const focusRow = jest.fn();
    const activate = jest.fn();
    const watch = jest.fn();
    const catchUp: EpgGuideCatchUp = { canWatch: () => true, watch };
    const state = { offsetMinutes };
    const host: EpgGuideDialogHost = {
        rows: () => CHANNELS,
        offsetMinutes: () => state.offsetMinutes,
        focusRow,
        activate,
        catchUp: () => catchUp,
        isChannelVisible,
    };
    return {
        controller: new EpgGuideDialogController(
            { open } as unknown as EpgProgrammeDialogService,
            host
        ),
        open,
        focusRow,
        activate,
        watch,
        offsetMinutes,
    };
}

describe('EpgGuideDialogController', () => {
    it('labels a card dialog with its channel and offers the live action', () => {
        const test = harness();
        test.open.mockReturnValueOnce(of('live'));

        test.controller.openDetails(CHANNELS[1], block('now'));

        expect(test.open).toHaveBeenCalledWith(
            expect.objectContaining({
                channelName: 'Channel b',
                channelLogo: 'logo.png',
                primaryAction: 'live',
                archiveUnavailableNote: false,
            }),
            expect.any(AbortSignal)
        );
        expect(test.activate).toHaveBeenCalledWith(CHANNELS[1]);
    });

    it('offers timeshift for a recorded past card and plays it back', () => {
        const test = harness();
        test.open.mockReturnValueOnce(of('timeshift'));
        const item = block('past', true);

        test.controller.openDetails(CHANNELS[0], item);

        expect(test.open).toHaveBeenCalledWith(
            expect.objectContaining({
                primaryAction: 'timeshift',
                archiveUnavailableNote: false,
            }),
            expect.any(AbortSignal)
        );
        expect(test.watch).toHaveBeenCalledWith(
            CHANNELS[0],
            item.block.program,
            CHANNELS
        );
    });

    it('notes a past card that cannot be replayed, and ignores a missing one', () => {
        const test = harness();

        test.controller.openDetails(CHANNELS[0], block('past'));
        expect(test.open).toHaveBeenCalledWith(
            expect.objectContaining({
                primaryAction: null,
                archiveUnavailableNote: true,
            }),
            expect.any(AbortSignal)
        );

        test.open.mockClear();
        test.controller.openDetails(CHANNELS[0], undefined);
        test.controller.openDetails(undefined, block('now'));
        expect(test.open).not.toHaveBeenCalled();
    });

    it('sends a catch-up request straight to the host', () => {
        const test = harness();
        const item = block('past', true);

        test.controller.watch(CHANNELS[0], item);

        expect(test.watch).toHaveBeenCalledWith(
            CHANNELS[0],
            item.block.program,
            CHANNELS
        );
        expect(test.open).not.toHaveBeenCalled();
    });

    it('focuses the row a search hit belongs to, and copes without one', () => {
        const test = harness();

        test.controller.openSearchResult({
            channelId: 'b',
            program: program({ channel: 'b' }),
        });

        expect(test.focusRow).toHaveBeenCalledWith(1);
        expect(test.open).toHaveBeenCalledWith(
            expect.objectContaining({ channelName: 'Channel b' }),
            expect.any(AbortSignal)
        );

        test.focusRow.mockClear();
        test.open.mockClear();
        test.controller.openSearchResult({
            channelId: null,
            program: program({ channel: 'x' }),
        });

        expect(test.focusRow).not.toHaveBeenCalled();
        expect(test.open).toHaveBeenCalledWith(
            expect.not.objectContaining({ channelName: expect.anything() }),
            expect.any(AbortSignal)
        );
    });

    it('shifts a search hit start by the EPG display offset', () => {
        const test = harness(60);

        expect(
            test.controller.searchHitStartMs({
                channelId: 'a',
                program: program(),
            })
        ).toBe(START_MS + 60 * MINUTE_MS);

        // A unix timestamp wins over the ISO string, offset included.
        expect(
            test.controller.searchHitStartMs({
                channelId: 'a',
                program: program({
                    start: 'not a date',
                    startTimestamp: START_MS / 1000,
                }),
            })
        ).toBe(START_MS + 60 * MINUTE_MS);
    });

    it('keeps the original search label if the displayed row is another copy', () => {
        const test = harness();
        test.controller.openSearchResult({
            channelId: 'b',
            channelEpgKey: 'synthetic-other-copy',
            channelName: 'Synthetic Other Copy',
            program: program(),
        });
        expect(test.focusRow).not.toHaveBeenCalled();
        expect(test.open).toHaveBeenCalledWith(
            expect.objectContaining({ channelName: 'Synthetic Other Copy' }),
            expect.any(AbortSignal)
        );
    });

    it('dismisses an off-scope search hit when its channel becomes unavailable', () => {
        let allowed = true;
        const test = harness(
            0,
            (key) => key === 'synthetic-other-copy' && allowed
        );
        test.open.mockReturnValue(NEVER);
        const hit = {
            channelId: 'b',
            channelEpgKey: 'synthetic-other-copy',
            channelName: 'Synthetic Other Copy',
            program: program(),
        };
        test.controller.openSearchResult(hit);
        const owner: AbortSignal = test.open.mock.calls[0][1];
        test.controller.checkVisibility();
        expect(owner.aborted).toBe(false);
        allowed = false;
        test.controller.checkVisibility();
        expect(owner.aborted).toBe(true);
        test.controller.openSearchResult(hit);
        expect(test.open).toHaveBeenCalledTimes(1);
    });
});

// C65 A (4): while the tall sheet beside the image is on screen, a programme
// opens there instead of in the dialog; otherwise the dialog, as before.
describe('EpgGuideDialogController, the sheet beside the image', () => {
    function withSheet(attached: boolean) {
        TestBed.configureTestingModule({});
        const sheet = TestBed.inject(EpgGuideSheetService);
        if (attached) sheet.attach();
        const open = jest.fn(() => of(undefined));
        const activate = jest.fn();
        const watch = jest.fn();
        const schedule = jest.fn(
            (row: EpgGuideChannel): readonly EpgProgram[] => [
                program({ channel: row.id, title: `${row.id} next` }),
            ]
        );
        const host: EpgGuideDialogHost = {
            rows: () => CHANNELS,
            offsetMinutes: () => 0,
            focusRow: jest.fn(),
            activate,
            catchUp: () => ({ canWatch: () => true, watch }),
            schedule,
        };
        return {
            sheet,
            open,
            activate,
            watch,
            schedule,
            controller: new EpgGuideDialogController(
                { open } as unknown as EpgProgrammeDialogService,
                host,
                sheet
            ),
        };
    }

    afterEach(() => TestBed.resetTestingModule());

    it('opens a card in the sheet, with its channel schedule, not in the dialog', () => {
        const test = withSheet(true);
        test.controller.openDetails(CHANNELS[1], block('now'));
        expect(test.open).not.toHaveBeenCalled();
        const entry = test.sheet.entry();
        expect(entry?.data).toEqual(
            expect.objectContaining({
                title: 'Programme',
                channelName: 'Channel b',
                channelLogo: 'logo.png',
                primaryAction: 'live',
                archiveUnavailableNote: false,
            })
        );
        expect(test.schedule).toHaveBeenCalledWith(CHANNELS[1]);
        expect(entry?.schedule.map((item) => item.title)).toEqual(['b next']);
        entry?.choose('live');
        expect(test.activate).toHaveBeenCalledWith(CHANNELS[1]);
        expect(test.sheet.entry()).toBeNull();
    });

    it('plays a recorded past card back from the sheet', () => {
        const test = withSheet(true);
        const item = block('past', true);
        test.controller.openDetails(CHANNELS[0], item);
        expect(test.sheet.entry()?.data.primaryAction).toBe('timeshift');
        test.sheet.entry()?.choose('timeshift');
        expect(test.watch).toHaveBeenCalledWith(
            CHANNELS[0],
            item.block.program,
            CHANNELS
        );
    });

    it('opens a search hit in the sheet, with no schedule when its channel is not a row', () => {
        const test = withSheet(true);
        test.controller.openSearchResult({
            channelId: null,
            channelName: 'Elsewhere',
            program: program({ channel: 'x', title: 'Hit' }),
        });
        expect(test.open).not.toHaveBeenCalled();
        expect(test.sheet.entry()?.data.channelName).toBe('Elsewhere');
        expect(test.sheet.entry()?.schedule).toEqual([]);
    });

    it('keeps the dialog while no tall sheet is on screen', () => {
        const test = withSheet(false);
        test.controller.openDetails(CHANNELS[1], block('future'));
        expect(test.open).toHaveBeenCalledTimes(1);
        expect(test.sheet.entry()).toBeNull();
    });

    it('closes only an open sheet, and says so', () => {
        const test = withSheet(true);
        expect(test.controller.closeSheet()).toBe(false);
        test.controller.openDetails(CHANNELS[0], block('future'));
        expect(test.controller.closeSheet()).toBe(true);
        expect(test.sheet.entry()).toBeNull();
        expect(test.controller.closeSheet()).toBe(false);
    });
});

// C125 (Hugo, 24 Nov 2026 at 18:32: « si on peut totalement la supprimer »):
// the recordings left Aurora. Even a host that would still hand over a stream
// to record gets no « Programmer l'enregistrement », in the dialog or in the
// sheet beside the image, and an old answer naming one does nothing.
describe('EpgGuideDialogController, without recordings (C125)', () => {
    function withOldHost(
        answer: string | undefined,
        sheet?: EpgGuideSheetService
    ) {
        const open = jest.fn(() => of<string | undefined>(answer));
        const activate = jest.fn();
        const recordingTarget = jest.fn(() => ({
            url: 'http://stream.example/b.ts',
            channelName: 'Channel b',
        }));
        const host = {
            rows: () => CHANNELS,
            offsetMinutes: () => 0,
            focusRow: jest.fn(),
            activate,
            catchUp: () => undefined,
            recordingTarget,
        };
        return {
            open,
            activate,
            recordingTarget,
            controller: new EpgGuideDialogController(
                { open } as unknown as EpgProgrammeDialogService,
                host,
                sheet
            ),
        };
    }

    afterEach(() => TestBed.resetTestingModule());

    it('gives the dialog no recording state, to come, on air or aired', () => {
        for (const when of ['future', 'now', 'past'] as const) {
            const test = withOldHost(undefined);
            test.controller.openDetails(CHANNELS[1], block(when, true));
            expect(test.open).toHaveBeenCalledWith(
                expect.not.objectContaining({ recording: expect.anything() }),
                expect.any(AbortSignal)
            );
            expect(test.recordingTarget).not.toHaveBeenCalled();
        }
    });

    it('does nothing on an old « schedule-recording » or « cancel-recording » answer', () => {
        for (const answer of ['schedule-recording', 'cancel-recording']) {
            const test = withOldHost(answer);
            expect(() =>
                test.controller.openDetails(CHANNELS[1], block('future'))
            ).not.toThrow();
            expect(test.activate).not.toHaveBeenCalled();
            expect(test.recordingTarget).not.toHaveBeenCalled();
        }
    });

    it('gives the sheet beside the image no recording state either', () => {
        TestBed.configureTestingModule({});
        const sheet = TestBed.inject(EpgGuideSheetService);
        sheet.attach();
        const test = withOldHost(undefined, sheet);
        test.controller.openDetails(CHANNELS[1], block('future'));
        expect(test.open).not.toHaveBeenCalled();
        expect(sheet.entry()?.data).toBeDefined();
        expect(sheet.entry()?.data).not.toHaveProperty('recording');
    });
});
