import {
    normalizeXtreamServerUrl,
    type AuroraCatalogType,
    type XtreamCategory,
} from '@iptvnator/shared/interfaces';
import type { XtreamCredentials } from '../services/xtream-api.service';

/** Kept under the lists' key; the rows, under `<key>:<part>`. */
export interface KeptHead {
    readonly savedAt: number;
    readonly source: string;
    readonly categories: XtreamCategory[];
    readonly parts: number;
}

export const keyOf = (playlistId: string, type: AuroraCatalogType): string =>
    `provider:${playlistId}:${type}`;

/** Whose lists these are: the account may be edited. Never the password. */
export const sourceOf = ({
    serverUrl,
    username,
}: Pick<XtreamCredentials, 'serverUrl' | 'username'>): string =>
    `${normalizeXtreamServerUrl(serverUrl)} ${username}`;

export function asHead(value: unknown): KeptHead | null {
    const head = value as Partial<KeptHead> | null | undefined;
    return typeof head?.savedAt === 'number' &&
        typeof head.source === 'string' &&
        typeof head.parts === 'number' &&
        head.parts > 0 &&
        Array.isArray(head.categories)
        ? (head as KeptHead)
        : null;
}
