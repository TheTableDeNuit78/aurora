import type { Request, Response } from 'express';
import { answerMuted } from './muted-titles.js';
import {
    isMutedVersionStream,
    isStoppedTwinStream,
} from './scenario-fixtures.js';
import { getScenario } from './scenarios.js';

/**
 * Idea 3: with `liveTwinFixture: 'twins'`, the first channel's own stream is
 * down — 404, as a provider's dead channel — while its twins' answer. C235 b,
 * C236 a: with `liveTwinFixture: 'versions'`, the muted versions answer 200
 * without a byte, as a provider's silent channel. True when it answered.
 */
export function answerStoppedTwin(
    request: Request,
    response: Response
): boolean {
    const scenario = getScenario(
        String(request.params['username'] ?? ''),
        String(request.params['password'] ?? '')
    );
    const streamId = String(request.params['streamId'] ?? '');
    if (isMutedVersionStream(scenario, streamId)) {
        answerMuted(request, response);
        return true;
    }
    if (!isStoppedTwinStream(scenario, streamId)) return false;
    response.status(404).end();
    return true;
}
