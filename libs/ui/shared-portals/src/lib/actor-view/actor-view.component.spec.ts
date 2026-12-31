import { Location } from '@angular/common';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import type { ActorProfile } from '@iptvnator/services';
import { ActorViewComponent, type ActorViewItem } from './actor-view.component';

describe('ActorViewComponent', () => {
    it('offers its Back in the workspace header instead of its own arrow', () => {
        TestBed.configureTestingModule({
            imports: [ActorViewComponent, TranslateModule.forRoot()],
        });
        const fixture = TestBed.createComponent(ActorViewComponent);
        const backClicked = jest.fn();
        fixture.componentInstance.backClicked.subscribe(backClicked);
        fixture.detectChanges();
        const backNavigation = TestBed.inject(WorkspaceBackNavigationService);

        // Available while the profile loads, too.
        expect(
            (fixture.nativeElement as HTMLElement).querySelector('button')
        ).toBeNull();
        expect(backNavigation.target()?.escapeShortcut()).toBe(false);
        backNavigation.goBack();
        expect(backClicked).toHaveBeenCalledTimes(1);

        fixture.destroy();
        expect(backNavigation.target()).toBeNull();
    });

    // Hugo, TESTS.md, 20 Nov 2026: « certain ont rien jsp si cest normal , la
    // description que certain ont je trouve ca mal fait tout est sur une
    // ligne ».
    describe('the biography', () => {
        const person = (rest: Partial<ActorProfile>): ActorProfile => ({
            tmdbId: 7701,
            name: 'Mara Delvaux',
            biography: '',
            birthday: null,
            deathday: null,
            placeOfBirth: null,
            photoUrl: null,
            career: { since: null, roles: 0, directed: 0 },
            ...rest,
        });
        function render(profile: ActorProfile) {
            TestBed.configureTestingModule({
                imports: [ActorViewComponent, TranslateModule.forRoot()],
            });
            const fixture = TestBed.createComponent(ActorViewComponent);
            fixture.componentRef.setInput('profile', profile);
            fixture.detectChanges();
            return fixture.nativeElement as HTMLElement;
        }

        it('keeps its paragraphs, and names its language when it is not the app’s', () => {
            const root = render(
                person({
                    biography: 'Born in Lyon.\n\nShe directs.',
                    biographyLanguage: 'en',
                })
            );
            const bio = root.querySelector('#actor-view-bio');
            expect(bio?.textContent?.trim()).toBe(
                'Born in Lyon.\n\nShe directs.'
            );
            expect(bio?.getAttribute('lang')).toBe('en');
            expect(root.querySelector('.actor-view__bio--none')).toBeNull();
        });

        it('leaves the language of the page on a biography in the app’s', () => {
            const root = render(person({ biography: 'Née à Lyon.' }));
            expect(
                root.querySelector('#actor-view-bio')?.hasAttribute('lang')
            ).toBe(false);
        });

        it('says there is none, instead of nothing', () => {
            const root = render(person({}));
            expect(root.querySelector('#actor-view-bio')).toBeNull();
            expect(
                root
                    .querySelector('.actor-view__bio--none')
                    ?.textContent?.trim()
            ).toBe('XTREAM.ACTOR_NO_BIOGRAPHY');
            expect(root.querySelector('.actor-view__bio-toggle')).toBeNull();
        });
    });

    // The validated mock-up (fiche-acteur.html): the « Dans ton IPTV » row,
    // then « Toute sa filmographie », the best known first; what the IPTV
    // lacks is dimmed and says so.
    describe('the filmography', () => {
        const mara: ActorProfile = {
            tmdbId: 7701,
            name: 'Mara Delvaux',
            biography: '',
            birthday: null,
            deathday: null,
            placeOfBirth: null,
            photoUrl: null,
            career: { since: null, roles: 0, directed: 0 },
        };
        const item = (
            tmdbId: number,
            title: string,
            rest: Partial<ActorViewItem> = {}
        ): ActorViewItem => ({
            tmdbId,
            mediaType: 'movie',
            title,
            year: 2020,
            posterUrl: null,
            character: null,
            crewJob: null,
            available: false,
            ...rest,
        });
        const items = [
            item(1, 'Cendres', { year: 2004, popularity: 2 }),
            item(2, 'Brigade Nord', {
                mediaType: 'tv',
                year: 2022,
                popularity: 30,
                available: true,
                character: 'Léger',
            }),
            item(3, 'Le Dernier Phare', { popularity: 50, available: true }),
        ];
        const titles = (root: Element) =>
            [...root.querySelectorAll('.actor-card__title')].map((node) =>
                node.textContent?.trim()
            );

        function render(inputs: Record<string, unknown>) {
            TestBed.configureTestingModule({
                imports: [ActorViewComponent, TranslateModule.forRoot()],
            });
            const fixture = TestBed.createComponent(ActorViewComponent);
            fixture.componentRef.setInput('profile', mara);
            fixture.componentRef.setInput('items', items);
            for (const [name, value] of Object.entries(inputs)) {
                fixture.componentRef.setInput(name, value);
            }
            fixture.detectChanges();
            return fixture;
        }

        // 5-AFFICHES-TAILLE-RANGEES-FICHE-F8: a 500px picture for a 132px card.
        it('asks for its posters at the size the grids ask', () => {
            const { nativeElement } = render({
                items: [
                    item(1, 'Cendres', {
                        posterUrl: 'https://image.tmdb.org/t/p/w500/ash.jpg',
                    }),
                ],
            });
            expect(
                (nativeElement as HTMLElement)
                    .querySelector('.actor-card__image')
                    ?.getAttribute('src')
            ).toBe('https://image.tmdb.org/t/p/w342/ash.jpg');
        });

        it('shows what the IPTV has, then every title, best known first', () => {
            const fixture = render({ showAvailabilityFilter: true });
            const element = fixture.nativeElement as HTMLElement;
            const rows = element.querySelectorAll('.actor-view__row');

            expect(rows).toHaveLength(2);
            expect(titles(rows[0])).toEqual([
                'Le Dernier Phare',
                'Brigade Nord',
            ]);
            expect(titles(rows[1])).toEqual([
                'Le Dernier Phare',
                'Brigade Nord',
                'Cendres',
            ]);
            expect(
                [...rows[1].querySelectorAll('.actor-card--off')].map((card) =>
                    card
                        .querySelector('.actor-card__title')
                        ?.textContent?.trim()
                )
            ).toEqual(['Cendres']);
            expect(rows[1].querySelectorAll('.actor-card__iptv')).toHaveLength(
                2
            );
            expect(
                rows[1].querySelectorAll('.actor-card__absent')
            ).toHaveLength(1);
            expect(
                rows[1].querySelector('.actor-view__split')?.textContent
            ).toBe('XTREAM.ACTOR_SPLIT');

            // « Séries · 1 » keeps the series only, in this row alone.
            const kinds =
                rows[1].querySelectorAll<HTMLButtonElement>(
                    '.actor-view__kind'
                );
            expect(kinds).toHaveLength(3);
            kinds[2].click();
            fixture.detectChanges();
            expect(titles(rows[1])).toEqual(['Brigade Nord']);
            expect(kinds[2].getAttribute('aria-pressed')).toBe('true');
            expect(titles(rows[0])).toEqual([
                'Le Dernier Phare',
                'Brigade Nord',
            ]);

            const clicked = jest.fn();
            fixture.componentInstance.itemClicked.subscribe(clicked);
            rows[1]
                .querySelector<HTMLButtonElement>('.actor-card__open')
                ?.click();
            expect(clicked).toHaveBeenCalledWith(
                expect.objectContaining({ tmdbId: 2 })
            );

            // A newer answer about her leaves the pill; somebody else: « Tout ».
            const kept = [7701, 7702].map((tmdbId) => {
                fixture.componentRef.setInput('profile', { ...mara, tmdbId });
                fixture.detectChanges();
                return kinds[2].getAttribute('aria-pressed');
            });
            expect(kept).toEqual(['true', 'false']);
        });

        // 5-ACTEUR-RETOUR-EN-HAUT-F4: a Back from a film opened the page at
        // its top, on « Tout », the biography cut.
        describe('left for a film', () => {
            const person = signal({ ...mara, biography: 'Née à Lyon.' });
            const waits = signal<'person' | 'accounts' | null>(null);

            @Component({
                imports: [ActorViewComponent],
                template: `<app-actor-view
                    [profile]="waits() === 'person' ? null : person()"
                    [items]="items"
                    [isLoading]="waits() === 'person'"
                    [isMatching]="waits() === 'accounts'"
                    [showAvailabilityFilter]="true"
                    scope="global"
                />`,
            })
            class ActorPage {
                readonly items = items;
                readonly person = person;
                readonly waits = waits;
            }
            @Component({ template: '' })
            class FilmPage {}

            let harness: RouterTestingHarness;
            const settle = async () => {
                await new Promise((resolve) => setTimeout(resolve, 5));
                harness.detectChanges();
            };
            const go = async (to: 'actor' | 'film' | 'back') => {
                if (to === 'back') TestBed.inject(Location).back();
                else await harness.navigateByUrl(`/${to}`);
                await settle();
            };
            const all = (selector: string) =>
                Array.from(
                    harness.routeNativeElement?.querySelectorAll<HTMLElement>(
                        selector
                    ) ?? []
                );
            const kinds = () => all('.actor-view__kind');
            /** Its top, « Dans ton IPTV » aside, the pills, the biography. */
            const place = () => [
                all('.actor-view')[0]?.scrollTop,
                all('.actor-view__cards--rail')[0]?.scrollLeft,
                kinds().map((kind) => kind.getAttribute('aria-pressed')),
                all('.actor-view__bio--open').length,
            ];
            const top = [
                0,
                0,
                ['true', 'false', 'false', 'true', 'false', 'false'],
                0,
            ];
            const left = [
                640,
                90,
                ['false', 'false', 'true', 'false', 'true', 'false'],
                1,
            ];
            const move = () => {
                kinds()[2].click();
                kinds()[4].click();
                harness.routeDebugElement
                    ?.query(By.directive(ActorViewComponent))
                    .componentInstance.toggleBio();
                harness.detectChanges();
                all('.actor-view')[0].scrollTop = 640;
                all('.actor-view__cards--rail')[0].scrollLeft = 90;
            };

            beforeEach(async () => {
                waits.set(null);
                TestBed.configureTestingModule({
                    imports: [TranslateModule.forRoot()],
                    providers: [
                        provideRouter([
                            { path: 'actor', component: ActorPage },
                            { path: 'film', component: FilmPage },
                        ]),
                    ],
                });
                TestBed.inject(Router).setUpLocationChangeListener();
                harness = await RouterTestingHarness.create('/actor');
                await settle();
            });

            it('gives each Back the place its own visit was left at, a new visit the top', async () => {
                expect(place()).toEqual(top);
                move();
                expect(place()).toEqual(left);
                await go('film');
                await go('back');
                expect(place()).toEqual(left);

                await go('film');
                await go('actor');
                expect(place()).toEqual(top);
                await go('back');
                await go('back');
                expect(place()).toEqual(left);

                // Once: an answer come later leaves the page to the viewer.
                all('.actor-view')[0].scrollTop = 100;
                person.update((known) => ({ ...known }));
                await settle();
                expect(place()[0]).toBe(100);
            });

            it('waits for what it shows, and leaves the TV its own way', async () => {
                move();
                for (const wait of ['person', 'accounts'] as const) {
                    await go('film');
                    waits.set(wait);
                    await go('back');
                    waits.set(null);
                    await settle();
                    expect(place()).toEqual(left);
                }
                document.documentElement.classList.add('tv-shell');
                await go('film');
                await go('back');
                document.documentElement.classList.remove('tv-shell');
                expect(place()).toEqual(top);
            });
        });

        // DEFAUT-ACTEUR-ROND-SANS-FIN: without a person the page was blank.
        // 5-ACTEUR-PAGE-VIDE-ATTEND-INTERNET-F6: a spinner alone until TMDB
        // answered, at each first visit.
        it('draws whom was clicked on at once, says the person did not come once its spinner ends, and moves neither the photo nor the name when they do', () => {
            const fixture = render({
                profile: null,
                items: [],
                isLoading: true,
                origin: { mediaType: 'movie', tmdbId: 3 },
            });
            const root: Element = fixture.nativeElement;
            /** The page's pieces, in their order. */
            const pieces = () =>
                Array.from(
                    root.querySelectorAll(
                        '.actor-view > *, .actor-view__meta > *'
                    ),
                    (piece) =>
                        (piece.classList[0] ?? piece.localName).replace(
                            'actor-view__',
                            ''
                        )
                );
            const face = () =>
                [
                    root.querySelector<HTMLImageElement>(
                        'img.actor-view__photo'
                    ),
                    root.querySelector('h1'),
                ] as const;
            const busy = () =>
                root.querySelector('.actor-view')?.getAttribute('aria-busy');
            const said = () => [
                root.querySelectorAll('mat-spinner').length,
                root.querySelector('.actor-view__failed')?.textContent?.trim(),
            ];
            const set = (inputs: Record<string, unknown>) => {
                for (const [name, value] of Object.entries(inputs))
                    fixture.componentRef.setInput(name, value);
                fixture.detectChanges();
            };
            // Opened by its address: nobody is known yet.
            expect(said()).toEqual([1, undefined]);
            expect(pieces()).toEqual(['bar-mark', 'loading']);

            const photoUrl = 'https://image.tmdb.org/t/p/w185/mara.jpg';
            set({ known: { name: mara.name, photoUrl } });
            const [photo, name] = face();
            expect(photo?.src).toBe(photoUrl);
            expect(name?.textContent).toBe(mara.name);
            expect(said()).toEqual([1, undefined]);
            expect(busy()).toBe('true');
            // The lines over the name keep their places.
            const over = ['bar-mark', 'origin-art', 'from', 'header', 'career'];
            expect(pieces()).toEqual([...over, 'h1', 'loading']);

            set({ isLoading: false, failed: true });
            expect(said()).toEqual([0, 'XTREAM.ACTOR_LOAD_FAILED']);
            expect(busy()).toBeNull();
            expect(pieces()).toEqual([...over, 'h1', 'loading']);

            const career = { since: 2004, roles: 3, directed: 0 };
            set({ profile: { ...mara, photoUrl, career }, items });
            set({ failed: false });
            expect(said()).toEqual([0, undefined]);
            const laidOver = /^(origin-veil|origin-note)$/;
            expect(pieces().filter((piece) => !laidOver.test(piece))).toEqual([
                ...over,
                'h1',
                'bio',
                'row',
            ]);
            // The very same photo and name: neither blinks.
            expect(face().map((node, i) => node === [photo, name][i])).toEqual([
                true,
                true,
            ]);
        });

        it('says nothing of the IPTV while it is not known', () => {
            const element = render({ showAvailabilityFilter: false })
                .nativeElement as HTMLElement;

            expect(element.querySelectorAll('.actor-view__row')).toHaveLength(
                1
            );
            expect(titles(element)).toEqual([
                'Le Dernier Phare',
                'Brigade Nord',
                'Cendres',
            ]);
            expect(element.querySelector('.actor-card--off')).toBeNull();
            expect(element.querySelector('.actor-card__dispo')).toBeNull();
        });

        // A2b: « ▶ Lire » under « Dans ton IPTV » on each card the IPTV has
        // (`.i1-dispo .btn`); the card itself still only opens the title.
        it('offers « ▶ Lire » on each card the IPTV has', () => {
            const fixture = render({ showAvailabilityFilter: true });
            const element = fixture.nativeElement as HTMLElement;
            const rows = element.querySelectorAll('.actor-view__row');
            const plays =
                rows[1].querySelectorAll<HTMLButtonElement>(
                    '.actor-card__play'
                );

            expect(plays).toHaveLength(2);
            expect(plays[0].textContent?.trim()).toBe('XTREAM.ACTOR_PLAY');
            expect(
                plays[0]
                    .closest('.actor-card')
                    ?.querySelector('.actor-card__title')
                    ?.textContent?.trim()
            ).toBe('Le Dernier Phare');
            expect(
                rows[1].querySelector('.actor-card--off .actor-card__play')
            ).toBeNull();
            expect(rows[0].querySelectorAll('.actor-card__play')).toHaveLength(
                2
            );

            const played = jest.fn();
            const opened = jest.fn();
            fixture.componentInstance.playClicked.subscribe(played);
            fixture.componentInstance.itemClicked.subscribe(opened);
            plays[1].click();
            expect(played).toHaveBeenCalledWith(
                expect.objectContaining({ tmdbId: 2 })
            );
            expect(opened).not.toHaveBeenCalled();
        });

        // A2b: « ▶ Reprendre « Le Dernier Phare » » in the head (`.i1-actions
        // .btn`): the film started most recently — never « 62 % vu ».
        it('offers to resume the film started most recently, without a figure', () => {
            const fixture = render({
                showAvailabilityFilter: true,
                items: [
                    item(3, 'Le Dernier Phare', {
                        popularity: 50,
                        available: true,
                        progress: 62,
                        playedAt: 300,
                    }),
                    item(4, 'Frontière Sud', {
                        popularity: 40,
                        available: true,
                        progress: 20,
                        playedAt: 100,
                    }),
                    item(1, 'Cendres', { popularity: 2 }),
                ],
            });
            const element = fixture.nativeElement as HTMLElement;
            const resume = element.querySelector<HTMLButtonElement>(
                '.actor-view__header .actor-view__resume'
            );

            expect(resume?.textContent?.trim()).toBe('XTREAM.ACTOR_RESUME');
            expect(
                element.querySelector('.actor-view__header')?.textContent
            ).not.toMatch(/\d\s*%/);
            const played = jest.fn();
            fixture.componentInstance.playClicked.subscribe(played);
            resume?.click();
            expect(played).toHaveBeenCalledWith(
                expect.objectContaining({ tmdbId: 3 })
            );

            // Nothing started: no button.
            fixture.componentRef.setInput('items', items);
            fixture.detectChanges();
            expect(element.querySelector('.actor-view__resume')).toBeNull();
        });

        // C145 d2 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur
        // possible ect »): each button that opens a title's sheet — its card,
        // « ▶ Lire », « ▶ Reprendre » — asks for it ahead, at once if pressed.
        it('asks ahead for the sheet each of its buttons opens', () => {
            const fixture = render({
                showAvailabilityFilter: true,
                items: [
                    item(3, 'Le Dernier Phare', {
                        popularity: 50,
                        available: true,
                        progress: 62,
                        playedAt: 300,
                    }),
                ],
            });
            const element = fixture.nativeElement as HTMLElement;
            const asked: [number, boolean][] = [];
            fixture.componentInstance.itemPrefetch.subscribe(
                ({ item, urgent }) => asked.push([item.tmdbId, urgent])
            );

            for (const selector of [
                '.actor-view__resume',
                '.actor-card__open',
                '.actor-card__play',
            ]) {
                const press = new Event('pointerdown');
                Object.defineProperty(press, 'button', { value: 0 });
                Object.defineProperty(press, 'isPrimary', { value: true });
                element.querySelector(selector)?.dispatchEvent(press);
            }

            expect(asked).toEqual([
                [3, true],
                [3, true],
                [3, true],
            ]);
        });

        // A4: « Sur le disque », « Nouveau », the bar, « vu » — no number.
        it('marks the disk, the new, the bar and « vu » on the cards', () => {
            const element = render({
                showAvailabilityFilter: true,
                items: [
                    item(3, 'Le Dernier Phare', {
                        popularity: 50,
                        available: true,
                        progress: 62,
                    }),
                    item(2, 'Brigade Nord', {
                        mediaType: 'tv',
                        popularity: 30,
                        available: true,
                        isNew: true,
                    }),
                    item(4, 'Frontière Sud', {
                        popularity: 20,
                        available: true,
                        onDisk: true,
                        isNew: true,
                    }),
                    item(5, 'Les Nuits de Corail', {
                        popularity: 10,
                        year: 2024,
                        character: 'Marthe Kessler',
                        available: true,
                        watched: true,
                        progress: 98,
                    }),
                ],
            }).nativeElement as HTMLElement;
            const row = element.querySelectorAll('.actor-view__row')[1];
            const card = (title: string) =>
                [...row.querySelectorAll<HTMLElement>('.actor-card')].find(
                    (node) =>
                        node
                            .querySelector('.actor-card__title')
                            ?.textContent?.trim() === title
                ) as HTMLElement;
            const text = (node: Element | null) => node?.textContent?.trim();

            const started = card('Le Dernier Phare');
            expect(
                started.querySelector<HTMLElement>('.actor-card__bar i')?.style
                    .width
            ).toBe('62%');
            expect(started.querySelector('.actor-card__badge')).toBeNull();
            expect(
                text(
                    card('Brigade Nord').querySelector(
                        '.actor-card__badge--new'
                    )
                )
            ).toBe('XTREAM.ACTOR_NEW');
            const disk = card('Frontière Sud');
            expect(disk.querySelectorAll('.actor-card__badge')).toHaveLength(1);
            expect(text(disk.querySelector('.actor-card__badge--disk'))).toBe(
                'XTREAM.ACTOR_ON_DISK'
            );
            const seen = card('Les Nuits de Corail');
            expect(text(seen.querySelector('.actor-card__watched'))).toBe(
                'XTREAM.ACTOR_WATCHED'
            );
            expect(seen.querySelector('.actor-card__bar')).toBeNull();
            expect(element.textContent).not.toMatch(/\d\s*%/);
        });

        // A5 (frame 1): the title the viewer came from — its backdrop behind
        // the head, « Distribution de X · rôle : Y · 2e nom de l'affiche »,
        // and « D'où tu viens » on its card, before any other mark.
        it('keeps the title the viewer came from behind the page', () => {
            const element = render({
                showAvailabilityFilter: true,
                origin: { mediaType: 'movie', tmdbId: 3 },
                items: [
                    item(3, 'Le Dernier Phare', {
                        popularity: 50,
                        available: true,
                        character: 'Inès Garnier',
                        billing: 2,
                        backdropUrl:
                            'https://image.tmdb.org/t/p/w1280/phare.jpg',
                        onDisk: true,
                    }),
                    item(3, 'Phare (série)', {
                        mediaType: 'tv',
                        popularity: 30,
                        available: true,
                    }),
                ],
            }).nativeElement as HTMLElement;

            const art = element.querySelector<HTMLElement>(
                '.actor-view__origin-art'
            );
            expect(art?.style.backgroundImage).toContain('phare.jpg');
            expect(
                element.querySelector('.actor-view__origin-note')?.textContent
            ).toContain('XTREAM.ACTOR_FROM_BACKDROP');
            const line = element.querySelector('.actor-view__from');
            expect(line?.textContent).toContain('XTREAM.ACTOR_FROM_CAST');
            expect(line?.querySelector('b')?.textContent?.trim()).toBe(
                'Le Dernier Phare'
            );
            expect(line?.textContent).toContain('XTREAM.ACTOR_FROM_ROLE');
            expect(line?.textContent).toContain('XTREAM.ACTOR_FROM_BILLED');
            // Its card in both rows, the series of the same id not.
            const marked = [
                ...element.querySelectorAll('.actor-card__badge--origin'),
            ].map((badge) =>
                badge
                    .closest('.actor-card')
                    ?.querySelector('.actor-card__title')
                    ?.textContent?.trim()
            );
            expect(marked).toEqual(['Le Dernier Phare', 'Le Dernier Phare']);
            expect(
                element.querySelector('.actor-card__badge--disk')
            ).toBeNull();
        });

        // Seen in the exe on 20 Nov 2026: « Équipe de Allen ». In French the
        // « de » elides before a vowel and the title follows the apostrophe.
        it('reads « Équipe d’Allen », and « Distribution de Le Dernier Phare » with its space', () => {
            const line = (
                title: string,
                rest: Partial<ActorViewItem>
            ): string => {
                TestBed.configureTestingModule({
                    imports: [ActorViewComponent, TranslateModule.forRoot()],
                });
                const translate = TestBed.inject(TranslateService);
                translate.setTranslation('fr', {
                    XTREAM: {
                        ACTOR_FROM_CAST: 'Distribution de',
                        ACTOR_FROM_CAST_ELIDED: "Distribution d'",
                        ACTOR_FROM_CREW: 'Équipe de',
                        ACTOR_FROM_CREW_ELIDED: "Équipe d'",
                    },
                });
                translate.use('fr');
                const fixture = TestBed.createComponent(ActorViewComponent);
                fixture.componentRef.setInput('profile', mara);
                fixture.componentRef.setInput('items', [item(7, title, rest)]);
                fixture.componentRef.setInput('origin', {
                    mediaType: 'movie',
                    tmdbId: 7,
                });
                fixture.detectChanges();
                const text = (
                    fixture.nativeElement as HTMLElement
                ).querySelector('.actor-view__from')?.textContent;
                TestBed.resetTestingModule();
                return (text ?? '').replace(/\s+/g, ' ').trim();
            };

            expect(line('Allen', { crewJob: 'Director' })).toBe(
                "Équipe d'Allen"
            );
            expect(line('Insecure', {})).toBe("Distribution d'Insecure");
            expect(line('Le Dernier Phare', {})).toBe(
                'Distribution de Le Dernier Phare'
            );
            expect(line('Harry et Sally', { crewJob: 'Director' })).toBe(
                'Équipe de Harry et Sally'
            );
        });

        it('draws the stand-in, or nothing, when the backdrop or the title is missing', () => {
            const drawn = render({
                origin: { mediaType: 'movie', tmdbId: 3 },
            }).nativeElement as HTMLElement;
            expect(
                drawn.querySelector('.actor-view__origin-art--drawn')
            ).not.toBeNull();
            TestBed.resetTestingModule();

            for (const origin of [null, { mediaType: 'movie', tmdbId: 99 }]) {
                const none = render({ origin }).nativeElement as HTMLElement;
                expect(
                    none.querySelector('.actor-view__origin-art')
                ).toBeNull();
                expect(none.querySelector('.actor-view__from')).toBeNull();
                expect(
                    none.querySelector('.actor-card__badge--origin')
                ).toBeNull();
                TestBed.resetTestingModule();
            }
        });

        it('waits for the match of every account before drawing a card', () => {
            const element = render({
                showAvailabilityFilter: true,
                showScopeToggle: true,
                scope: 'global',
                isMatching: true,
            }).nativeElement as HTMLElement;

            expect(element.querySelector('mat-spinner')).not.toBeNull();
            expect(element.querySelector('.actor-card')).toBeNull();
            // The scope stays at hand, to go back to this account.
            expect(element.querySelectorAll('.actor-view__scope')).toHaveLength(
                2
            );
        });
    });
});
