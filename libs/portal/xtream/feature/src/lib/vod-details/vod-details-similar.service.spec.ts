import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MockStore } from '@ngrx/store/testing';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import {
    XtreamHiddenTitlesService,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    CrossPortalSimilarItem,
    CrossPortalSimilarService,
} from '@iptvnator/services';
import {
    normalizeTitleKeys,
    PlaylistMeta,
    TmdbRecommendation,
    XtreamVodInfo,
} from '@iptvnator/shared/interfaces';
import {
    provideXtreamAccounts,
    xtreamAccount,
} from '../other-accounts-similar.testing';
import {
    SimilarLeaveOut,
    VodDetailsSimilarService,
} from './vod-details-similar.service';

// S2-16: TMDB recommends a saga's own films, so « Titres similaires » showed
// them again under « Saga — … » (seen on 23 Nov 2026 in the exe: « Harry
// Potter et l'Ordre du Phénix »). A film the saga row shows leaves this rail.

const rec = (tmdbId: number, title: string): TmdbRecommendation => ({
    tmdbId,
    title,
    year: null,
    posterUrl: null,
});

const RECOMMENDATIONS = [
    rec(1891, "L'Empire contre-attaque"),
    rec(1892, 'Le Retour du Jedi'),
    { ...rec(1893, 'Dune'), originalTitle: 'Dune: Part One' },
];

function inPortal(title: string, xtreamId: number): CrossPortalSimilarItem {
    return {
        title,
        posterUrl: null,
        year: null,
        match: {
            playlistId: 'pl-2',
            playlistName: 'Backup',
            type: 'movie',
            categoryId: 7,
            xtreamId,
        },
    } as CrossPortalSimilarItem;
}

