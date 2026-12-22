import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { SettingsStore, TmdbCardPostersService } from '@iptvnator/services';
import {
    titlesToldApartByCountry,
    type TitleCountries,
} from '@iptvnator/shared/interfaces';
import { PosterTwins } from '@iptvnator/ui/components';
import {
    WORKSPACE_SCROLL_KEY_ATTRIBUTE,
    WorkspaceScrollMemoryService,
} from '@iptvnator/workspace/shell/util';
import {
    DashboardRailCard,
    DashboardRailComponent,
} from './dashboard-rail.component';

describe('DashboardRailComponent', () => {
    const createComponent = async (stripCountryPrefix: boolean) => {
        await TestBed.configureTestingModule({
            imports: [DashboardRailComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: SettingsStore,
                    useValue: {
                        stripCountryPrefix: signal(stripCountryPrefix),
                    },
                },
            ],
        }).compileComponents();

        const fixture = TestBed.createComponent(DashboardRailComponent);
        fixture.componentRef.setInput('label', 'Rail');
        fixture.componentRef.setInput('items', []);
        return fixture.componentInstance as unknown as {
            cardTitle(card: DashboardRailCard): string;
            cardLanguage(card: DashboardRailCard): string | null;
        };
    };

    const card = (overrides: Partial<DashboardRailCard>): DashboardRailCard =>
        ({
            id: 'card-1',
            title: 'US | CNN',
            icon: 'live_tv',
            link: ['/workspace'],
            ...overrides,
        }) as DashboardRailCard;

    afterEach(() => {
        TestBed.resetTestingModule();
    });

    it('strips the prefix from live card titles when the setting is enabled', async () => {
        const component = await createComponent(true);

        expect(component.cardTitle(card({ contentType: 'live' }))).toBe('CNN');
    });

    // The live-only setting never reaches a film or a series: those are
    // written as the old Aurora wrote them (Hugo's capture 125142.png), the
    // same with the setting on or off — the language moved onto the poster.
    it.each([true, false])(
        'writes movie and series titles the same with the live setting %p',
        async (strip) => {
            const component = await createComponent(strip);
            const movie = card({
                title: 'US | Some Movie (2008)',
                contentType: 'movie',
            });
            const show = card({
                title: 'FR - Some Show',
                contentType: 'series',
            });

            // The year stays under a poster ("Hope Floats (1998)").
            expect(component.cardTitle(movie)).toBe('Some Movie (2008)');
            expect(component.cardLanguage(movie)).toBe('US');
            expect(component.cardTitle(show)).toBe('Some Show');
            expect(component.cardLanguage(show)).toBe('FR');
        }
    );

    // D798 (21 Nov 2026): « YAGA (2026) (CA) » in Continue watching. Given its
    // account, a card keeps the closing country only where it tells two
    // titles apart, then in full; with an account not read yet, it leaves;
    // without an account (a channel, a playlist), the name stays as written.
    it("keeps a closing country only where the card's account needs it", async () => {
        const component = await createComponent(false);
        const apart = titlesToldApartByCountry([
            'FR - Love Island (US) (2019)',
            'FR - Love Island (GB) (2019)',
            'FR - YAGA (2026) (CA)',
        ]);
        const film = (title: string, countries: TitleCountries | null) =>
            card({ title, contentType: 'movie', titleCountries: countries });
        const read = { apart, language: 'fr' };
        const notRead = { apart: new Set<string>(), language: 'fr' };

        expect(
            component.cardTitle(film('FR - Love Island (US) (2019)', read))
        ).toBe('Love Island (États-Unis) (2019)');
        expect(component.cardTitle(film('FR - YAGA (2026) (CA)', read))).toBe(
            'YAGA (2026)'
        );
        expect(
            component.cardTitle(film('FR - Love Island (US) (2019)', notRead))
        ).toBe('Love Island (2019)');
        expect(component.cardTitle(film('FR - YAGA (2026) (CA)', null))).toBe(
            'YAGA (2026) (CA)'
        );
        expect(
            component.cardLanguage(film('FR - Love Island (US) (2019)', read))
        ).toBe('FR');
    });

    it('frames no language on a channel card, and keeps a plain name whole', async () => {
        const component = await createComponent(false);

        expect(
            component.cardLanguage(card({ contentType: 'live' }))
        ).toBeNull();
        expect(
            component.cardTitle(
                card({ title: 'DUNE - Part Two', contentType: 'movie' })
            )
        ).toBe('DUNE - Part Two');
        expect(
            component.cardLanguage(
                card({ title: 'DUNE - Part Two', contentType: 'movie' })
            )
        ).toBeNull();
    });

    // D1202 (21 Nov 2026): a film or a series whose name tells no language
    // wears the one its category names, as the old card did
    // (`MediaCard.tsx:80`, `langueDuTitre(nom, catégorie)`); the language its
    // own name tells always comes first.
    it("frames its category's language on a film or a series whose name tells none", async () => {
        const component = await createComponent(false);
        const film = (title: string, categoryName: string | null) =>
            card({ title, contentType: 'movie', categoryName });

        expect(
            component.cardLanguage(film('Le Samouraï', 'EU | GERMANY SPORT'))
        ).toBe('DE');
        expect(
            component.cardLanguage(
                card({
                    title: 'Les Invincibles',
                    contentType: 'series',
                    categoryName: 'VOD | QC | Films',
                })
            )
        ).toBe('Québec');
        expect(
            component.cardLanguage(
                film('FR - Le Samouraï', 'EU | GERMANY SPORT')
            )
        ).toBe('FR');
        expect(
            component.cardLanguage(film('Le Samouraï', 'VOD | Action'))
        ).toBeNull();
        expect(component.cardLanguage(film('Le Samouraï', null))).toBeNull();
        expect(
            component.cardLanguage(
                card({
                    title: 'CNN',
                    contentType: 'live',
                    categoryName: 'EU | GERMANY SPORT',
                })
            )
        ).toBeNull();
    });

    it('keeps live card titles untouched while the setting is disabled', async () => {
        const component = await createComponent(false);

        expect(component.cardTitle(card({ contentType: 'live' }))).toBe(
            'US | CNN'
        );
    });

    // Idea 7 (C104 A, Hugo, 22 Nov 2026 at 14:56: « cadres sup »), on the
    // home page too: a channel of « En direct » or « Chaînes favorites » keeps
    // the provider's name in its data — the history, the guide lookup —, and
    // its card writes it as Live TV does: its frames off, then its country
    // prefix if the setting asks (« FRANCE 2 FHD ◉ », seen in the exe).
    it.each([
        [false, 'FRANCE 2 FHD ◉', 'FRANCE 2 FHD'],
        [false, 'FR - TF1 FHD ◉', 'FR - TF1 FHD'],
        [true, 'FR - TF1 FHD ◉', 'TF1 FHD'],
        [
            false,
            '- NO EVENT STREAMING - | LIVE 1',
            'NO EVENT STREAMING - | LIVE 1',
        ],
    ])(
        'writes a channel card without its frames (strip %p): « %s »',
        async (strip, title, shown) => {
            const component = await createComponent(strip);

            expect(
                component.cardTitle(card({ title, contentType: 'live' }))
            ).toBe(shown);
        }
    );

    describe('rendered rail', () => {
        beforeEach(() => {
            // jsdom has no ResizeObserver; the component observes its track
            // element after view init.
            (
                globalThis as unknown as { ResizeObserver: unknown }
            ).ResizeObserver = class {
                observe = jest.fn();
                unobserve = jest.fn();
                disconnect = jest.fn();
            };
        });

        const renderCards = async (
            items: DashboardRailCard[],
            reserveMetaLine = false,
            inputs: Record<string, unknown> = {}
        ) => {
            await TestBed.configureTestingModule({
                imports: [DashboardRailComponent, TranslateModule.forRoot()],
                providers: [
                    provideRouter([]),
                    {
                        provide: SettingsStore,
                        useValue: { stripCountryPrefix: signal(false) },
                    },
                ],
            }).compileComponents();

            const fixture = TestBed.createComponent(DashboardRailComponent);
            fixture.componentRef.setInput('label', 'Sources');
            fixture.componentRef.setInput('items', items);
            fixture.componentRef.setInput('reserveMetaLine', reserveMetaLine);
            for (const [name, value] of Object.entries(inputs)) {
                fixture.componentRef.setInput(name, value);
            }
            fixture.detectChanges();
            renderedFixture = fixture;
            return fixture.nativeElement as HTMLElement;
        };
        let renderedFixture: ComponentFixture<DashboardRailComponent> | null =
            null;

        // « Vider » in the header of « Reprendre » and « En direct » (Hugo,
        // 17 Nov 2026 at 21:31: « soit pour tout ou pour chaque »), with the
        // old one's bin and its bubble (accueil.md, « Bulles de « Vider » »).
        it('shows « Vider » only when asked, before « Tout voir », and emits on click', async () => {
            const items = [card({ id: 'a', contentType: 'movie' })];
            const without = await renderCards(items, false, {
                testId: 'dashboard-continue-watching-rail',
                seeAllLink: ['/workspace/global-recent'],
            });
            expect(
                without.querySelector(
                    '[data-test-id="dashboard-continue-watching-rail-clear-all"]'
                )
            ).toBeNull();

            TestBed.resetTestingModule();
            const host = await renderCards(items, false, {
                testId: 'dashboard-continue-watching-rail',
                seeAllLink: ['/workspace/global-recent'],
                clearAllLabel: 'Vider',
                clearAllHint: 'Retire ces titres de l’accueil',
            });
            const clear = host.querySelector<HTMLButtonElement>(
                '[data-test-id="dashboard-continue-watching-rail-clear-all"]'
            );
            expect(clear?.textContent).toContain('Vider');
            expect(clear?.getAttribute('type')).toBe('button');
            expect(clear?.getAttribute('title')).toBe(
                'Retire ces titres de l’accueil'
            );
            expect(
                clear?.querySelector('mat-icon')?.getAttribute('svgIcon') ??
                    clear
                        ?.querySelector('mat-icon')
                        ?.getAttribute('ng-reflect-svg-icon')
            ).toBe('delete');
            const header = host.querySelector('.rail__header');
            const order = Array.from(header?.children ?? []).map(
                (child) => child.className
            );
            expect(order.indexOf('rail__clear-all')).toBeLessThan(
                order.indexOf('rail__see-all')
            );

            const emitted = jest.fn();
            renderedFixture?.componentInstance.clearAllRequested.subscribe(
                emitted
            );
            clear?.click();
            expect(emitted).toHaveBeenCalledTimes(1);
        });

        // Back from a detail puts the rail where it was pushed (Hugo, 18 Nov
        // 2026 at 02:13): the shell finds its track by this stable name.
        it('names its track for the shell’s scroll memory, by its test id', async () => {
            const items = [card({ id: 'a', contentType: 'movie' })];
            const named = await renderCards(items, false, {
                testId: 'dashboard-xtream-recently-added-rail',
            });
            expect(
                named
                    .querySelector('.rail__track')
                    ?.getAttribute(WORKSPACE_SCROLL_KEY_ATTRIBUTE)
            ).toBe('dashboard-xtream-recently-added-rail');

            TestBed.resetTestingModule();
            const unnamed = await renderCards(items);
            expect(
                unnamed
                    .querySelector('.rail__track')
                    ?.hasAttribute(WORKSPACE_SCROLL_KEY_ATTRIBUTE)
            ).toBe(false);
        });

        // A channel watched last gets the same ⋮ as a film (21:31:
        // « pareil pour direct »); a channel without actions, none.
        it('puts the ⋮ on a channel card that has actions, and only there', async () => {
            const host = await renderCards(
                [
                    card({
                        id: 'with',
                        contentType: 'live',
                        actions: [
                            {
                                id: 'remove-from-history',
                                icon: 'delete',
                                labelKey:
                                    'WORKSPACE.DASHBOARD.REMOVE_FROM_HISTORY',
                                destructive: true,
                            },
                        ],
                    }),
                    card({ id: 'without', contentType: 'live' }),
                ],
                false,
                { layout: 'channel', testId: 'dashboard-recent-live-rail' }
            );
            const cards = host.querySelectorAll('.rail__card--channel');
            expect(cards).toHaveLength(2);
            const trigger = cards[0].querySelector(
                '[data-test-id="dashboard-recent-live-rail-card-actions"]'
            );
            expect(trigger?.classList).toContain(
                'rail__action-trigger--channel'
            );
            // Outside the link: opening the menu never opens the channel.
            expect(trigger?.closest('a')).toBeNull();
            expect(cards[1].querySelector('.rail__action-trigger')).toBeNull();
            // Only the card with a ⋮ keeps its name clear of it.
            expect(cards[0].classList).toContain('rail__card--has-actions');
            expect(cards[1].classList).not.toContain('rail__card--has-actions');
        });

        // The old Aurora's "Continue watching" cards: wide, with a white
        // "▶ Resume" pill shown on hover (its CSS) over the watched bar.
        it('marks a resume rail and puts the resume pill on each card', async () => {
            const items = [
                card({
                    id: 'a',
                    title: 'A',
                    contentType: 'movie',
                    watchProgress: 40,
                }),
                card({ id: 'b', title: 'B', contentType: 'series' }),
            ];
            const resume = await renderCards(items, true, { resume: true });
            expect(resume.querySelector('section.rail')?.classList).toContain(
                'rail--resume'
            );
            const pills = resume.querySelectorAll('.rail__resume-pill');
            expect(pills).toHaveLength(2);
            expect(pills[0].getAttribute('aria-hidden')).toBe('true');
            expect(pills[0].textContent).toContain('XTREAM.RESUME');
            expect(pills[0].closest('.rail__art')).not.toBeNull();

            TestBed.resetTestingModule();
            const plain = await renderCards(items, true);
            expect(
                plain.querySelector('section.rail')?.classList
            ).not.toContain('rail--resume');
            expect(plain.querySelectorAll('.rail__resume-pill')).toHaveLength(
                0
            );
        });

        // The old `.cardBadge`: « NOUVEAU » on the poster's top corner, only
        // on the cards that carry it (Hugo's choice C46, 17 Nov 2026).
        it('writes the « Nouveau » mark on the posters that carry it', async () => {
            const element = await renderCards([
                card({
                    id: 'new',
                    title: 'Fresh',
                    contentType: 'movie',
                    posterBadge: 'NOUVEAU',
                }),
                card({ id: 'old', title: 'Older', contentType: 'movie' }),
            ]);

            const marks = element.querySelectorAll(
                '[data-test-id=rail-card-new]'
            );
            expect(marks).toHaveLength(1);
            expect(marks[0].textContent?.trim()).toBe('NOUVEAU');
            expect(marks[0].classList).toContain('rail__art-badge');
            expect(marks[0].parentElement?.classList).toContain('rail__art');
            expect(
                marks[0].closest('[data-card-id]')?.getAttribute('data-card-id')
            ).toBe('new');
        });

        // The old `.posterLangue`: the language on the poster's corner, the
        // clean name under it (Hugo's capture 125142.png).
        it('frames the language on the poster and writes the name clean', async () => {
            const element = await renderCards([
                card({
                    id: 'fr',
                    title: 'FR - Trance (2013)',
                    contentType: 'movie',
                    imageUrl: 'https://img.test/trance.jpg',
                }),
                card({ id: 'plain', title: 'Plain', contentType: 'movie' }),
                card({ id: 'live', title: 'FR | TF1', contentType: 'live' }),
            ]);

            const labels = element.querySelectorAll('.rail__art-language');
            expect(labels).toHaveLength(1);
            expect(labels[0].textContent?.trim()).toBe('FR');
            expect(labels[0].getAttribute('aria-hidden')).toBe('true');
            expect(labels[0].parentElement?.classList).toContain('rail__art');
            const first = element.querySelector('[data-card-id=fr]');
            expect(
                first?.querySelector('.rail__card-title')?.textContent?.trim()
            ).toBe('Trance (2013)');
            expect(first?.querySelector('img')?.getAttribute('alt')).toBe(
                'Trance (2013)'
            );
        });

        // The old `.cardTags` (accueil.md 433-438), as Films' cards have
        // them: the qualities the name tells, top right, under the ⋮.
        it('stacks the qualities a name tells on the poster, under the ⋮', async () => {
            const actions = [
                { id: 'fav', labelKey: 'FAV', icon: 'star' },
            ] as DashboardRailCard['actions'];
            const element = await renderCards([
                card({
                    id: 'dune',
                    title: 'FR - Dune 2160p HDR',
                    contentType: 'movie',
                    actions,
                }),
                card({
                    id: 'heat',
                    title: 'Heat vostfr',
                    contentType: 'series',
                }),
                card({ id: 'plain', title: 'Plain', contentType: 'movie' }),
                card({ id: 'live', title: 'FR | TF1 4K', contentType: 'live' }),
            ]);

            const tagsOf = (id: string) =>
                element.querySelector(
                    `[data-card-id=${id}] [data-test-id=rail-card-tags]`
                );
            const dune = tagsOf('dune');
            expect(
                Array.from(dune?.children ?? []).map((tag) => [
                    tag.textContent?.trim(),
                    tag.className,
                ])
            ).toEqual([
                ['4K', 'rail__art-tag rail__art-tag--4k'],
                ['HDR', 'rail__art-tag rail__art-tag--hdr'],
            ]);
            expect(dune?.parentElement?.classList).toContain('rail__art');
            expect(dune?.getAttribute('aria-hidden')).toBe('true');
            expect(dune?.classList).toContain('rail__art-tags--under-actions');
            const heat = tagsOf('heat');
            expect(heat?.textContent?.trim()).toBe('VOSTFR');
            expect(heat?.classList).not.toContain(
                'rail__art-tags--under-actions'
            );
            expect(tagsOf('plain')).toBeNull();
            expect(tagsOf('live')).toBeNull();
        });

        // Its « Reprendre » cards had none (`resumeCard`, HomePage.tsx:656-690).
        it('puts no quality on a « Reprendre » card', async () => {
            const element = await renderCards(
                [
                    card({
                        id: 'dune',
                        title: 'Dune 2160p HDR',
                        contentType: 'movie',
                    }),
                ],
                false,
                { resume: true }
            );
            expect(
                element.querySelector('[data-test-id=rail-card-tags]')
            ).toBeNull();
        });

        // Hugo, 17 Nov 2026 at 20:30: « de meilleurs images […] bien cadre »:
        // a wide card whose wide image fails draws the poster, not the icon.
        it('falls back to the poster when the wide image fails, then to the icon', async () => {
            const element = await renderCards([
                card({
                    id: 'wide',
                    title: 'Ohh My Dog (2026)',
                    contentType: 'movie',
                    icon: 'movie',
                    imageUrl: 'https://img.test/wide.jpg',
                    fallbackImageUrl: 'https://img.test/poster.jpg',
                }),
            ]);
            const fixture = renderedFixture;
            if (!fixture) throw new Error('the rail was not rendered');
            const picture = () =>
                element.querySelector<HTMLImageElement>('.rail__art img');

            expect(picture()?.getAttribute('src')).toBe(
                'https://img.test/wide.jpg'
            );
            picture()?.dispatchEvent(new Event('error'));
            fixture.detectChanges();
            expect(picture()?.getAttribute('src')).toBe(
                'https://img.test/poster.jpg'
            );
            picture()?.dispatchEvent(new Event('error'));
            fixture.detectChanges();
            expect(picture()).toBeNull();
            expect(
                element
                    .querySelector('.rail__art-fallback mat-icon')
                    ?.getAttribute('data-mat-icon-name')
            ).toBe('movie');
        });

        // Hugo, 20 Dec 2026 at 16:19: a favourite whose site is dead showed
        // an icon here while Films drew its poster from TMDB.
        it('draws a poster its site no longer serves from TMDB, then the icon', async () => {
            const file = 'umOllMBRB1zMFMJFRnTlQorApSM.jpg';
            const own = (id: string) => `http://dead.test/${id}/${file}`;
            const element = await renderCards([
                card({
                    id: 'girl',
                    title: 'AR - An Easy Girl (2019)',
                    contentType: 'movie',
                    imageUrl: own('girl'),
                }),
                card({
                    id: 'tf1',
                    title: 'TF1',
                    contentType: 'live',
                    imageUrl: own('tf1'),
                }),
            ]);
            const fixture = renderedFixture;
            if (!fixture) throw new Error('the rail was not rendered');
            TestBed.inject(TmdbCardPostersService).install({
                enabled: () => true,
                lookUp: async (titles, heard) =>
                    heard(titles.map((title) => [title, '/named.jpg'])),
            });
            const picture = (place: number) =>
                element
                    .querySelectorAll('.rail__art')
                    [place].querySelector('img');
            const breakPicture = async (place: number) => {
                picture(place)?.dispatchEvent(new Event('error'));
                fixture.detectChanges();
                // The titles asked of TMDB once this render is over.
                await Promise.resolve();
                await Promise.resolve();
                fixture.detectChanges();
                return picture(place)?.getAttribute('src');
            };

            expect(picture(0)?.getAttribute('src')).toBe(own('girl'));
            expect(await breakPicture(0)).toBe(
                `https://image.tmdb.org/t/p/w500/${file}`
            );
            expect(await breakPicture(0)).toBe(
                'https://image.tmdb.org/t/p/w500/named.jpg'
            );
            expect(await breakPicture(0)).toBeUndefined();
            // A channel's logo keeps its one address.
            expect(await breakPicture(1)).toBeUndefined();
        });

        it('tells a site is alive at its first picture drawn, and leaves one another row found dead', async () => {
            const file = 'umOllMBRB1zMFMJFRnTlQorApSM.jpg';
            const url = `http://alive.test/${file}`;
            const element = await renderCards([
                card({ id: 'a', contentType: 'movie', imageUrl: url }),
                card({
                    id: 'b',
                    contentType: 'movie',
                    imageUrl: `http://dead.test/${file}`,
                }),
            ]);
            const pictures = () =>
                [...element.querySelectorAll('.rail__art img')].map((image) =>
                    image.getAttribute('src')
                );
            const twins = TestBed.inject(PosterTwins);
            const drew = jest.spyOn(twins, 'drew');

            element
                .querySelector('.rail__art img')
                ?.dispatchEvent(new Event('load'));
            expect(drew).toHaveBeenCalledWith(url);

            // This row's own pictures never broke: nothing else redraws it.
            for (const site of ['alive', 'dead'])
                for (const film of [1, 2, 3])
                    twins.broke(`http://${site}.test/${film}/${file}`);
            renderedFixture?.detectChanges();
            expect(pictures()).toEqual([
                url,
                `https://image.tmdb.org/t/p/w500/${file}`,
            ]);
        });

        // "Tout voir ›" next to the title, without the count IPTVnator added.
        it('says "See all" without a count', async () => {
            const element = await renderCards([card({ id: 'a' })], false, {
                seeAllLink: ['/workspace/global-recent'],
                totalCount: 42,
            });
            const seeAll = element.querySelector('.rail__see-all');
            expect(seeAll?.textContent).toContain(
                'WORKSPACE.DASHBOARD.SEE_ALL'
            );
            expect(seeAll?.textContent).not.toContain('SEE_ALL_COUNT');
            expect(seeAll?.textContent).not.toContain('42');
        });

        it('renders the episode chip and remaining time, and drops an empty meta row', async () => {
            const element = await renderCards([
                card({
                    id: 'show',
                    title: 'Fake',
                    contentType: 'movie',
                    episodeBadge: 'S1·E5',
                    remainingLabel: {
                        key: 'WORKSPACE.DASHBOARD.REMAINING_MINUTES',
                        params: { minutes: 12 },
                    },
                }),
                card({ id: 'bare', title: 'Bare', contentType: 'movie' }),
            ]);

            const cards = element.querySelectorAll('.rail__card');
            expect(cards).toHaveLength(2);
            expect(
                cards[0].querySelector('.rail__card-episode')?.textContent
            ).toBe('S1·E5');
            expect(
                cards[0]
                    .querySelector('.rail__card-remaining')
                    ?.textContent?.trim()
            ).toBe('WORKSPACE.DASHBOARD.REMAINING_MINUTES');
            expect(cards[0].querySelector('.rail__card-subtitle')).toBeNull();
            expect(cards[1].querySelector('.rail__card-meta-row')).toBeNull();
        });

        // A rail that replaces its loading skeleton keeps the skeleton's
        // meta line, so a rail of label-less cards is not shorter.
        it('keeps an empty meta row when the rail reserves the meta line', async () => {
            const element = await renderCards(
                [card({ id: 'bare', title: 'Bare', contentType: 'movie' })],
                true
            );

            const row = element.querySelector(
                '.rail__card .rail__card-meta-row'
            );
            expect(row).not.toBeNull();
            expect(row?.textContent?.trim()).toBe('');
        });
    });

    describe('visible cards', () => {
        type ObserverCallback = (entries: IntersectionObserverEntry[]) => void;
        let observers: {
            callback: ObserverCallback;
            options: IntersectionObserverInit;
            observed: Element[];
            disconnect: jest.Mock;
        }[];

        const installObservers = (available: boolean) => {
            observers = [];
            const scope = globalThis as unknown as {
                IntersectionObserver?: unknown;
                ResizeObserver: unknown;
            };
            scope.ResizeObserver = class {
                observe = jest.fn();
                unobserve = jest.fn();
                disconnect = jest.fn();
            };
            if (!available) {
                delete scope.IntersectionObserver;
                return;
            }
            scope.IntersectionObserver = class {
                observed: Element[] = [];
                disconnect = jest.fn();
                constructor(
                    callback: ObserverCallback,
                    options: IntersectionObserverInit
                ) {
                    observers.push({
                        callback,
                        options,
                        observed: this.observed,
                        disconnect: this.disconnect,
                    });
                }
                observe(element: Element): void {
                    this.observed.push(element);
                }
                unobserve = jest.fn();
            };
        };

        const render = async (
            items: DashboardRailCard[],
            layout: 'channel' | 'cover' = 'channel'
        ) => {
            await TestBed.configureTestingModule({
                imports: [DashboardRailComponent, TranslateModule.forRoot()],
                providers: [
                    provideRouter([]),
                    {
                        provide: SettingsStore,
                        useValue: { stripCountryPrefix: signal(false) },
                    },
                ],
            }).compileComponents();
            const fixture = TestBed.createComponent(DashboardRailComponent);
            const visible: string[][] = [];
            fixture.componentInstance.visibleCardsChanged.subscribe((cards) =>
                visible.push(cards.map((card) => card.id))
            );
            fixture.componentRef.setInput('label', 'Live');
            fixture.componentRef.setInput('layout', layout);
            fixture.componentRef.setInput('items', items);
            fixture.detectChanges();
            await fixture.whenStable();
            return { fixture, visible };
        };

        const intersect = (
            observer: (typeof observers)[number],
            states: Record<string, boolean>
        ) => {
            observer.callback(
                observer.observed
                    .filter(
                        (element) =>
                            (element as HTMLElement).dataset['cardId']! in
                            states
                    )
                    .map(
                        (element) =>
                            ({
                                target: element,
                                isIntersecting:
                                    states[
                                        (element as HTMLElement).dataset[
                                            'cardId'
                                        ]!
                                    ],
                            }) as IntersectionObserverEntry
                    )
            );
        };

        it('reports only the cards the observer sees, in item order, inside the track viewport', async () => {
            installObservers(true);
            const { visible } = await render([
                card({ id: 'a', contentType: 'live' }),
                card({ id: 'b', contentType: 'live' }),
                card({ id: 'c', contentType: 'live' }),
            ]);
            expect(observers).toHaveLength(1);
            const [observer] = observers;
            expect(observer.observed).toHaveLength(3);
            expect(
                (observer.options.root as HTMLElement).classList.contains(
                    'rail__track'
                )
            ).toBe(true);
            expect(observer.options.rootMargin).toContain('160px');

            intersect(observer, { c: true, a: true, b: false });
            expect(visible.at(-1)).toEqual(['a', 'c']);

            // Scrolling: b enters, a leaves.
            intersect(observer, { b: true, a: false });
            expect(visible.at(-1)).toEqual(['b', 'c']);

            // Same set again does not re-emit.
            const emissions = visible.length;
            intersect(observer, { b: true });
            expect(visible).toHaveLength(emissions);
        });

        it('re-observes the rendered elements when the item set changes and forgets removed cards', async () => {
            installObservers(true);
            const { fixture, visible } = await render([
                card({ id: 'a', contentType: 'live' }),
                card({ id: 'b', contentType: 'live' }),
            ]);
            const [observer] = observers;
            intersect(observer, { a: true, b: true });
            expect(visible.at(-1)).toEqual(['a', 'b']);

            fixture.componentRef.setInput('items', [
                card({ id: 'b', contentType: 'live' }),
                card({ id: 'c', contentType: 'live' }),
            ]);
            fixture.detectChanges();
            await fixture.whenStable();

            // One observer, disconnected and re-armed on the new elements.
            expect(observers).toHaveLength(1);
            expect(observer.disconnect).toHaveBeenCalled();
            expect(
                observer.observed
                    .slice(-2)
                    .map(
                        (element) => (element as HTMLElement).dataset['cardId']
                    )
            ).toEqual(['b', 'c']);
            // `a` is gone from the visible set even before c is notified.
            expect(visible.at(-1)).toEqual(['b']);
        });

        it('reports every card when IntersectionObserver is unavailable', async () => {
            installObservers(false);
            const { visible } = await render(
                [
                    card({ id: 'a', contentType: 'movie' }),
                    card({ id: 'b', contentType: 'movie' }),
                ],
                'cover'
            );
            expect(visible.at(-1)).toEqual(['a', 'b']);
        });

        it('scrolls back and re-observes only when the card set changes, not on every rebuild', async () => {
            installObservers(true);
            const { fixture } = await render([
                card({ id: 'a', contentType: 'live', nowPlayingProgress: 10 }),
                card({ id: 'b', contentType: 'live', nowPlayingProgress: 20 }),
            ]);
            const track = (
                fixture.nativeElement as HTMLElement
            ).querySelector<HTMLElement>('.rail__track') as HTMLElement;
            const scrollTo = jest.fn();
            track.scrollTo = scrollTo;
            // The rail goes to its start two frames after its cards.
            const settle = async () => {
                for (let frame = 0; frame < 3; frame++) {
                    await new Promise((resolve) =>
                        requestAnimationFrame(resolve)
                    );
                }
            };
            const rerender = async (items: DashboardRailCard[]) => {
                fixture.componentRef.setInput('items', items);
                fixture.detectChanges();
                await fixture.whenStable();
                await settle();
            };

            // A new rail is at its start already, or where a Back put it.
            await settle();
            expect(scrollTo).not.toHaveBeenCalled();
            const observedAfterFirstRender = observers[0].observed.length;

            // A clock tick rebuilds every card object with new progress.
            await rerender([
                card({ id: 'a', contentType: 'live', nowPlayingProgress: 11 }),
                card({ id: 'b', contentType: 'live', nowPlayingProgress: 21 }),
            ]);
            expect(scrollTo).not.toHaveBeenCalled();
            expect(observers[0].observed).toHaveLength(
                observedAfterFirstRender
            );

            // A newly watched channel moves to the front.
            await rerender([
                card({ id: 'b', contentType: 'live' }),
                card({ id: 'a', contentType: 'live' }),
            ]);
            expect(scrollTo).toHaveBeenCalledTimes(1);
            expect(scrollTo).toHaveBeenCalledWith({
                left: 0,
                behavior: 'auto',
            });
            expect(observers[0].observed.length).toBeGreaterThan(
                observedAfterFirstRender
            );

            // The film watched moves to the front too, once back on the page:
            // the rail stays where the Back holds it, its arrows up to date.
            Object.defineProperties(track, {
                clientWidth: { configurable: true, value: 1000 },
                scrollWidth: { configurable: true, value: 2000 },
            });
            fixture.componentRef.setInput('testId', 'resume');
            jest.spyOn(
                TestBed.inject(WorkspaceScrollMemoryService),
                'holdsRail'
            ).mockImplementation((key) => key === 'resume');
            expect(fixture.componentInstance.canScrollRight()).toBe(false);
            await rerender([
                card({ id: 'a', contentType: 'live' }),
                card({ id: 'b', contentType: 'live' }),
            ]);
            expect(scrollTo).toHaveBeenCalledTimes(1);
            expect(fixture.componentInstance.canScrollRight()).toBe(true);
        });

        // 5-MOUVEMENT-REFAIT-TOUT-F8: a template `(scroll)` redrew every card
        // of the row, and the page around it, at each frame of a scroll.
        it('scrolls without redrawing a card, its arrows still following', async () => {
            installObservers(true);
            const { fixture } = await render(
                [
                    card({ id: 'a', contentType: 'movie' }),
                    card({ id: 'b', contentType: 'movie' }),
                ],
                'cover'
            );
            const element = fixture.nativeElement as HTMLElement;
            const track = element.querySelector('.rail__track') as HTMLElement;
            Object.defineProperties(track, {
                clientWidth: { configurable: true, value: 1000 },
                scrollWidth: { configurable: true, value: 2000 },
            });
            const scrollTo = async (left: number) => {
                track.scrollLeft = left;
                track.dispatchEvent(new Event('scroll'));
                fixture.detectChanges();
                await fixture.whenStable();
            };
            const arrows = () =>
                ['left', 'right'].filter((side) =>
                    element
                        .querySelector(`.rail__chev--${side}`)
                        ?.classList.contains('rail__chev--visible')
                );

            await scrollTo(0);
            expect(arrows()).toEqual(['right']);
            await scrollTo(100);
            expect(arrows()).toEqual(['left', 'right']);

            const drawn = jest.spyOn(
                fixture.componentInstance as unknown as {
                    cardTitle(card: DashboardRailCard): string;
                },
                'cardTitle'
            );
            for (const left of [200, 300, 400]) await scrollTo(left);
            expect(drawn).not.toHaveBeenCalled();

            // An arrow that changes is drawn, and the count above does count.
            await scrollTo(1000);
            expect(arrows()).toEqual(['left']);
            expect(drawn).toHaveBeenCalled();
        });

        it('positions the live progress fill through a custom property, never its width', async () => {
            // Animating width re-lays out the page for every frame of the
            // transition on each EPG tick; the stylesheet slides the fill with
            // a compositor transform driven by this property instead.
            installObservers(false);
            const { fixture } = await render([
                card({
                    id: 'known',
                    contentType: 'live',
                    nowPlayingProgress: 37.5,
                }),
                card({ id: 'unknown', contentType: 'live' }),
            ]);
            const fills = Array.from(
                (
                    fixture.nativeElement as HTMLElement
                ).querySelectorAll<HTMLElement>('.rail__channel-progress i')
            );
            expect(fills).toHaveLength(2);
            expect(fills[0].style.getPropertyValue('--live-progress')).toBe(
                '37.5'
            );
            expect(fills[1].style.getPropertyValue('--live-progress')).toBe(
                '0'
            );
            expect(fills.map((fill) => fill.style.width)).toEqual(['', '']);
        });

        it('shows the placeholder only while a live card is pending its first answer', async () => {
            installObservers(false);
            const { fixture } = await render([
                card({
                    id: 'pending',
                    contentType: 'live',
                    subtitle: 'Xtream · TV',
                    nowPlayingState: 'pending',
                }),
                card({
                    id: 'answered',
                    contentType: 'live',
                    subtitle: 'Xtream · TV',
                    nowPlayingTitle: 'Evening news',
                    nowPlayingState: null,
                }),
                card({ id: 'none', contentType: 'live', subtitle: 'M3U · TV' }),
            ]);
            const rows = Array.from(
                (fixture.nativeElement as HTMLElement).querySelectorAll(
                    '.rail__channel-now'
                )
            );
            expect(
                rows[0].querySelector('.rail__channel-now-placeholder')
            ).not.toBeNull();
            expect(rows[0].textContent?.trim()).toBe('');
            expect(rows[1].textContent?.trim()).toBe('Evening news');
            expect(rows[2].textContent?.trim()).toBe('M3U · TV');
            expect(
                (fixture.nativeElement as HTMLElement).querySelectorAll(
                    '.rail__channel-now-placeholder'
                )
            ).toHaveLength(1);
        });
    });

    // The track's scroll state needs a layout. Read during the first render
    // (ngAfterViewInit), it forced one per rail: 4.67 of the 29.4 ms the
    // Accueil took to show (notes/mesures-hooks/v-profil-2000/profils/
    // ecran-accueil.txt, V, 18 Nov 2026). The ResizeObserver's first notice
    // comes after the browser's own layout, with the same reading.
    describe('scroll state', () => {
        let resized: (() => void) | undefined;
        let reads: number;

        beforeEach(() => {
            resized = undefined;
            reads = 0;
            (
                globalThis as unknown as { ResizeObserver: unknown }
            ).ResizeObserver = class {
                constructor(callback: () => void) {
                    resized = callback;
                }
                observe = jest.fn();
                unobserve = jest.fn();
                disconnect = jest.fn();
            };
            jest.spyOn(
                Element.prototype,
                'scrollWidth',
                'get'
            ).mockImplementation(function (this: Element) {
                if (!this.classList.contains('rail__track')) return 0;
                reads += 1;
                return 2000;
            });
            jest.spyOn(
                Element.prototype,
                'clientWidth',
                'get'
            ).mockImplementation(function (this: Element) {
                return this.classList.contains('rail__track') ? 1000 : 0;
            });
        });

        afterEach(() => {
            jest.restoreAllMocks();
        });

        it('reads the track once the browser has laid it out, and only then shows the right arrow', async () => {
            await TestBed.configureTestingModule({
                imports: [DashboardRailComponent, TranslateModule.forRoot()],
                providers: [
                    provideRouter([]),
                    {
                        provide: SettingsStore,
                        useValue: { stripCountryPrefix: signal(false) },
                    },
                ],
            }).compileComponents();
            const fixture = TestBed.createComponent(DashboardRailComponent);
            fixture.componentRef.setInput('label', 'Sources');
            fixture.componentRef.setInput(
                'items',
                Array.from({ length: 12 }, (_, index) =>
                    card({ id: `card-${index}` })
                )
            );
            fixture.detectChanges();

            const right = (fixture.nativeElement as HTMLElement).querySelector(
                '.rail__chev--right'
            );
            expect(right).not.toBeNull();
            // No layout forced while the page renders.
            expect(reads).toBe(0);
            expect(right?.classList.contains('rail__chev--visible')).toBe(
                false
            );

            // The observer's first notice, after the browser's layout.
            resized?.();
            fixture.detectChanges();

            expect(reads).toBe(1);
            expect(right?.classList.contains('rail__chev--visible')).toBe(true);
        });
    });

    describe('focus reveal', () => {
        beforeEach(() => {
            (
                globalThis as unknown as { ResizeObserver: unknown }
            ).ResizeObserver = class {
                observe = jest.fn();
                unobserve = jest.fn();
                disconnect = jest.fn();
            };
        });

        const rect = (left: number, width: number) =>
            ({ left, right: left + width, top: 0, bottom: 100 }) as DOMRect;

        /**
         * Lays the cards out at `stride` px intervals in a 1000px viewport
         * (jsdom has no layout) and records the track's `scrollTo` calls.
         */
        const renderRail = async (options: {
            count: number;
            width: number;
            stride: number;
            scrollLeft?: number;
        }) => {
            await TestBed.configureTestingModule({
                imports: [DashboardRailComponent, TranslateModule.forRoot()],
                providers: [
                    provideRouter([]),
                    {
                        provide: SettingsStore,
                        useValue: { stripCountryPrefix: signal(false) },
                    },
                ],
            }).compileComponents();
            const fixture = TestBed.createComponent(DashboardRailComponent);
            fixture.componentRef.setInput('label', 'Sources');
            fixture.componentRef.setInput(
                'items',
                Array.from({ length: options.count }, (_, index) =>
                    card({
                        id: `card-${index}`,
                        actions: [
                            { id: 'edit', labelKey: 'EDIT', icon: 'edit' },
                        ],
                    })
                )
            );
            fixture.detectChanges();
            await fixture.whenStable();

            const element = fixture.nativeElement as HTMLElement;
            const scrollLeft = options.scrollLeft ?? 0;
            const track = element.querySelector('.rail__track') as HTMLElement;
            const contentWidth =
                (options.count - 1) * options.stride + options.width;
            Object.defineProperties(track, {
                scrollLeft: { configurable: true, value: scrollLeft },
                clientWidth: { configurable: true, value: 1000 },
                scrollWidth: { configurable: true, value: contentWidth },
            });
            const scrollTo = jest.fn();
            track.scrollTo = scrollTo;
            jest.spyOn(
                element.querySelector('.rail__viewport') as HTMLElement,
                'getBoundingClientRect'
            ).mockReturnValue(rect(0, 1000));
            element
                .querySelectorAll<HTMLElement>('.rail__card')
                .forEach((cardElement, index) =>
                    jest
                        .spyOn(cardElement, 'getBoundingClientRect')
                        .mockReturnValue(
                            rect(
                                index * options.stride - scrollLeft,
                                options.width
                            )
                        )
                );
            const focusLink = (index: number) =>
                element
                    .querySelectorAll<HTMLElement>('.rail__card-link')
                    [index].focus();
            return { element, scrollTo, focusLink };
        };

        it('scrolls to the end when the last card is cut off by an overflow smaller than a card', async () => {
            // Max scroll 102px: the last card shows 70px, which Chromium
            // already treats as visible enough to skip its focus scroll.
            const { scrollTo, focusLink } = await renderRail({
                count: 6,
                width: 172,
                stride: 186,
            });

            focusLink(5);

            expect(scrollTo).toHaveBeenCalledWith({
                left: 102,
                behavior: 'auto',
            });
        });

        it('moves to the next snap position that reveals the card rather than the nearest one', async () => {
            // A "nearest" scroll would need 264px, which mandatory snapping
            // rounds back to 0 — leaving the card cut off.
            const { scrollTo, focusLink } = await renderRail({
                count: 5,
                width: 306,
                stride: 316,
            });

            focusLink(3);

            expect(scrollTo).toHaveBeenCalledWith({
                left: 316,
                behavior: 'auto',
            });
        });

        it('keeps a card wider than the visible area at its own start instead of skipping past it', async () => {
            // The 1000px viewport cannot hold a 1200px card, so the next
            // card's snap point (2420) would move the focused one offscreen.
            const { scrollTo, focusLink } = await renderRail({
                count: 3,
                width: 1200,
                stride: 1210,
                scrollLeft: 1210,
            });

            focusLink(1);

            expect(scrollTo).toHaveBeenCalledWith({
                left: 1210,
                behavior: 'auto',
            });
        });

        it('aligns a card cut off on the left with the start edge', async () => {
            const { scrollTo, focusLink } = await renderRail({
                count: 6,
                width: 172,
                stride: 186,
                scrollLeft: 100,
            });

            focusLink(0);

            expect(scrollTo).toHaveBeenCalledWith({
                left: 0,
                behavior: 'auto',
            });
        });

        it('reveals the card when its actions button gains focus', async () => {
            const { element, scrollTo } = await renderRail({
                count: 6,
                width: 172,
                stride: 186,
            });

            element
                .querySelectorAll<HTMLElement>('.rail__action-trigger')[5]
                .focus();

            expect(scrollTo).toHaveBeenCalledWith({
                left: 102,
                behavior: 'auto',
            });
        });

        /**
         * Presses a card link: a pointerdown (jsdom has no PointerEvent),
         * followed for a mouse by its mousedown. A tap's compatibility
         * mousedown only comes once the finger lifts.
         */
        const pressCard = (
            element: HTMLElement,
            index: number,
            pointerType: 'mouse' | 'touch'
        ) => {
            const link = element.querySelectorAll('.rail__card-link')[index];
            const press = new MouseEvent('pointerdown', { bubbles: true });
            Object.defineProperty(press, 'pointerType', { value: pointerType });
            link.dispatchEvent(press);
            if (pointerType === 'mouse') {
                link.dispatchEvent(
                    new MouseEvent('mousedown', {
                        bubbles: true,
                        buttons: 1,
                        detail: 1,
                    })
                );
            }
        };
        // Waits out a press's focus window.
        const wait = (ms: number) =>
            new Promise((resolve) => setTimeout(resolve, ms));

        it('keeps the rail still when a mouse press focuses a partly hidden card', async () => {
            // Scrolling on mousedown would move the card from under the
            // pointer, so the click would land elsewhere.
            const { element, scrollTo, focusLink } = await renderRail({
                count: 6,
                width: 172,
                stride: 186,
            });

            pressCard(element, 5, 'mouse');
            focusLink(5);

            expect(scrollTo).not.toHaveBeenCalled();
        });

        it('keeps the rail still when a tap focuses the card after the finger lifts', async () => {
            const { element, scrollTo, focusLink } = await renderRail({
                count: 6,
                width: 172,
                stride: 186,
            });

            pressCard(element, 5, 'touch');
            await wait(150);
            focusLink(5);

            expect(scrollTo).not.toHaveBeenCalled();
        });

        it('still reveals a card focused from script after an earlier mouse press', async () => {
            const { element, scrollTo, focusLink } = await renderRail({
                count: 6,
                width: 172,
                stride: 186,
            });

            pressCard(element, 0, 'mouse');
            await wait(150);
            focusLink(5);

            expect(scrollTo).toHaveBeenCalledWith({
                left: 102,
                behavior: 'auto',
            });
        });

        it('leaves the scroll position alone for a fully visible card', async () => {
            const { scrollTo, focusLink } = await renderRail({
                count: 6,
                width: 172,
                stride: 186,
            });

            focusLink(4);

            expect(scrollTo).not.toHaveBeenCalled();
        });
    });
});
