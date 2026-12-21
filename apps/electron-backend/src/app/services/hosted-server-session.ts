import { HOSTED_SERVER_PORT } from '@iptvnator/shared/interfaces';

export const HOSTED_SERVER_LOCAL_URL = `http://127.0.0.1:${HOSTED_SERVER_PORT}`;

let session: { instanceId: string; code: string } | undefined;

export function setHostedServerSession(value?: typeof session): void {
    session = value;
}

/** The running server's own id (its routes answer 409 without it). */
export function getHostedServerInstanceId(): string {
    return session?.instanceId ?? '';
}

export function getHostedServerAccessCode(): string {
    return session?.code ?? '';
}
