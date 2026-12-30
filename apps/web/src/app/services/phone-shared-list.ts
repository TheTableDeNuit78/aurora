import type { Injector } from '@angular/core';
import { phoneApp } from '@iptvnator/shared/interfaces';
import { AppWorkspaceShellActionsService } from './workspace-shell-actions.service';

/** Where the app hands the file over, once (`SharedList.java`). */
const SHARED_FILE = '/aurora-shared-list';
const LIST_NAME = /\.m3u8?$/i;

/**
 * « Partager » to Aurora, on the phone (APK-MOBILE.md, 6.6): a link, the
 * message of a provider or the file of a list opens « Ajouter une source »
 * filled in.
 */
export function hearSharedList(page: Window, injector: Injector): void {
    page.addEventListener('aurora:app', (event) => {
        const { order, args } = (
            event as CustomEvent<{ order: string; args: (string | null)[] }>
        ).detail;
        if (order !== 'sharedList') return;
        const [text, name] = args;
        void sharedSource(text, name).then((shared) =>
            injector
                .get(AppWorkspaceShellActionsService)
                .openSharedSource(shared)
        );
    });
    // Once heard: a share may have opened the app itself.
    phoneApp()?.tell('hearsSharedList');
}

async function sharedSource(
    text: string | null,
    name: string | null
): Promise<{ text: string } | { file: File }> {
    if (name === null) return { text: text ?? '' };
    const list = await fetch(SHARED_FILE)
        .then((answer) => (answer.ok ? answer.blob() : null))
        .catch(() => null);
    // Not to be read: the dialog says it of the file, by its name.
    if (!list) return { file: new File([], name) };
    // Some apps lend a list under another name: its first line tells.
    const named =
        LIST_NAME.test(name) ||
        !(await list.slice(0, 64).text()).includes('#EXTM3U');
    return { file: new File([list], named ? name : `${name}.m3u`) };
}
