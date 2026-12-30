import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    DashboardDataService,
    DashboardProviderStatusService,
    type DashboardProviderVerdict,
} from '@iptvnator/workspace/dashboard/data-access';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import {
    DashboardProviderNoticeComponent,
    dashboardProviderCheckAllowed,
} from './dashboard-provider-notice.component';

function xtream(id: string, title: string): PlaylistMeta {
    return {
        _id: id,
        title,
        serverUrl: `http://${id}.example`,
        username: 'user',
        password: 'pass',
    } as PlaylistMeta;
}

const m3u = {
    _id: 'm3u',
    title: 'Liste',
    url: 'http://list.m3u',
} as PlaylistMeta;

function verdict(
    problem: DashboardProviderVerdict['problem'],
    expiresAtSeconds: number | null = null
): DashboardProviderVerdict {
    return { problem, expiresAtSeconds, at: 0, connection: '' };
}

describe('DashboardProviderNoticeComponent (4-2)', () => {
    let fixture: ComponentFixture<DashboardProviderNoticeComponent>;
    let playlists: ReturnType<typeof signal<PlaylistMeta[]>>;
    let ready: ReturnType<typeof signal<boolean>>;
    let verdicts: ReturnType<
        typeof signal<ReadonlyMap<string, DashboardProviderVerdict>>
    >;
    let checking: ReturnType<typeof signal<boolean>>;
    let check: jest.Mock;
    let retry: jest.Mock;
    let hiddenEnds: ReturnType<typeof signal<ReadonlySet<string>>>;
    const electron = window as unknown as { electron?: unknown };
    let electronBefore: unknown;

    const host = () => fixture.nativeElement as HTMLElement;
    const strips = () =>
        Array.from(
            host().querySelectorAll<HTMLElement>(
                '[data-test-id=dashboard-provider-notice]'
            )
        );

    function render(): void {
        TestBed.configureTestingModule({
            imports: [
                DashboardProviderNoticeComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: DashboardDataService,
                    useValue: { playlists, dashboardReady: ready },
                },
                {
                    provide: DashboardProviderStatusService,
                    useValue: {
                        verdicts,
                        checking,
                        check,
                        retry,
                        hiddenEnds,
                        hideEnd: (key: string) =>
                            hiddenEnds.update((keys) => new Set(keys).add(key)),
                    },
                },
            ],
        });
        fixture = TestBed.createComponent(DashboardProviderNoticeComponent);
        fixture.detectChanges();
    }

    beforeEach(() => {
        playlists = signal([xtream('a', 'Compte A'), m3u]);
        ready = signal(false);
        verdicts = signal(new Map());
        checking = signal(false);
        check = jest.fn().mockResolvedValue(undefined);
        retry = jest.fn().mockResolvedValue(undefined);
        hiddenEnds = signal(new Set());
        electronBefore = electron.electron;
        delete electron.electron;
    });

    afterEach(() => {
        electron.electron = electronBefore;
    });

    it('asks the providers only once the page is ready, and again when an account changes', () => {
        render();
        expect(check).not.toHaveBeenCalled();

        ready.set(true);
        fixture.detectChanges();
        expect(check).toHaveBeenCalledTimes(1);
        expect(check).toHaveBeenCalledWith(playlists());

        playlists.set([xtream('a', 'Compte A'), xtream('b', 'Compte B')]);
        fixture.detectChanges();
        expect(check).toHaveBeenCalledTimes(2);
    });

    it('says nothing, and draws no box, while every account serves', () => {
        verdicts.set(new Map([['a', verdict(null)]]));
        render();

        expect(strips()).toEqual([]);
        expect(host().children.length).toBe(0);
    });

    it("says the provider does not answer with Films' words and « Réessayer », without a name for a single account", () => {
        verdicts.set(new Map([['a', verdict('unavailable')]]));
        render();

        const [strip] = strips();
        expect(strips()).toHaveLength(1);
        expect(strip.dataset['status']).toBe('unavailable');
        expect(strip.getAttribute('role')).toBe('status');
        expect(strip.classList).not.toContain(
            'dashboard-provider-notice--error'
        );
        expect(strip.querySelector('strong')?.textContent?.trim()).toBe(
            'PORTALS.ERROR_VIEW.PORTAL_UNAVAILABLE.TITLE'
        );
        expect(strip.querySelector('span')?.textContent?.trim()).toBe(
            'PORTALS.STATUS_NOTICE.CACHED_DESCRIPTION'
        );
        const button = strip.querySelector<HTMLButtonElement>(
            '[data-test-id=dashboard-provider-notice-retry]'
        );
        expect(button?.textContent?.trim()).toBe('RETRY');

        button?.click();
        expect(retry).toHaveBeenCalledWith(playlists());
    });

    it('names the accounts when there are several, one strip per problem, the provider down first', () => {
        playlists.set([
            xtream('a', 'Compte A'),
            xtream('b', 'Compte B'),
            xtream('c', 'Compte C'),
            xtream('d', 'Compte D'),
        ]);
        verdicts.set(
            new Map([
                ['a', verdict('expired')],
                ['b', verdict('unavailable')],
                ['c', verdict(null)],
                ['d', verdict('unavailable')],
            ])
        );
        render();

        expect(strips().map((strip) => strip.dataset['status'])).toEqual([
            'unavailable',
            'expired',
        ]);
        const titles = strips().map((strip) =>
            strip
                .querySelector('strong')
                ?.textContent?.replace(/\s+/g, ' ')
                .trim()
        );
        expect(titles).toEqual([
            'PORTALS.ERROR_VIEW.PORTAL_UNAVAILABLE.TITLE · Compte B, Compte D',
            'PORTALS.ERROR_VIEW.ACCOUNT_EXPIRED.TITLE · Compte A',
        ]);
        expect(strips()[1].classList).toContain(
            'dashboard-provider-notice--error'
        );
    });

    it('says it is checking while « Réessayer » asks again, its button off', () => {
        verdicts.set(new Map([['a', verdict('inactive')]]));
        checking.set(true);
        render();

        const [strip] = strips();
        expect(strip.dataset['status']).toBe('checking');
        expect(strip.getAttribute('aria-busy')).toBe('true');
        expect(strip.querySelector('strong')?.textContent?.trim()).toBe(
            'PORTALS.STATUS_NOTICE.CHECKING'
        );
        const button = strip.querySelector<HTMLButtonElement>('button');
        expect(button?.disabled).toBe(true);
    });

    it('asks nothing in a run whose provider traffic of the background is off', () => {
        electron.electron = { xtreamDailyUpdateStartMs: -1 };
        ready.set(true);
        render();

        expect(check).not.toHaveBeenCalled();
    });

    describe('a subscription in its last week (C575 2 B)', () => {
        // The real French texts, as the Comptes page's spec reads them.
        const FR = JSON.parse(
            readFileSync(
                join(
                    __dirname,
                    '../../../../../../../apps/web/src/assets/i18n/fr.json'
                ),
                'utf8'
            )
        );
        const NOW = Date.UTC(2026, 11, 19, 10);
        /** Unix seconds, a December day at noon. */
        const december = (day: number) => Date.UTC(2026, 11, day, 12) / 1000;
        const read = (element: Element | null | undefined) =>
            (element?.textContent ?? '').replace(/\s+/gu, ' ').trim();
        const ends = () =>
            Array.from(
                host().querySelectorAll<HTMLElement>(
                    '[data-test-id=dashboard-account-end]'
                )
            );
        const said = () =>
            ends().map((strip) => [
                read(strip.querySelector('strong')),
                read(strip.querySelector('span')),
            ]);
        const renderFrench = () => {
            render();
            const translate = TestBed.inject(TranslateService);
            translate.setTranslation('fr', FR);
            translate.use('fr');
            fixture.detectChanges();
        };

        beforeEach(() => {
            jest.spyOn(Date, 'now').mockReturnValue(NOW);
        });
        afterEach(() => jest.restoreAllMocks());

        it('warns from 7 days before the end, with the date and the days left', () => {
            // 7 days and 2 hours: the 8th day before the end, one too early.
            verdicts.set(new Map([['a', verdict(null, december(26))]]));
            renderFrench();
            expect(ends()).toEqual([]);

            verdicts.set(new Map([['a', verdict(null, december(22))]]));
            fixture.detectChanges();
            expect(said()).toEqual([
                [
                    'Ton abonnement se termine le 22 décembre',
                    'Il te reste 4 jours. Pense à le renouveler auprès de ton fournisseur.',
                ],
            ]);
            expect(strips()).toEqual([]);
        });

        it('speaks of every account, the nearest end first, each by its name', () => {
            playlists.set([
                xtream('a', 'Compte A'),
                xtream('b', 'Compte B'),
                xtream('c', 'Compte C'),
                xtream('d', 'Compte D'),
            ]);
            verdicts.set(
                new Map([
                    ['a', verdict(null, december(25))],
                    ['b', verdict(null, december(20) - 3 * 3600)],
                    ['c', verdict('unavailable')],
                    ['d', verdict(null)],
                ])
            );
            renderFrench();

            expect(said()).toEqual([
                [
                    'Ton abonnement se termine le 20 décembre · Compte B',
                    'Il te reste 1 jour. Pense à le renouveler auprès de ton fournisseur.',
                ],
                [
                    'Ton abonnement se termine le 25 décembre · Compte A',
                    'Il te reste 7 jours. Pense à le renouveler auprès de ton fournisseur.',
                ],
            ]);
            expect(strips()).toHaveLength(1);
        });

        it('« Masquer » puts it away until the next day', () => {
            verdicts.set(new Map([['a', verdict(null, december(22))]]));
            renderFrench();

            ends()[0]
                .querySelector<HTMLButtonElement>(
                    '[data-test-id=dashboard-account-end-hide]'
                )
                ?.click();
            fixture.detectChanges();
            expect(ends()).toEqual([]);

            // The app left open until tomorrow: counted again, said again.
            jest.spyOn(Date, 'now').mockReturnValue(NOW + 86_400_000);
            window.dispatchEvent(new Event('focus'));
            fixture.detectChanges();
            expect(said()[0]?.[1]).toContain('Il te reste 3 jours.');
        });

        it('reads the account again when the window is back in front, and only then', () => {
            verdicts.set(new Map([['a', verdict(null, december(31))]]));
            renderFrench();
            window.dispatchEvent(new Event('focus'));
            expect(check).not.toHaveBeenCalled();

            verdicts.set(new Map([['a', verdict(null, december(22))]]));
            window.dispatchEvent(new Event('focus'));
            expect(check).toHaveBeenCalledTimes(1);
            expect(check).toHaveBeenCalledWith(playlists());

            // Renewed: the strip leaves.
            verdicts.set(
                new Map([['a', verdict(null, december(22) + 365 * 86_400)]])
            );
            fixture.detectChanges();
            expect(ends()).toEqual([]);
        });

        it('says for a week that the end is past while the provider still accepts the account', () => {
            verdicts.set(new Map([['a', verdict(null, december(19))]]));
            renderFrench();
            expect(ends()).toHaveLength(1);

            const later = (ms: number) => {
                jest.spyOn(Date, 'now').mockReturnValue(NOW + ms);
                window.dispatchEvent(new Event('focus'));
                fixture.detectChanges();
                return said();
            };
            const past = [
                [
                    'Ton abonnement devait se terminer le 19 décembre',
                    'Ton fournisseur l’accepte encore. Pense à le renouveler.',
                ],
            ];
            expect(later(3 * 3_600_000)).toEqual(past);
            // The provider is asked: over for it too, its strip says so.
            expect(check).toHaveBeenCalledTimes(1);
            expect(later(7 * 86_400_000)).toEqual(past);
            // A date left as it is by the provider does not come back daily.
            expect(later(8 * 86_400_000)).toEqual([]);
        });
    });

    it('reads that switch from the preload alone', () => {
        expect(dashboardProviderCheckAllowed(undefined)).toBe(true);
        expect(dashboardProviderCheckAllowed({})).toBe(true);
        expect(
            dashboardProviderCheckAllowed({ xtreamDailyUpdateStartMs: 0 })
        ).toBe(true);
        expect(
            dashboardProviderCheckAllowed({ xtreamDailyUpdateStartMs: 45_000 })
        ).toBe(true);
        expect(
            dashboardProviderCheckAllowed({ xtreamDailyUpdateStartMs: -1 })
        ).toBe(false);
    });
});
