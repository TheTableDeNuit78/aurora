import type {
    ElectronBridgeDbOperationEvent,
    PhoneDatabaseMessage,
    PhoneDatabaseQuestion,
} from '@iptvnator/shared/interfaces';
import '../database.worker';
import '../../events/database/category.events';
import '../../events/database/content.events';
import '../../events/database/favorites.events';
import '../../events/database/playback-position.events';
import '../../events/database/playlist.events';
import '../../events/database/recently-viewed.events';
import '../../events/database/xtream.events';
import { handlers } from './phone-main-process';

/**
 * The worker of the phone's page (4.12, build-phone-worker.js): the PC's
 * database worker, and in front of it the PC's own handlers of the page's
 * requests — arguments, defaults and order of the updates stay written once.
 */
declare const self: {
    addEventListener(
        kind: 'message',
        heard: (event: { data: PhoneDatabaseQuestion }) => void
    ): void;
    postMessage(message: PhoneDatabaseMessage): void;
};

/** What the handlers ask of the page that sent the request. */
const page = {
    sender: {
        isDestroyed: () => false,
        send: (_channel: string, event: ElectronBridgeDbOperationEvent) =>
            self.postMessage({ event }),
        // The browser writes the page's own storage by itself.
        session: { flushStorageData: () => undefined },
    },
};

async function answer(question: PhoneDatabaseQuestion): Promise<void> {
    const { id, channel, args } = question;
    try {
        const handler = handlers.get(channel);
        if (!handler) throw new Error(`No handler registered for '${channel}'`);
        self.postMessage({ id, result: await handler(page, ...args) });
    } catch (error) {
        const { name, message } = error as Error;
        self.postMessage({ id, error: { name, message } });
    }
}

self.addEventListener('message', ({ data }) => void answer(data));