describe('VodDetailsSimilarService', () => {
    afterEach(() => localStorage.clear());

    const setUp = (
        options: {
            crossPortal?: CrossPortalSimilarItem[];
            leaveOut?: SimilarLeaveOut;
            accounts?: string[];
        } = {}
    ) => {
        /** The other accounts answer for what they are asked only. */
        const matchRecommendations = jest.fn(
            async (asked: readonly TmdbRecommendation[]) =>
                (options.crossPortal ?? []).filter((item) =>
                    asked.some(({ title }) => title === item.title)
                )
        );
        TestBed.configureTestingModule({
            providers: [
                VodDetailsSimilarService,
                provideXtreamAccounts(
                    ...(options.accounts ?? ['pl-1', 'pl-2'])
                ),
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: signal({ id: 'pl-1' }),
                        vodStreamsPlaylistId: signal('pl-1'),
                        vodStreams: signal([
                            {
                                stream_id: 2,
                                name: "L'Empire contre-attaque",
                                category_id: '5',
                            },
                            {
                                stream_id: 3,
                                name: 'Le Retour du Jedi',
                                category_id: '5',
                            },
                        ]),
                    },
                },
                {
                    provide: CrossPortalSimilarService,
                    useValue: {
                        isAvailable: true,
                        matchRecommendations,
                        visible: <T>(items: T[]) => items,
                    },
                },
            ],
        });
        const service = TestBed.inject(VodDetailsSimilarService);
        const leaveOut = signal<SimilarLeaveOut>(
            options.leaveOut ?? {
                catalogIds: new Set(),
                keys: new Set(),
                titles: new Set(),
            }
        );
        const vodInfo = signal({
            name: 'La Guerre des étoiles',
            tmdb_recommendations: RECOMMENDATIONS,
        } as XtreamVodInfo);
        service.bind({
            vodInfo,
            routeContentId: signal(1),
            ...(options.leaveOut ? { leaveOut } : {}),
        });
        return { service, leaveOut, vodInfo, matchRecommendations };
    };

    const settle = async () => {
        for (let round = 0; round < 3; round += 1) {
            TestBed.tick();
            await new Promise((resolve) => setTimeout(resolve, 0));
        }
    };

    it('keeps every match when nothing is left out (the rail of before)', async () => {
        const { service } = setUp({ crossPortal: [inPortal('Dune', 9)] });
        await settle();
        expect(service.similarItems().map((item) => item.id)).toEqual([2, 3]);
        expect(
            service.similarInPortals().map((item) => item.match.xtreamId)
        ).toEqual([9]);
    });

    // 5-FICHES-AUTRES-COMPTES-POUR-RIEN-F4: with one account, each sheet
    // searched the whole library for its titles, then threw every answer away.
    it('asks no other account when this one is the only one, until another is added', async () => {
        const { service, matchRecommendations } = setUp({
            accounts: ['pl-1'],
            crossPortal: [inPortal('Dune', 9)],
        });
        const list = async (...accounts: PlaylistMeta[]) => {
            const store = TestBed.inject(MockStore);
            store.overrideSelector(selectAllPlaylistsMeta, accounts);
            store.refreshState();
            await settle();
        };
        const elsewhere = () =>
            service.similarInPortals().map((item) => item.match.xtreamId);
        await settle();
        // Neither a Stalker portal nor an M3U list holds Xtream titles.
        await list(
            xtreamAccount('pl-1'),
            { ...xtreamAccount('stalker'), macAddress: '00:1A:79:00:00:01' },
            { _id: 'm3u', title: 'm3u' } as PlaylistMeta
        );
        expect(matchRecommendations).not.toHaveBeenCalled();
        expect(service.similarItems().map((item) => item.id)).toEqual([2, 3]);

        await list(xtreamAccount('pl-1'), xtreamAccount('pl-2'));
        expect(elsewhere()).toEqual([9]);
        // An account's new name asks nothing again.
        await list(xtreamAccount('pl-1'), {
            ...xtreamAccount('pl-2'),
            title: 'Renamed',
        });
        expect(matchRecommendations).toHaveBeenCalledTimes(1);

        await list(xtreamAccount('pl-1'));
        expect(elsewhere()).toEqual([]);
    });

    it('asks as before while the accounts are not read yet', async () => {
        const { service } = setUp({
            accounts: [],
            crossPortal: [inPortal('Dune', 9)],
        });
        await settle();
        expect(
            service.similarInPortals().map((item) => item.match.xtreamId)
        ).toEqual([9]);
    });

    it("leaves out the saga row's films, in this playlist and the others", async () => {
        const { service } = setUp({
            crossPortal: [
                // The saga shows this card of another account.
                inPortal('Dune', 9),
                // The saga shows its film from this playlist: one card.
                inPortal("L'Empire contre-attaque", 70),
            ],
            leaveOut: {
                catalogIds: new Set([2]),
                keys: new Set(['c2', 'xpl-2-9']),
                titles: new Set([
                    normalizeTitleKeys("L'Empire contre-attaque").exact,
                ]),
            },
        });
        await settle();
        expect(service.similarItems().map((item) => item.id)).toEqual([3]);
        expect(service.similarInPortals()).toEqual([]);
    });

    it('gives the films back when the saga row changes', async () => {
        const { service, leaveOut } = setUp({
            leaveOut: {
                catalogIds: new Set([2]),
                keys: new Set(['c2']),
                titles: new Set(),
            },
        });
        await settle();
        expect(service.similarItems().map((item) => item.id)).toEqual([3]);

        // Another film opens, in no saga.
        leaveOut.set({
            catalogIds: new Set(),
            keys: new Set(),
            titles: new Set(),
        });
        expect(service.similarItems().map((item) => item.id)).toEqual([2, 3]);
    });

    // 3R-SIMILAIRES-TITRE-MASQUE-F3, as the old sheet's rows (D1204).
    it('leaves out a film hidden by hand, here and in the other accounts, until it is shown again', async () => {
        const { service, vodInfo, matchRecommendations } = setUp({
            crossPortal: [inPortal('Dune', 9)],
        });
        const hidden = TestBed.inject(XtreamHiddenTitlesService);
        const shown = () => [
            ...service.similarItems().map((item) => item.id),
            ...service.similarInPortals().map((item) => item.match.xtreamId),
        ];
        await settle();
        expect(shown()).toEqual([2, 3, 9]);

        const jedi = hidden.hide('vod', 'FR - LE RETOUR DU JEDI (1983)');
        // Its original title, the one an English catalog writes.
        hidden.hide('vod', 'EN - Dune: Part One (2021)');
        // A show of that name is not the film.
        hidden.hide('series', "L'Empire contre-attaque");
        await settle();
        expect(shown()).toEqual([2]);

        // A progress write replaces the info: nothing is asked again.
        matchRecommendations.mockClear();
        vodInfo.update((info) => ({ ...info }));
        await settle();
        expect(matchRecommendations).not.toHaveBeenCalled();

        if (jedi) hidden.unhide(jedi);
        await settle();
        expect(shown()).toEqual([2, 3]);
    });
});
