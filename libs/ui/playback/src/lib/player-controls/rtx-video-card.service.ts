import { Injectable, signal } from '@angular/core';

/** « ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Ti (0x00002803) Direct3D11 … ». */
const RTX_NAME = /\bRTX\b/;

/** The card is read at the latest this long after it was asked. */
const IDLE_TIMEOUT_MS = 1000;

/**
 * Idea 1: does this PC have an NVIDIA RTX card? Its driver can sharpen a film
 * smaller than the screen, on Windows only. Chromium asks the card for it by
 * itself, as long as no CSS effect lies on the picture nor blurs it from above
 * (`inline-player-image-fit.e2e.ts` holds that). Turning it on belongs to
 * NVIDIA's app, and nothing tells a page whether it is on.
 */
@Injectable({ providedIn: 'root' })
export class RtxVideoCardService {
    private readonly found = signal(false);
    private asked = false;

    /** False until the card is read. */
    readonly present = this.found.asReadonly();

    /** Reads the card once, when the page is idle: it opens a WebGL context. */
    look(): void {
        if (this.asked || !navigator.userAgent.includes('Windows')) {
            return;
        }
        this.asked = true;
        const read = () => this.found.set(RTX_NAME.test(cardName()));
        if (typeof requestIdleCallback === 'function') {
            requestIdleCallback(read, { timeout: IDLE_TIMEOUT_MS });
        } else {
            setTimeout(read);
        }
    }
}

/** The name the browser gives the graphics card; empty when it gives none. */
function cardName(): string {
    const gl = document
        .createElement('canvas')
        .getContext('webgl', { failIfMajorPerformanceCaveat: true });
    const names = gl?.getExtension('WEBGL_debug_renderer_info');
    if (!gl || !names) {
        return '';
    }
    const name = String(gl.getParameter(names.UNMASKED_RENDERER_WEBGL));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return name;
}
