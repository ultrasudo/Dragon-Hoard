export const pageSize = 60;
export const maxPreviews = 100;
export const maxUploadBytes = 12 * 1024 * 1024;
export const imageLimit = maxUploadBytes / 1024 / 1024 + " MiB";
export const maxVideoBytes = 256 * 1024 * 1024;
export const videoLimit = maxVideoBytes / 1024 / 1024 + " MiB";
export const inlineLimit = 64 * 1024 * 1024;
// Allow 8K environment maps while bounding the decoder's working set.
export const hdriPreviewLimit = 256 * 1024 * 1024;
export const hdriPixelLimit = 8192 * 4096;
