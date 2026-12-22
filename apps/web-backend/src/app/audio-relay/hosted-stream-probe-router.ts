import express, { type Router } from 'express';
import {
    HOSTED_STREAM_PROBE_PATH,
    type HostedStreamProbeAsk,
    type HostedStreamProbeResponse,
} from '@iptvnator/shared/interfaces';
import { createAccessGuard } from '../storage/access-guard';
import type { AudioRelayLink } from './parent-audio-relay-link';

/**
 * How long the phone's probe waits for the PC: its longest wait (30 s,
 * `probeTimeoutMs`), the body read for « empty » (5 s), and room for the
 * provider's redirects — past it, the phone « could not check ».
 */
export const HOSTED_STREAM_PROBE_ANSWER_MS = 45_000;

export interface HostedStreamProbeRouterOptions {
    readonly accessToken: string;
    /** The PC; null on a server it did not start (Docker): no probe. */
    readonly link: AudioRelayLink | null;
}

function text(fields: Record<string, unknown>, key: string): string | null {
    const value = fields[key];
    return typeof value === 'string' ? value : null;
}

/** Only a web address goes to the PC: never a file, nor anything else. */
function isWebAddress(url: string): boolean {
    try {
        const { protocol } = new URL(url);
        return protocol === 'http:' || protocol === 'https:';
    } catch {
        return false;
    }
}

/** The probe the phone names, or null for anything else. */
export function streamProbeAskOf(body: unknown): HostedStreamProbeAsk | null {
    if (!body || typeof body !== 'object') return null;
    const fields = body as Record<string, unknown>;
    const url = text(fields, 'url');
    const method = fields['method'];
    if (!url || !isWebAddress(url) || (method !== 'GET' && method !== 'HEAD'))
        return null;
    const waitMs = fields['waitMs'];
    return {
        url,
        method,
        userAgent: text(fields, 'userAgent'),
        referer: text(fields, 'referer'),
        origin: text(fields, 'origin'),
        // `true` only, as the PC's own bridge sends it.
        ...(fields['detectEmptyBody'] === true
            ? { detectEmptyBody: true as const }
            : {}),
        ...(typeof waitMs === 'number' && Number.isFinite(waitMs)
            ? { waitMs }
            : {}),
    };
}

/** What the phone is told: the four facts, never an address or an error. */
function responseOf(
    response: HostedStreamProbeResponse
): HostedStreamProbeResponse {
    const status =
        Number.isInteger(response.status) && response.status >= 0
            ? response.status
            : 0;
    return {
        status,
        ...(typeof response.latencyMs === 'number' &&
        Number.isFinite(response.latencyMs)
            ? { latencyMs: response.latencyMs }
            : {}),
        ...(typeof response.emptyBody === 'boolean'
            ? { emptyBody: response.emptyBody }
            : {}),
        ...(status === 0 && response.unreachable === true
            ? { unreachable: true as const }
            : {}),
    };
}

/**
 * C510 B (Hugo, 11 Dec 2026 at 15:51: « 510. On fait ton avis »): the
 * phone's page asks a stream through here, and the PC's probe answers — what
 * its player needs to say « Ton fournisseur ne répond pas », mark a title that
 * failed, and copy the server's answer in its diagnostic. Asks for the access
 * code like the rest; the address holds the account and is never logged.
 * 503 and null: no PC, or no answer in time — the phone « could not check ».
 */
export function createHostedStreamProbeRouter(
    options: HostedStreamProbeRouterOptions
): Router {
    const router = express.Router();
    const guard = createAccessGuard(options.accessToken);
    const json = express.json({ limit: '16kb' });

    router.post(HOSTED_STREAM_PROBE_PATH, guard, json, async (req, res) => {
        res.set('Cache-Control', 'no-store');
        const probe = streamProbeAskOf(req.body);
        if (!probe) {
            res.status(400).json(null);
            return;
        }
        const answer = options.link
            ? await options.link.ask(
                  { kind: 'probe', probe },
                  HOSTED_STREAM_PROBE_ANSWER_MS
              )
            : null;
        if (answer?.kind !== 'probe' || !answer.response) {
            res.status(503).json(null);
            return;
        }
        res.json(responseOf(answer.response));
    });

    return router;
}
