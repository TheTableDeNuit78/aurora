import {
    ComponentFixture,
    DeferBlockBehavior,
    DeferBlockState,
    TestBed,
} from '@angular/core/testing';
import { Location } from '@angular/common';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import {
    TranslateLoader,
    TranslateModule,
    TranslateService,
    type TranslationObject,
} from '@ngx-translate/core';
import {
    PlaylistActions,
    selectPlaylistsLoadFailed,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { provideRouter, Router } from '@angular/router';
import { keepStartupBar } from '@iptvnator/workspace/shell/util';
import { Subject } from 'rxjs';
import { AppStartupStatusComponent } from './app-startup-status.component';

describe('AppStartupStatusComponent', () => {
    beforeEach(() => {
        localStorage.clear();
        TestBed.configureTestingModule({
            imports: [AppStartupStatusComponent, TranslateModule.forRoot()],
            deferBlockBehavior: DeferBlockBehavior.Manual,
            providers: [
                provideRouter([
                    { path: 'workspace/settings', children: [] },
                    { path: 'workspace/settings/:section', children: [] },
                ]),
                provideMockStore({
                    selectors: [
                        { selector: selectPlaylistsLoadingFlag, value: false },
                        { selector: selectPlaylistsLoadFailed, value: false },
                    ],
                }),
            ],
        });
    });

    it('keeps showing preparation while EPG reconciliation delays the route', () => {
        const store = TestBed.inject(MockStore);
        store.overrideSelector(selectPlaylistsLoadingFlag, true);
        const fixture = TestBed.createComponent(AppStartupStatusComponent);
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector('[role="status"]')
        ).not.toBeNull();
        fixture.componentRef.setInput('routeReady', true);
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('section')).toBeNull();
    });

    // 3R-C531-A-ECRANS-IPTVNATOR-F5 (Hugo #1002, #2347): no IPTVnator logo
    // (TRADEMARK.md), Aurora's name and logo instead, and each step of the
    // launch ticked only once it is really there.
    describe('Aurora look', () => {
        const steps = (fixture: ComponentFixture<AppStartupStatusComponent>) =>
            Array.from(
                fixture.nativeElement.querySelectorAll('.startup-steps li')
            ).map((li) => ({
                text: (li as HTMLElement).textContent?.trim(),
                done: (li as HTMLElement).classList.contains('startup-done'),
            }));

        it('shows Aurora, never the watermark of IPTVnator', () => {
            const fixture = TestBed.createComponent(AppStartupStatusComponent);
            fixture.detectChanges();
            const section: HTMLElement =
                fixture.nativeElement.querySelector('section');
            expect(section.querySelector('svg')).toBeNull();
            expect(section.querySelector('.startup-watermark')).toBeNull();
            const brand = section.querySelector('.startup-brand');
            expect(brand?.textContent?.trim()).toBe('Aurora');
            expect(brand?.querySelector('img')?.getAttribute('src')).toBe(
                './assets/icons/icon-64.png'
            );
            expect(brand?.querySelector('img')?.getAttribute('alt')).toBe('');
        });

        it('turns both steps while nothing is there yet', () => {
            const fixture = TestBed.createComponent(AppStartupStatusComponent);
            fixture.detectChanges();
            expect(steps(fixture)).toEqual([
                { text: 'STARTUP.STEP_SOURCES', done: false },
                { text: 'STARTUP.STEP_SETTINGS', done: false },
            ]);
        });

        it('ticks the accounts once read, the settings still turning', () => {
            TestBed.inject(MockStore).overrideSelector(
                selectPlaylistsLoadingFlag,
                true
            );
            const fixture = TestBed.createComponent(AppStartupStatusComponent);
            fixture.detectChanges();
            expect(steps(fixture).map((step) => step.done)).toEqual([
                true,
                false,
            ]);
        });

        it('ticks the settings and the guide once the route is ready', () => {
            const fixture = TestBed.createComponent(AppStartupStatusComponent);
            fixture.componentRef.setInput('routeReady', true);
            fixture.detectChanges();
            expect(steps(fixture).map((step) => step.done)).toEqual([
                false,
                true,
            ]);
        });

        it('shows no step when the accounts could not be read', () => {
            const fixture = createFailedFixture();
            expect(steps(fixture)).toEqual([]);
            expect(
                fixture.nativeElement.querySelector('.startup-brand')
            ).not.toBeNull();
        });
    });

    // 5-LANCEMENT-COMPTEURS-REMONTES-F2: drawn before the language file was
    // read, the box grew by 445 px under the eye once its words came.
    describe('before its words are there', () => {
        const start = () => {
            const words = new Subject<TranslationObject>();
            TestBed.overrideProvider(TranslateLoader, {
                useValue: { getTranslation: () => words },
            });
            TestBed.inject(TranslateService).use('fr');
            const fixture = TestBed.createComponent(AppStartupStatusComponent);
            fixture.detectChanges();
            const box = (): HTMLElement | null =>
                fixture.nativeElement.querySelector('.startup-box');
            return { fixture, words, box };
        };

        it('draws the Accueil alone, then the box with its words at once', () => {
            const { fixture, words, box } = start();
            expect(
                fixture.nativeElement.querySelector(
                    '[role="status"] .startup-outline'
                )
            ).not.toBeNull();
            expect(box()).toBeNull();
            words.next({
                STARTUP: {
                    PREPARING: 'Préparation',
                    STEP_SOURCES: 'Comptes',
                    STEP_SETTINGS: 'Réglages',
                },
            });
            words.complete();
            fixture.detectChanges();
            expect(box()?.querySelector('h1')?.textContent).toBe('Préparation');
            expect(
                Array.from(box()?.querySelectorAll('li') ?? []).map((li) =>
                    li.textContent?.trim()
                )
            ).toEqual(['Comptes', 'Réglages']);
        });

        it.each(['late', 'checkingDatabase'] as const)(
            'keeps the box once the wait is long, words or not (%s)',
            (why) => {
                const { fixture, box } = start();
                fixture.componentInstance[why].set(true);
                fixture.detectChanges();
                expect(box()?.querySelector('p')).not.toBeNull();
                expect(box()?.querySelectorAll('button')).toHaveLength(
                    why === 'late' ? 1 : 0
                );
            }
        );
    });

    // 3R-DEMARRAGE-ET-SECOURS-TROP-DE-VIDE-F5 (C588 B; Hugo, 19 Dec
    // 2026 at 20:20: « 57B », « il y a trop de vide »): the Accueil drawn in grey, with the
    // screens of his own bar.
    describe('the Accueil drawn in grey', () => {
        const EM = /\u2003+/;
        const draw = (failed = false) => {
            TestBed.inject(MockStore).overrideSelector(
                selectPlaylistsLoadFailed,
                failed
            );
            const fixture = TestBed.createComponent(AppStartupStatusComponent);
            fixture.detectChanges();
            const outline: HTMLElement =
                fixture.nativeElement.querySelector('.startup-outline');
            const names = outline.querySelector('.startup-tabs');
            return {
                outline,
                names: (names?.textContent ?? '')
                    .split(EM)
                    .filter((name) => name !== '')
                    .map((name) => name.replace('WORKSPACE.SHELL.BAR.', '')),
                open: names?.querySelector('b')?.textContent,
                home: outline.classList.contains('startup-home'),
            };
        };

        it('draws his bar in his order, « Accueil » open, the showcase under it', () => {
            keepStartupBar(['live', 'home', 'downloads', 'accounts'], false);
            const { names, open, home, outline } = draw();
            expect(names).toEqual([
                'LIVE',
                // The gap is outside the open one: its pill holds its name.
                'HOME',
                'DOWNLOADS',
                'ACCOUNTS',
            ]);
            expect(open).toBe('WORKSPACE.SHELL.BAR.HOME');
            expect(home).toBe(true);
            // A drawing: nothing of it is read out or focused.
            expect(outline.getAttribute('aria-hidden')).toBe('true');
            expect(outline.querySelector('a, button')).toBeNull();
        });

        it('draws the four usual screens at the first start', () => {
            const { names, home } = draw();
            expect(names).toEqual(['HOME', 'MOVIES', 'SERIES', 'LIVE']);
            expect(home).toBe(true);
        });

        it('lights no screen and draws no showcase when the app opens elsewhere', () => {
            keepStartupBar(['movies', 'series', 'accounts'], false);
            const { names, open, home } = draw();
            expect(names).toEqual(['MOVIES', 'SERIES', 'ACCOUNTS']);
            expect(open).toBe('');
            expect(home).toBe(false);
        });

        it.each([
            ['/workspace/global-favorites?sort=1', false],
            ['/workspace/xtreams/p1/vod/5/42', false],
            ['/workspace/dashboard?from=menu', true],
            ['/workspace', true],
        ])('follows the address the page was loaded on: %s', (path, home) => {
            TestBed.inject(Location).replaceState(path);
            expect(draw().home).toBe(home);
        });

        it('opens on « Accueil » by its address even when the app would not', () => {
            localStorage.setItem(
                'workspace-last-restorable-route-v1',
                '/workspace/downloads'
            );
            keepStartupBar(['home', 'downloads'], true);
            expect(draw().home).toBe(false);
            TestBed.inject(Location).replaceState('/workspace/dashboard');
            expect(draw().home).toBe(true);
        });

        it('keeps a name of two words whole', () => {
            const translate = TestBed.inject(TranslateService);
            translate.setTranslation('en', {
                WORKSPACE: {
                    SHELL: { BAR: { FAVORITES: 'Global favorites' } },
                },
            });
            translate.use('en');
            keepStartupBar(['favorites'], false);
            expect(draw().names).toEqual(['Global\u00a0favorites']);
        });

        // The same drawing, behind the box (C589 B).
        it('stays behind the box when the accounts cannot be read, no screen lit', () => {
            const { names, open, home } = draw(true);
            expect(names).toEqual(['HOME', 'MOVIES', 'SERIES', 'LIVE']);
            expect(open).toBe('');
            expect(home).toBe(true);
        });
    });

    // 4-24C-MESURE-RECONSTRUCTION-F4: a damaged base is mended before anything
    // opens it, and the steps turned with no word of why.
    describe('while a damaged base is being mended', () => {
        const page = window as unknown as { electron?: unknown };
        const electron = page.electron;

        beforeEach(() => jest.useFakeTimers());
        afterEach(() => {
            jest.useRealTimers();
            page.electron = electron;
        });

        const start = (databaseCheckRunning: () => Promise<boolean>) => {
            page.electron = { databaseCheckRunning };
            const fixture = TestBed.createComponent(AppStartupStatusComponent);
            fixture.detectChanges();
            const after = async (ms: number) => {
                await jest.advanceTimersByTimeAsync(ms);
                fixture.detectChanges();
                return fixture.nativeElement
                    .querySelector('[role="status"] .startup-why')
                    ?.textContent.trim();
            };
            return { fixture, after };
        };

        it('says it under the steps, once the wait is long', async () => {
            const running = jest.fn().mockResolvedValue(true);
            const { after } = start(running);
            expect(await after(7_999)).toBeUndefined();
            expect(running).not.toHaveBeenCalled();
            expect(await after(1)).toBe('STARTUP.CHECKING_DATABASE');
            expect(await after(60_000)).toBe('STARTUP.CHECKING_DATABASE');
            expect(running).toHaveBeenCalledTimes(1);
        });

        it.each([
            ['nothing is being checked', () => Promise.resolve(false)],
            ['no answer comes', () => Promise.reject(new Error('no handler'))],
        ])('says nothing when %s', async (_name, running) => {
            expect(await start(running).after(60_000)).toBeUndefined();
        });

        it('never asks once the app is there, nor after it is gone', async () => {
            const running = jest.fn().mockResolvedValue(true);
            TestBed.inject(MockStore).overrideSelector(
                selectPlaylistsLoadingFlag,
                true
            );
            const ready = start(running);
            ready.fixture.componentRef.setInput('routeReady', true);
            await ready.after(60_000);
            const closed = start(running);
            closed.fixture.destroy();
            await jest.advanceTimersByTimeAsync(60_000);
            expect(running).not.toHaveBeenCalled();
        });
    });

    it('does not expose an empty workspace before sources finish loading', () => {
        const fixture = TestBed.createComponent(AppStartupStatusComponent);
        fixture.componentRef.setInput('routeReady', true);
        fixture.detectChanges();
        expect(fixture.componentInstance.complete()).toBe(false);
        const store = TestBed.inject(MockStore);
        store.overrideSelector(selectPlaylistsLoadingFlag, true);
        store.refreshState();
        fixture.detectChanges();
        expect(fixture.componentInstance.complete()).toBe(true);
    });

    it.each([false, true])(
        'allows server settings to recover an unavailable source inventory (failed: %s)',
        async (failed) => {
            TestBed.inject(MockStore).overrideSelector(
                selectPlaylistsLoadFailed,
                failed
            );
            const fixture = TestBed.createComponent(AppStartupStatusComponent);
            fixture.componentRef.setInput('routeReady', true);
            fixture.detectChanges();
            expect(fixture.componentInstance.complete()).toBe(false);
            await TestBed.inject(Router).navigateByUrl(
                '/workspace/settings/server'
            );
            fixture.detectChanges();
            expect(fixture.componentInstance.complete()).toBe(true);
            expect(fixture.nativeElement.querySelector('section')).toBeNull();
        }
    );

    it.each([
        'general',
        'playback',
        'epg',
        'dashboard',
        'backup',
        'about',
        'server',
    ])(
        'allows the %s settings section through a failed startup',
        async (section) => {
            const fixture = createFailedFixture();
            fixture.componentRef.setInput('routeReady', true);
            await TestBed.inject(Router).navigateByUrl(
                '/workspace/settings/' + section
            );
            fixture.detectChanges();
            expect(fixture.componentInstance.complete()).toBe(true);
        }
    );

    it.each([DeferBlockState.Placeholder, DeferBlockState.Error])(
        'provides a settings escape when deferred recovery is %s',
        async (state) => {
            const fixture = createFailedFixture();
            fixture.componentRef.setInput('routeReady', true);
            const [recoveryBlock] = await fixture.getDeferBlocks();
            await recoveryBlock.render(state);
            fixture.nativeElement
                .querySelector('[data-test-id="startup-open-settings"]')
                .click();
            await fixture.whenStable();
            expect(TestBed.inject(Router).url).toBe('/workspace/settings');
        }
    );

    function createFailedFixture() {
        TestBed.inject(MockStore).overrideSelector(
            selectPlaylistsLoadFailed,
            true
        );
        const fixture = TestBed.createComponent(AppStartupStatusComponent);
        fixture.detectChanges();
        return fixture;
    }

    function expectRetryDispatch(
        fixture: ComponentFixture<AppStartupStatusComponent>,
        material: boolean
    ) {
        const buttons: HTMLButtonElement[] = Array.from(
            fixture.nativeElement.querySelectorAll('button')
        );
        expect(buttons).toHaveLength(2);
        expect(buttons[0].classList.contains('mat-mdc-unelevated-button')).toBe(
            material
        );
        const dispatch = jest.spyOn(TestBed.inject(MockStore), 'dispatch');
        buttons[0].click();
        expect(dispatch).toHaveBeenCalledWith(PlaylistActions.loadPlaylists());
    }

    it('offers a retry on failure without rendering raw storage errors', () => {
        const fixture = createFailedFixture();
        expect(
            fixture.nativeElement.querySelector('[role="alert"]')
        ).not.toBeNull();
        expect(fixture.nativeElement.querySelector('mat-spinner')).toBeNull();
        // Material's button loads with the failure branch, not the first
        // screen; the placeholder already retries while it downloads.
        expectRetryDispatch(fixture, false);
    });

    it('swaps in the Material button once its chunk has loaded', async () => {
        const fixture = createFailedFixture();
        const [retryBlock] = await fixture.getDeferBlocks();
        await retryBlock.render(DeferBlockState.Complete);
        expectRetryDispatch(fixture, true);
    });

    // C589 B: the mock-up's short names; the whole ones stay for assistive
    // technologies, which hold the short one (WCAG 2.5.3).
    it.each([DeferBlockState.Placeholder, DeferBlockState.Complete])(
        'names the settings button in short, its whole name kept (%s)',
        async (state) => {
            const fixture = createFailedFixture();
            const [recoveryBlock] = await fixture.getDeferBlocks();
            await recoveryBlock.render(state);
            const button: HTMLElement = fixture.nativeElement.querySelector(
                '[data-test-id="startup-open-settings"]'
            );
            expect(button.textContent?.trim()).toBe(
                'WORKSPACE.SHELL.RAIL_SETTINGS'
            );
            expect(button.getAttribute('aria-label')).toBe(
                'WORKSPACE.SHELL.OPEN_SETTINGS'
            );
        }
    );

    it('keeps the native retry button when the button chunk fails to load', async () => {
        const fixture = createFailedFixture();
        const [retryBlock] = await fixture.getDeferBlocks();
        await retryBlock.render(DeferBlockState.Error);
        expectRetryDispatch(fixture, false);
    });
});
