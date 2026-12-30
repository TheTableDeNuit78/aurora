import { FocusMonitor } from '@angular/cdk/a11y';
import {
    ElementRef,
    type Renderer2,
    RendererFactory2,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { WorkspaceHeaderContextService } from '@iptvnator/portal/shared/util';
import {
    EpgPreferencesService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import type { EpgProgram } from '@iptvnator/shared/interfaces';
import { EpgProgrammeDialogService } from '@iptvnator/ui/epg';
import { Subject } from 'rxjs';
import { XtreamEpgGuideSourceService } from './xtream-epg-guide-source.service';
import { XtreamLiveGuideService } from './xtream-live-guide.service';

/** A phone held upright until it is set down: `phoneUpright`'s media. */
function phoneThenPc(): { putDown(): void } {
    let turned = () => undefined as void;
    const media = {
        matches: true,
        addEventListener: (_: string, listener: () => void) =>
            (turned = listener),
        removeEventListener: () => undefined,
    };
    Object.assign(globalThis, { matchMedia: () => media });
    return {
        putDown: () => {
            media.matches = false;
            turned();
        },
    };
}

afterEach(() => {
    jest.useRealTimers();
    delete (globalThis as { matchMedia?: unknown }).matchMedia;
});

it('hides the header contribution and closes the guide when EPG is disabled', async () => {
    jest.useFakeTimers();
    const device = phoneThenPc();
    const onTv = { channelId: '7', program: {} as EpgProgram };
    const enabled = signal(false);
    const playing = signal(false);
    const source = {
        playlist: signal({ id: 'synthetic-portal' }),
        isLive: signal(true),
        opensOn: signal('7|101'),
        readAhead: jest.fn(async () => undefined),
        holdRows: jest.fn(),
        open: jest.fn(),
        close: jest.fn(),
    };
    TestBed.configureTestingModule({
        providers: [
            XtreamLiveGuideService,
            { provide: XtreamEpgGuideSourceService, useValue: source },
            {
                provide: EpgProgrammeDialogService,
                useValue: { ownedAfterClosed: () => undefined },
            },
            { provide: EpgPreferencesService, useValue: { enabled } },
            {
                provide: RuntimeCapabilitiesService,
                useValue: { supportsProviderEpg: true },
            },
            {
                provide: ElementRef,
                useValue: new ElementRef(document.createElement('div')),
            },
        ],
    });
    const drawn = jest.spyOn(
        TestBed.inject(RendererFactory2),
        'createRenderer'
    );
    const guide = TestBed.inject(XtreamLiveGuideService);
    const header = TestBed.inject(WorkspaceHeaderContextService);
    guide.bind(playing);
    TestBed.flushEffects();
    expect(header.action()).toBeNull();
    enabled.set(true);
    TestBed.flushEffects();
    expect(header.action()?.disabled?.()).toBe(true);
    expect(guide.keptFor()).toBeNull();
    // Idea 57: its channel does not play yet, then another one does: the
    // programme waits.
    const isItsChannel = signal(true);
    guide.openAt(onTv, isItsChannel);
    TestBed.flushEffects();
    expect([guide.isOpen(), guide.arrival()]).toEqual([false, null]);
    isItsChannel.set(false);
    playing.set(true);
    TestBed.flushEffects();
    expect([guide.isOpen(), guide.arrival()]).toEqual([false, null]);
    guide.handleKey(new KeyboardEvent('keydown', { key: 'g', repeat: true }));
    expect(guide.isOpen()).toBe(false);
    isItsChannel.set(true);
    TestBed.flushEffects();
    expect([guide.isOpen(), guide.arrival()]).toEqual([true, onTv]);
    // Once closed, it stays built for this account while something plays,
    // on Direct only: nothing of it works behind the mini player.
    expect(guide.keptFor()).toBe('synthetic-portal');
    source.isLive.set(false);
    expect(guide.keptFor()).toBeNull();
    source.isLive.set(true);
    // Opened by hand after, it opens on now again.
    header.action()?.run();
    TestBed.flushEffects();
    expect([guide.isOpen(), guide.arrival()]).toEqual([false, null]);
    jest.advanceTimersByTime(10_000);
    expect(source.readAhead).not.toHaveBeenCalled();
    source.open.mockClear();
    source.close.mockClear();
    header.action()?.run();
    expect(guide.isOpen()).toBe(true);
    expect(guide.arrival()).toBeNull();
    guide.handleKey(new KeyboardEvent('keydown', { key: 'g', repeat: true }));
    expect(guide.isOpen()).toBe(true);
    expect(source.open).toHaveBeenCalledTimes(1);
    const originalAction = header.action();
    source.playlist.set({ id: 'synthetic-portal' });
    TestBed.flushEffects();
    expect(header.action()).toBe(originalAction);
    expect(guide.isOpen()).toBe(true);
    // The lock of the cause: the strip folds at the click, waiting for nothing.
    guide.setCollapsed(true);
    expect(guide.collapsed()).toBe(true);
    guide.setCollapsed(false);
    expect(guide.collapsed()).toBe(false);
    // The lock of the cause: its style sheets are on the page before the
    // click. Never on a phone; on a PC once the channel had time to start.
    drawn.mockClear();
    jest.advanceTimersByTime(10_000);
    expect(drawn).not.toHaveBeenCalled();
    device.putDown();
    TestBed.flushEffects();
    jest.advanceTimersByTime(1_900);
    expect(drawn).not.toHaveBeenCalled();
    jest.advanceTimersByTime(200);
    const held = drawn.mock.results.map(({ value }) =>
        jest.spyOn(value as Renderer2, 'destroy')
    );
    expect(held.length).toBeGreaterThan(0);
    // Open, it reads for itself.
    expect(source.readAhead).not.toHaveBeenCalled();
    const letGo = () => held.map(({ mock }) => mock.calls.length);
    enabled.set(false);
    TestBed.flushEffects();
    expect(header.action()).toBeNull();
    expect(guide.isOpen()).toBe(false);
    expect(guide.keptFor()).toBeNull();
    expect(source.close).toHaveBeenCalledTimes(1);
    // One more channel holds them no second time; the closed guide keeps
    // them, and they go with the page.
    enabled.set(true);
    TestBed.flushEffects();
    jest.advanceTimersByTime(10_000);
    expect(drawn).toHaveBeenCalledTimes(held.length);
    expect(letGo()).toEqual(held.map(() => 0));
    // Closed, its rows are read ahead, once for each channel or category it
    // would open on, after that channel's first image too.
    expect(source.readAhead).toHaveBeenCalledTimes(1);
    // Once they are read, and at rest: it is built with them, off the page.
    expect(guide.built()).toBe(false);
    await jest.advanceTimersByTimeAsync(1_000);
    expect(guide.built()).toBe(true);
    expect(source.holdRows).toHaveBeenCalledTimes(1);
    source.opensOn.set('8|102');
    TestBed.flushEffects();
    await jest.advanceTimersByTimeAsync(1_900);
    expect(source.readAhead).toHaveBeenCalledTimes(1);
    expect(source.holdRows).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1_000);
    expect(source.readAhead).toHaveBeenCalledTimes(2);
    expect(source.holdRows).toHaveBeenCalledTimes(2);
    // Another channel opened before they are read: nothing at its start.
    let finish = () => undefined as void;
    source.readAhead.mockImplementationOnce(
        () => new Promise((done) => (finish = () => done(undefined)))
    );
    source.opensOn.set('8|103');
    TestBed.flushEffects();
    await jest.advanceTimersByTimeAsync(3_000);
    source.opensOn.set('8|104');
    TestBed.flushEffects();
    finish();
    await jest.advanceTimersByTimeAsync(1_000);
    expect(source.holdRows).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(3_000);
    expect(source.holdRows).toHaveBeenCalledTimes(3);
    // Opened then closed under a window of its own, it was thrown away: built
    // again, at rest too.
    guide.open();
    TestBed.flushEffects();
    guide.close();
    TestBed.flushEffects();
    expect(guide.built()).toBe(false);
    await jest.advanceTimersByTimeAsync(3_000);
    expect(guide.built()).toBe(true);
    // Direct behind the mini player: nobody opens a guide from there.
    source.isLive.set(false);
    source.opensOn.set('9|102');
    TestBed.flushEffects();
    expect(guide.built()).toBe(false);
    await jest.advanceTimersByTimeAsync(10_000);
    expect(source.readAhead).toHaveBeenCalledTimes(5);
    TestBed.resetTestingModule();
    expect(letGo()).toEqual(held.map(() => 1));
});

it.each([true, false])(
    'waits for the programme overlay before restoring focus only if it owns it (%s)',
    async (owned) => {
        const surface = document.createElement('main');
        surface.className = 'workspace-content';
        const trigger = document.createElement('button');
        const overlay = document.createElement('button');
        const dialogClosed = new Subject<void>();
        const playing = signal(true);
        surface.append(trigger);
        document.body.append(surface, overlay);
        TestBed.configureTestingModule({
            providers: [
                XtreamLiveGuideService,
                {
                    provide: XtreamEpgGuideSourceService,
                    useValue: {
                        playlist: signal({ id: 'synthetic-portal' }),
                        isLive: signal(true),
                        opensOn: signal(''),
                        open: jest.fn(),
                        close: jest.fn(),
                    },
                },
                {
                    provide: EpgPreferencesService,
                    useValue: { enabled: signal(true) },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsProviderEpg: true },
                },
                { provide: ElementRef, useValue: new ElementRef(surface) },
                {
                    provide: EpgProgrammeDialogService,
                    useValue: {
                        ownedAfterClosed: (element: Element) =>
                            owned && element === overlay
                                ? dialogClosed
                                : undefined,
                    },
                },
            ],
        });
        try {
            const guide = TestBed.inject(XtreamLiveGuideService);
            guide.bind(playing);
            trigger.focus();
            guide.open();
            overlay.focus();
            const origins: unknown[] = [];
            TestBed.inject(FocusMonitor)
                .monitor(trigger)
                .subscribe((origin) => origins.push(origin));
            playing.set(false);
            TestBed.flushEffects();
            expect(guide.isOpen()).toBe(false);
            expect(document.activeElement).toBe(overlay);
            overlay.remove();
            document.body.dispatchEvent(
                new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
            );
            dialogClosed.next();
            await Promise.resolve();
            expect(document.activeElement).toBe(
                owned ? trigger : document.body
            );
            expect(origins).toEqual(owned ? ['program'] : []);
        } finally {
            dialogClosed.complete();
            surface.remove();
            overlay.remove();
        }
    }
);
