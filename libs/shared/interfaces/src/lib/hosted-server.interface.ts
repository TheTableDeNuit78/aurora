import type { SourceDefinition } from './source-sync.interface';

export const HOSTED_SERVER_CONTROL = 'hosted-server:control';
export const HOSTED_SERVER_ACCESS_CODE = 'hosted-server:access-code';
/** T3 (C245 b): accounts the phone added or changed, for the PC to take. */
export const HOSTED_MIRROR_INCOMING = 'hosted-mirror:incoming';
/** The PC page's answer: the account ids it wrote. */
export const HOSTED_MIRROR_APPLIED = 'hosted-mirror:applied';
/**
 * T3 step 3: the PC's database took favourites, views or resume points from
 * the phone — the PC page reloads what shows them.
 */
export const HOSTED_MIRROR_WATCHED_CHANGED = 'hosted-mirror:watched-changed';

export interface HostedMirrorWatchedChanged {
    favorites: boolean;
    history: boolean;
    positions: boolean;
}
/**
 * Marks the PC mirror's own requests to its server, so the server does not
 * call the PC back for a change the PC made itself.
 */
export const HOSTED_MIRROR_HEADER = 'x-aurora-mirror';

export interface HostedMirrorIncoming {
    requestId: string;
    sources: SourceDefinition[];
}

export const HOSTED_SERVER_PORT = 4334;

export type HostedServerCommand =
    'status' | 'stop' | { start: true; lanAddress?: string };

export interface HostedServerStatus {
    state:
        | 'unavailable'
        | 'stopped'
        | 'starting'
        | 'running'
        | 'stopping'
        | 'error';
    autoStart?: boolean;
    localUrl?: string;
    lanUrl?: string;
    lanAddress?: string;
    availableAddresses?: string[];
    error?: 'port' | 'startup';
}

export type HostedServerWorkerMessage =
    | { ready: true; instanceId: string }
    | { error: 'port' | 'startup' }
    /** Something a device wrote on the server (T3: the PC mirror listens). */
    | { changed: string };
