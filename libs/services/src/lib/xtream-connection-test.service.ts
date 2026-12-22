import { Injectable, inject } from '@angular/core';
import {
    normalizeXtreamServerUrl,
    resolveXtreamPortalExpiration,
    resolveXtreamPortalStatus,
    XtreamConnectionFailure,
    XtreamPortalStatusResponseLike,
    XtreamPortalStatusType,
    xtreamHttpAlternative,
} from '@iptvnator/shared/interfaces';
import { DataService } from './data.service';
import { resetHostConnectivityGuard } from './host-connectivity-reset';
import { PortalStatusService } from './portal-status.service';

export interface XtreamTestConnection {
    userAgent?: string;
    serverUrl: string;
    username: string;
    password: string;
}

/** What the accepted `user_info` says of the subscription, when readable. */
export interface XtreamAccountDetails {
    /** The end date, in ms (the panel sends Unix seconds, sometimes as text). */
    expiresAt?: number;
    maxConnections?: number;
}

export interface XtreamConnectionTestResult {
    status: XtreamPortalStatusType;
    serverUrl: string;
    usedHttpFallback: boolean;
    failure?: XtreamConnectionFailure;
    /** Absent when the panel sends neither an end date nor a connection count. */
    account?: XtreamAccountDetails;
}

/** The end date and the connections of a `user_info`, only what is readable. */
function readXtreamAccountDetails(
    payload: XtreamPortalStatusResponseLike | undefined
): XtreamAccountDetails | undefined {
    const seconds = resolveXtreamPortalExpiration(payload);
    const rawMax = (
        payload?.user_info as { max_connections?: unknown } | null | undefined
    )?.max_connections;
    const max =
        typeof rawMax === 'number' ||
        (typeof rawMax === 'string' && rawMax.trim() !== '')
            ? Number(rawMax)
            : Number.NaN;
    const details: XtreamAccountDetails = {
        ...(seconds !== null ? { expiresAt: seconds * 1000 } : {}),
        ...(Number.isInteger(max) && max > 0 ? { maxConnections: max } : {}),
    };
    return details.expiresAt === undefined &&
        details.maxConnections === undefined
        ? undefined
        : details;
}

@Injectable({ providedIn: 'root' })
export class XtreamConnectionTestService {
    private readonly data = inject(DataService);
    private readonly portalStatus = inject(PortalStatusService);

    /** Explicit form action only. Passive status checks never discover protocols. */
    async test(
        connection: XtreamTestConnection,
        isCurrent: () => boolean = () => true,
        allowHttpFallback = false
    ): Promise<XtreamConnectionTestResult> {
        const normalized = {
            userAgent: connection.userAgent?.trim() || undefined,
            serverUrl: normalizeXtreamServerUrl(connection.serverUrl),
            username: connection.username.trim(),
            password: connection.password.trim(),
        };
        const first = await this.probe(normalized, isCurrent);
        const alternative = xtreamHttpAlternative(normalized.serverUrl);
        if (
            !allowHttpFallback ||
            !alternative ||
            !first.failure?.canTryHttp ||
            !isCurrent()
        ) {
            return first;
        }
        const second = await this.probe(
            { ...normalized, serverUrl: alternative },
            isCurrent
        );
        // Never replace a user's address with a failed or unauthenticated one.
        return second.status === 'active'
            ? { ...second, usedHttpFallback: true }
            : { ...second, serverUrl: normalized.serverUrl };
    }

    private async probe(
        connection: XtreamTestConnection,
        isCurrent: () => boolean
    ): Promise<XtreamConnectionTestResult> {
        const result: XtreamConnectionTestResult = {
            status: 'unavailable',
            serverUrl: connection.serverUrl,
            usedHttpFallback: false,
        };
        await resetHostConnectivityGuard(this.data, connection.serverUrl);
        let responseObserved = false;
        let accountResponse: XtreamPortalStatusResponseLike | undefined;
        try {
            for (const action of ['get_account_info', null, 'get_profile']) {
                if (!isCurrent()) return result;
                try {
                    const response = await this.data.sendIpcEvent<{
                        payload?: XtreamPortalStatusResponseLike;
                        connectionFailure?: XtreamConnectionFailure;
                    }>('XTREAM_REQUEST', {
                        url: connection.serverUrl,
                        ...(connection.userAgent
                            ? { userAgent: connection.userAgent }
                            : {}),
                        params: {
                            username: connection.username,
                            password: connection.password,
                            ...(action ? { action } : {}),
                        },
                        connectionTest: true,
                        suppressErrorLog: true,
                    });
                    if (response?.connectionFailure) {
                        result.failure = {
                            ...response.connectionFailure,
                            canTryHttp:
                                !responseObserved &&
                                response.connectionFailure.canTryHttp,
                        };
                        if (response.connectionFailure.kind === 'http') {
                            responseObserved = true;
                            continue;
                        }
                        return result;
                    }
                    responseObserved = true;
                    const status = resolveXtreamPortalStatus(response?.payload);
                    if (status !== 'unavailable') {
                        accountResponse = response?.payload;
                        const account = readXtreamAccountDetails(
                            response?.payload
                        );
                        return {
                            ...result,
                            status,
                            failure: undefined,
                            ...(account ? { account } : {}),
                        };
                    }
                } catch {
                    // Legacy IPC exceptions may hide an unsupported account action.
                    // Try only same-candidate variants; ambiguous evidence can never
                    // authorize HTTP, including after a later classified failure.
                    responseObserved = true;
                }
            }
            return result;
        } finally {
            if (isCurrent())
                this.portalStatus.rememberXtreamResponse(
                    connection.serverUrl,
                    connection.username,
                    connection.password,
                    accountResponse,
                    connection.userAgent
                );
        }
    }
}
