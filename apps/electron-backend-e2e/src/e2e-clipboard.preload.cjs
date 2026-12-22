'use strict';

// Frame preload registered by e2e-main-loader.cjs. The machine has ONE
// clipboard, shared by every desktop of the Windows session — the hidden
// desktop the suite runs on and the one its owner works on. An e2e that
// clicks one of the app's « Copy » buttons would overwrite what the person at
// the machine had just copied, and, with several workers, the text another
// e2e is about to read back. So every copy the page makes is kept in the page
// instead: `document.execCommand('copy')` (the CDK's Clipboard and
// cdkCopyToClipboard, and copyTextToClipboard's fallback) and
// `navigator.clipboard.writeText` (copyTextToClipboard) succeed, and their
// text lands in `window.__auroraE2eCopies`, never on the machine.
// A test that must read the real clipboard (clipboard.readText in the main
// process) calls `useSystemClipboard(page)` (e2e-locks.ts) first, and its file
// holds SYSTEM_CLIPBOARD_LOCK. The patches sit on the prototypes, so a test
// that installs its own `document.execCommand` or `navigator.clipboard
// .writeText` on the instance still wins. The page runs isolated from this
// preload (contextIsolation), hence executeInMainWorld; the function is
// serialized, so it uses nothing from this file.
const { contextBridge } = require('electron');

function installClipboardCapture() {
    if (window.__auroraE2eCopies) return;
    const copies = [];
    Object.defineProperty(window, '__auroraE2eCopies', {
        configurable: true,
        value: copies,
    });
    const system = () => window.__auroraE2eSystemClipboard === true;
    const selectedText = () => {
        const field = document.activeElement;
        if (
            field &&
            typeof field.value === 'string' &&
            typeof field.selectionStart === 'number'
        ) {
            return field.value.slice(field.selectionStart, field.selectionEnd);
        }
        return String(window.getSelection() ?? '');
    };
    const execCommand = Document.prototype.execCommand;
    Document.prototype.execCommand = function (command, ...rest) {
        if (String(command).toLowerCase() === 'copy' && !system()) {
            copies.push(selectedText());
            return true;
        }
        return execCommand.call(this, command, ...rest);
    };
    if (typeof Clipboard === 'function') {
        const writeText = Clipboard.prototype.writeText;
        Clipboard.prototype.writeText = function (text) {
            if (system()) return writeText.call(this, text);
            copies.push(String(text));
            return Promise.resolve();
        };
    }
}

try {
    contextBridge.executeInMainWorld({ func: installClipboardCapture });
} catch {
    // about:blank and other frames without a main world to patch.
}
