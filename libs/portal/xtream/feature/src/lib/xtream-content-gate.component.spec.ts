import {
    Component,
    computed,
    input,
    signal,
    ChangeDetectionStrategy,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { provideRouter, RouterOutlet } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { DataService } from '@iptvnator/services';
import {
    XtreamContentInitBlockReason,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { XtreamCachedOfflineNoticeComponent } from './xtream-cached-offline-notice.component';
import { XtreamContentGateComponent } from './xtream-content-gate.component';

@Component({
    selector: 'app-playlist-error-view',
    standalone: true,
    changeDetection: ChangeDetectionStrategy.Eager,
    template: `
        <div class="mock-error">
            <span class="mock-error__title">{{ title() }}</span>
            <span class="mock-error__description">{{ description() }}</span>
        </div>
    `,
})
class MockPlaylistErrorViewComponent {
    readonly title = input<string>('');
    readonly description = input<string | undefined>(undefined);
}

describe('XtreamContentGateComponent', () => {
    let fixture: ComponentFixture<XtreamContentGateComponent>;
    const contentInitBlockReason = signal<XtreamContentInitBlockReason | null>(
        null
    );
    const isContentInitialized = signal(false);
    const activeImportSessionId = signal<string | null>(null);
    const isPendingRestoreBlocked = signal(false);
    const contentLoadStateByType = signal<
        Record<
            'live' | 'vod' | 'series',
            'idle' | 'loading' | 'ready' | 'error'
        >
    >({ live: 'idle', vod: 'idle', series: 'idle' });
    const portalStatus = signal<
        'active' | 'inactive' | 'expired' | 'unavailable'
    >('active');
    const selectedContentType = signal<'live' | 'vod' | 'series'>('vod');
    const retryContentInitialization = jest.fn().mockResolvedValue(undefined);

    beforeEach(async () => {
        contentInitBlockReason.set(null);
        isContentInitialized.set(false);
        activeImportSessionId.set(null);
        isPendingRestoreBlocked.set(false);
        contentLoadStateByType.set({
            live: 'idle',
            vod: 'idle',
            series: 'idle',
        });
        selectedContentType.set('vod');
        portalStatus.set('active');
        retryContentInitialization.mockClear();

        await TestBed.configureTestingModule({
            imports: [XtreamContentGateComponent],
            providers: [
                provideRouter([]),
                { provide: DataService, useValue: {} },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: of(null),
                        onTranslationChange: of(null),
                        onDefaultLangChange: of(null),
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
                {
                    provide: XtreamStore,
                    useValue: {
                        contentInitBlockReason,
                        isContentBlocked: computed(
                            () =>
                                !!contentInitBlockReason() ||
                                isPendingRestoreBlocked()
                        ),
                        isContentInitialized,
                        activeImportSessionId,
                        isPendingRestoreBlocked,
                        contentLoadStateByType,
                        selectedContentType,
                        portalStatus,
                        retryContentInitialization,
                    },
                },
            ],
        })
            .overrideComponent(XtreamContentGateComponent, {
                set: {
                    imports: [
                        MatButtonModule,
                        MatIconModule,
                        MockPlaylistErrorViewComponent,
                        RouterOutlet,
                        TranslatePipe,
                        XtreamCachedOfflineNoticeComponent,
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(XtreamContentGateComponent);
    });

    it.each([
        ['cancelled', 'PORTALS.ERROR_VIEW.IMPORT_CANCELLED.TITLE'],
        ['expired', 'PORTALS.ERROR_VIEW.ACCOUNT_EXPIRED.TITLE'],
        ['inactive', 'PORTALS.ERROR_VIEW.ACCOUNT_INACTIVE.TITLE'],
        ['unavailable', 'PORTALS.ERROR_VIEW.PORTAL_UNAVAILABLE.TITLE'],
        [
            'response-too-large',
            'PORTALS.ERROR_VIEW.PROVIDER_RESPONSE_TOO_LARGE.TITLE',
        ],
        ['error', 'PORTALS.ERROR_VIEW.UNKNOWN_ERROR.TITLE'],
    ] as const)(
        'renders the blocked error state for %s imports',
        (reason, expectedTitleKey) => {
            contentInitBlockReason.set(reason);
            fixture.detectChanges();

            const title = fixture.nativeElement.querySelector(
                '.mock-error__title'
            ) as HTMLElement | null;
            expect(title?.textContent?.trim()).toBe(expectedTitleKey);
        }
    );

    it('keeps the child outlet available when there is no block reason', () => {
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('.mock-error')).toBeNull();
        expect(
            fixture.nativeElement.querySelector('router-outlet')
        ).not.toBeNull();
    });

    it('marks the catalog ready once initialization and its import session finish', () => {
        const readiness = () =>
            fixture.nativeElement
                .querySelector('.xtream-route-content')
                ?.getAttribute('data-xtream-catalog-ready');

        fixture.detectChanges();
        expect(readiness()).toBe('false');

        activeImportSessionId.set('test-session');
        isContentInitialized.set(true);
        fixture.detectChanges();
        expect(readiness()).toBe('false');

        activeImportSessionId.set(null);
        fixture.detectChanges();
        expect(readiness()).toBe('true');
    });

    it('keeps the child outlet unavailable while parked state is pending', () => {
        isPendingRestoreBlocked.set(true);
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('router-outlet')).toBeNull();
        expect(
            fixture.nativeElement.querySelector('.mock-error')
        ).not.toBeNull();
        expect(fixture.nativeElement.querySelector('button')).not.toBeNull();
    });

    // S2-preparer-erreur-retour (fenêtre 1, 29 Nov 2026 at 07:39): after
    // « Préparer », leaving the account and coming back showed « Une erreur
    // s'est produite — Erreur inconnue » for 1 to 5 s. The route parks the
    // restore (`reconcilePendingRestoreBlock` → 'error') and marks the section
    // loading, then asks the provider twice before the import starts: a
    // parked restore waiting for its import is not an error.
    it('shows no error while a parked restore waits for the section it is loading', () => {
        contentInitBlockReason.set('error');
        isPendingRestoreBlocked.set(true);
        contentLoadStateByType.set({
            live: 'idle',
            vod: 'loading',
            series: 'idle',
        });
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('.mock-error')).toBeNull();
        expect(fixture.nativeElement.querySelector('router-outlet')).toBeNull();
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="xtream-content-gate-waiting"]'
            )
        ).not.toBeNull();
    });

    it('keeps the error of a parked restore once its section load failed', () => {
        contentInitBlockReason.set('error');
        isPendingRestoreBlocked.set(true);
        contentLoadStateByType.set({
            live: 'idle',
            vod: 'error',
            series: 'idle',
        });
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('.mock-error')
        ).not.toBeNull();
        expect(fixture.nativeElement.querySelector('button')).not.toBeNull();
    });

    it.each([
        'cancelled',
        'expired',
        'inactive',
        'unavailable',
        'response-too-large',
    ] as const)(
        'keeps the %s error even while a parked restore is loading',
        (reason) => {
            contentInitBlockReason.set(reason);
            isPendingRestoreBlocked.set(true);
            contentLoadStateByType.set({
                live: 'idle',
                vod: 'loading',
                series: 'idle',
            });
            fixture.detectChanges();

            expect(
                fixture.nativeElement.querySelector('.mock-error')
            ).not.toBeNull();
        }
    );

    it('shows an inline warning when cached content remains available offline', () => {
        isContentInitialized.set(true);
        portalStatus.set('unavailable');
        fixture.detectChanges();

        const warning = fixture.nativeElement.querySelector(
            '[data-testid="xtream-offline-warning"]'
        ) as HTMLElement | null;

        expect(warning?.textContent).toContain(
            'PORTALS.ERROR_VIEW.PORTAL_UNAVAILABLE.TITLE'
        );
        expect(
            fixture.nativeElement.querySelector('router-outlet')
        ).not.toBeNull();
    });

    // 3R-HORS-LIGNE-PENDANT-LE-CHARGEMENT-F1 (fenêtre 1, 14 Dec 2026): the
    // network dropped after the films loaded; the series request failed and
    // its generic 'error' hid Films. Only the section that did not load shows
    // the error now.
    describe('a load that failed after some sections loaded', () => {
        const outlet = () =>
            fixture.nativeElement.querySelector('router-outlet');
        const error = () => fixture.nativeElement.querySelector('.mock-error');

        beforeEach(() => {
            contentInitBlockReason.set('error');
            contentLoadStateByType.set({
                live: 'ready',
                vod: 'ready',
                series: 'error',
            });
        });

        it('keeps a section already loaded on screen', () => {
            selectedContentType.set('vod');
            fixture.detectChanges();

            expect(error()).toBeNull();
            expect(outlet()).not.toBeNull();
        });

        it('shows the error and « Réessayer » on the section that failed', () => {
            selectedContentType.set('series');
            fixture.detectChanges();

            expect(error()).not.toBeNull();
            expect(outlet()).toBeNull();
            expect(
                fixture.nativeElement.querySelector('button')
            ).not.toBeNull();
        });

        it.each([
            'cancelled',
            'expired',
            'inactive',
            'unavailable',
            'response-too-large',
        ] as const)(
            'still blocks a loaded section for the %s verdict',
            (reason) => {
                contentInitBlockReason.set(reason);
                selectedContentType.set('vod');
                fixture.detectChanges();

                expect(error()).not.toBeNull();
                expect(outlet()).toBeNull();
            }
        );

        it('still blocks a loaded section while a restore is parked', () => {
            isPendingRestoreBlocked.set(true);
            selectedContentType.set('vod');
            fixture.detectChanges();

            expect(error()).not.toBeNull();
            expect(outlet()).toBeNull();
        });
    });

    // 3R-HORS-LIGNE-RETOUR-AUTRE-PAGE-F1: the network back is heard by the
    // store, from every page (with-content.feature.retry-kept.spec.ts); the
    // gate asking too would send the status request twice.
    it('leaves the network back to the store', () => {
        contentInitBlockReason.set('error');
        contentLoadStateByType.set({
            live: 'ready',
            vod: 'ready',
            series: 'error',
        });
        selectedContentType.set('series');
        fixture.detectChanges();

        window.dispatchEvent(new Event('online'));

        expect(retryContentInitialization).not.toHaveBeenCalled();
    });

    it('retries content initialization from the blocked state', () => {
        contentInitBlockReason.set('cancelled');
        fixture.detectChanges();

        const retryButton = fixture.nativeElement.querySelector(
            'button'
        ) as HTMLButtonElement | null;
        retryButton?.click();

        expect(retryContentInitialization).toHaveBeenCalledTimes(1);
    });
});
