import {
    createEnvironmentInjector,
    EnvironmentInjector,
    runInInjectionContext,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    ActivatedRoute,
    ActivatedRouteSnapshot,
    convertToParamMap,
} from '@angular/router';

type WritableSnapshot = {
    -readonly [K in keyof ActivatedRouteSnapshot]: ActivatedRouteSnapshot[K];
};
import { BehaviorSubject } from 'rxjs';
import {
    queryParamSignal,
    routeParamSignal,
    workspacePortalCommands,
} from './portal-route.utils';

describe('portal-route.utils', () => {
    it('builds commands for the portal a nested route belongs to', () => {
        const actorRoute = {
            pathFromRoot: [
                { snapshot: { params: {}, paramMap: convertToParamMap({}) } },
                {
                    snapshot: {
                        params: { id: 'playlist-1' },
                        paramMap: convertToParamMap({ id: 'playlist-1' }),
                    },
                },
                {
                    snapshot: {
                        params: { personId: '287' },
                        paramMap: convertToParamMap({ personId: '287' }),
                    },
                },
            ],
        } as unknown as ActivatedRoute;
        const outsidePortal = {
            pathFromRoot: [
                { snapshot: { params: {}, paramMap: convertToParamMap({}) } },
            ],
        } as unknown as ActivatedRoute;

        expect(workspacePortalCommands(actorRoute, 'xtreams')).toEqual([
            '/workspace',
            'xtreams',
            'playlist-1',
        ]);
        expect(
            workspacePortalCommands(actorRoute, 'stalker', 'series')
        ).toEqual(['/workspace', 'stalker', 'playlist-1', 'series']);
        expect(workspacePortalCommands(outsidePortal, 'xtreams')).toBeNull();
    });

    it('creates normalized query-param signals', () => {
        TestBed.configureTestingModule({});

        const parentInjector = TestBed.inject(EnvironmentInjector);
        const childInjector = createEnvironmentInjector([], parentInjector);
        const queryParams$ = new BehaviorSubject(
            convertToParamMap({
                q: ' Matrix ',
                refresh: '42',
            })
        );
        const route = {
            snapshot: {
                data: {},
                queryParamMap: convertToParamMap({
                    q: ' Matrix ',
                    refresh: '42',
                }),
            },
            queryParamMap: queryParams$.asObservable(),
        } as unknown as ActivatedRoute;

        const searchTerm = runInInjectionContext(childInjector, () =>
            queryParamSignal(route, 'q', (value) =>
                (value ?? '').trim().toLowerCase()
            )
        );
        const refreshToken = runInInjectionContext(childInjector, () =>
            queryParamSignal(route, 'refresh', (value) => value ?? '')
        );

        expect(searchTerm()).toBe('matrix');
        expect(refreshToken()).toBe('42');

        queryParams$.next(
            convertToParamMap({
                q: 'Alien',
                refresh: '84',
            })
        );

        expect(searchTerm()).toBe('alien');
        expect(refreshToken()).toBe('84');

        childInjector.destroy();
    });

    it('creates route-param signals that react to current route param changes', () => {
        TestBed.configureTestingModule({});

        const parentInjector = TestBed.inject(EnvironmentInjector);
        const childInjector = createEnvironmentInjector([], parentInjector);
        const paramMap$ = new BehaviorSubject(
            convertToParamMap({
                id: 'playlist-1',
            })
        );
        const route = {
            snapshot: {
                data: {},
                paramMap: convertToParamMap({
                    id: 'playlist-1',
                }),
                params: {
                    id: 'playlist-1',
                },
            },
            paramMap: paramMap$.asObservable(),
        } as unknown as ActivatedRoute;

        const playlistId = runInInjectionContext(childInjector, () =>
            routeParamSignal(route, 'id', (value) => value ?? '')
        );

        expect(playlistId()).toBe('playlist-1');

        const snapshot = route.snapshot as WritableSnapshot;
        snapshot.paramMap = convertToParamMap({
            id: 'playlist-2',
        });
        snapshot.params = {
            id: 'playlist-2',
        };
        paramMap$.next(
            convertToParamMap({
                id: 'playlist-2',
            })
        );

        expect(playlistId()).toBe('playlist-2');

        childInjector.destroy();
    });

    it('creates route-param signals that react to ancestor route param changes', () => {
        TestBed.configureTestingModule({});

        const parentInjector = TestBed.inject(EnvironmentInjector);
        const childInjector = createEnvironmentInjector([], parentInjector);
        const parentParamMap$ = new BehaviorSubject(
            convertToParamMap({
                id: 'playlist-1',
            })
        );
        const childParamMap$ = new BehaviorSubject(convertToParamMap({}));
        const parentRoute = {
            snapshot: {
                data: {},
                paramMap: convertToParamMap({
                    id: 'playlist-1',
                }),
                params: {
                    id: 'playlist-1',
                },
            },
            paramMap: parentParamMap$.asObservable(),
        } as unknown as ActivatedRoute;
        const route = {
            snapshot: {
                data: {},
                paramMap: convertToParamMap({}),
                params: {},
            },
            paramMap: childParamMap$.asObservable(),
            pathFromRoot: [] as ActivatedRoute[],
        } as ActivatedRoute & {
            pathFromRoot: ActivatedRoute[];
        };
        route.pathFromRoot = [parentRoute, route];

        const playlistId = runInInjectionContext(childInjector, () =>
            routeParamSignal(route, 'id', (value) => value ?? '')
        );

        expect(playlistId()).toBe('playlist-1');

        (parentRoute.snapshot as WritableSnapshot).paramMap = convertToParamMap(
            {
                id: 'playlist-2',
            }
        );
        (parentRoute.snapshot as ActivatedRoute['snapshot']).params = {
            id: 'playlist-2',
        };
        parentParamMap$.next(
            convertToParamMap({
                id: 'playlist-2',
            })
        );

        expect(playlistId()).toBe('playlist-2');

        childInjector.destroy();
    });
});
