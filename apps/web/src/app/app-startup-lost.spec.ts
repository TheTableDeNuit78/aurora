import { readFileSync } from 'fs';
import { resolve } from 'path';
import { Location } from '@angular/common';
import { Component } from '@angular/core';
import {
    ComponentFixture,
    DeferBlockBehavior,
    TestBed,
} from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import { TranslateModule } from '@ngx-translate/core';
import {
    selectPlaylistsLoadFailed,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { AppStartupStatusComponent } from './app-startup-status.component';
import { startupFailureTexts } from '../startup-failure';

@Component({ template: 'page' })
class PageComponent {}

const LOST_CHUNK = new TypeError(
    'Failed to fetch dynamically imported module: http://192.168.1.20:4333/chunk-V66WPMC7.js'
);

/**
 * 3R-DEMARRAGE-MORCEAU-PERDU-SANS-FIN-F5 (20 Dec 2026): the first page's code
 * refused, or never answered, left « Préparation de ta bibliothèque » turning
 * for ever — six e2e pages of one run, one of them for 100 s.
 */
describe('AppStartupStatusComponent, when the first page cannot open', () => {
    const matchMedia = globalThis.matchMedia;

    beforeEach(() => {
        localStorage.clear();
        TestBed.configureTestingModule({
            imports: [AppStartupStatusComponent, TranslateModule.forRoot()],
            deferBlockBehavior: DeferBlockBehavior.Manual,
            providers: [
                provideRouter([
                    { path: 'opens', component: PageComponent },
                    { path: 'redirects', redirectTo: 'opens' },
                    {
                        path: 'refused',
                        canActivate: [
                            () =>
                                TestBed.inject(Router).createUrlTree(['opens']),
                        ],
                        component: PageComponent,
                    },
                    {
                        path: 'lost',
                        loadComponent: () => Promise.reject(LOST_CHUNK),
                    },
                ]),
                provideMockStore({
                    selectors: [
                        { selector: selectPlaylistsLoadingFlag, value: true },
                        { selector: selectPlaylistsLoadFailed, value: false },
                    ],
                }),
            ],
        });
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
        globalThis.matchMedia = matchMedia;
    });

    const phone = (matches: boolean) => {
        globalThis.matchMedia = (() => ({
            matches,
        })) as unknown as typeof globalThis.matchMedia;
    };
    const create = () => {
        const fixture = TestBed.createComponent(AppStartupStatusComponent);
        fixture.detectChanges();
        return fixture;
    };
    const open = async (
        fixture: ComponentFixture<AppStartupStatusComponent>,
        path: string
    ) => {
        await TestBed.inject(Router)
            .navigateByUrl(path)
            .catch(() => undefined);
        fixture.detectChanges();
    };
    const find = (
        fixture: ComponentFixture<AppStartupStatusComponent>,
        selector: string
    ) => fixture.nativeElement.querySelector(selector) as HTMLElement | null;
    const buttons = (fixture: ComponentFixture<AppStartupStatusComponent>) =>
        Array.from(
            fixture.nativeElement.querySelectorAll('button')
        ) as HTMLButtonElement[];
    const words = (element: HTMLElement | null) =>
        element?.textContent?.trim().replace(/\s+/g, ' ');
    /** Clicks the only button; how many times the page was loaded again. */
    const reloads = (fixture: ComponentFixture<AppStartupStatusComponent>) => {
        const reload = jest.fn();
        jest.spyOn(document, 'defaultView', 'get').mockReturnValue({
            location: { reload },
        } as unknown as Window & typeof globalThis);
        expect(buttons(fixture).map((button) => words(button))).toEqual([
            'RETRY',
        ]);
        buttons(fixture)[0].click();
        return reload.mock.calls.length;
    };

    it('says so and starts again on « Réessayer », instead of turning for ever', async () => {
        const fixture = create();
        expect(find(fixture, '[role="status"]')).not.toBeNull();

        await open(fixture, '/lost');

        expect(find(fixture, '[role="status"]')).toBeNull();
        expect(find(fixture, '[role="alert"]')).not.toBeNull();
        expect(find(fixture, '.startup-steps')).toBeNull();
        expect(words(find(fixture, '.startup-failed h1'))).toBe('STARTUP.LOST');
        expect(words(find(fixture, '.startup-failed p'))).toBe(
            'STARTUP.LOST_NETWORK'
        );
        expect(reloads(fixture)).toBe(1);
    });

    // The router puts « / » back when the first page fails: « Réessayer »
    // opened the Accueil instead (aurora-demarrage-perdu.e2e.ts, 20 Dec 2026).
    it('keeps the address of the page asked for, so that a new start opens it', async () => {
        const fixture = create();
        await open(fixture, '/lost?from=here');
        expect(TestBed.inject(Location).path()).toBe('/lost?from=here');
    });

    it('never talks of a PC to check in the desktop app, whose files are its own', async () => {
        TestBed.overrideProvider(RuntimeCapabilitiesService, {
            useValue: { isElectron: true },
        });
        const fixture = create();
        await open(fixture, '/lost');
        expect(words(find(fixture, '.startup-failed p'))).toBe(
            'STARTUP.LOST_PC'
        );
    });

    // APK-MOBILE.md, 4.37; the wait too long, 4.53.
    it('nor in the phone app, which has them too', async () => {
        Object.assign(globalThis, { AuroraPhone: { tell: jest.fn() } });
        try {
            const fixture = create();
            await open(fixture, '/lost');
            expect(words(find(fixture, '.startup-failed p'))).toBe(
                'STARTUP.LOST_PC'
            );

            jest.useFakeTimers();
            phone(true);
            const waiting = create();
            jest.advanceTimersByTime(15_000);
            waiting.detectChanges();
            expect(words(find(waiting, '.startup-box p'))).toBe(
                'STARTUP.LATE STARTUP.LOST_PC'
            );
        } finally {
            Reflect.deleteProperty(globalThis, 'AuroraPhone');
        }
    });

    it('comes before the accounts that could not be read: reading them again would not open the page', async () => {
        TestBed.inject(MockStore).overrideSelector(
            selectPlaylistsLoadFailed,
            true
        );
        const fixture = create();
        expect(words(find(fixture, 'h1'))).toBe('STARTUP.FAILED');
        await open(fixture, '/lost');
        expect(words(find(fixture, 'h1'))).toBe('STARTUP.LOST');
        expect(reloads(fixture)).toBe(1);
    });

    it('leaves the app alone when a later page cannot open', async () => {
        const fixture = create();
        fixture.componentRef.setInput('routeReady', true);
        await open(fixture, '/opens');
        await open(fixture, '/lost');
        expect(fixture.componentInstance.complete()).toBe(true);
        expect(find(fixture, 'section')).toBeNull();
        expect(TestBed.inject(Location).path()).toBe('/opens');
    });

    it('keeps the accounts’ own way out when the first page did open: they are all that is missing', async () => {
        TestBed.inject(MockStore).overrideSelector(
            selectPlaylistsLoadingFlag,
            false
        );
        TestBed.inject(MockStore).overrideSelector(
            selectPlaylistsLoadFailed,
            true
        );
        const fixture = create();
        fixture.componentRef.setInput('routeReady', true);
        await open(fixture, '/lost');
        expect(words(find(fixture, 'h1'))).toBe('STARTUP.FAILED');
        expect(find(fixture, '[data-test-id="startup-reload"]')).toBeNull();
    });

    it('goes once a page opens after all', async () => {
        const fixture = create();
        await open(fixture, '/lost');
        await open(fixture, '/opens');
        fixture.componentRef.setInput('routeReady', true);
        fixture.detectChanges();
        expect(find(fixture, 'section')).toBeNull();
    });

    it.each(['/redirects', '/refused'])(
        'takes no redirection for a failure: %s',
        async (path) => {
            const fixture = create();
            await open(fixture, path);
            expect(TestBed.inject(Router).url).toBe('/opens');
            expect(find(fixture, '[role="alert"]')).toBeNull();
            expect(find(fixture, '.startup-steps')).not.toBeNull();
        }
    );

    // A file never answered raises no error: the wait itself must end (C594 A,
    // the same 15 s and the same words as index.html's).
    describe('a wait without an answer', () => {
        it('gives a phone the words and « Réessayer » after 15 s, the steps still there', () => {
            jest.useFakeTimers();
            phone(true);
            const fixture = create();
            jest.advanceTimersByTime(14_999);
            fixture.detectChanges();
            expect(buttons(fixture)).toEqual([]);
            expect(find(fixture, 'p')).toBeNull();

            jest.advanceTimersByTime(1);
            fixture.detectChanges();
            expect(words(find(fixture, '.startup-box p'))).toBe(
                'STARTUP.LATE STARTUP.LOST_NETWORK'
            );
            expect(find(fixture, '[role="status"]')).not.toBeNull();
            expect(find(fixture, '.startup-steps')).not.toBeNull();
            expect(reloads(fixture)).toBe(1);
        });

        it('never shows it where a mouse is: a big library may take longer', () => {
            jest.useFakeTimers();
            phone(false);
            const fixture = create();
            jest.advanceTimersByTime(600_000);
            fixture.detectChanges();
            expect(buttons(fixture)).toEqual([]);
            expect(jest.getTimerCount()).toBe(0);
        });

        it('leaves nothing behind once the app is open, or gone', () => {
            jest.useFakeTimers();
            phone(true);
            const fixture = create();
            fixture.componentRef.setInput('routeReady', true);
            jest.advanceTimersByTime(15_000);
            fixture.detectChanges();
            expect(find(fixture, 'section')).toBeNull();

            const left = create();
            expect(jest.getTimerCount()).toBe(1);
            left.destroy();
            expect(jest.getTimerCount()).toBe(0);
        });
    });

    it('says it with the words the other two starts already use', () => {
        // Anchor on the Nx workspace root, as startup-late.spec.ts does.
        const read = (path: string) =>
            readFileSync(resolve(process.cwd(), 'apps/web/src', path), 'utf-8');
        const { STARTUP } = JSON.parse(read('assets/i18n/fr.json'));
        const other = startupFailureTexts('fr');
        expect(STARTUP.LOST).toBe(other.title);
        expect(STARTUP.LOST_PC).toBe(other.hint);
        expect(read('index.html').replace(/\s+/g, ' ')).toContain(
            `<p> ${STARTUP.LATE} ${STARTUP.LOST_NETWORK} </p>`
        );
    });
});
