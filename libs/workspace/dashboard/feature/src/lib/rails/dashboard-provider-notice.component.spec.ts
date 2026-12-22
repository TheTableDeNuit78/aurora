import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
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
    problem: DashboardProviderVerdict['problem']
): DashboardProviderVerdict {
    return { problem, at: 0, connection: '' };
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
                    useValue: { verdicts, checking, check, retry },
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
