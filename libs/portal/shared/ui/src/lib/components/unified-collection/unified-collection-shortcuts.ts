import { isTypingInInput } from '@iptvnator/portal/shared/util';

/**
 * Cmd/Ctrl+B mirrors the routed live layouts (M3U, Xtream, Stalker): the
 * hidden-list state advertises the shortcut, so the collection live tab
 * must honour it too — never while typing, and never behind the workspace's
 * phone context drawer, where the route content is inert but a
 * document-level listener still fires.
 */
export function isCollectionSidebarShortcut(
    event: KeyboardEvent,
    host: HTMLElement
): boolean {
    return (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === 'b' &&
        !isTypingInInput(event) &&
        !host.closest('[inert]')
    );
}
