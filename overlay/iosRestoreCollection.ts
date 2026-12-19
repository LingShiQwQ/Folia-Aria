import i18n from '../i18n/config';
import { buildLocalHomeGroups } from '../library/core/home/localHomeModel';
import { buildFoliaHomeGroups } from '../library/core/home/foliaHomeModel';
import { createLocalGridViewCollection } from '../components/app/home/gridViewCollectionAdapters';
import { getLocalSongs } from './db';
import { getLocalLibraryCatalogSnapshot } from './localLibraryEntityRepository';
import { getFoliaPlaylistSummaries } from './foliaPlaylist/foliaPlaylistService';
import { getLocalCoverAssetUrl } from './localCoverAssetUrl';

// Rebuild from the current library. No song arrays, file capabilities or
// provider metadata are copied into the navigation checkpoint.
export async function restoreCollection(id: string, kind?: string) {
    const songs = await getLocalSongs();
    const groups = kind === 'playlist'
        ? buildFoliaHomeGroups(await getFoliaPlaylistSummaries({ repair: false }), songs, i18n.t, getLocalCoverAssetUrl)
        : Object.values(buildLocalHomeGroups(songs, i18n.t, await getLocalLibraryCatalogSnapshot(), getLocalCoverAssetUrl)).flat();
    const group = groups.find(item => item.id === id && item.type === kind);
    return group && group.trackCount ? createLocalGridViewCollection(group) : null;
}
