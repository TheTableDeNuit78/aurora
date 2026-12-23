import { TestBed } from '@angular/core/testing';
import { SourceActivityService } from './source-activity.service';

describe('SourceActivityService coordination', () => {
    it('reports every other hold without exposing the protected source as idle', () => {
        const activity = TestBed.inject(SourceActivityService);
        const own = activity.begin(['source']);
        const edit = activity.begin(['source']);
        const other = activity.begin(['source', 'source']);
        const remaining: boolean[] = [];
        const unsubscribe = activity.onRelease(() => {
            remaining.push(activity.isBusy('source', 1));
        });
        edit();
        edit();
        expect(remaining).toEqual([true]);
        other();
        expect(remaining).toEqual([true, false]);
        expect(activity.isBusy('source')).toBe(true);
        unsubscribe();
        own();
        expect(activity.isBusy('source')).toBe(false);
        expect(remaining).toEqual([true, false]);
    });

    it('does not mark an unrelated source busy and unsubscribes before release', () => {
        const activity = TestBed.inject(SourceActivityService);
        const finish = activity.begin(['busy']);
        const released = jest.fn();
        const unsubscribe = activity.onRelease(released);
        expect(activity.isBusy('other')).toBe(false);
        expect(activity.isBusy('busy')).toBe(true);
        unsubscribe();
        finish();
        expect(released).not.toHaveBeenCalled();
    });

    it('marks a source as leaving until it is told otherwise, without touching its holds', () => {
        const activity = TestBed.inject(SourceActivityService);
        const before = activity.leavingIds();
        activity.setLeaving('gone', false);
        // Nothing changed: the same set, so no screen recomputes.
        expect(activity.leavingIds()).toBe(before);

        activity.setLeaving('gone', true);
        activity.setLeaving('gone', true);
        expect(activity.isLeaving('gone')).toBe(true);
        expect(activity.isLeaving('other')).toBe(false);
        expect([...activity.leavingIds()]).toEqual(['gone']);
        expect(activity.isBusy('gone')).toBe(false);

        activity.setLeaving('gone', false);
        expect(activity.isLeaving('gone')).toBe(false);
        expect(activity.leavingIds().size).toBe(0);
    });

    it('remembers for the session that a refresh emptied a finished catalog (idea 111)', () => {
        const activity = TestBed.inject(SourceActivityService);
        expect(activity.hadCatalog('source')).toBe(false);
        activity.markCatalogEmptied('source');
        expect(activity.hadCatalog('source')).toBe(true);
        expect(activity.hadCatalog('other')).toBe(false);
        expect(activity.isBusy('source')).toBe(false);
    });
});
