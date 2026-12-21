import type { PortalCategorySortMode } from '@iptvnator/portal/shared/util';

/** The category sort menu's modes, in menu order, with their label and icon. */
export const WORKSPACE_CATEGORY_SORT_OPTIONS: ReadonlyArray<{
    mode: PortalCategorySortMode;
    translationKey: string;
    icon: string;
}> = [
    {
        mode: 'server',
        translationKey: 'WORKSPACE.SORT_SERVER',
        icon: 'dns',
    },
    {
        mode: 'name-asc',
        translationKey: 'WORKSPACE.SORT_NAME_ASC',
        icon: 'sort_by_alpha',
    },
    {
        mode: 'name-desc',
        translationKey: 'WORKSPACE.SORT_NAME_DESC',
        icon: 'arrow_downward',
    },
];
