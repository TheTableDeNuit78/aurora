import { BrowserWindow } from 'electron';
import {
    PORTAL_DEBUG_EVENT,
    PortalDebugEvent,
} from '@iptvnator/shared/interfaces';
import { redactSensitiveData } from '@iptvnator/shared/logging';
import { environment } from '../../environments/environment';

export function sanitizePortalDebugEvent(
    event: PortalDebugEvent
): PortalDebugEvent {
    return {
        ...event,
        request: redactSensitiveData(event.request),
        response: redactSensitiveData(event.response),
        error: redactSensitiveData(event.error),
    };
}

export function emitPortalDebugEvent(event: PortalDebugEvent): void {
    if (environment.production || process.env['F8_SANS_MISE_AU_POINT']) {
        return;
    }

    const serializedEvent = sanitizePortalDebugEvent(event);
    const windows = BrowserWindow.getAllWindows();
    for (const window of windows) {
        window.webContents.send(PORTAL_DEBUG_EVENT, serializedEvent);
    }
}
