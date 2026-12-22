import { Signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { combineLatest, map, of } from 'rxjs';
import { PortalProvider, PortalRailSection } from './portal-rail-links';

type QueryParamNormalizer<T> = (value: string | null) => T;
type RouteParamNormalizer<T> = (value: string | null) => T;

export function queryParamSignal<T = string>(
    route: ActivatedRoute,
    key: string,
    normalizer?: QueryParamNormalizer<T>
): Signal<T> {
    const normalize =
        normalizer ??
        (((value: string | null) =>
            (value ?? '') as T) as QueryParamNormalizer<T>);

    return toSignal(
        route.queryParamMap.pipe(map((params) => normalize(params.get(key)))),
        {
            initialValue: normalize(route.snapshot.queryParamMap.get(key)),
        }
    );
}

export function routeParamSignal<T = string>(
    route: ActivatedRoute,
    key: string,
    normalizer?: RouteParamNormalizer<T>
): Signal<T> {
    const normalize =
        normalizer ??
        (((value: string | null) =>
            (value ?? '') as T) as RouteParamNormalizer<T>);
    const routeChain =
        Array.isArray(route.pathFromRoot) && route.pathFromRoot.length > 0
            ? route.pathFromRoot
            : [route];

    return toSignal(
        combineLatest(
            routeChain.map(
                (currentRoute) =>
                    currentRoute.paramMap ??
                    of(
                        currentRoute.snapshot.paramMap ??
                            convertToParamMap(
                                currentRoute.snapshot.params ?? {}
                            )
                    )
            )
        ).pipe(map(() => normalize(resolveCurrentRouteParam(route, key)))),
        {
            initialValue: normalize(resolveCurrentRouteParam(route, key)),
        }
    );
}

/**
 * Router commands for the workspace portal that `route` belongs to (the `:id`
 * param of an ancestor), or for one of its sections. Without a section the
 * portal's route config redirects to its default section. Null outside a
 * portal route.
 */
export function workspacePortalCommands(
    route: ActivatedRoute,
    provider: PortalProvider,
    section?: PortalRailSection
): string[] | null {
    const playlistId = resolveCurrentRouteParam(route, 'id');
    if (!playlistId) {
        return null;
    }

    return section
        ? ['/workspace', provider, playlistId, section]
        : ['/workspace', provider, playlistId];
}

function resolveCurrentRouteParam(
    route: ActivatedRoute,
    key: string
): string | null {
    const routeChain =
        Array.isArray(route.pathFromRoot) && route.pathFromRoot.length > 0
            ? route.pathFromRoot
            : [route];

    for (let index = routeChain.length - 1; index >= 0; index -= 1) {
        const currentRoute = routeChain[index];
        const value =
            currentRoute.snapshot.paramMap?.get(key) ??
            currentRoute.snapshot.params?.[key];
        if (value) {
            return value;
        }
    }

    return null;
}
