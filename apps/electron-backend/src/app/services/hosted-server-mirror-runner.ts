import { randomUUID } from 'node:crypto';
import type {
    HostedMirrorIncoming,
    Playlist,
    SourceDefinition,
} from '@iptvnator/shared/interfaces';
import { HOSTED_MIRROR_INCOMING } from '@iptvnator/shared/interfaces';
import {
    mirrorAccounts,
    type MirrorDeps,
    type MirrorLinks,
    type MirrorResult,
} from './hosted-server-mirror';

/** The window that takes the phone's accounts (Electron's `webContents`). */
export interface MirrorWindow {
    isDestroyed(): boolean;
    webContents: { send(channel: string, payload: HostedMirrorIncoming): void };
}

export interface MirrorRunnerDeps {
    /** The running server's API and code; none while it is stopped. */
    session(): { apiUrl: string; code: string; instanceId?: string } | undefined;
    /**
     * T3 step 3: what was watched (favourites, history, resume points), in
     * the same pass, once the accounts are through — a failure of either
     * leaves the other to run.
     */
    afterAccounts?: (session: {
        apiUrl: string;
        code: string;
        instanceId?: string;
    }) => Promise<void>;
    window(): MirrorWindow | null;
    playlists(): Promise<Playlist[]>;
    links(): MirrorLinks;
    keepLinks(links: MirrorLinks): void;
    /** How long a burst of changes is waited for before one pass. */
    waitMs?: number;
    /** How long the window has to take the phone's accounts. */
    applyTimeoutMs?: number;
    mirror?: (deps: MirrorDeps) => Promise<MirrorResult>;
    log?: (message: string) => void;
}

/**
 * T3 (C245 b): runs the accounts mirror when the server is ready, when the PC
 * writes an account and when a device writes on the server — one pass at a
 * time, a burst of changes making one pass. The phone's accounts are written
 * by the PC page (`HOSTED_MIRROR_INCOMING`), with IPTVnator's own
 * `materializeSource`; it answers with the ids it wrote.
 */
export function createMirrorRunner(deps: MirrorRunnerDeps) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running: Promise<void> | undefined;
    let again = false;
    const pending = new Map<string, (ids: string[]) => void>();

    const applyToPc = (sources: SourceDefinition[]) =>
        new Promise<string[]>((resolve) => {
            const window = deps.window();
            if (!window || window.isDestroyed()) {
                resolve([]);
                return;
            }
            const requestId = randomUUID();
            const timeout = setTimeout(() => {
                pending.delete(requestId);
                resolve([]);
            }, deps.applyTimeoutMs ?? 30000);
            pending.set(requestId, (ids) => {
                clearTimeout(timeout);
                pending.delete(requestId);
                resolve(ids);
            });
            window.webContents.send(HOSTED_MIRROR_INCOMING, {
                requestId,
                sources,
            });
        });

    const pass = async () => {
        const session = deps.session();
        if (!session) return;
        try {
            await (deps.mirror ?? mirrorAccounts)({
                apiUrl: session.apiUrl,
                code: session.code,
                playlists: deps.playlists,
                links: deps.links,
                keepLinks: deps.keepLinks,
                applyToPc,
            });
        } catch (error) {
            // Tried again on the next change; nothing half-kept (the links
            // are only saved at the end of a whole pass).
            deps.log?.(
                `[hosted-mirror] ${(error as Error)?.message ?? String(error)}`
            );
        }
        if (!deps.afterAccounts) return;
        try {
            await deps.afterAccounts(session);
        } catch (error) {
            deps.log?.(
                `[hosted-mirror] activity: ${(error as Error)?.message ?? String(error)}`
            );
        }
    };

    const run = () => {
        if (running) {
            again = true;
            return running;
        }
        running = pass().finally(() => {
            running = undefined;
            if (again) {
                again = false;
                schedule();
            }
        });
        return running;
    };

    function schedule(): void {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
            timer = undefined;
            void run();
        }, deps.waitMs ?? 500);
    }

    return {
        schedule,
        /** The PC page's answer to `HOSTED_MIRROR_INCOMING`. */
        applied(requestId: unknown, ids: unknown): void {
            if (
                typeof requestId !== 'string' ||
                !Array.isArray(ids) ||
                ids.some((id) => typeof id !== 'string')
            )
                return;
            pending.get(requestId)?.(ids as string[]);
        },
        stop(): void {
            if (timer) clearTimeout(timer);
            timer = undefined;
            for (const resolve of [...pending.values()]) resolve([]);
        },
        /** For tests: the pass in flight, if any. */
        idle: () => running ?? Promise.resolve(),
    };
}
