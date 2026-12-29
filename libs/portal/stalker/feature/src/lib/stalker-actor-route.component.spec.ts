import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { of } from 'rxjs';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import {
    CatalogTitleMatchService,
    TmdbEnrichmentService,
    announceContentLanguageChange,
} from '@iptvnator/services';
import type { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import { ActorPagePlaces } from '@iptvnator/ui/shared-portals';
import { StalkerActorRouteComponent } from './stalker-actor-route.component';

const person = {
    id: 287,
    name: 'Test Actor',
    combined_credits: {
        cast: [
            {
                id: 550,
                media_type: 'movie',
                title: 'Synthetic Film',
                release_date: '1999-10-15',
            },
        ],
    },
};

const match = (): CatalogTitleMatch => ({
    queryTitle: 'Synthetic Film',
    playlistId: 'pl-de',
    playlistName: 'Portail DE',
    categoryId: 7,
    xtreamId: 42,
    type: 'movie',
    trailingYear: null,
});

const settle = async () => {
    for (let round = 0; round < 3; round++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        TestBed.tick();
    }
};

describe('StalkerActorRouteComponent', () => {
    let matchTitles: jest.Mock;

    function create(
        details: object = person,
        back: object | null = null
    ): StalkerActorRouteComponent {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: ActivatedRoute,
                    useValue: {
                        params: of({ personId: '287' }),
                        snapshot: { params: { personId: '287' } },
                    },
                },
                { provide: Router, useValue: { navigate: jest.fn() } },
                { provide: ActorPagePlaces, useValue: { back } },
                {
                    provide: WorkspaceBackNavigationService,
                    useValue: { back: jest.fn() },
                },
                {
                    provide: TmdbEnrichmentService,
                    useValue: {
                        getPersonDetails: jest.fn().mockResolvedValue(details),
                    },
                },
                {
                    provide: CatalogTitleMatchService,
                    useValue: { isAvailable: true, matchTitles },
                },
            ],
        });
        TestBed.overrideComponent(StalkerActorRouteComponent, {
            set: { template: '', imports: [] },
        });
        const fixture = TestBed.createComponent(StalkerActorRouteComponent);
        fixture.detectChanges();
        return fixture.componentInstance;
    }

    beforeEach(() => {
        matchTitles = jest.fn().mockResolvedValue([match()]);
    });

    // Hugo, 17 Nov 2026 at 20:28-20:30: a film the library holds only in
    // German shown « dans votre bibliothèque », and the change shows at once.
    // Opened by a Back that left it on « Tous les comptes »
    // (5-ACTEUR-RETOUR-EN-HAUT-F4), it is there without a click.
    it('reads the library matches again when "French content only" changes, a Back’s « Tous les comptes » included', async () => {
        const page = create(person, { scope: 'global' });
        await settle();
        expect(page.items()[0].available).toBe(true);

        matchTitles.mockResolvedValue([]);
        announceContentLanguageChange();
        TestBed.tick();
        expect(page.items()[0].available).toBe(true);
        await settle();

        expect(matchTitles).toHaveBeenCalledTimes(2);
        expect(page.items()[0].available).toBe(false);
    });

    it('drops matches kept aside, and reads them again when "All portals" opens', async () => {
        const page = create();
        await settle();
        page.onScopeChanged('global');
        await settle();
        page.onScopeChanged('portal');

        matchTitles.mockResolvedValue([]);
        announceContentLanguageChange();
        TestBed.tick();
        await settle();
        expect(matchTitles).toHaveBeenCalledTimes(1);

        page.onScopeChanged('global');
        await settle();
        expect(matchTitles).toHaveBeenCalledTimes(2);
        expect(page.items()[0].available).toBe(false);
    });

    // A2b: under « Tous les portails », « ▶ Lire » opens the Xtream sheet of
    // the account that has the title and asks it to play; a click on the
    // card opens the same sheet only.
    it('plays a title another account has from « ▶ Lire »', async () => {
        const page = create();
        await settle();
        page.onScopeChanged('global');
        await settle();
        const navigate = TestBed.inject(Router).navigate as jest.Mock;
        const sheet = ['/workspace/xtreams', 'pl-de', 'vod', 7, 42];

        page.openItem(page.items()[0]);
        expect(navigate.mock.lastCall).toEqual([sheet]);

        page.playItem(page.items()[0]);
        expect(navigate.mock.lastCall).toEqual([
            sheet,
            { state: { playOnArrival: true } },
        ]);
    });

    // 3R-TENDANCES-TITRE-FR-EN-F5 (Hugo, 10 Dec 2026 at 15:00: « on a
    // toujours un problème sur les noms anglais-français des films et
    // séries »): an Xtream account naming the film in English still has it.
    it('finds a credit under « Tous les portails » by its original title', async () => {
        matchTitles.mockResolvedValue([
            { ...match(), queryTitle: 'The Odyssey', xtreamId: 7 },
        ]);
        const page = create({
            id: 287,
            name: 'Test Actor',
            combined_credits: {
                cast: [
                    {
                        id: 1,
                        media_type: 'movie',
                        title: "L'Odyssée",
                        original_title: 'The Odyssey',
                        release_date: '2026-07-17',
                    },
                ],
            },
        });
        await settle();

        page.onScopeChanged('global');
        await settle();

        expect(matchTitles).toHaveBeenCalledWith(["L'Odyssée", 'The Odyssey']);
        expect(page.items()[0].available).toBe(true);
        page.openItem(page.items()[0]);
        expect(
            (TestBed.inject(Router).navigate as jest.Mock).mock.lastCall
        ).toEqual([['/workspace/xtreams', 'pl-de', 'vod', 7, 7]]);
    });

    it('plays nothing the accounts lack, nor from « Ce portail »', async () => {
        const page = create();
        await settle();
        const navigate = TestBed.inject(Router).navigate as jest.Mock;

        page.playItem(page.items()[0]);
        matchTitles.mockResolvedValue([]);
        page.onScopeChanged('global');
        await settle();
        page.playItem(page.items()[0]);

        expect(navigate).not.toHaveBeenCalled();
    });

    it('reads nothing on a change before any library match', async () => {
        create();
        await settle();

        announceContentLanguageChange();
        TestBed.tick();
        await settle();

        expect(matchTitles).not.toHaveBeenCalled();
    });
});
