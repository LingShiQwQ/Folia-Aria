import * as fallback from './localCoverBinaryStore.web';
import { isBlob } from '../utils/blobGuards';
import { accessNativeCoverAsset, hasNativeCoverStorage, writeNativeCoverAsset } from './iosLocalMusic';

export * from './localCoverBinaryStore.web';
export const isLocalCoverWebRuntimeSupported = () => !hasNativeCoverStorage() && fallback.isLocalCoverWebRuntimeSupported();
export const isLocalCoverAssetRuntimeSupported = () => hasNativeCoverStorage() || fallback.isLocalCoverAssetRuntimeSupported();

export const hasLocalCoverBinary: typeof fallback.hasLocalCoverBinary = async assetId => {
    if (!hasNativeCoverStorage()) return fallback.hasLocalCoverBinary(assetId);
    return fallback.isValidLocalCoverAssetId(assetId)
        && (await accessNativeCoverAsset({ action: 'has', assetId })).exists === true;
};

export const writeLocalCoverBinary: typeof fallback.writeLocalCoverBinary = async (assetId, value) => {
    if (!hasNativeCoverStorage()) return fallback.writeLocalCoverBinary(assetId, value);
    if (!fallback.isValidLocalCoverAssetId(assetId) || !isBlob(value) || value.size <= 0) return null;
    const mimeType = fallback.normalizeLocalCoverMimeType(value.type);
    if (!mimeType) return null;
    const size = await writeNativeCoverAsset(assetId, value, mimeType);
    return { backend: 'ios', size, mimeType };
};

export const removeLocalCoverBinary: typeof fallback.removeLocalCoverBinary = async assetId => {
    if (!hasNativeCoverStorage()) return fallback.removeLocalCoverBinary(assetId);
    if (fallback.isValidLocalCoverAssetId(assetId)) await accessNativeCoverAsset({ action: 'remove', assetId });
};

export const clearLocalCoverBinaries: typeof fallback.clearLocalCoverBinaries = async () => {
    if (!hasNativeCoverStorage()) return fallback.clearLocalCoverBinaries();
    await accessNativeCoverAsset({ action: 'clear' });
};
