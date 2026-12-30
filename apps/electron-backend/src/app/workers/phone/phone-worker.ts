import {
    PHONE_KEEP_LISTS,
    PHONE_STOP_LISTS,
    type ElectronBridgeDbOperationEvent,
    type PhoneDatabaseMessage,
    type PhoneDatabaseQuestion,
    type PhoneListsToKeep,
} from '@iptvnator/shared/interfaces';
import '../database.worker';
import '../../events/database/category.events';
import '../../events/database/content.events';
import '../../events/database/favorites.events';
import '../../events/database/playback-position.events';
import '../../events/database/playlist.events';
import '../../events/database/recently-viewed.events';
import '../../events/database/xtream.events';
import { keepListsInBase, stopKeepingLists } from './phone-kept-lists';
import { handlers, ipcMain } from './phone-main-process';
import {
    getWorkerDatabase,
    getWorkerSqlite,
    isBaseGone,
} from './phone-worker-connection';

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

// The phone's own, beside the PC's: the lists its page already keeps.
ipcMain.handle(PHONE_KEEP_LISTS, async (_event, asked) => {
    const keep = async () =>
        keepListsInBase(await getWorkerDatabase(), asked as PhoneListsToKeep);
    const base = getWorkerSqlite();
    try {
        return await keep();
    } catch (error) {
        if (!isBaseGone(base)) throw error;
        // Damaged under them (4.17): whole, in the new one.
        return keep();
    }
});
ipcMain.handle(PHONE_STOP_LISTS, () => stopKeepingLists());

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
