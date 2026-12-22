import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { SourceStatusService } from '@iptvnator/portal/shared/data-access';
import { PlaylistMeta, SourceStatus } from '@iptvnator/shared/interfaces';
import { SourceClock } from './source-clock';
import { SourceRowComponent } from './source-row.component';

const M3U: PlaylistMeta = {
    _id: 'm3u',
    title: 'get.php?username=joe&password=hunter2&type=m3u_plus',
    url: 'http://biggie.to:8080/get.php?username=joe&password=hunter2&type=m3u_plus',
    count: 1803,
    importDate: new Date(2026, 8, 18).toISOString(),
    autoRefresh: false,
};
const LOCAL: PlaylistMeta = {
    _id: 'local',
    title: 'playlist (13)',
    count: 3220,
    importDate: new Date(2026, 8, 30).toISOString(),
    autoRefresh: false,
};

describe('SourceRowComponent', () => {
    let fixture: ComponentFixture<SourceRowComponent>;
    let statuses: Map<string, SourceStatus>;
    let statusService: {
        statusOf: jest.Mock;
        tracks: jest.Mock;
        ensureChecked: jest.Mock;
        recheck: jest.Mock;
    };

    const render = (
        playlist: PlaylistMeta,
        inputs: Record<string, unknown> = {}
    ): HTMLElement => {
        fixture = TestBed.createComponent(SourceRowComponent);
        fixture.componentRef.setInput('playlist', playlist);
        for (const [name, value] of Object.entries(inputs)) {
            fixture.componentRef.setInput(name, value);
        }
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    };

    beforeEach(() => {
        statuses = new Map();
        statusService = {
            statusOf: jest.fn((p: PlaylistMeta) =>
                p.url || p.serverUrl ? (statuses.get(p._id) ?? null) : null
            ),
            tracks: jest.fn((p: PlaylistMeta) => !!(p.url || p.serverUrl)),
            ensureChecked: jest.fn(),
            recheck: jest.fn(),
        };
        TestBed.configureTestingModule({
            imports: [
                SourceRowComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                { provide: SourceStatusService, useValue: statusService },
            ],
        });
    });

    it('shows the host and a credential-free URL, never the password', () => {
        const element = render(M3U);
        expect(element.querySelector('.source-row__name')?.textContent).toBe(
            'biggie.to:8080'
        );
        expect(
            element.querySelector('.source-row__part--url')?.textContent
        ).toBe('http://biggie.to:8080/get.php?type=m3u_plus');
        expect(element.textContent).not.toMatch(/hunter2|password=/);
        // Its name opens on the host, and never says the password either.
        const name =
            element
                .querySelector('.source-row__body')
                ?.getAttribute('aria-label') ?? '';
        expect(name.startsWith('biggie.to:8080, ')).toBe(true);
        expect(name).not.toMatch(/hunter2|password=/);
    });

    it('names the row with what it writes, its name first (axe)', () => {
        // axe « label-content-name-mismatch » (WCAG 2.5.3): the words the row
        // shows — its text nodes put end to end, as axe reads them — must
        // run, in order, inside its name.
        const words = (value: string) =>
            value
                .normalize('NFKD')
                .replace(/\p{M}/gu, '')
                .toLowerCase()
                .split(/[^\p{L}\p{N}]+/u)
                .filter(Boolean);
        const read = (element: HTMLElement) => {
            const body = element.querySelector('.source-row__body');
            const walker = document.createTreeWalker(
                body as Node,
                NodeFilter.SHOW_TEXT
            );
            let written = '';
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                written += node.textContent;
            }
            const name = body?.getAttribute('aria-label') ?? '';
            const [shown, named] = [words(written), words(name)];
            const contained = named.some((_, start) =>
                shown.every((word, at) => named[start + at] === word)
            );
            return { name, contained };
        };
        statuses.set('m3u', { reachability: 'bad' });
        const parts = (element: HTMLElement) =>
            Array.from(element.querySelectorAll('.source-row__part')).map(
                (part) => part.textContent?.trim()
            );
        const failing = render(M3U);
        expect(read(failing)).toEqual({
            name: [
                'biggie.to:8080',
                'WORKSPACE.SOURCES.ROW.UNREACHABLE',
                ...parts(failing),
            ].join(', '),
            contained: true,
        });
        expect(
            read(
                render(
                    { ...M3U, updateDate: new Date(2026, 9, 2).getTime() },
                    { look: 'card' }
                )
            )
        ).toEqual({
            name: 'biggie.to:8080, WORKSPACE.SOURCES.ROW.UNREACHABLE, HOME.PLAYLISTS.CHANNELS_COUNT, http://biggie.to:8080/get.php?type=m3u_plus, WORKSPACE.SOURCES.ROW.UPDATED',
            contained: true,
        });
        const importing = render(LOCAL, {
            refreshing: true,
            busyMessage: 'Import',
            busyProgress: 45,
        });
        expect(read(importing)).toEqual({
            name: ['playlist (13)', ...parts(importing), 'Import', '45%'].join(
                ', '
            ),
            contained: true,
        });
    });

    it('draws no status dot for a local file', () => {
        const element = render(LOCAL);
        expect(element.querySelector('.source-tile__dot')).toBeNull();
        expect(element.querySelector('.source-row__part--url')).toBeNull();
    });

    it('tags a failing source and offers Retry, which rechecks it', () => {
        statuses.set('m3u', { reachability: 'bad' });
        const element = render(M3U, { canRefresh: true });
        expect(element.querySelector('.source-row__tag')?.textContent).toBe(
            'WORKSPACE.SOURCES.ROW.UNREACHABLE'
        );
        const retry =
            element.querySelector<HTMLButtonElement>('.source-row__retry');
        expect(retry).not.toBeNull();
        retry?.click();
        expect(statusService.recheck).toHaveBeenCalledWith(M3U);
        expect(
            element
                .querySelector('.source-tile__dot')
                ?.getAttribute('data-state')
        ).toBe('bad');
    });

    it("names the check's cause on the dot, and an M3U check's scope", () => {
        const dotLabel = (element: HTMLElement) =>
            element
                .querySelector('.source-tile__dot')
                ?.getAttribute('aria-label');
        statuses.set('m3u', { reachability: 'bad', reason: 'auth' });
        expect(dotLabel(render(M3U))).toBe(
            'SOURCE_HEALTH.REASON.auth · SOURCE_HEALTH.M3U_SCOPE'
        );

        // Without a kept cause the dot falls back to its colour's wording.
        statuses.set('xtream', { reachability: 'bad' });
        expect(
            dotLabel(
                render({
                    ...M3U,
                    _id: 'xtream',
                    url: undefined,
                    serverUrl: 'http://portal.test',
                    username: 'joe',
                    password: 'hunter2',
                })
            )
        ).toBe('SOURCE_HEALTH.REASON.network');
    });

    it("keeps counting a failure's duration while the list stays open", () => {
        const start = Date.UTC(2026, 9, 13, 12);
        const now = signal(start);
        TestBed.overrideProvider(SourceClock, { useValue: { now } });
        statuses.set('m3u', {
            reachability: 'bad',
            failingSince: start - 10 * 60_000,
        });
        const element = render(M3U);
        const tag = () =>
            element.querySelector('.source-row__tag')?.textContent?.trim();
        expect(tag()).toBe('WORKSPACE.SOURCES.ROW.UNREACHABLE');

        now.set(start + 2 * 60 * 60_000);
        fixture.detectChanges();
        expect(tag()).toBe('WORKSPACE.SOURCES.ROW.UNREACHABLE_FOR');
    });

    it('opens on click and on Enter, but not while busy', () => {
        const element = render(M3U);
        const opened = jest.fn();
        fixture.componentInstance.activated.subscribe(opened);

        element.querySelector<HTMLElement>('.source-row')?.click();
        element
            .querySelector('.source-row__body')
            ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        expect(opened).toHaveBeenCalledTimes(2);

        fixture.componentRef.setInput('deleting', true);
        fixture.detectChanges();
        element.querySelector<HTMLElement>('.source-row')?.click();
        expect(opened).toHaveBeenCalledTimes(2);
    });

    it('does not open the source from a click on the drag handle', () => {
        const element = render(M3U, { draggable: true });
        const opened = jest.fn();
        fixture.componentInstance.activated.subscribe(opened);
        element.querySelector<HTMLElement>('.source-row__handle')?.click();
        expect(opened).not.toHaveBeenCalled();
    });

    it('refreshes the focused row with R', () => {
        const element = render(M3U, { canRefresh: true });
        const refresh = jest.fn();
        fixture.componentInstance.refreshRequested.subscribe(refresh);
        const row = element.querySelector('.source-row');

        row?.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'r', bubbles: true })
        );
        row?.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'r',
                metaKey: true,
                bubbles: true,
            })
        );
        expect(refresh).toHaveBeenCalledTimes(1);
    });

    it('is a plain option in the switcher, with a pointer-only menu', () => {
        const element = render(M3U, { size: 'compact', current: true });
        expect(
            element.querySelector('.source-row__body')?.getAttribute('role')
        ).toBeNull();
        expect(element.querySelector('button')).toBeNull();
        expect(
            element
                .querySelector('.source-row__more--compact')
                ?.getAttribute('aria-hidden')
        ).toBe('true');
        expect(element.querySelector('.source-row__check')).not.toBeNull();
        expect(element.querySelector('.source-row__part--url')).toBeNull();
    });

    it('checks the source while shown and cancels when removed', () => {
        render(M3U);
        expect(statusService.ensureChecked).toHaveBeenCalledWith(
            M3U,
            expect.any(AbortSignal)
        );
        const signal = statusService.ensureChecked.mock.calls[0][1];
        fixture.destroy();
        expect((signal as AbortSignal).aborted).toBe(true);
    });

    it('does not check the source when told not to', () => {
        render(M3U, { checkHealth: false });
        expect(statusService.ensureChecked).not.toHaveBeenCalled();
    });

    describe('the old Aurora card on « Playlists M3U » (T18)', () => {
        const UPDATED: PlaylistMeta = {
            ...M3U,
            updateDate: new Date(2026, 9, 2).getTime(),
        };
        it('drops the tile, then reads « channels · address · updated »', () => {
            const element = render(UPDATED, { look: 'card' });
            expect(element.querySelector('.source-row--card')).not.toBeNull();
            expect(element.querySelector('app-source-tile')).toBeNull();
            const texts = Array.from(
                element.querySelectorAll('.source-row__part')
            ).map((part) => part.textContent?.trim());
            expect(texts).toEqual([
                'HOME.PLAYLISTS.CHANNELS_COUNT',
                'http://biggie.to:8080/get.php?type=m3u_plus',
                'WORKSPACE.SOURCES.ROW.UPDATED',
            ]);
            // The regular row keeps its type, its import date and its tile.
            const row = render(UPDATED);
            expect(row.querySelector('.source-row--card')).toBeNull();
            expect(row.querySelector('app-source-tile')).not.toBeNull();
            expect(row.querySelectorAll('.source-row__part').length).toBe(5);
        });

        it('dates a list never refreshed by its import, as the old card did', () => {
            const instant = jest.spyOn(
                TestBed.inject(TranslateService),
                'instant'
            );
            const updatedDate = () =>
                instant.mock.calls
                    .filter(([key]) => key === 'WORKSPACE.SOURCES.ROW.UPDATED')
                    .map(([, params]) => (params as { date: string }).date)
                    .pop();
            const parts = (element: HTMLElement) =>
                Array.from(element.querySelectorAll('.source-row__part')).map(
                    (part) => part.textContent?.trim()
                );
            // The date the card gives a list refreshed at its import time.
            render(
                { ...M3U, updateDate: new Date(M3U.importDate).getTime() },
                { look: 'card' }
            );
            const atImport = updatedDate();
            expect(atImport).toBeTruthy();
            instant.mockClear();

            // Just added, never refreshed (vu le 20 nov. 2026 à 02:39 dans l'exe).
            const element = render(M3U, { look: 'card' });
            expect(parts(element)).toEqual([
                'HOME.PLAYLISTS.CHANNELS_COUNT',
                'http://biggie.to:8080/get.php?type=m3u_plus',
                'WORKSPACE.SOURCES.ROW.UPDATED',
            ]);
            expect(updatedDate()).toBe(atImport);
            // The regular row still says only when it was added.
            expect(parts(render(M3U))).not.toContain(
                'WORKSPACE.SOURCES.ROW.UPDATED'
            );
        });

        it('offers « Chaînes » and the red delete beside edit and refresh', () => {
            const element = render(M3U, { look: 'card', canRefresh: true });
            const activated = jest.fn();
            const removed = jest.fn();
            fixture.componentInstance.activated.subscribe(activated);
            fixture.componentInstance.removeRequested.subscribe(removed);

            const channels = element.querySelector<HTMLButtonElement>(
                '.source-row__channels'
            );
            expect(channels?.textContent?.trim()).toBe(
                'WORKSPACE.SOURCES.ROW.CHANNELS'
            );
            channels?.click();
            // One open: the button's own click does not reach the card.
            expect(activated).toHaveBeenCalledTimes(1);

            const remove = element.querySelector<HTMLButtonElement>(
                '.source-row__remove'
            );
            expect(remove?.getAttribute('aria-label')).toBe(
                'HOME.PLAYLISTS.REMOVE'
            );
            remove?.click();
            expect(removed).toHaveBeenCalledTimes(1);
            expect(activated).toHaveBeenCalledTimes(1);
            for (const kept of ['edit', 'refresh', 'more']) {
                expect(
                    element.querySelector(`.source-row__${kept}`)
                ).not.toBeNull();
            }
        });

        it('cannot delete what something else holds, nor while busy', () => {
            let element = render(M3U, { look: 'card', removable: false });
            expect(
                element.querySelector<HTMLButtonElement>('.source-row__remove')
                    ?.disabled
            ).toBe(true);
            element = render(M3U, { look: 'card', refreshing: true });
            expect(
                element.querySelector<HTMLButtonElement>(
                    '.source-row__channels'
                )?.disabled
            ).toBe(true);
            expect(
                element.querySelector<HTMLButtonElement>('.source-row__remove')
                    ?.disabled
            ).toBe(true);
        });

        it('leaves the regular row and the switcher without the card buttons', () => {
            for (const inputs of [{}, { size: 'compact', look: 'card' }]) {
                const element = render(M3U, inputs);
                expect(element.querySelector('.source-row--card')).toBeNull();
                expect(
                    element.querySelector('.source-row__channels')
                ).toBeNull();
                expect(element.querySelector('.source-row__remove')).toBeNull();
            }
        });
    });
});
