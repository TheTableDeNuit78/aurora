import { askPhoneApp } from './phone-ask';

/**
 * One message to the app carries 4 MB (`TvShellBridge.MAX_LENGTH`), and each
 * quote of the text counts twice in it.
 */
const PIECE = 1_000_000;

/**
 * A file written where the user says, by Android's own « Save » window
 * (APK-MOBILE.md, 4.36, `SaveFile.java`): a page in an app has no download.
 * `false`: they closed the window. No window, or a file that could not be
 * written, is a failure, never a « done ».
 */
export async function savePhoneFile(
    page: Window,
    name: string,
    text: string
): Promise<boolean> {
    for (let at = 0; at < text.length; at += PIECE) {
        const piece = text.slice(at, at + PIECE);
        await askPhoneApp(page, 'fileHeard', 'filePart', piece, at === 0);
    }
    if (!(await askPhoneApp(page, 'fileAsked', 'saveFile', name))) {
        throw new Error('This phone has no window to save a file.');
    }
    const saved = await windowClosed(page);
    if (saved === false) {
        throw new Error('The phone app could not write the file.');
    }
    return saved === true;
}

/** They take the time they want to choose: no limit here. */
function windowClosed(page: Window): Promise<unknown> {
    return new Promise((resolve) => {
        const heard = (event: Event) => {
            const said = (event as CustomEvent).detail;
            if (said.order !== 'fileSaved') return;
            page.removeEventListener('aurora:app', heard);
            resolve(said.args[0]);
        };
        page.addEventListener('aurora:app', heard);
    });
}
