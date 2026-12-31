import type {
    XtreamApiService,
    XtreamCredentials,
} from '../services/xtream-api.service';

/**
 * 3R-FICHE-HORS-LIGNE-F5: a sheet's own retry, by itself (offline, the PC or
 * the provider silent) — its failure has no toast; the sheet's line says why.
 * DEFAUT-FICHE-D-AVANCE-MESSAGE-ERREUR-F3: and a sheet asked ahead — a card
 * hovered, or pressed by a finger that only scrolls: nobody opened it.
 */
export const QUIET_DETAIL_REQUEST = { suppressErrorLog: true } as const;

type DetailApi = Pick<XtreamApiService, 'getVodInfo' | 'getSeriesInfo'>;

/** A film's detail: asked quietly for a retry or ahead, else as always. */
export function askVodInfo(
    api: DetailApi,
    credentials: XtreamCredentials,
    params: { readonly vodId: string; readonly quiet?: boolean }
) {
    return params.quiet
        ? api.getVodInfo(credentials, params.vodId, QUIET_DETAIL_REQUEST)
        : api.getVodInfo(credentials, params.vodId);
}

/** A series' detail: asked quietly for a retry or ahead, else as always. */
export function askSeriesInfo(
    api: DetailApi,
    credentials: XtreamCredentials,
    params: { readonly serialId: string; readonly quiet?: boolean }
) {
    return params.quiet
        ? api.getSeriesInfo(credentials, params.serialId, QUIET_DETAIL_REQUEST)
        : api.getSeriesInfo(credentials, params.serialId);
}
