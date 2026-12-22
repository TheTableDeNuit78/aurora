import type {
    HostedAudioRelayAnswer,
    HostedAudioRelayRequest,
    HostedServerWorkerMessage,
} from '@iptvnator/shared/interfaces';

type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;
/** A request without its `id`: the link numbers them. */
export type AudioRelayAsk = WithoutId<HostedAudioRelayRequest>;

/**
 * The PC's listing reads the film for up to 8 s before it answers
 * (`audio-relay.server.ts`, `probeTimeoutMs`): the phone waits a little more,
 * then plays the file as it is.
 */
export const AUDIO_RELAY_ANSWER_TIMEOUT_MS = 15_000;

export interface AudioRelayLink {
    /**
     * The PC's answer, or null: no answer in time, or the PC is gone.
     * `timeoutMs`: this ask's own wait (C510 B: a probe's may pass 15 s).
     */
    ask(
        request: AudioRelayAsk,
        timeoutMs?: number
    ): Promise<HostedAudioRelayAnswer | null>;
}

export interface ParentAudioRelayLink extends AudioRelayLink {
    /** A message from the PC: true when it was one of the relay's answers. */
    receive(data: unknown): boolean;
    /** The server stops: every request still waiting gets null. */
    stop(): void;
}

/**
 * C329 a: the server's way to the PC's sound relay, over the utility
 * process's channel — the server has no ffmpeg, the PC has.
 */
export function createParentAudioRelayLink(
    post: (message: HostedServerWorkerMessage) => void,
    timeoutMs = AUDIO_RELAY_ANSWER_TIMEOUT_MS
): ParentAudioRelayLink {
    let next = 1;
    let stopped = false;
    const waiting = new Map<
        number,
        {
            resolve: (answer: HostedAudioRelayAnswer | null) => void;
            timer: ReturnType<typeof setTimeout>;
        }
    >();
    const send = (request: HostedAudioRelayRequest): boolean => {
        try {
            post({ audioRelayRequest: request });
            return true;
        } catch {
            return false;
        }
    };

    return {
        ask(request, askTimeoutMs = timeoutMs) {
            if (stopped) return Promise.resolve(null);
            const id = next++;
            return new Promise((resolve) => {
                const timer = setTimeout(() => {
                    waiting.delete(id);
                    resolve(null);
                }, askTimeoutMs);
                timer.unref?.();
                waiting.set(id, { resolve, timer });
                if (!send({ ...request, id } as HostedAudioRelayRequest)) {
                    clearTimeout(timer);
                    waiting.delete(id);
                    resolve(null);
                }
            });
        },
        receive(data) {
            if (
                !data ||
                typeof data !== 'object' ||
                !('audioRelayAnswer' in data)
            )
                return false;
            const answer = data.audioRelayAnswer as HostedAudioRelayAnswer;
            if (!answer || typeof answer.id !== 'number') return true;
            const entry = waiting.get(answer.id);
            if (entry) {
                waiting.delete(answer.id);
                clearTimeout(entry.timer);
                entry.resolve(answer);
            } else if (answer.kind === 'open' && answer.result?.ok === true) {
                // Opened after the phone stopped waiting: nobody reads it.
                send({ id: next++, kind: 'close', token: answer.result.token });
            }
            return true;
        },
        stop() {
            stopped = true;
            for (const { resolve, timer } of waiting.values()) {
                clearTimeout(timer);
                resolve(null);
            }
            waiting.clear();
        },
    };
}
