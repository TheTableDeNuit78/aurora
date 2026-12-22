import { connect as tlsConnect } from 'node:tls';
import {
    CAST_NAMESPACE,
    CastFrameReader,
    encodeCastMessage,
} from './cast-protocol';

/**
 * One TLS connection to a Cast device (C228 d), opened only when the user
 * clicks « Sur la télé » (Hugo, 30 Nov 2026 at 18:28: « n'envoie pas auto des
 * trucs a la tele »).
 *
 * Every Cast sender accepts the device's self-signed certificate
 * (`rejectUnauthorized: false`): the device proves itself with a separate
 * challenge that only Google's own senders check, and VLC, which Hugo used
 * with this TV, does the same.
 */

export interface CastSocket {
    write(data: Buffer): unknown;
    on(event: 'data', listener: (chunk: Buffer) => void): unknown;
    on(event: 'close', listener: () => void): unknown;
    on(event: 'error', listener: (error: Error) => void): unknown;
    destroy(): unknown;
}

export interface CastIncoming {
    readonly namespace: string;
    readonly sourceId: string;
    readonly destinationId: string;
    readonly payload: Record<string, unknown>;
}

export interface CastChannelOptions {
    readonly connect?: (host: string, port: number) => Promise<CastSocket>;
    /** PING every 5 s, as Google's senders do. */
    readonly heartbeatMs?: number;
    /** Nothing heard for that long: the TV is gone (switched off, unplugged). */
    readonly deadAfterMs?: number;
    readonly requestTimeoutMs?: number;
    readonly now?: () => number;
}

export const CAST_SENDER_ID = 'sender-aurora';
export const CAST_RECEIVER_ID = 'receiver-0';

const CONNECT_TIMEOUT_MS = 5000;

function defaultConnect(host: string, port: number): Promise<CastSocket> {
    return new Promise((resolve, reject) => {
        const socket = tlsConnect({
            host,
            port,
            rejectUnauthorized: false,
        });
        const timer = setTimeout(() => {
            socket.destroy();
            reject(new Error(`Cast device ${host}:${port} did not answer`));
        }, CONNECT_TIMEOUT_MS);
        socket.once('secureConnect', () => {
            clearTimeout(timer);
            resolve(socket);
        });
        socket.once('error', (error) => {
            clearTimeout(timer);
            reject(error);
        });
    });
}

interface PendingRequest {
    resolve: (message: CastIncoming) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
}

export class CastChannel {
    private readonly reader = new CastFrameReader();
    private readonly pending = new Map<number, PendingRequest>();
    private readonly messageListeners = new Set<(m: CastIncoming) => void>();
    private readonly closeListeners = new Set<(reason: string) => void>();
    private nextRequestId = 1;
    private lastHeard: number;
    private heartbeat: ReturnType<typeof setInterval> | null = null;
    private closed = false;

    private constructor(
        private readonly socket: CastSocket,
        private readonly options: CastChannelOptions
    ) {
        this.lastHeard = this.now();
        socket.on('data', (chunk) => this.receive(chunk));
        socket.on('error', () => this.close('error'));
        socket.on('close', () => this.close('closed'));
        this.send(CAST_NAMESPACE.connection, CAST_RECEIVER_ID, {
            type: 'CONNECT',
        });
        const every = options.heartbeatMs ?? 5000;
        this.heartbeat = setInterval(() => this.beat(), every);
    }

    static async open(
        host: string,
        port: number,
        options: CastChannelOptions = {}
    ): Promise<CastChannel> {
        const socket = await (options.connect ?? defaultConnect)(host, port);
        return new CastChannel(socket, options);
    }

    get isClosed(): boolean {
        return this.closed;
    }

    onMessage(listener: (message: CastIncoming) => void): () => void {
        this.messageListeners.add(listener);
        return () => this.messageListeners.delete(listener);
    }

    onClose(listener: (reason: string) => void): void {
        this.closeListeners.add(listener);
    }

    send(
        namespace: string,
        destinationId: string,
        payload: Record<string, unknown>
    ): void {
        if (this.closed) return;
        this.socket.write(
            encodeCastMessage({
                sourceId: CAST_SENDER_ID,
                destinationId,
                namespace,
                data: JSON.stringify(payload),
            })
        );
    }

    /** Sends with a fresh `requestId` and waits for the answer that carries it. */
    request(
        namespace: string,
        destinationId: string,
        payload: Record<string, unknown>
    ): Promise<CastIncoming> {
        if (this.closed) {
            return Promise.reject(new Error('Cast connection closed'));
        }
        const requestId = this.nextRequestId++;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(requestId);
                reject(new Error(`Cast ${String(payload['type'])} timed out`));
            }, this.options.requestTimeoutMs ?? 10000);
            this.pending.set(requestId, { resolve, reject, timer });
            this.send(namespace, destinationId, { ...payload, requestId });
        });
    }

    close(reason = 'closed'): void {
        if (this.closed) return;
        this.closed = true;
        if (this.heartbeat) clearInterval(this.heartbeat);
        this.heartbeat = null;
        for (const [, request] of this.pending) {
            clearTimeout(request.timer);
            request.reject(new Error(`Cast connection ${reason}`));
        }
        this.pending.clear();
        this.socket.destroy();
        for (const listener of this.closeListeners) listener(reason);
    }

    private now(): number {
        return (this.options.now ?? Date.now)();
    }

    private beat(): void {
        if (this.now() - this.lastHeard > (this.options.deadAfterMs ?? 15000)) {
            this.close('lost');
            return;
        }
        this.send(CAST_NAMESPACE.heartbeat, CAST_RECEIVER_ID, { type: 'PING' });
    }

    private receive(chunk: Buffer): void {
        // Bytes still on their way when the connection was closed.
        if (this.closed) return;
        let messages;
        try {
            messages = this.reader.push(chunk);
        } catch {
            this.close('error');
            return;
        }
        this.lastHeard = this.now();
        for (const message of messages) {
            let payload: Record<string, unknown>;
            try {
                payload = JSON.parse(message.data) as Record<string, unknown>;
            } catch {
                continue;
            }
            if (message.namespace === CAST_NAMESPACE.heartbeat) {
                if (payload['type'] === 'PING') {
                    this.send(CAST_NAMESPACE.heartbeat, message.sourceId, {
                        type: 'PONG',
                    });
                }
                continue;
            }
            if (
                message.namespace === CAST_NAMESPACE.connection &&
                payload['type'] === 'CLOSE'
            ) {
                // The TV closed our virtual connection (its app was stopped).
                for (const listener of this.messageListeners) {
                    listener({ ...message, payload });
                }
                continue;
            }
            const incoming: CastIncoming = { ...message, payload };
            const requestId = Number(payload['requestId']);
            const waiting = requestId ? this.pending.get(requestId) : undefined;
            if (waiting) {
                this.pending.delete(requestId);
                clearTimeout(waiting.timer);
                waiting.resolve(incoming);
            }
            for (const listener of this.messageListeners) listener(incoming);
        }
    }
}
