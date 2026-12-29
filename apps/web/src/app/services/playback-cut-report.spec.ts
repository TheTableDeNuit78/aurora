import type {
    PlaybackCut,
    SourceServerRequest,
    SourceServerResponse,
} from '@iptvnator/shared/interfaces';
import { notePlaybackCutFactory } from '../place-after-cut';
import {
    notePhoneCut,
    sendWaitingCuts,
    WAITING_CUTS_KEY,
} from './playback-cut-report';

const cut = (positionSeconds: number): PlaybackCut => ({
    at: Date.UTC(2026, 11, 22, 20, 24, 5),
    positionSeconds,
    durationSeconds: 8861,
    place: 'full',
    attempts: 1,
    end: 'full',
});

describe('a phone tells its PC the films cut (C647 B)', () => {
    let answers: (number | Error)[];
    let instance: string | null;
    const request = jest.fn(
        async (_: SourceServerRequest): Promise<SourceServerResponse> => {
            const answer = answers.shift() ?? 200;
            if (answer instanceof Error) throw answer;
            return { status: answer };
        }
    );
    const deps = {
        storage: localStorage,
        request,
        instanceId: () => instance,
    };
    const told = () =>
        request.mock.calls.map(([sent]) => [
            sent.operation,
            sent.cut?.positionSeconds,
        ]);

    beforeEach(() => {
        localStorage.removeItem(WAITING_CUTS_KEY);
        answers = [];
        instance = 'pc';
        request.mockClear();
    });

    it('tells it at once, and keeps nothing', async () => {
        await notePhoneCut(cut(2918), deps);
        expect(told()).toEqual([['cut-report', 2918]]);
        expect(localStorage.getItem(WAITING_CUTS_KEY)).toBeNull();
    });

    it('keeps it while the PC cannot be reached, then tells all, oldest first', async () => {
        answers = [new Error('SOURCE_SYNC.OFFLINE')];
        await notePhoneCut(cut(2918), deps);
        instance = null;
        await notePhoneCut(cut(3005), deps);
        expect(told()).toEqual([['cut-report', 2918]]);

        // The page opens again.
        instance = 'pc';
        request.mockClear();
        await sendWaitingCuts(deps);
        expect(told()).toEqual([
            ['cut-report', 2918],
            ['cut-report', 3005],
        ]);
        expect(localStorage.getItem(WAITING_CUTS_KEY)).toBeNull();
    });

    it.each([
        ['waits for an access made again', 401, 1],
        ['waits for the PC verified again', 409, 1],
        ['waits for a PC in trouble', 503, 1],
        ['drops it for an older server without the route', 404, 0],
    ])('%s (%i)', async (_, status, waiting) => {
        answers = [status];
        await notePhoneCut(cut(2918), deps);
        expect(request).toHaveBeenCalledTimes(1);
        expect(
            JSON.parse(localStorage.getItem(WAITING_CUTS_KEY) ?? '[]')
        ).toHaveLength(waiting);
    });

    it('is told by the player: the PC writes it down itself, a phone keeps it for its PC', async () => {
        const page = window as unknown as { electron?: unknown };
        const notePlaybackCut = jest.fn().mockResolvedValue(undefined);
        page.electron = { notePlaybackCut };
        notePlaybackCutFactory()(cut(2918));
        delete page.electron;
        expect(notePlaybackCut).toHaveBeenCalledWith(cut(2918));
        expect(localStorage.getItem(WAITING_CUTS_KEY)).toBeNull();

        // No PC joined yet: it waits.
        notePlaybackCutFactory()(cut(3005));
        for (let i = 0; i < 200 && !localStorage.getItem(WAITING_CUTS_KEY); i++)
            await new Promise((resolve) => setTimeout(resolve, 10));
        expect(
            JSON.parse(localStorage.getItem(WAITING_CUTS_KEY) ?? '[]')
        ).toEqual([cut(3005)]);
    });
});
