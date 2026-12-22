import type { Request, Response } from 'express';
import { isStoppedTwinStream } from './scenario-fixtures.js';
import { getScenario } from './scenarios.js';

/**
 * Idea 3: with `liveTwinFixture: 'twins'`, the first channel's own stream is
 * down — 404, as a provider's dead channel — while its twins' answer. True
 * when it answered.
 */
export function answerStoppedTwin(
    request: Request,
    response: Response
): boolean {
    const scenario = getScenario(
        String(request.params['username'] ?? ''),
        String(request.params['password'] ?? '')
    );
    if (
        !isStoppedTwinStream(scenario, String(request.params['streamId'] ?? ''))
    )
        return false;
    response.status(404).end();
    return true;
}
