import { signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { SourceSyncService } from '@iptvnator/services/source-sync';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { MiniPlayerObstacles } from '@iptvnator/ui/components/mini-player-keep-clear';
import { TOUCH_PHONE_MEDIA } from '@iptvnator/workspace/shell/util';
import { provideMockStore } from '@ngrx/store/testing';
import { TranslateModule } from '@ngx-translate/core';
import { SettingsNavigationFacade } from './settings-navigation.facade';
import { SettingsOverviewCard } from './settings-overview';
import { SettingsOverviewCardsComponent } from './settings-overview-cards.component';

describe('SettingsOverviewCardsComponent', () => {
    const navigation: Pick<SettingsNavigationFacade, 'openSection'> = {
        openSection: jest.fn(),
    };

    // M1: on a phone, « Comptes » left the top bar; the summary leads to it.
    it('leads to Comptes after the cards', async () => {
        await TestBed.configureTestingModule({
            imports: [
                SettingsOverviewCardsComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                provideRouter([]),
                { provide: SettingsNavigationFacade, useValue: navigation },
            ],
        }).compileComponents();
        const fixture = TestBed.createComponent(SettingsOverviewCardsComponent);
        fixture.componentRef.setInput('cards', []);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;

        expect(
            host
                .querySelector('[data-test-id="settings-overview-accounts"]')
                ?.getAttribute('href')
        ).toBe('/workspace/sources');
        const accounts = host.querySelector<HTMLAnchorElement>(
            '[data-test-id="settings-overview-accounts"]'
        );
        expect(accounts?.textContent?.trim()).toBe(
            'WORKSPACE.SHELL.BAR.ACCOUNTS'
        );
        expect(
            host.querySelector('.settings-overview__grid')?.nextElementSibling
        ).toBe(accounts);
    });

    /*
     * T-REGLAGES: on a phone held upright, the summary is the phone's mock-up
     * (notes/maquettes-appareils/maquettes/reglages.html:72-107): lines in
     * boxes under their group's title, « Comptes » last in « Bibliothèque »
     * (Hugo, 7 Dec 2026 at 19:53: « fait les autres ecrans de telephone » ;
     * 21:10: « termine aussi toute la maquette du téléphone »). The PC, even
     * in a narrow window, keeps its grid.
     */
    describe('on a phone held upright', () => {
        const kept = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
        const listeners = new Set<() => void>();
        let phone = true;
        let fixture: ComponentFixture<SettingsOverviewCardsComponent>;
        let host: HTMLElement;

        // The phone's sync and accounts (reglages.html:95, :104): through
        // the PC's server by default, reached, one account.
        const account = (id: string): PlaylistMeta => ({
            _id: id,
            title: id,
            count: 1,
            importDate: '2026-12-08T00:00:00.000Z',
            autoRefresh: false,
            epgUrls: [],
        });
        let accounts: PlaylistMeta[] = [];
        let state: WritableSignal<ReturnType<SourceSyncService['state']>>;
        let sync: Pick<SourceSyncService, 'state' | 'connection'>;
        const THROUGH_PC = {
            apiUrl: 'http://192.168.1.20:4334',
            instanceId: 'pc',
        };

        const CARDS: readonly SettingsOverviewCard[] = [
            {
                id: 'general',
                label: 'SETTINGS.NAV_GENERAL',
                icon: 'desktop_windows',
                size: 7,
                changed: 0,
                group: 'app',
            },
            {
                id: 'tmdb',
                label: 'SETTINGS.NAV_TMDB',
                icon: 'loyalty',
                size: 3,
                changed: 2,
                group: 'library',
            },
            {
                id: 'backup',
                label: 'SETTINGS.NAV_BACKUP',
                icon: 'storage',
                size: 0,
                changed: 0,
                group: 'data',
            },
        ];

        beforeEach(() => {
            phone = true;
            accounts = [account('a')];
            state = signal('connected');
            sync = { state, connection: THROUGH_PC };
            listeners.clear();
            jest.clearAllMocks();
            // Answers true to the phone's question only, and turns.
            Object.defineProperty(globalThis, 'matchMedia', {
                configurable: true,
                value: (query: string) => ({
                    get matches() {
                        return phone && query === TOUCH_PHONE_MEDIA;
                    },
                    addEventListener: (_type: string, listener: () => void) =>
                        listeners.add(listener),
                    removeEventListener: (
                        _type: string,
                        listener: () => void
                    ) => listeners.delete(listener),
                }),
            });
        });

        afterEach(() => {
            if (kept) {
                Object.defineProperty(globalThis, 'matchMedia', kept);
            } else {
                delete (globalThis as { matchMedia?: unknown }).matchMedia;
            }
        });

        async function render(
            cards: readonly SettingsOverviewCard[]
        ): Promise<void> {
            await TestBed.configureTestingModule({
                imports: [
                    SettingsOverviewCardsComponent,
                    TranslateModule.forRoot(),
                ],
                providers: [
                    provideRouter([]),
                    { provide: SettingsNavigationFacade, useValue: navigation },
                    { provide: SourceSyncService, useValue: sync },
                    provideMockStore({
                        selectors: [
                            {
                                selector: selectAllPlaylistsMeta,
                                value: accounts,
                            },
                        ],
                    }),
                ],
            }).compileComponents();
            fixture = TestBed.createComponent(SettingsOverviewCardsComponent);
            fixture.componentRef.setInput('cards', cards);
            fixture.detectChanges();
            host = fixture.nativeElement as HTMLElement;
        }

        function turn(upright: boolean): void {
            phone = upright;
            listeners.forEach((listener) => listener());
            fixture.detectChanges();
        }

        function titles(): string[] {
            return Array.from(
                host.querySelectorAll('.settings-overview__group-title'),
                (title) => title.textContent?.trim() ?? ''
            );
        }

        /** The lines of the box under the group's title. */
        function rowsOf(title: string): (string | null)[] {
            const heading = Array.from(
                host.querySelectorAll('.settings-overview__group-title')
            ).find((each) => each.textContent?.trim() === title);
            const box = heading?.nextElementSibling;
            return box?.classList.contains('settings-overview__list')
                ? Array.from(box.children, (row) =>
                      row.getAttribute('data-test-id')
                  )
                : [];
        }

        function row(testId: string): HTMLElement {
            return host.querySelector(
                `.settings-overview__list [data-test-id="${testId}"]`
            ) as HTMLElement;
        }

        it('groups the lines like the mock-up, « Comptes » last in « Bibliothèque »', async () => {
            await render(CARDS);

            expect(titles()).toEqual([
                'SETTINGS.NAV_GROUP_APP',
                'SETTINGS.NAV_GROUP_LIBRARY',
                'SETTINGS.NAV_DATA',
            ]);
            expect(host.querySelector('.settings-overview__grid')).toBeNull();
            expect(rowsOf('SETTINGS.NAV_GROUP_LIBRARY')).toEqual([
                'settings-section-tmdb',
                'settings-overview-accounts',
            ]);
            expect(rowsOf('SETTINGS.NAV_GROUP_APP')).toEqual([
                'settings-section-general',
            ]);
            expect(rowsOf('SETTINGS.NAV_DATA')).toEqual([
                'settings-section-backup',
            ]);

            // A line: its icon in its square, its name, « N réglages », its
            // « N changés » pill, its chevron.
            const tmdb = row('settings-section-tmdb');
            expect(
                tmdb.querySelector('.settings-overview__row-icon mat-icon')
            ).not.toBeNull();
            expect(
                tmdb
                    .querySelector('.settings-overview__row-name')
                    ?.textContent?.trim()
            ).toBe('SETTINGS.NAV_TMDB');
            expect(
                tmdb
                    .querySelector('.settings-overview__row-size')
                    ?.textContent?.trim()
            ).toBe('SETTINGS.SECTION_SIZE_COUNT');
            expect(
                tmdb
                    .querySelector(
                        '[data-test-id="settings-section-changed-tmdb"]'
                    )
                    ?.textContent?.trim()
            ).toBe('SETTINGS.OVERVIEW_CHANGED_COUNT');
            expect(
                tmdb.querySelector('.settings-overview__row-chevron')
            ).not.toBeNull();
            // Nothing changed: no pill. Not counted yet: no « N réglages ».
            const general = row('settings-section-general');
            expect(
                general.querySelector('.settings-overview__changed')
            ).toBeNull();
            expect(
                general.querySelector('.settings-overview__row-size')
            ).not.toBeNull();
            expect(
                row('settings-section-backup').querySelector(
                    '.settings-overview__row-meta'
                )
            ).toBeNull();

            // « Comptes »: its line, its square, its chevron, its page.
            const accounts = row('settings-overview-accounts');
            expect(accounts.getAttribute('href')).toBe('/workspace/sources');
            // Its name, then its line « 1 compte, celui de ton PC »
            // (T-REGLAGES-SOUS-LIGNES, reglages.html:104).
            expect(
                accounts
                    .querySelector('.settings-overview__row-name')
                    ?.textContent?.trim()
            ).toBe('WORKSPACE.SHELL.BAR.ACCOUNTS');
            expect(
                accounts
                    .querySelector('.settings-overview__row-meta')
                    ?.textContent?.trim()
            ).toBe('SETTINGS.OVERVIEW_PC_ACCOUNTS_ONE');
            expect(
                accounts.querySelector('.settings-overview__row-icon mat-icon')
            ).not.toBeNull();
            expect(
                accounts.querySelector('.settings-overview__row-chevron')
            ).not.toBeNull();
            expect(
                host.querySelectorAll(
                    '[data-test-id="settings-overview-accounts"]'
                )
            ).toHaveLength(1);
        });

        it('opens the section of the line touched', async () => {
            await render(CARDS);

            row('settings-section-general').click();

            expect(navigation.openSection).toHaveBeenCalledWith('general');
            expect(navigation.openSection).toHaveBeenCalledTimes(1);
        });

        it("keeps the mock-up's order and leaves out a group without a line", async () => {
            await render([
                CARDS[0],
                CARDS[1],
                {
                    id: 'device',
                    label: 'X',
                    icon: 'smartphone',
                    size: 2,
                    changed: 0,
                    group: 'devices',
                },
                CARDS[2],
            ]);

            expect(titles()).toEqual([
                'SETTINGS.NAV_GROUP_APP',
                'SETTINGS.NAV_GROUP_DEVICES',
                'SETTINGS.NAV_GROUP_LIBRARY',
                'SETTINGS.NAV_DATA',
            ]);
            expect(rowsOf('SETTINGS.NAV_GROUP_DEVICES')).toEqual([
                'settings-section-device',
            ]);

            // « Bibliothèque » always holds « Comptes ».
            fixture.componentRef.setInput('cards', [CARDS[0]]);
            fixture.detectChanges();
            expect(titles()).toEqual([
                'SETTINGS.NAV_GROUP_APP',
                'SETTINGS.NAV_GROUP_LIBRARY',
            ]);
            expect(rowsOf('SETTINGS.NAV_GROUP_LIBRARY')).toEqual([
                'settings-overview-accounts',
            ]);

            // A section without a group (none today) is not lost: a last
            // box without a title, like the PC's navigation footer.
            fixture.componentRef.setInput('cards', [
                CARDS[0],
                {
                    id: 'later',
                    label: 'X',
                    icon: 'tune',
                    size: 0,
                    changed: 0,
                },
            ]);
            fixture.detectChanges();
            expect(titles()).toEqual([
                'SETTINGS.NAV_GROUP_APP',
                'SETTINGS.NAV_GROUP_LIBRARY',
            ]);
            const boxes = host.querySelectorAll('.settings-overview__list');
            expect(
                Array.from(boxes[boxes.length - 1].children, (each) =>
                    each.getAttribute('data-test-id')
                )
            ).toEqual(['settings-section-later']);
        });

        it('puts « Connexion au PC » under « Appareils », as the mock-up, drawn as a PC and a phone', async () => {
            const server: SettingsOverviewCard = {
                id: 'server',
                label: 'SETTINGS.NAV_SERVER_PHONE',
                icon: 'refresh',
                size: 1,
                changed: 0,
                group: 'data',
            };
            await render([CARDS[0], server, CARDS[1]]);

            // reglages.html:72-107: Application, Appareils, Bibliothèque;
            // « Données » left without a line is not drawn.
            expect(titles()).toEqual([
                'SETTINGS.NAV_GROUP_APP',
                'SETTINGS.NAV_GROUP_DEVICES',
                'SETTINGS.NAV_GROUP_LIBRARY',
            ]);
            expect(rowsOf('SETTINGS.NAV_GROUP_DEVICES')).toEqual([
                'settings-section-server',
            ]);
            const devices = fixture.componentInstance
                .groups()
                .find((group) => group.id === 'devices');
            expect(devices?.cards.map((card) => card.icon)).toEqual([
                'devices',
            ]);

            // The card given is not changed: the PC's grid reads it.
            expect(server.group).toBe('data');
            expect(server.icon).toBe('refresh');
        });

        // T-REGLAGES-SOUS-LIGNES (reglages.html:95, :104).
        it('says under « Connexion au PC » whether the phone reaches the PC, and whose accounts it sees', async () => {
            const server: SettingsOverviewCard = {
                id: 'server',
                label: 'SETTINGS.NAV_SERVER_PHONE',
                icon: 'refresh',
                size: 1,
                changed: 0,
                group: 'data',
            };
            const link = () =>
                row('settings-section-server').querySelector(
                    '[data-test-id="settings-overview-pc-link"]'
                );
            const counted = () =>
                host
                    .querySelector(
                        '[data-test-id="settings-overview-accounts-count"]'
                    )
                    ?.textContent?.trim();
            await render([CARDS[0], server, CARDS[1]]);

            // « 1 réglage · relié » : the size, then the link, in one line.
            expect(link()?.textContent?.trim()).toBe(
                'SETTINGS.OVERVIEW_PC_LINKED'
            );
            expect(link()?.previousElementSibling?.className).toBe(
                'settings-overview__row-size'
            );
            expect(link()?.parentElement?.className).toBe(
                'settings-overview__row-meta'
            );
            // « 1 compte, celui de ton PC » under « Comptes ».
            expect(counted()).toBe('SETTINGS.OVERVIEW_PC_ACCOUNTS_ONE');
            expect(fixture.componentInstance.accountsLine()).toEqual({
                key: 'SETTINGS.OVERVIEW_PC_ACCOUNTS_ONE',
                count: 1,
            });
            // Only « Connexion au PC » says it.
            expect(
                host.querySelectorAll(
                    '[data-test-id="settings-overview-pc-link"]'
                )
            ).toHaveLength(1);

            // The PC out of reach: « pas relié ».
            state.set('offline');
            fixture.detectChanges();
            expect(link()?.textContent?.trim()).toBe(
                'SETTINGS.OVERVIEW_PC_UNLINKED'
            );
        });

        it('counts the accounts as the phone own when it keeps its library, and says nothing of a PC', async () => {
            accounts = [account('a'), account('b'), account('c')];
            state = signal('local');
            sync = { state, connection: null };
            const server: SettingsOverviewCard = {
                id: 'server',
                label: 'SETTINGS.NAV_SERVER_PHONE',
                icon: 'refresh',
                size: 4,
                changed: 0,
                group: 'data',
            };
            await render([server, CARDS[1]]);

            expect(
                host.querySelector('[data-test-id="settings-overview-pc-link"]')
            ).toBeNull();
            expect(fixture.componentInstance.accountsLine()).toEqual({
                key: 'SETTINGS.OVERVIEW_ACCOUNTS_COUNT',
                count: 3,
            });
        });

        it('says « Aucun compte » without an account', async () => {
            accounts = [];
            await render(CARDS);

            expect(
                host
                    .querySelector(
                        '[data-test-id="settings-overview-accounts-count"]'
                    )
                    ?.textContent?.trim()
            ).toBe('SETTINGS.OVERVIEW_ACCOUNTS_NONE');
        });

        it('keeps « Connexion au PC » under « Données » on the PC, with its arrows', async () => {
            phone = false;
            const server: SettingsOverviewCard = {
                id: 'server',
                label: 'SOURCE_SYNC.TITLE',
                icon: 'refresh',
                size: 1,
                changed: 0,
                group: 'data',
            };
            await render([CARDS[0], server]);

            expect(titles()).toEqual([]);
            expect(
                Array.from(
                    host.querySelectorAll('.settings-overview__card'),
                    (card) => card.getAttribute('data-test-id')
                )
            ).toEqual(['settings-section-general', 'settings-section-server']);
            expect(
                host
                    .querySelector(
                        '[data-test-id="settings-section-server"] mat-icon'
                    )
                    ?.getAttribute('data-mat-icon-name')
            ).toBe('refresh');
        });

        it('keeps the grid on the PC, without a title', async () => {
            phone = false;
            await render(CARDS);

            expect(
                host.querySelector('.settings-overview__grid')
            ).not.toBeNull();
            expect(titles()).toEqual([]);
            expect(
                host.querySelectorAll('.settings-overview__card')
            ).toHaveLength(3);
            expect(host.querySelector('.settings-overview__list')).toBeNull();
            // Neither « relié » nor the accounts' line on the PC.
            expect(fixture.componentInstance.pcLinkKey()).toBeNull();
            expect(fixture.componentInstance.accountsLine()).toBeNull();
            expect(
                host.querySelector(
                    '[data-test-id="settings-overview-accounts-count"]'
                )
            ).toBeNull();
            expect(
                host.querySelector('.settings-overview__grid')
                    ?.nextElementSibling
            ).toBe(
                host.querySelector(
                    '[data-test-id="settings-overview-accounts"]'
                )
            );
        });

        // C573 A: the mini took the click meant for « EPG ».
        it('keeps the PC mini-player clear of each card, until they go', async () => {
            phone = false;
            await render(CARDS);
            const obstacles = TestBed.inject(MiniPlayerObstacles);
            const cards = host.querySelectorAll('.settings-overview__card');
            expect(cards).toHaveLength(3);
            expect(obstacles.elements()).toEqual(Array.from(cards));

            fixture.destroy();
            expect(obstacles.elements()).toEqual([]);
        });

        it('brings the grid back when the phone turns, and the lines again', async () => {
            await render(CARDS);
            expect(host.querySelector('.settings-overview__grid')).toBeNull();

            turn(false);
            expect(
                host.querySelector('.settings-overview__grid')
            ).not.toBeNull();
            expect(titles()).toEqual([]);

            turn(true);
            expect(host.querySelector('.settings-overview__grid')).toBeNull();
            expect(titles()).toEqual([
                'SETTINGS.NAV_GROUP_APP',
                'SETTINGS.NAV_GROUP_LIBRARY',
                'SETTINGS.NAV_DATA',
            ]);
        });
    });
});
