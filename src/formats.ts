// Classification, inline playback and storage are independent. New or
// proprietary file types always have a lossless download path.
export function extension(path: string) {
  const dot = path.lastIndexOf(".");
  const start = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1;
  return dot > start ? path.slice(dot + 1).toLowerCase() : "";
}

export const categories = {
  "3D models":
    "glb gltf obj fbx blend stl dae usd usda usdc usdz 3ds 3dm 3mf vrm ply vox abc x3d wrl skp lwo lws max ma mb c4d hip hipnc ztl zpr dxf step stp iges igs mesh b3d mdl md2 md3 md5mesh iqm smd vtx",
  Animations:
    "anim animset animation bvh md5anim vmd vpd moc moc3 cani spine skel dragonbones controller overridecontroller",
  Images:
    "png jpg jpeg jpe jfif webp gif avif apng bmp ico ase aseprite psd psb exr tga dds hdr tif tiff svg svgz heic heif jxl jp2 j2k jxr ktx ktx2 pvr basis astc qoi xcf kra ora ai eps clip pxo piskel spr sprite spritesheet atlas texture tex pbm pgm ppm pfm pcx icns",
  Materials: "mtl mat material sbs sbsar sbsrar spsm spp substance mtlx vrmat",
  Audio:
    "mp3 wav wave ogg oga opus flac m4a aac weba aif aiff aifc caf mid midi rmi wma alac ape au snd mod it xm s3m mptm spc vgm vgz sid sf2 sf3 sfz dls bank fsb bnk wem akpk rpp flp als logicx",
  Video:
    "mp4 m4v webm mov mkv avi mpg mpeg ogv wmv flv m2ts mts 3gp 3g2 mxf divx vob m2v",
  Fonts: "ttf ttc otf otc woff woff2 fnt bdf eot fon pfa pfb",
  "Unreal assets": "uasset umap",
  "Unreal projects": "uproject",
  "Unity packages": "unitypackage",
  "Engine files":
    "uexp ubulk uptnl uplugin pak utoc ucas unity prefab asset meta asmdef asmref unityproj shadergraph vfx terrainlayer cubemap spriteatlas guiskin rendertexture playables playable lighting inputactions godot tscn tres res scn pck gdextension gdnlib gdns import uid remap translation tmx tmj tsj world yyp yy yyz gamemaker gmx gmk rbxm rbxl rbxmx rbxlx love tiled-project",
  Archives:
    "zip rar 7z tar gz tgz bz2 tbz tbz2 xz txz zst tzst lz lz4 lzma br cab iso dmg jar war tarball",
  Tools:
    "gd gdshader gdshaderinc cs csproj sln py pyw pyc pyd shader glsl hlsl cginc cg vert frag geom comp wgsl fx fxh metal vsh fsh js jsx ts tsx mjs cjs lua luau rb rs go java kt h hpp c cpp cc cxx mm sh bash zsh ps1 bat cmd wasm dll so dylib exe msi apk plugin addon",
  Books:
    "pdf epub mobi azw azw3 azw4 kfx fb2 fbz djvu djv cbz cbr cb7 ibooks lit lrf",
  Documents:
    "txt text md markdown rst rtf csv tsv log nfo json jsonc jsonl geojson ipynb plist xml yaml yml toml ini cfg conf config url webloc html htm css doc docx odt ppt pptx xls xlsx pages pur ps license",
} as const;

export type Kind = keyof typeof categories | "Other" | "HDRIs" | "Tutorials";
const kinds = new Map<string, Kind>();
for (const [kind, extensions] of Object.entries(categories)) {
  for (const ext of extensions.split(" "))
    kinds.set(ext.toLowerCase(), kind as Kind);
}
export const isArchive = (name: string) => /\.(zip|rar|7z)$/i.test(name);
export const isModelFile = (name: string) =>
  isArchive(name) || assetKind(name) === "3D models";

export function substanceFormat(name: string) {
  const ext = extension(name);
  if (ext === "sbs") return "Substance source (.sbs)";
  if (ext === "sbsar" || ext === "sbsrar") return `Substance archive (.${ext})`;
}

export function assetKind(name: string): Kind {
  const ext = extension(name);
  if (
    !ext &&
    /^(readme|licen[cs]e|copying|notice|authors|changelog)$/i.test(name)
  )
    return "Documents";
  return kinds.get(ext) ?? "Other";
}

// Only browser-decodable media is served inline. In particular, scripts,
// HTML and vector artwork never receive an executable content type.
const media: Record<string, string> = {
  png: "image/png",
  apng: "image/apng",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  jpe: "image/jpeg",
  jfif: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  wave: "audio/wav",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  flac: "audio/flac",
  m4a: "audio/mp4",
  aac: "audio/aac",
  weba: "audio/webm",
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  ogv: "video/ogg",
  mov: "video/quicktime",
  mkv: "video/x-matroska",
  txt: "text/plain",
  md: "text/plain",
  json: "text/plain",
};
export function mediaType(name: string) {
  const ext = extension(name);
  return Object.hasOwn(media, ext) ? media[ext] : "application/octet-stream";
}

export function canHide(kind: Kind) {
  return kind === "Images" || kind === "Video";
}

// Thumbnail decoding runs in the server worker. Send a specific raster
// decoder, including for formats such as TGA that may lack a magic number.
// A local original never needs an inline MIME type to have a card preview.
const rasterFormats = new Map<
  string,
  import("@imagemagick/magick-wasm").MagickFormat
>([
  ["png", "PNG"],
  ["apng", "PNG"],
  ["jpg", "JPEG"],
  ["jpeg", "JPEG"],
  ["jpe", "JPEG"],
  ["jfif", "JPEG"],
  ["webp", "WEBP"],
  ["gif", "GIF"],
  ["bmp", "BMP"],
  ["avif", "AVIF"],
  ["ico", "ICO"],
  ["ase", "ASEPRITE"],
  ["aseprite", "ASEPRITE"],
  ["dds", "DDS"],
  ["exr", "EXR"],
  ["hdr", "HDR"],
  ["tga", "TGA"],
  ["tif", "TIFF"],
  ["tiff", "TIFF"],
  ["psd", "PSD"],
  ["psb", "PSB"],
  ["xcf", "XCF"],
  ["heic", "HEIC"],
  ["heif", "HEIF"],
  ["jxl", "JXL"],
  ["jp2", "JP2"],
  ["j2k", "J2K"],
  ["qoi", "QOI"],
  ["pcx", "PCX"],
  ["pbm", "PBM"],
  ["ppm", "PPM"],
  ["pgm", "PGM"],
  ["pfm", "PFM"],
]);
export function rasterFormat(name: string) {
  return rasterFormats.get(extension(name));
}
