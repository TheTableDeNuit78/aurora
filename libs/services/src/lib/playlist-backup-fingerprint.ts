import type { PlaylistBackupEntry } from '@iptvnator/shared/interfaces';

/**
 * The same account on two devices: what says so, whatever its id or its name
 * on each. Out of `playlist-backup.service.ts` (the mobile app, 4.2): the
 * phone finds its own accounts in Hugo's Firebase backup with the very rule
 * the import of a file follows.
 */
export function backupEntryFingerprint(entry: PlaylistBackupEntry): string {
    switch (entry.portalType) {
        case 'xtream':
            return xtreamFingerprint(
                entry.connection.serverUrl,
                entry.connection.username
            );
        case 'stalker':
            return stalkerFingerprint(
                entry.connection.portalUrl,
                entry.connection.macAddress
            );
        case 'm3u':
        default:
            return entry.source.url
                ? m3uUrlFingerprint(entry.source.url)
                : m3uRawFingerprint(entry.source.rawM3u);
    }
}

export function xtreamFingerprint(serverUrl: string, username: string): string {
    return ['xtream', normalizeUrlIdentity(serverUrl), username.trim()].join(
        '|'
    );
}

export function stalkerFingerprint(
    portalUrl: string,
    macAddress: string
): string {
    return [
        'stalker',
        normalizeUrlIdentity(portalUrl),
        macAddress.trim().toLowerCase(),
    ].join('|');
}

export function m3uUrlFingerprint(url: string): string {
    return ['m3u', 'url', normalizeUrlIdentity(url)].join('|');
}

/** A list with no address: its own text. */
export function m3uRawFingerprint(rawM3u: string): string {
    const canonical = rawM3u.replace(/\r\n?/g, '\n').trim();
    return ['m3u', 'raw', textHash(canonical)].join('|');
}

export function normalizeUrlIdentity(value: string): string {
    const trimmed = value.trim();

    if (!trimmed) {
        return '';
    }

    try {
        const url = new URL(trimmed);
        const pathname =
            url.pathname === '/'
                ? '/'
                : url.pathname.replace(/\/+$/, '') || '/';

        return `${url.protocol.toLowerCase()}//${url.host.toLowerCase()}${pathname}${url.search}${url.hash}`;
    } catch {
        return trimmed.toLowerCase();
    }
}

/** FNV-1a, 32 bits: tells two texts apart, protects nothing. */
export function textHash(value: string): string {
    let hash = 0x811c9dc5;

    for (let index = 0; index < value.length; index += 1) {
        hash ^= value.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193);
    }

    return (hash >>> 0).toString(16);
}
