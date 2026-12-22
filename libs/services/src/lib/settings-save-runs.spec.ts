import { Settings } from '@iptvnator/shared/interfaces';
import { SettingsSaveRuns } from './settings-save-runs';

const G = ['https://example.org/guide.xml'];

// 3R-EPG-RATE-PUIS-REUSSI-VIDE: the settings saves that overlap, followed
// without Angular (the store's EPG, the base's EPG and « not saved »).
describe('SettingsSaveRuns', () => {
    let runs: SettingsSaveRuns;

    beforeEach(() => {
        runs = new SettingsSaveRuns();
    });

    it('a lone failed save puts back the EPG it started from', () => {
        const run = runs.start({ epgUrl: ['old'], epgEnabled: true });

        expect(run.failed()).toEqual({
            flagged: true,
            putBack: { epgUrl: ['old'], epgEnabled: true },
        });
    });

    it('a failed save puts back nothing while a later save runs, which then writes it', () => {
        const c = runs.start({ epgUrl: [] });
        const a = runs.start({ epgUrl: G });

        expect(c.failed()).toEqual({ flagged: true, putBack: undefined });
        expect(a.written({ epgUrl: G })).toEqual({
            clearsFailure: true,
            epgUrlsChanged: true,
            putBack: { epgUrl: G },
        });
    });

    it('a failure a later save already wrote is not flagged', () => {
        const c = runs.start({ epgUrl: [] });
        const a = runs.start({ epgUrl: G });

        expect(a.written({ epgUrl: G })).toEqual({
            clearsFailure: true,
            epgUrlsChanged: true,
            putBack: undefined,
        });
        expect(c.failed()).toEqual({ flagged: false, putBack: { epgUrl: G } });
    });

    it('two failed saves put back the EPG the base holds, in either order', () => {
        const c = runs.start({ epgUrl: [] });
        const a = runs.start({ epgUrl: G });
        expect(c.failed()).toEqual({ flagged: true, putBack: undefined });
        expect(a.failed()).toEqual({ flagged: true, putBack: { epgUrl: [] } });

        const otherRuns = new SettingsSaveRuns();
        const otherC = otherRuns.start({ epgUrl: [] });
        const otherA = otherRuns.start({ epgUrl: G });
        expect(otherA.failed()).toEqual({ flagged: true, putBack: undefined });
        expect(otherC.failed()).toEqual({
            flagged: true,
            putBack: { epgUrl: [] },
        });
    });

    it("an earlier save that writes after a later one failed keeps the failure and puts back what it wrote; the next round's write clears it", () => {
        const a = runs.start({ epgUrl: [] });
        const c = runs.start({ epgUrl: [] });

        expect(c.failed()).toEqual({ flagged: true, putBack: undefined });
        expect(a.written({ epgUrl: [] })).toEqual({
            clearsFailure: false,
            epgUrlsChanged: false,
            putBack: { epgUrl: [] },
        });
        const fresh = runs.start({ epgUrl: [] }).written({ epgUrl: [] });
        expect(fresh.clearsFailure).toBe(true);
        expect(fresh).toEqual({
            clearsFailure: true,
            epgUrlsChanged: false,
            putBack: undefined,
        });
    });

    it('each new round starts from the EPG the store holds then', () => {
        const other = ['https://example.org/other.xml'];
        const first = runs.start({ epgUrl: [] });
        expect(first.written({ epgUrl: G }).putBack).toBeUndefined();

        const second = runs.start({ epgUrl: other });
        expect(second.failed()).toEqual({
            flagged: true,
            putBack: { epgUrl: other },
        });

        const third = runs.start({ epgUrl: other });
        expect(third.written({ epgUrl: G })).toEqual({
            clearsFailure: true,
            epgUrlsChanged: true,
            putBack: undefined,
        });
    });

    it('an older failure does not hide a newer one from the save that writes', () => {
        const one = runs.start({ epgUrl: [] });
        const two = runs.start({ epgUrl: G });
        const three = runs.start({ epgUrl: G });

        expect(three.failed()).toEqual({ flagged: true, putBack: undefined });
        expect(one.failed()).toEqual({ flagged: true, putBack: undefined });
        expect(two.written({ epgUrl: G })).toEqual({
            clearsFailure: false,
            epgUrlsChanged: true,
            putBack: { epgUrl: G },
        });
    });

    it('puts back only the EPG of the settings a save wrote, epgEnabled included', () => {
        const c = runs.start({ epgUrl: [], epgEnabled: true });
        const a = runs.start({ epgUrl: G, epgEnabled: true });
        const completeSettings: Pick<
            Settings,
            'epgUrl' | 'epgEnabled' | 'showCaptions'
        > = {
            epgUrl: G,
            epgEnabled: false,
            showCaptions: true,
        };

        expect(c.failed().putBack).toBeUndefined();
        expect(a.written(completeSettings).putBack).toStrictEqual({
            epgUrl: G,
            epgEnabled: false,
        });
    });

    it('a save that throws after its write ends only once', () => {
        const run = runs.start({ epgUrl: [] });

        expect(run.written({ epgUrl: G })).toEqual({
            clearsFailure: true,
            epgUrlsChanged: true,
            putBack: undefined,
        });
        expect(run.failed()).toEqual({ flagged: true, putBack: undefined });
        const next = runs.start({ epgUrl: G });
        expect(next.failed()).toEqual({
            flagged: true,
            putBack: { epgUrl: G },
        });
    });

    it('three overlapping saves: only the last to end puts back, to the last written EPG', () => {
        const one = runs.start({ epgUrl: [] });
        const two = runs.start({ epgUrl: G });
        const three = runs.start({ epgUrl: G });

        const oneFailed = one.failed();
        expect(oneFailed.putBack).toBeUndefined();
        expect(oneFailed).toEqual({ flagged: true, putBack: undefined });
        const twoWritten = two.written({ epgUrl: G });
        expect(twoWritten.putBack).toBeUndefined();
        expect(twoWritten).toEqual({
            clearsFailure: true,
            epgUrlsChanged: true,
            putBack: undefined,
        });
        expect(three.failed()).toEqual({
            flagged: true,
            putBack: { epgUrl: G },
        });
    });

    it('puts back the EPG written last, even by an older save, and flags the newer write it lost', () => {
        const one = runs.start({ epgUrl: [] });
        const two = runs.start({ epgUrl: G });
        const three = runs.start({ epgUrl: G });

        expect(two.written({ epgUrl: G }).putBack).toBeUndefined();
        // one wrote over two: the base lost two's change.
        expect(one.written({ epgUrl: [] })).toEqual({
            clearsFailure: false,
            epgUrlsChanged: true,
            putBack: undefined,
        });
        expect(three.failed()).toEqual({
            flagged: true,
            putBack: { epgUrl: [] },
        });
    });

    it('an older save that writes over a newer one puts back what it wrote, though none failed', () => {
        const one = runs.start({ epgUrl: [] });
        const two = runs.start({ epgUrl: [] });

        expect(two.written({ epgUrl: G })).toEqual({
            clearsFailure: true,
            epgUrlsChanged: true,
            putBack: undefined,
        });
        expect(one.written({ epgUrl: [] })).toEqual({
            clearsFailure: false,
            epgUrlsChanged: true,
            putBack: { epgUrl: [] },
        });
    });

    it('an older save that writes over a newer one keeps a newer failure flagged', () => {
        const one = runs.start({ epgUrl: [] });
        const two = runs.start({ epgUrl: G });
        const three = runs.start({ epgUrl: G });
        const four = runs.start({ epgUrl: G });

        expect(two.written({ epgUrl: G }).clearsFailure).toBe(true);
        expect(four.failed()).toEqual({ flagged: true, putBack: undefined });
        expect(one.written({ epgUrl: [] }).clearsFailure).toBe(false);
        expect(three.written({ epgUrl: G })).toEqual({
            clearsFailure: false,
            epgUrlsChanged: true,
            putBack: { epgUrl: G },
        });
    });
});
