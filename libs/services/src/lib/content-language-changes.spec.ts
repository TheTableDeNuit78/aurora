import { effect, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    announceContentLanguageChange,
    contentLanguageRevision,
    listenToHeardFrenchChanges,
    observeContentLanguageChanges,
    onContentLanguageChange,
} from './content-language-changes';

describe('content language changes', () => {
    it('counts each change and tells the listeners', () => {
        const listener = jest.fn();
        const stop = observeContentLanguageChanges(listener);
        const before = contentLanguageRevision();

        announceContentLanguageChange();
        expect(contentLanguageRevision()).toBe(before + 1);
        expect(listener).toHaveBeenCalledTimes(1);

        stop();
        announceContentLanguageChange();
        expect(contentLanguageRevision()).toBe(before + 2);
        expect(listener).toHaveBeenCalledTimes(1);
    });

    // Hugo, 17 Nov 2026 at 20:30: « se met a jour direct » — an effect that
    // reads the revision runs again on each change, wherever it lives.
    it('re-runs an effect that reads it', () => {
        const runs: number[] = [];
        TestBed.runInInjectionContext(() =>
            effect(() => {
                runs.push(contentLanguageRevision());
            })
        );
        TestBed.tick();
        announceContentLanguageChange();
        TestBed.tick();

        expect(runs).toHaveLength(2);
        expect(runs[1]).toBe(runs[0] + 1);
    });

    it('refreshes only on a change, never at the start', () => {
        announceContentLanguageChange();
        const refresh = jest.fn();
        TestBed.runInInjectionContext(() => onContentLanguageChange(refresh));
        TestBed.tick();
        expect(refresh).not.toHaveBeenCalled();

        announceContentLanguageChange();
        TestBed.tick();
        expect(refresh).toHaveBeenCalledTimes(1);

        TestBed.tick();
        expect(refresh).toHaveBeenCalledTimes(1);
        announceContentLanguageChange();
        announceContentLanguageChange();
        TestBed.tick();
        expect(refresh).toHaveBeenCalledTimes(2);
    });

    it('does not track what the refresh reads', () => {
        const other = signal(0);
        const refresh = jest.fn(() => other());
        TestBed.runInInjectionContext(() => onContentLanguageChange(refresh));
        TestBed.tick();
        announceContentLanguageChange();
        TestBed.tick();
        other.set(1);
        TestBed.tick();

        expect(refresh).toHaveBeenCalledTimes(1);
    });

    // C142 a: a title the background listening heard in French shows at
    // once, as when the option is ticked — and one taken back hides.
    it('reloads when the desktop listening shows or hides a title heard in French', () => {
        let changed: (() => void) | undefined;
        const bridge = {
            onHeardFrenchChanged: jest.fn((callback: () => void) => {
                changed = callback;
                return () => undefined;
            }),
        };
        const listener = jest.fn();
        const stop = observeContentLanguageChanges(listener);
        const before = contentLanguageRevision();

        listenToHeardFrenchChanges(bridge);
        listenToHeardFrenchChanges(bridge); // once per bridge
        expect(bridge.onHeardFrenchChanged).toHaveBeenCalledTimes(1);
        changed?.();
        expect(contentLanguageRevision()).toBe(before + 1);
        expect(listener).toHaveBeenCalledTimes(1);

        listenToHeardFrenchChanges(undefined);
        listenToHeardFrenchChanges({});
        stop();
    });

    it('listens from its first load, when the desktop bridge is there', () => {
        const onHeardFrenchChanged = jest.fn(() => () => undefined);
        const host = window as { electron?: unknown };
        const saved = host.electron;
        host.electron = { onHeardFrenchChanged };
        try {
            jest.isolateModules(() => {
                // eslint-disable-next-line @typescript-eslint/no-require-imports
                require('./content-language-changes');
            });
        } finally {
            host.electron = saved;
        }
        expect(onHeardFrenchChanged).toHaveBeenCalledTimes(1);
    });
});
