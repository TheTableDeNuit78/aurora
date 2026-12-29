import {
    phoneApp,
    SOURCE_SYNC_CAPABILITY,
    type SourceServerConnection,
    type ServerInstanceInfo,
} from '@iptvnator/shared/interfaces';

export const CONNECTION_KEY = 'iptvnator:source-server';
export const DISABLED_KEY = 'iptvnator:source-server-disabled';
const INCOMPATIBLE = 'SOURCE_SYNC.INCOMPATIBLE';
const OFFLINE = 'SOURCE_SYNC.OFFLINE';
let selected: SourceServerConnection | null = null;
/**
 * The mobile app, 4.51 and 4.52 (Hugo, 23 Dec 2026 at 03:22: « Je ne veux
 * plus du tout que l'application mobile passe par le PC »): the PC the phone
 * app was linked to. Nothing is asked of it any more, but its name stays the
 * name of what the app keeps (its base, its favourites, its history): under
 * another one, the app would open empty.
 */
let left: SourceServerConnection | null = null;
let readFailed = false;
let verificationEpoch = 0;

export const sourceConnection = () => selected;
export const sourceConnectionReadFailed = () => readFailed;
export function markSourceConnectionReadFailed(): void {
    readFailed = true;
}
export const sourceVerificationEpoch = () => verificationEpoch;
export const leftSourceConnection = () => left;
/** Whose local data this page reads: the linked server's, or the PC left. */
export const sourceProfileId = () => (selected ?? left)?.instanceId;
export const sourceProfileName = () =>
    sourceProfileId()
        ? `iptvnator-server:${sourceProfileId()}`
        : readFailed
          ? 'iptvnator-recovery'
          : 'iptvnator';
export const tokenKey = ({ apiUrl, instanceId }: SourceServerConnection) =>
    `iptvnator:server-token:${JSON.stringify([apiUrl, instanceId])}`;

/**
 * C233 a (Hugo, 30 Nov 2026): the server's code is kept on the device — a
 * phone that scanned the PC's QR stays connected once its browser closed.
 * A copy in the tab, where IPTVnator kept it, is newer when there is one
 * (keeping a code clears it), so it is read first.
 */
export function readSourceToken(
    connection: SourceServerConnection
): string | null {
    const key = tokenKey(connection);
    try {
        const inTab = sessionStorage.getItem(key);
        if (inTab !== null) return inTab;
    } catch {
        /* The device's copy below. */
    }
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
}

/** Keeps the server's code on the device (C233 a). */
export function keepSourceToken(
    connection: SourceServerConnection,
    token: string
): void {
    localStorage.setItem(tokenKey(connection), token);
    try {
        sessionStorage.removeItem(tokenKey(connection));
    } catch {
        /* Kept on the device all the same. */
    }
}

/** Forgets the server's code, on the device and in the tab. */
export function forgetSourceToken(connection: SourceServerConnection): void {
    for (const storage of [() => localStorage, () => sessionStorage])
        try {
            storage().removeItem(tokenKey(connection));
        } catch {
            /* Address changes can still succeed when storage is denied. */
        }
}

export function parseSourceConnection(raw: string): SourceServerConnection {
    const connection = JSON.parse(raw) as SourceServerConnection;
    if (
        typeof connection?.apiUrl !== 'string' ||
        typeof connection.instanceId !== 'string' ||
        !connection.instanceId
    )
        throw new Error(INCOMPATIBLE);
    const apiUrl = new URL(connection.apiUrl);
    if (
        !['http:', 'https:'].includes(apiUrl.protocol) ||
        apiUrl.username ||
        apiUrl.password ||
        apiUrl.search ||
        apiUrl.hash
    )
        throw new Error(INCOMPATIBLE);
    return {
        apiUrl: apiUrl.toString().replace(/\/$/, ''),
        instanceId: connection.instanceId,
    };
}

export function assertSourceInstance(
    value: unknown
): asserts value is ServerInstanceInfo & { instanceId: string } {
    const info = value as ServerInstanceInfo;
    if (
        info?.service !== 'iptvnator' ||
        info.apiVersion !== 1 ||
        info.storage !== 'server' ||
        typeof info.instanceId !== 'string' ||
        !info.instanceId ||
        !Array.isArray(info.capabilities) ||
        !info.capabilities.includes(SOURCE_SYNC_CAPABILITY)
    ) {
        throw new Error(INCOMPATIBLE);
    }
}

/** Unreadable, or a server that never answered: the app keeps its own base. */
function readLeftConnection(): SourceServerConnection | null {
    try {
        const saved = localStorage.getItem(CONNECTION_KEY);
        const pc = saved ? parseSourceConnection(saved) : null;
        return pc && !pc.instanceId.startsWith('pending:') ? pc : null;
    } catch {
        return null;
    }
}

/** Runs before Angular constructs storage or reads the source inventory. */
export async function prepareSourceConnection(
    runtimeBackendUrl?: string
): Promise<void> {
    selected = null;
    left = null;
    invalidateSourceVerification();
    readFailed = false;
    // The desktop app reads its own base: only a page its server serves (the
    // phone's) is linked to a server (C572 A).
    if (window.electron) return;
    if (phoneApp()) {
        left = readLeftConnection();
        return;
    }
    try {
        const saved = localStorage.getItem(CONNECTION_KEY);
        if (saved) {
            selected = parseSourceConnection(saved);
            return;
        }
        if (!runtimeBackendUrl || localStorage.getItem(DISABLED_KEY)) return;
    } catch {
        readFailed = true;
        return;
    }
    // Runtime BACKEND_URL is already an API base (including a bare backend
    // in development); only manually entered app URLs gain /api.
    let apiUrl: string;
    try {
        const parsed = new URL(runtimeBackendUrl!, location.href);
        if (
            !['http:', 'https:'].includes(parsed.protocol) ||
            parsed.username ||
            parsed.password ||
            parsed.search ||
            parsed.hash
        )
            throw new Error('Invalid backend URL');
        apiUrl = parsed.toString().replace(/\/$/, '');
    } catch {
        readFailed = true;
        return;
    }
    // A configured same-instance deployment stays in server mode on later failures.
    try {
        const response = await fetch(`${apiUrl}/v1/instance`, {
            signal: AbortSignal.timeout(5000),
            redirect: 'error',
        });
        if (response.status === 404) return;
        if (!response.ok) throw new Error(OFFLINE);
        const instance = (await response.json()) as ServerInstanceInfo;
        if (instance.storage === 'none') return;
        assertSourceInstance(instance);
        selected = { apiUrl, instanceId: instance.instanceId! };
    } catch {
        selected = { apiUrl, instanceId: `pending:${apiUrl}` };
    }
    try {
        // Another tab may have connected or disconnected during discovery.
        if (
            localStorage.getItem(CONNECTION_KEY) ||
            localStorage.getItem(DISABLED_KEY)
        ) {
            await prepareSourceConnection();
            return;
        }
        localStorage.setItem(CONNECTION_KEY, JSON.stringify(selected));
    } catch {
        readFailed = true;
    }
}

export function invalidateSourceVerification(): void {
    verificationEpoch++;
}

export function isSourceBackendRequest(url: string): boolean {
    if (!selected) return false;
    const target = new URL(url, location.href);
    const backend = new URL(selected.apiUrl);
    return (
        target.origin === backend.origin &&
        target.pathname.startsWith(`${backend.pathname.replace(/\/+$/, '')}/`)
    );
}
