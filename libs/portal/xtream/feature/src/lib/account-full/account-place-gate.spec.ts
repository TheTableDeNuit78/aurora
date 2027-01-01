import { TestBed } from '@angular/core/testing';
import {
    AccountFullCheckService,
    type StartWanted,
} from './account-full-check.service';
import { AccountPlaceGate } from './account-place-gate';

const PLAYLIST = {
    id: 'mine',
    serverUrl: 'http://x.example',
    username: 'u',
    password: 'p',
};
const EPISODE = 'http://x.example/series/u/p/1001.mp4';
const NEXT = 'http://x.example/series/u/p/1002.mp4';

/** The sheet's answer, given when the test says so. */
function sheet(beforeStart: jest.Mock): (go: boolean) => void {
    let answer!: (go: boolean) => void;
    beforeStart.mockReturnValueOnce(
        new Promise<boolean>((resolve) => (answer = resolve))
    );
    return (go) => answer(go);
}

describe('AccountPlaceGate (compte plein, an episode)', () => {
    let beforeStart: jest.Mock;
    let token: string;
    let gate: AccountPlaceGate;

    beforeEach(() => {
        beforeStart = jest.fn().mockReturnValue(true);
        token = 'series-7#1.1';
        TestBed.configureTestingModule({
            providers: [
                { provide: AccountFullCheckService, useValue: { beforeStart } },
            ],
        });
        gate = TestBed.runInInjectionContext(
            () => new AccountPlaceGate(() => token)
        );
    });

    afterEach(() => TestBed.resetTestingModule());

    it('lets the start go on in the same tick when nothing is asked', () => {
        const again = jest.fn();
        expect(gate.ask(PLAYLIST, EPISODE, again)).toBeNull();
        expect(beforeStart).toHaveBeenCalledWith(PLAYLIST, EPISODE, {
            still: expect.any(Function),
        });
        expect(again).not.toHaveBeenCalled();
    });

    // 3R-ROND-ATTENTE-MOT-QUITTE: the wait for the provider is told the start
    // is dropped exactly when its answer would be — a newer start, or the
    // page showing another visit.
    it('tells the wait its start is dropped when a newer start comes or the page moves on', () => {
        sheet(beforeStart);
        void gate.ask(PLAYLIST, EPISODE, jest.fn());
        const first = beforeStart.mock.calls[0][2] as { still: () => boolean };
        expect(first.still()).toBe(true);
        expect(gate.ask(PLAYLIST, NEXT, jest.fn())).toBeNull();
        expect(first.still()).toBe(false);

        sheet(beforeStart);
        void gate.ask(PLAYLIST, EPISODE, jest.fn());
        const second = beforeStart.mock.calls[2][2] as { still: () => boolean };
        expect(second.still()).toBe(true);
        token = 'series-8#1.2';
        expect(second.still()).toBe(false);
    });

    it('passes on what its caller knows of the start, which may drop it too', async () => {
        const answer = sheet(beforeStart);
        const again = jest.fn();
        let wanted = true;
        const asking = gate.ask(PLAYLIST, EPISODE, again, {
            still: () => wanted,
            unasked: true,
        });
        const told = beforeStart.mock.calls[0][2] as StartWanted;
        expect(told.unasked).toBe(true);
        expect(told.still()).toBe(true);
        wanted = false;
        expect(told.still()).toBe(false);
        answer(true);
        await expect(asking).resolves.toBeUndefined();
        expect(again).not.toHaveBeenCalled();
    });

    it('runs the start again on « Lancer quand même », and lets that call through', async () => {
        const answer = sheet(beforeStart);
        const calls: Array<ReturnType<AccountPlaceGate['ask']>> = [];
        const again: jest.Mock<string, []> = jest.fn(() => {
            calls.push(gate.ask(PLAYLIST, EPISODE, again));
            return 'started';
        });
        const asking = gate.ask(PLAYLIST, EPISODE, again);
        expect(asking).toBeInstanceOf(Promise);
        answer(true);
        await expect(asking).resolves.toBe('started');
        expect(again).toHaveBeenCalledTimes(1);
        expect(calls).toEqual([null]);
        expect(beforeStart).toHaveBeenCalledTimes(1);
        // Through once only: the next start of that stream is asked again.
        sheet(beforeStart);
        expect(gate.ask(PLAYLIST, EPISODE, again)).toBeInstanceOf(Promise);
    });

    it('starts nothing on Annuler', async () => {
        const answer = sheet(beforeStart);
        const again = jest.fn();
        const asking = gate.ask(PLAYLIST, EPISODE, again);
        answer(false);
        await expect(asking).resolves.toBeUndefined();
        expect(again).not.toHaveBeenCalled();
    });

    it('drops a late answer when a newer start came, or the page moved on', async () => {
        const late = sheet(beforeStart);
        const again = jest.fn();
        const older = gate.ask(PLAYLIST, EPISODE, again);
        expect(gate.ask(PLAYLIST, NEXT, jest.fn())).toBeNull();
        late(true);
        await expect(older).resolves.toBeUndefined();
        expect(again).not.toHaveBeenCalled();

        const moved = sheet(beforeStart);
        const left = gate.ask(PLAYLIST, EPISODE, again);
        token = 'series-8#1.2';
        moved(true);
        await expect(left).resolves.toBeUndefined();
        expect(again).not.toHaveBeenCalled();
    });

    it('closes the way through when the start goes elsewhere', async () => {
        const answer = sheet(beforeStart);
        // The start queued its choice instead (a forced launch settling).
        const asking = gate.ask(PLAYLIST, EPISODE, () => 'queued');
        answer(true);
        await asking;
        sheet(beforeStart);
        expect(gate.ask(PLAYLIST, EPISODE, jest.fn())).toBeInstanceOf(Promise);
    });
});
