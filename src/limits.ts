export const pageSize = 60;
export const maxPreviews = 100;
export const maxPreviewPixels = 40_000_000;
export const maxUploadBytes = 12 * 1024 * 1024;
export const imageLimit = maxUploadBytes / 1024 / 1024 + " MiB";
export const maxVideoBytes = 256 * 1024 * 1024;
export const videoLimit = maxVideoBytes / 1024 / 1024 + " MiB";
export const inlineLimit = 64 * 1024 * 1024;
// A 16K panorama has 128 megapixels. A full-float RGB EXR can exceed 1 GiB.
export const hdriPreviewLimit = 2 * 1024 ** 3;
export const hdriPixelLimit = 16384 * 8192;
// These compressed display images are read in one operation, unlike HDR strips.
export const toneMappedPreviewLimit = 256 * 1024 ** 2;
export const hdriTimeout = 90_000;
