# Dragon Hoard

Explore a searchable gallery of game assets on your desktop or NAS. The library combines files from nested directories, preserving their original names and locations. It stores packs, previews and tags separately from the assets.

![Dragon Hoard on a mounted drive with tagged models, packs and a lantern open in the 3D inspector](docs/screenshots/library.png)

[Desktop setup](#desktop) · [Network drive](#use-a-mounted-network-drive) · [Twingate](#use-file-station-through-twingate) · [Import](#import-a-single-asset) · [Edit files](#edit-files-and-textures) · [Synology](#synology-container-manager)

The screenshots show a demonstration library using CC0 models from the [Khronos glTF Sample Assets collection](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models), including Microsoft's [Lantern](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/Lantern). The demo uses the glTF as the raw source and the GLB as the high-quality export.

## Desktop

Use Node.js 24 and npm on a computer with a desktop session.

```sh
npm ci
npm start
```

Choose **Open library** once. Dragon Hoard remembers the last directory you picked. Set `HOARD_ROOT` to override it at launch. Use **Refresh library** to rescan after adding or changing files.

### Restart automatically after a push

Use a clean checkout of `main` with a trusted `origin` remote and working Git credentials. From the repository, run the following once per desktop session.

```sh
git pull --ff-only
npm run watch
```

Leave the terminal open. The launcher checks `origin/main` every 15 seconds. Local commits become visible to other computers only after a push. The launcher fetches, fast-forwards to the fetched commit, runs `npm ci` and relaunches with `npm start`. Several pushes between checks become one update. Only use this mode with a repository you trust to run code on your computer.

The app restarts automatically when idle. If you have unsaved work or an open dialog, choose **Keep editing** or **Discard and restart**. After saving, click **Restart to update**. Closing the app normally stops the launcher. Local Git edits or divergent commits pause updates. The launcher never stashes, resets or pushes your changes.

**What’s new** lists the incoming commit titles in the restart prompt. If you choose **Keep editing**, you can reopen the list from **Update ready**. After a restart, the desktop shows a dismissible summary of the installed update. It also shows changes after a manual fast-forward on `main` once you’ve run this version. For large updates, the list shows the latest 50 titles and the total commit count.

![Update prompt offering to keep editing or discard changes and restart](docs/screenshots/update.png)

Set `HOARD_WATCH_SECONDS` to an integer from 2 to 3600 to change the interval. Use `npm start` for a session without automatic updates.

## Connect a NAS in the desktop app

```mermaid
flowchart LR
    NAS["Synology shared folder<br/>Assets and metadata files"] <-->|"Mounted drive"| Desktop["Dragon Hoard desktop"]
    NAS <-->|"File Station over HTTPS or HTTP"| Desktop
    Desktop -->|"Keep selection offline"| Copies["Local copies"]
    Copies -->|"Open offline"| Desktop
    Desktop --> Local["Desktop catalog"]
    NAS --- Server["Optional Docker server"]
    Server --> Shared["Server catalog"]
    Web["Browser"] --- Server
```

The desktop app and the optional web server can read the same files. They share asset files, metadata, saved image previews and Blender renders through the library folder. Each keeps its own catalog for packs, cover choices and other library settings.

### Use File Station through Twingate

1. Connect Twingate and check that you can sign in to DSM and open File Station. Twingate must allow the DSM hostname and port. No SMB mount or extra NAS package is required.
2. Choose **Settings → Connect to Synology** in the desktop app. Enter the direct DSM address and the File Station path (for example, `/Assets/Game Art`). You can paste a DSM browser link that opens File Station under `/webman/`. Dragon Hoard keeps only the protocol, hostname and port. Omit the internal `/volume1` prefix from the folder path.
   - **HTTPS** is recommended. Use an address such as `https://nas.example.com:5001` with a trusted certificate that matches the hostname.
   - **HTTP** is available on trusted networks. Enter an address such as `http://nas:5000` and choose **Connect via HTTP**. HTTP sends your password, verification code, session and files without encryption. If DSM redirects to HTTPS, enter the HTTPS address directly. Dragon Hoard never switches protocols automatically.
3. Enter a DSM account with File Station access, its password and a current two-factor code if enabled. Dragon Hoard remembers the address, folder and account. It keeps your DSM session in memory and discards the password and code after sign-in.
4. Browse the library, stream files, download a selection or keep assets, packs or the whole library offline. **Settings → Sign out of DSM** leaves the local index and offline copies available. After restarting, choose **Reconnect** to sign in again. Dragon Hoard reuses the saved index. Choose **Rescan** to pick up changes made in File Station or on another computer.

With write access, **Import asset** adds new files or grouped assets, including alternate formats, previews, licenses and metadata. Allow temporary desktop space for the import. **Uploading to Synology** starts after local staging. The upload uses a hidden name until File Station publishes the completed file or folder. Existing names are refused. If the connection drops, rescan before retrying. A hidden `.hoard-upload-…` file or folder can remain if cleanup could not reach the NAS.

File Station and mounted folders keep separate desktop catalogs and offline copies. Both read metadata saved next to the assets. Existing shared Blender previews can be viewed through File Station. Keep the asset offline to make a new Blender render or inspect a Unity package or archive. Use the mounted drive for editing existing files and metadata, deleting originals, extracting packages and **From link** downloads.

### Use a mounted network drive

1. Connect to the Synology shared folder in your operating system. Map a network drive in Windows, connect to an SMB share in Finder or mount the share on Linux.
2. In Dragon Hoard, choose **Settings → Open network drive** and select the mounted asset folder. The desktop app uses your operating system's permissions. You can skip the Container Manager setup for this workflow.
3. Keep using the same mount path. The first scan saves a searchable index locally. Subsequent launches use that index. Click **Rescan** to pick up external changes, including changes to JSON metadata. The app keeps up to 2,048 recently loaded thumbnails between scans. Manually added image and video previews are still stored in your desktop catalog.
4. If the drive disconnects, you can browse saved entries and previews. Editing is disabled while offline. Remount the share and click **Reconnect**. An empty mount point after a previously populated scan is treated as disconnected to preserve the last catalog.

**Open library** continues to open a local folder. For a fixed network library at launch, set `HOARD_NETWORK_ROOT` to its absolute, canonical mount path. This setting takes precedence over `HOARD_ROOT`. Catalog and cache data are local to each desktop.

### Import a Fab or store download to the NAS

Open a network drive in the desktop app and choose **From link**. The app creates a folder named `.dragon-hoard-downloads` on that drive and watches it while the dialog is open. Use one of these paths.

- **Fab in Brave** — Paste a listing URL, expand **Set up Download all in Brave** and follow the steps below. Open Fab's file list and click **Download all** in the Dragon Hoard panel to queue the visible files.
- **Manual downloads** — Click **Open in default browser**. Sign in, accept the store terms if required and choose the files you want. Set the browser to ask where to save each download and paste the network folder path.
- **Direct file URLs** — Expand **Download direct file links to the NAS**, paste one URL per line and click the download button. Dragon Hoard streams each file to the network drive without using a local downloads folder. Use a link to the file itself. Audio, video, engine packages, models, textures and custom formats are supported. For empty files, installers or launchers, choose **Import asset** manually. Use the browser for links requiring your session. Failed links stay in the box for retry. Store the listing URL in **Source** instead of temporary signed download URLs.

Wait for your downloads to finish. Choose any finished file as **Main**, including standalone images, audio and files without an extension. Use **Format** for alternate files, **Materials** for model textures and **Companion** for matching Unreal payloads. The app suggests assignments for matching names. Check the list and select **Skip** for unrelated files, including earlier downloads. Temporary browser files such as `.part` and `.crdownload` stay hidden. **Review import** opens the ordinary import dialog with the chosen files. Confirm the formats and qualities, add a license or previews, then select **Move to library**. Original downloads are removed from the inbox only after the new asset folder has been published. Skipped files stay in the inbox. Allow space on the share for temporary copies while importing.

The asset files stay on the NAS until you request offline copies. The desktop still maintains its local catalog and thumbnail cache. Choose **File format**, **Model quality** and **Material quality** in the inspector, then use **Keep selection offline** for that combination, or **Keep all versions offline** for the entire asset.

#### Set up Brave for Fab

1. Click **Copy extension folder** in Dragon Hoard. In `brave://extensions`, turn on **Developer mode**, choose **Load unpacked** and select the copied folder. You can also use the repository's `public/brave-fab` folder. Keep the folder in place. After updating the extension, click **Reload** on its card and refresh any open Fab tabs.
2. Copy the NAS inbox path from **From link**. In `brave://settings/downloads`, change **Location** to that exact folder and turn off **Ask where to save each file before downloading**. This changes all downloads in that Brave profile. Consider using a separate profile or restoring your settings afterward.
3. Open your listing in Brave, sign in and complete any purchase or license steps yourself. Open the download list, expand the formats you want and check the count on **Download all**. If the icons have no labels, the helper may ask you to demonstrate the first download. Allow multiple downloads for Fab when prompted. You can also manage the site permission at `brave://settings/content/automaticDownloads`.
4. Leave the list open. The helper waits for each download to finish. **Stop after this file** and **Continue** preserve progress on the current page. Wait until the batch finishes before choosing **Review import** in Dragon Hoard.

The extension runs on Fab and uses Brave's downloads permission to check transfer status. It creates and removes a small test file before requesting assets. It checks that the destination folder is named `.dragon-hoard-downloads`. Check the full path yourself if you have more than one drive. Version 1.3 recognizes visible download controls for models, materials, archives, audio, sprites, animations, video, fonts, documents and common engine packages. For unfamiliar formats, use the browser to save the file to the same inbox. If Fab hides files, changes its layout or requires extra confirmation, use the manual download option for those files.

### Keep network assets on this computer

- Open an asset and click **Make available offline**. Dragon Hoard copies the original file to your desktop storage, preserving its relative path. Use **Show in folder** to find it. **Local only** includes assets with at least one downloaded file. An amber drive badge shows a partial copy. Check the file count in the inspector after selecting one variant or interrupting a transfer. Use **Update local copy** or **Keep all versions offline** to fetch the rest. Artist-supplied covers travel with offline assets. A shared cover stays until you free its last local asset.
- Choose **Keep pack offline** for a pack or **Settings → Keep entire library offline** to copy all indexed assets, including preview-only files. Check free space before starting a large copy. Click **Stop transfer** to stop after keeping completed files.
- The desktop app uses the local copy when available. **Update local copy** refreshes one file. **Settings → Sync local copies** checks existing copies against NAS file sizes and modification times. To include newly added files, rescan and copy the pack or library again.
- Choose **Local only**, open an asset, and click **Remove local copy** in the inspector. For multiple files, **One file** lets you select a format, texture or project file by its path. Search large projects by filename. **Whole asset** releases the entire offline group. The originals stay on the NAS. Removing a dependency can leave an incomplete offline asset. **Sync local copies** skips removed files. To get them back, use **Update local copy** or **Keep all versions offline**.
- Removal requires access to the original and a local copy that matches its saved checksum. Dragon Hoard also checks the checksum before replacing a local file. If you edit a downloaded file, move your work to a separate project folder before replacing it.

Sync runs on demand from the drive to this computer. Edits to offline copies stay local. Removed or renamed originals leave the previous copies on disk, accessible via **Settings → Open offline folder**. Each network library has its own folder under `Network/<library ID>/files` in Electron's user data directory. Transfers copy the selected asset files. Related textures and dependencies need to be selected separately or included in the same pack. The offline index and cached thumbnails stay on this computer. The library stores shared renders and saved image previews beside the asset.

## Change the layout

Use **Grid view** or **List view** beside the asset count. Open **Settings** in the top bar to resize thumbnails, hide secondary details or collapse the desktop sidebar. **Reset layout** restores the defaults. These preferences stay on this device and survive restarts. The browser keeps a separate layout for each site.

## Import a single asset

Choose **Import asset** and select the main file. You can rename the copy and click **Import** immediately. A file imported on its own goes directly into the library root. The original stays in place.

The upload bar shows the percentage and bytes sent for the main file and its attachments. **Finishing import** means the library is still saving or checking the asset. Files already in the network drive’s download inbox show a moving status instead of counting toward the upload total. To cancel an import, click **Stop**.

For an asset with multiple files, drop files directly into the matching field in the import dialog or use its file picker.

- **Add formats** (or **Add models** for a 3D model) attaches other versions you already have, such as OBJ and GLB copies of an FBX. Each file keeps its own name. Dragon Hoard does not convert between formats.
- Enter **Publisher / creator**, **Source** and **License** as needed. The license can be a name or URL.
- Under **License file**, choose **Attach file** to upload a document or **Use existing** to search this library by filename, license, creator or asset. Check the source asset path when names match. Choosing a saved document fills an empty **License** field.
- **Add previews** accepts multiple images and videos. The first image is the cover. Select the star on a different image to use it instead. Remove a file with × before importing.

If you include details or attachments, Dragon Hoard shows the new folder name before you confirm. It copies everything into that folder and opens a single asset card. Imports need write access and never merge into an existing folder. If there is a conflict, change the main file name. For File Station, use a DSM account that can upload and rename files in the library folder.

For example, an import of `Tree.fbx` with another format, a license and two previews creates this folder.

```text
Tree/
  Tree.fbx
  Tree.fbx.dragon-hoard.json
  Formats/Tree.obj
  License/Terms.pdf
  Previews/Front.png
  Previews/Turntable.webm
```

Use **File format** in the inspector to switch the active preview and download. All formats share the main asset's credits, tags and gallery. **Make available offline** copies the files in the group, including the license document and original previews. The desktop catalog retains the metadata. To transfer the asset to another library, copy the complete original folder including the JSON file and refresh. This restores the initial preview selection. Later preview edits and cover changes stay in the catalog.

A folder pack linked to the entire library automatically includes imported assets. Use **Rescan** for existing files. You can attach external materials at import or later from the inspector.

### Video tutorials and books

- **Tutorials**. Choose **Import asset** and select the first video. Check **Video tutorial**, then choose **Add lessons** to select more videos. The first video stays first. Each batch of additional lessons follows in filename order, with lesson 2 before lesson 10. Switch videos with **Lesson** in the inspector. Playback depends on the codecs available on your device. You can always download the selected video.
- **Books**. Import a PDF, EPUB, MOBI, AZW, AZW3, DjVu, FB2, CBZ or CBR file. Use **Add formats** for other editions and **Add previews** for cover art. Select **Read PDF** to turn pages or enter a page number. For other formats and protected PDFs, download the file and open it in a compatible reader.
- **Resources**. Choose **Add files** or **Add folder** to include exercises, example projects, references or archives. The inspector lists individual downloads and offers **Download resources (ZIP)** for multiple files. The ZIP preserves subfolders and excludes the lessons and book files.

For a video or book already in the library, open **Edit files & resources**. You can turn a video into a tutorial here, add lessons or replace resource files. Resources and lessons are searchable on the parent card and travel with the asset when you make it available offline. Keep the `Lessons/` and `Resources/` folders alongside the main file and its metadata when moving the asset.

### Import a 3D model with several qualities

```mermaid
flowchart LR
    Card["One asset card"] --> Format["File format<br/>GLB, glTF, FBX…"]
    Format --> Mesh["Model quality<br/>Raw, High, Medium or Low"]
    Card --> Maps["Material quality<br/>2K, 4K, 8K…"]
    Card --> Shared["Shared files"]
    Mesh --> Export["Model + materials ZIP"]
    Maps --> Export
    Shared --> Export
```

For a Fab download with four qualities each of FBX, GLB, glTF, USDZ and Unreal, use a single **Import asset** dialog.

1. Choose a main file such as `onion_tlwmdcwiw_high.glb`. A self-contained GLB can be previewed in the inspector.
2. Under **Model quality**, select **Auto quality** and use **Add models** to choose the remaining mesh files. Check each row, including the main model. Dragon Hoard recognizes Raw, High, Medium (including `_mid`) and Low. You can also select a quality before adding a batch. For a RAR, 7Z or ZIP containing a model, choose the 3D format inside it. The batch dropdown can label several unmarked archives together.
3. Under **Materials & textures**, choose **Add files** for maps, material files or archives such as `onion_tlwmdcwiw_exr_raw.zip`. Use **Add folder** for a texture directory with subfolders. **Auto quality** reads image dimensions, including EXR, TIFF and HDR, and uses the longer side for texture maps. A 2048 × 1024 roughness map goes in **2K** even if its name says 4K. Sizes outside the available levels go in **Shared**. For archives and unreadable headers the app falls back to file and folder names. You can also pick a quality before adding a batch or change it afterwards. Use **Shared** for files every quality needs.
4. Add credits, a license and previews, then click **Import**. One card represents the whole model. The JSON beside the main file records the variants and relative material paths. Material sets live in `Materials/<quality>/` inside the asset folder. Only the files marked **HDRI card** also appear in the gallery.

Choose **Add raw file** to keep the original model alongside High, Medium and Low. The new row starts at **Raw** even when the filename has no quality label. Each quality uses a file you supply. If several qualities share a filename like `Onion.fbx`, each alternate keeps its name under `Formats/<quality>/`. The main file stays at the top of the asset folder.

In the inspector, **Model quality** switches the mesh used for previews and downloads. Changing **File format** keeps the same model level when available. **Material quality** follows the model until you choose a different material set. Choose **Match model quality** to restore automatic matching.

**Model + materials (ZIP)** contains the chosen model, that material set and shared files. A quality-specific file takes precedence over a shared file with the same relative path. The export restores the original folder structure beside the model. The ordinary download button saves just the chosen model. On a network drive, **Keep selection offline** copies the chosen model, its selected and shared materials and the license document. **Keep all versions offline** copies the entire asset. Both leave the originals on the NAS.

Source archives stay intact. To unpack a model, select its format and choose **Extract archive** in the inspector. Attach separate downloads under **Materials & textures**. For glTF, keep the buffer and texture names and subfolders used in the model. The viewer looks in the selected material set first, then beside the model. Add these resources as materials if you want them copied with the model for offline use. Dragon Hoard leaves the original references untouched.

### Import materials from texture maps

Drag several texture images or folders onto the library, or select several images with **Import asset**. For example, drop `Brick_BaseColor_2K.png`, `Brick_NormalDX_2K.png`, `Brick_Roughness_2K.png` and `Moss_Albedo_4K.tif` together. Dragon Hoard proposes **Brick** and **Moss** as separate material cards. For generic names like `Normal.png` and `Color.png`, drop their containing folders so the folder names identify each material. Folder imports skip non-texture files.

1. Review the suggested names, map types and resolutions. Dimensions take priority over filename hints. Use **Move…** to correct a group, **Other** for an unrecognized map, or **Shared** for a file used at every resolution.
   - Drop PNG, JPEG, WebP, MP4 or WebM files onto a material’s **Previews** area for its gallery. The first image is the cover.
   - Drop alternate images, archives, documents or other supporting files into **Other formats**. Select them from **File format** in the inspector. Files dropped with the maps that aren’t texture images or material sources go here when there’s one material. For several materials, choose which one gets each extra file.
   - If you dropped a PNG with the maps, open **Move…** on its row and choose the material under **Use as preview** or **Attach as other format**.
2. Add the creator, source and license if they apply to the whole batch. Confirm the import. Each card has its own folder with one original map at the root, the other maps under `Materials/<quality>/` and a portable `.dragon-hoard.json` file beside the main map.
3. Select a material and choose **Sphere**, **Cube**, **Cylinder**, **Torus** or **Plane** below the preview. Drag to rotate and scroll to zoom. Switching models reuses the loaded maps. Dragon Hoard remembers your choice in your layout settings. The preview uses thumbnails and supports normal maps (OpenGL or DirectX), color, roughness, metallic, occlusion, height, bump, displacement, diffusion, opacity, emission and packed ORM or RMA maps. The dropdown shows the individual maps. When WebGL or a thumbnail is unavailable, you can still download the originals.
4. Select **Material quality** to download **Texture maps (ZIP)** or keep that resolution offline. Expand the file count to download individual maps. To add more later, drop them into **Texture maps** under **Edit files & textures**.

**Height** and **Displacement** are separate map types. Drop `Rock_Height.png` and `Rock_Disp16.exr` together to use both. Height supplies bump shading. Displacement moves the preview mesh, with darker pixels moving inward, middle gray staying level and brighter pixels moving outward. Drag the **Displacement** slider to adjust the effect or set it to 0% to see the original shape. This changes only the live preview. To use an older map saved as Height for displacement, open **Edit files & textures** and change its map type to **Displacement**.

If a material shows dark patches, check **Displacement only** to view the same shape and camera with a plain matte surface. The filename beside the checkbox is the active map. Choose **Plane** to check the relief against the flat image under **Material preview**. If the patch disappears in isolation, check the other map assignments under **Edit files & textures**. If it remains, inspect the red channel of the displacement file for a matching change in height.

For wax, skin or leaves, drop `Wax_Diffuse.png` and `Wax_Diffusion.png` together. **Diffuse** supplies the base color. **Diffusion** controls an approximation of subsurface scattering in the 3D preview. Names such as `SSS`, `SSS_Mask`, `Subsurface` and `Subsurface_Scattering` also work. Brighter areas soften the transition from light to shadow, and color maps control each RGB channel separately. Set the **Diffusion** slider to 0% to compare with the original lighting. The slider affects only the preview.

For glass, drop files such as `Glass_BaseColor.png`, `Glass_Refraction.exr` and `Glass_IOR.png` together. The live preview uses **Transmission** when available. Otherwise it approximates **Refraction** as a transmission mask using the red channel. **Opacity** controls transparency separately. You can inspect and download an **IOR** (index of refraction) map individually. The live preview uses a fixed IOR of 1.5.

If a map was previously saved as **Other**, open **Edit files & textures**, change its map type and save. Reimporting identical files preserves your saved choices.

### Import a folder with Materials, Substances and Textures

Drop the parent folder (for example, `7.0.0`) onto the library. You can also select the three sibling folders in Finder and drop them together. Keep the subfolders intact.

```text
7.0.0/
  Materials/
    Stone/Stone.usd
  Substances/
    Stone/Stone.sbs
    Stone/dependencies/Noise.sbsar
  Textures/
    exr4k/Stone_height.exr
    png4k/Stone_basecolor.png
    png4k/Stone_normal.png
```

Dragon Hoard groups matching names into one card per material. It checks the image dimensions first and uses folder names like `exr4k` and `png4k` when dimensions are unavailable. Review the groups and select **Import**.

Each card gets its own folder containing its part of the three trees. Relative links such as `../../Textures/png4k/Stone_normal.png` still point to the original map. Select **File format** to switch between USD and Substance. **All formats + maps (ZIP)** includes both formats, the dependencies and maps at the chosen resolution. A USD layer from `Materials/Stone/` can also have a material card without a Substance source.

### Reimport materials

Drop the same folders again and choose **Import**. Dragon Hoard checks matching material names, file paths, resolutions and file contents. It skips identical files and reports how many it skipped. On a local or mounted drive, a matching card can also pick up new maps, dependencies and formats. The original files, tags, previews, creator, source and license stay in place.

If a file at the same path has changed, that material stays in the dialog for review. Other materials continue importing. Use **Edit files & textures** to replace a file deliberately, or rename the material to keep a separate version. With Synology File Station, you can skip duplicates and import new cards. Mount the drive to update existing cards.

### HDRI previews and shared files

Drop a single environment folder onto the library or select its files together with **Import asset**. **Pack type** shows what Auto detected. Choose **HDRI** or **Material** to override it before editing. Switching type starts over with the original selection. A single EXR, HDR or TIFF also offers **Single asset**.

For example, dropping `NightEnvironmentHDRI013_16K_HDR.exr`, `NightEnvironmentHDRI013_16K_TONEMAPPED.jpg`, `NightEnvironmentHDRI013.webp` and `NightEnvironmentHDRI013.png` together creates one card under **HDRIs**. The EXR is the main file, the JPG goes in **Tone-mapped** and the two square images become **Previews**. The largest preview is the suggested cover. Use the star to choose a different one. A single recognizable license document such as `LICENSE.txt` fills **License file**.

Use the original HDR or EXR for scene lighting and reflections. A tone-mapped JPG compresses the brightness range for display. It can work as a backdrop, but it loses the relative intensity of bright lights such as the sun. Neither panorama describes surface height.

To add another version, drop one or more JPEG, PNG, WebP, AVIF or TIFF files into **Tone-mapped** during import or under **Edit files & textures**. The image role selector lets you reassign an existing attachment without uploading it again. Dragon Hoard recognizes names such as `_TONEMAPPED`, `_Tone-Mapped` and `_LDR` in older HDRI packs. It keeps each original once in `Formats/` and records the assignments in the asset JSON.

Choose **Tone-mapped** under **File format** to inspect or download that version. A 2∶1 image supports **View 360°**. Display previews support up to 16384 × 8192 pixels and 256 MiB per image. These limits only affect previews. On a network drive, **Keep this version offline** includes the selected file and its license.

Auto checks for matching names, environment hints and 2∶1 dimensions. Named surface maps and different environments stay in the material review. Import separate environments one at a time. If several resolutions share a name stem, **Main HDRI** lets you change the suggested primary. The other sizes stay on the same card under **File format**. The JSON alongside the asset preserves the HDRI classification on other computers.

Choose **Import asset** and select an EXR, Radiance HDR or TIFF file. The dialog shows a preview and the original dimensions before upload. Use **Add formats** for other resolutions, then switch between them in the preview. Click the image to enlarge it. For a 2∶1 panorama, choose **View 360°** and drag to look around. The flat view works without WebGL.

Choose **Add to previews** in the enlarged flat view to include a display copy with a standalone import. For an existing HDRI, enlarge the image in the inspector and choose **Save view as preview** to share it beside the asset. A saved cover appears first when you reopen the card. **Open HDRI preview** shows the environment again.

Preview panoramas up to **16K (16384 × 8192)** and 2 GiB. Dragon Hoard reads scanline EXR and Radiance HDR files in strips, averages the lighting and tone maps a display copy up to 1600 pixels wide. Tiled, deep and multipart EXRs use a separate decoder path limited to 256 MiB. You can still import and download the original when a preview is unavailable.

To use the same environment with a model and on its own, attach the EXR, HDR or TIFF under **Materials & textures** and check **HDRI card**. For an existing asset, open **Edit files & textures**, check the box beside the file and click **Save changes**. The file lives once in `Materials/Shared/`. The parent asset's JSON records the link so a fresh library scan can rebuild the card.

**Auto quality** suggests HDRIs for HDR files, 2∶1 panoramas and names such as `Sky` or `Environment`. Common map names such as `Roughness` and `Normal` stay with the textures. Check the preview below the material list before importing. Unchecking **HDRI card** removes the card link and keeps the file in **Shared**.

Open **HDRIs** in the library. Files such as `Forest_1K.exr` and `Forest_4K.exr` attached to the same asset share one card. For matching filenames with different pixel sizes, Dragon Hoard puts the additional sizes in subfolders. Choose a **Resolution** and click **Download HDRI** to get just that file. On a network drive, **Keep this resolution offline** caches only that size. The parent model's ZIP still includes its shared files.

### Substance materials

Drag a Substance material folder into the library. Dragon Hoard matches a source (`.sbs`), a published archive (`.sbsar` or `.sbsrar`) and exported maps by name. You can drop several material folders together. **Import asset** also accepts a single Substance file.

1. Review **Dependencies** before saving. The attached count shows how many files will travel with every resolution. Expand a folder to check its contents. Substance uses `?himself` to refer to the current package, so there is no separate file to add. Dragon Hoard checks the first 16 MiB of each supplied `.sbs` for relative file references and follows links to other supplied graphs. It also recognizes folders such as `Dependencies/`, `Inputs/`, `Resources/` and `Stone_dependencies/`. When several materials share a directory, use a material-specific folder or attach ambiguous files manually.
2. Drop any missing files or folders into **Dependencies**, or use **Add files** and **Add folder**. For a graph that links to `Nodes/Weather.sbs`, include the `Nodes` folder. A loose file matching a single unresolved name can also fill that path. Links outside the main graph's folder need to be relinked in Substance Designer. Dragon Hoard never fetches external files, runs a graph or inspects the contents of a compiled archive.
3. Keep exported maps separate from graph inputs. The material preview uses the exported maps. In **Edit files & textures** you can add, remove or replace dependencies, add matching formats and choose a projection such as **UV mapping**.
4. Choose a format and map resolution, then use **Material + dependencies (ZIP)** or **Keep selection offline**. Linked files stay at their original paths relative to the main graph and travel with every resolution.

For a Blender model, attach the actual exported maps under **Materials & textures**. A Substance file alone can't replace the images referenced by a `.blend`.

## Edit files and textures

Select the asset and click **Edit files & textures** in the inspector. The library must be online and writable.

1. Use **Replace** on the main file, an alternate format or a texture. Choose the same file type. Dragon Hoard keeps the original filename so references still resolve.
2. Choose **Add formats** or **Add raw file** to keep another version. Under **Materials & textures**, add files or a folder, then set the quality of each group. Use × to remove one file or a whole group.
3. Click **Save changes**. The app uploads only new and replacement files and updates the JSON beside the main file. Credits, tags, previews and pack membership stay with the asset. Update your offline selection to get the revised files.

![Editing a lantern's high-quality GLB, raw glTF and 2K texture set](docs/screenshots/edit-files.png)

### Delete an asset or recover files

Click the trash icon beside **Edit files & textures**. Expand the file count to review the paths, then choose **Move to trash**. This affects the shared library. To keep the shared original, use **Remove local copy** in the offline section.

![Delete confirmation with the nine files belonging to the lantern](docs/screenshots/delete-asset.png)

Deleting an asset also moves its saved views and shared Blender renders to the recovery folder. Removing a Blender format moves the renders for that scene. Replacing a scene under the same filename keeps its existing renders until you request a new one.

Deleted, removed and replaced files move to a hidden `.hoard-trash-…` folder at the library root. The confirmation message gives the folder name. These files still use disk space. To recover a file, show hidden folders, copy the needed files back to their original relative paths and click **Rescan**. Check for newer versions before overwriting anything. Restoring the files does not restore catalog-only previews or pack assignments.

## Find, preview and tag assets

- Browse **All assets**, filter by type, or search across names, alternate filenames, relative paths, tags, publishers, creators, sources and licenses. Combine a type and a tag to narrow the gallery. Results are paginated in groups of 60.
- Open an asset and type a tag in the inspector. Press Enter or + to save. Remove a tag with its × button. Tags are case-insensitive and support spaces.
- Image cards load reduced WebP previews on demand. [HDRI previews](#hdri-previews-and-shared-files) have their own size limits. For other images the worker tries the first frame or composite of Aseprite, PSD, PSB, XCF, TIFF, TGA, DDS, EXR, HDR, HEIF, QOI and other supported raster originals up to 64 MiB and 67,108,864 pixels. Layer editing and high dynamic range display still require the source application. Supply an optional cover by placing `Knight.preview.png` next to `Knight.blend` and `Knight.fbx`. Both cards use that cover. JPEG and WebP covers also work. An unmatched cover stays visible as a regular image.
- Play supported audio from its card. Select a card for the full preview or a download. Unsupported assets show a type icon.

**Import asset** and the library scan preserve ordinary files regardless of extension. Unknown types appear under **Other**. Search by filename or extension, attach credits and previews, and use **Save a copy** or **Download** for the original. The same file can be kept offline.

- Browser-compatible images, audio and video use the device’s decoders. Inline images and WebGL models have a 64 MiB limit.
- With WebGL, orbit self-contained GLB and VRM meshes, OBJ geometry, STL, PLY, compatible FBX and glTF. A glTF can reference up to 64 relative buffers or images within the same 64 MiB total. External URLs and parent directory references are disabled. Some compression schemes, shaders and external FBX or OBJ materials require the original editor.
- If a model or material has a saved image or matching cover, the inspector shows it first. Choose **Open 3D view** to load the interactive viewer and its textures.
- The 3D viewer chooses a frame based on the model's initial viewing angle. The aspect ratio stays fixed as you orbit, pan and zoom. Click **Save view as preview** to capture the current framing and material selection. Save several angles to the same asset, even when viewing an alternate format or quality. Open **Previews** to choose which image is the cover.
- TTF, OTF, WOFF and WOFF2 files up to 16 MiB can show a type specimen.
- The inspector reads up to 64 KiB for a text preview, including source code, markup, UTF-8 and UTF-16 with a byte order mark. It displays the text without running it. For other binary files it shows the first 128 bytes in hex and ASCII. This helps identify proprietary formats while keeping the original available to its own editor.

### Blender scenes

Opening a `.blend` file starts headless Blender only if the inspector has no previous render or saved image to show. Dragon Hoard saves each successful render as a PNG beside the scene, such as `Room.blend.dragon-hoard-render-2K.png`. The PNG includes the missing-texture report. A second computer can read it without running Blender. The local catalog keeps an offline copy. Opening an older locally cached render shares it when the library is writable and that quality has no shared preview yet. Reopening the app, rescanning or editing the scene or textures leaves that render in place. Scanning and scrolling through the library do not start Blender.

Choose **Render again** to update the inspector. If you select a material quality that has no render yet, the inspector identifies the previous quality until you render the new one. If rendering fails, the previous image stays available. **Save view as preview** adds a separate still to the asset's gallery. Rendering again leaves gallery images, the cover and the scene untouched.

The inspector uses the active camera's framing and display aspect ratio, including the scene's pixel aspect ratio. Without a camera, Dragon Hoard fits a portrait, square or landscape frame around the model with a little space on every side. Cycles uses adaptive sampling and CPU denoising where available. Blender builds without OpenImageDenoise use a higher sample limit.

The preview uses packed images, the selected **Material quality** and shared files. It can reconnect a map in another format or size, such as `Tile_2K_Roughness.exr` for `Tile_4K_Roughness.tiff`. For missing links it also checks other resolutions attached to this asset. It uses matching folder names to distinguish duplicate maps and leaves unresolved ties alone. The preview keeps a linked world HDRI even when the scene has no lamps. For a loose scene, Dragon Hoard also checks beside the scene and in common folders such as `Textures` and `Maps`.

For unresolved links the inspector lists up to four filenames and uses the affected shader inputs' default colors. Attach those files under **Edit files & textures**. Choose **Shared** for maps or HDRIs needed in every ZIP export and offline selection. Preview relinking never rewrites the `.blend`. To fix the links in Blender itself, use **File → External Data → Find Missing Files**, then **Pack Resources** and save the scene. Previously saved previews keep their original pixels until you replace them.

For desktop use, install a version of Blender with Cycles that can open your files. Dragon Hoard checks the usual Windows and macOS installation folders and then looks for `blender` on the system path. To choose a particular installation, set `HOARD_BLENDER` to the full path of the Blender executable before starting Dragon Hoard. With a mounted NAS drive, Blender runs on your computer. The Docker image includes Blender for the self-hosted web app.

Only open scenes you trust. Automatic script execution is disabled, but Blender can still load referenced resources. Pack textures and linked files into the scene when possible. The preview uses CPU rendering, reduced samples and a 90-second timeout. Scenes that rely on scripts, the compositor or video editing may look different from the final render.

## Save credits, licenses and tags with an asset

1. Open the asset and find **Metadata** in the inspector. Fill in **Publisher / creator**, **Source** or **License**. A source can be a URL, a store name or plain text. HTTP and HTTPS addresses have a button to open the source in your browser.
2. Under **License file**, choose **Attach file** to select a document from your computer or **Use existing** to search licenses already attached in this library. **Replace file** lets you change a saved attachment. Remove a pending selection with **×** to keep the original. A linked HDRI uses the model’s license by default. Set a license or attach a document on the HDRI to override it for all resolutions. **Keep this resolution offline** includes the applicable license file.
3. Unsaved drafts stay in this app session when you switch assets. Click **Save metadata** before closing or reloading the app. The app saves your credits and current tags in the catalog and tries to write a small JSON file beside the asset. Check the status below the button to confirm both copies were saved. You can also save an asset that has only tags. Once saved, future tag edits update the JSON file automatically.
4. When moving or backing up a file, keep the pair together. For `Knight.fbx`, include `Knight.fbx.dragon-hoard.json` and the `License` folder if attached. If you rename the asset, rename the JSON file to match. Files imported separately have independent metadata. Keep grouped formats in their asset folder. Opening the folder in a fresh catalog or clicking **Refresh library** reads those files automatically.

Dragon Hoard checks license uploads by content. Identical documents share storage through hard links when the drive supports them. Each asset folder keeps a usable license file even if you move the original asset. Drives without hard links get a separate copy. Editing a hard-linked file in place outside Dragon Hoard changes all its links. Use **Replace file** in the app to change just one asset. For assets sharing a folder, choose a new filename if the existing one belongs to another asset with different terms.

Dragon Hoard reserves the `.dragon-hoard.json` suffix for metadata and omits those files from the gallery. Each file contains a format version, source, creator and tags, plus any license and attachment names. Only include source links you are comfortable sharing with anyone who has access to the library.

### Recover missing or conflicting metadata

- **Catalog only** means the current edits are in this catalog. Check that the asset directory is writable and click **Save metadata** again before copying the asset elsewhere.
- If a metadata file is missing, save again to recreate it from the catalog. A damaged file or a file changed since the last scan is preserved. Keep a copy, compare it with your current edits and move it aside before saving the catalog version.
- Refresh after making changes in another app. Valid external updates load on refresh when the previous copies were in sync. The app preserves pending local edits if they conflict with a file on disk. When two Dragon Hoard clients save the same file, one may report a conflict. Its edits stay in its own catalog. Compare both copies before resolving the conflict. A temporary lock directory such as `.Knight.fbx.hoard-lock` protects the file during a save. If a crash leaves a lock behind, first stop all writers, then remove only the empty lock directory and retry.

## Create and manage packs

Choose **Add pack** in an open library and give the pack a name.

- **Link folder** includes all assets in that library folder and its descendants. Use **Refresh library** to pick up new files. A more specific folder pack takes precedence over a parent pack.
- **Pick assets** lets you search and select files from different folders. These selections override folder membership. Each file can be in one custom pack at a time. Missing paths stay selected during edits. Uncheck them under **Missing assets** if the files have moved or are gone permanently.

Click **Create pack** to open it. Choose a pack in the sidebar to filter its contents by type, tag or search. **Edit pack** lets you rename it, change its members or remove it. Removing a pack clears its uploaded previews and releases its members, preserving the original files, their tags and individual previews.

Packs group files in the open library without moving them. To add a downloaded ZIP, extract it into the library first, refresh and link the extracted folder. ZIP files appear under **Archives**.

## Inspect and extract RAR, 7Z and ZIP files

1. Use **Import asset** to select a single archive, or **From link** for downloads on the network drive. Keep the default archive format if you want Dragon Hoard to identify Unreal content. If the archive already lives in your library, open its card. Existing archives are checked on first selection to avoid opening every archive on a large drive.
2. Dragon Hoard reads the directory of the archive. A `.uproject` identifies an **Unreal project**. Archives with `.uasset` or `.umap` files and no descriptor appear under **Unreal assets**. The inspector shows the project path when available, file counts and unpacked size. The catalog caches this summary.
3. Choose **Extract project**, **Extract content** or **Extract archive**. Confirm the name of a new folder and choose **Extract pack**. Dragon Hoard opens the new pack and keeps the original archive. On a network library both stay on the share. Use **Make available offline** or **Keep pack offline** to request a local copy.
4. Open the project card to see engine details. If only a `Content` tree is provided, keep its relative paths intact when adding it to a compatible Unreal project. Check any included documentation for plugin or version requirements.

Extraction requires write access and enough free space for the expanded files. It preserves nested file paths, skips hidden files, `__MACOSX` and embedded Dragon Hoard metadata, and copies source, creator, license text and tags to extracted project descriptors. Previews and attached license files stay on the original archive. Canceling before the new folder is published discards the temporary extraction.

Only single-volume, unencrypted archives are supported for extraction. Links, unsafe paths, conflicting filenames and special files are rejected. Limits are 100,000 entries, 64 MiB of listing data and 128 GiB of expanded files per archive. Archives that cannot be unpacked can still be stored and downloaded.

The build includes [7-Zip 26.06](https://github.com/ip7z/7zip/releases/tag/26.06) from `7z-bin`. Its platform licenses are under `dist/7zip`. No separate installation is needed. After updating from an older checkout, run `npm ci` before `npm start`. Reload the Brave helper in `brave://extensions` if you use it for store downloads.

## Import Unreal Engine assets and projects

Choose a `.uasset` or `.umap` in **Import asset** to see its type and embedded thumbnail before uploading. Click the thumbnail to enlarge it, then choose **Add to previews** to save it with the asset. Cooked packages often omit the thumbnail. Dragon Hoard can still show the class when available.

- **Folder of loose assets** — Copy the entire folder into your library, for example `ForestPack/Content/Trees/…`. Keep the original paths and companion files together. Choose **Rescan** on a network drive or **Refresh library** locally, then **Add pack → Link folder** and select `ForestPack`. When moving these files into Unreal, merge the supplied `Content` tree into the project's `Content` tree without adding another folder level.
- **Loose asset or map** — Choose **Import asset**, select a `.uasset` or `.umap` and use **Add companions** for matching `.uexp`, `.ubulk` or `.uptnl` files. The files stay side by side under their original names. **From link** also recognizes matching payloads for the selected main file. Import one loose package at a time.
- **Project folder** — Choose **Unreal project** and pick a folder containing one `.uproject`. Dragon Hoard copies the descriptor and supported subfolders into one asset folder. Review the file count and skipped files before importing. You can attach credits, a license and previews as usual. If the project is already on the NAS, keep it in its own folder and choose **Rescan**.
- **Project archive** — Import a RAR, 7Z or ZIP directly. Use **Extract project** to create a separate pack with the project files. You can also label an archive as **Unreal project** yourself. Use **Unreal** for individual model archives intended for Unreal.

Loose packages show their type in the grid, list and inspector. The inspector also shows the exact Unreal class, such as `MaterialInstanceConstant`. For a project, expand **Asset types** and search by filename or path. Only visible packages are inspected, using small reads from the local copy or library.

Dragon Hoard checks UE4 and UE5 asset registry records, thumbnail indexes and cooked export tables. Some packages have stripped or unsupported metadata. A label starting with **Likely** comes from a filename prefix such as `SM_` or `MI_`. **Unknown type** means no reliable class or naming hint was found.

Choose **Unreal assets** or **Unreal projects** in the library. Search for a mesh or map by filename to find its project. The inspector reads the engine association from the descriptor when available and shows asset and map counts. **Download project (ZIP)** and **Make available offline** preserve the project tree. A loose package with companions has an **Asset + companions (ZIP)** option. Use Unreal Editor to open the project. A loose package may require other assets at their original content paths. Dragon Hoard does not render Unreal binaries or resolve their internal references.

Project imports keep `Content`, `Config`, `Source`, `Build`, `Binaries`, `Plugins`, `Platforms`, `Resources`, `Shaders`, `Extras`, `Documentation`, `Localization`, `Restricted` and `ThirdParty`. A matching project PNG such as `Forest.png` beside `Forest.uproject` supplies the cover. Hidden folders, build caches (`Saved`, `Intermediate`, `DerivedDataCache`) and unrelated root files are excluded. Use an intact ZIP if you need custom folders outside these locations.

## Browse Unity packages

Choose a `.unitypackage` in **Import asset** to inspect its artwork and **Browse package** before uploading. Search the filenames or click an embedded thumbnail to enlarge it. Inspection streams the selected file on this computer. **Skip inspection** lets you import without waiting for artwork or license detection.

Dragon Hoard checks for license documents such as `LICENSE.txt`, `LICENCE.md`, `COPYING` and `EULA.pdf`, and can read a license identifier from `package.json`. It fills in a clear match and attaches the original document when available. Review the license before importing. If multiple documents could apply or only a dependency license is found, use **Package license** to choose. You can remove a suggested file, attach your own or edit the license text. Inspection reads up to 16 license candidates within an 8 MiB total.

Import a `.unitypackage` as a single asset or put it in your library and refresh. Choose **Unity packages** and select a package to index it. **Browse package** lets you search the original Unity paths and open included PNG previews. You can do this without installing Unity.

A cover you set yourself or a matching `.preview` image takes priority on the package card. Dragon Hoard checks the archive for PNG, JPEG or WebP artwork such as `.icon.png`, `cover.jpg`, `thumbnail.webp` or an image named after the package. It also checks named Unity image assets and the preview of a shared top-level Unity folder. If it finds no usable artwork, it uses the first file preview. Reopen a previously indexed package while connected to check it again after updating. The lookup stays local and does not contact the Asset Store.

Choose **Extract all** to create a folder pack, or check files and choose **Extract selected**. **Select matches** includes every search result across pages. Confirm the new pack name to create a folder at the library root. Existing files and folders are never merged. Dragon Hoard keeps the original package, restores paths like `Assets/Forest/Oak.prefab` and preserves the included file and folder `.meta` files. Included PNG previews become editable artwork on the extracted assets. The new pack uses the embedded package cover even if you extract only a few files. Otherwise it uses the first selected file preview. The gallery hides paired `.meta` files and leaves unmatched ones visible.

Selective extraction does not resolve dependencies. Include referenced materials, textures and scripts, or extract the full package. Dragon Hoard does not run package scripts. Only open trusted code in Unity. Offline copies of extracted assets include their paired file and parent folder `.meta` files. To keep everything together offline, make the original `.unitypackage` available offline. Extraction requires a connected, writable library.

Dragon Hoard reads the compressed file on first inspection and caches the list and previews in the catalog for offline browsing. Scanning a NAS library does not decompress its packages. Inspection supports up to 50,000 items and 16 GiB of expanded archive data per package. Alongside the package cover, the preview cache accepts up to 512 PNGs per package, each up to 1 MiB and 2048 × 2048 pixels, with a 16 MiB total per package.

## Add preview images and videos

Open a pack or select an asset. Click **Add previews**, or **Previews** if you have some already. Use **Add files** to upload one or more images and videos from your device. Each pack or asset can have up to 100 previews in any combination.

Images and videos keep their original proportions. Each grid card fits its own preview, so a landscape render stays wide even beside a tall cover. The navigation controls stay in place when you switch between different shapes.

- **PNG, JPEG and WebP** images can be up to 12 MiB and 40 megapixels each. For individual assets, **Add files** and **Save view as preview** save a WebP copy beside the asset with a `.dragon-hoard-view-…webp` suffix. **Rescan** on other computers to pick up saved views. These images and Blender renders stay off the asset grid as separate items. Removing a preview from your gallery leaves the shared file intact. Pack artwork stays in the catalog. The first still image becomes the default cover, even if you added a video first.
- **MP4 and WebM** videos play with standard controls. Codec support depends on your device. Uploaded videos are stored in the catalog and can be up to 256 MiB each. For larger clips, use **Import asset** or place them in the library, then choose them from there. Library videos stream directly from their original paths with no size cap. Moving or renaming a linked clip will interrupt playback until you restore the file or add it again from its new location.

To reuse files already in the library, follow these steps.

1. Click **Choose from library**. For a pack, the picker starts with **This pack**. Switch to **All media** to include files from anywhere in the library.
2. Click images or videos in the order you want them. The numbers show the order. You can search, switch scopes or change pages without losing your selection.
3. Optionally check **Mark selected files as preview-only** to hide the originals from the gallery. Click **Add previews** with the selected count to save the batch. If any file fails validation the whole selection stays unsaved.

Use the arrows beside the thumbnails to move through previews. With a thumbnail focused, press the left or right arrow key to browse, or Home and End to jump to the first or last preview. Choose **Set as cover** on a saved image to change the thumbnail. Removing a saved preview leaves the original file and its visibility setting intact.

Audio cards and their players automatically use the first available image in this order.

1. The individual file's chosen cover.
2. Its sibling preview file, such as `Bell.preview.png` for `Bell.wav`.
3. The pack's chosen cover.
4. An existing PNG, JPEG or WebP named `cover`, `folder`, `front`, `thumbnail`, `preview`, `artwork` or the pack name. Dragon Hoard looks in the linked folder itself or among the selected assets of a custom pack.

Removing the last individual cover image restores the next available cover. Changing the pack cover updates all tracks that inherit it.

## Keep artwork out of the asset gallery

- For one image or video, open its inspector and click **Mark preview-only**.
- For several images or videos on the same gallery page, click **Hide media**, select the files, then click **Mark preview-only**. This also works for artwork added before the multi-select picker was available.
- Open **Preview only** in the sidebar or mobile pack menu to find hidden originals. Click **Restore as asset** in the inspector or use **Restore media** to restore several together.

Preview-only files stay in their original folders and keep their tags, pack membership and cover assignments. They remain available in the preview picker. The setting applies across the library and excludes these files from normal asset searches and counts. Restoring a file keeps its saved previews.

## Catalog storage

Desktop catalog data lives in `catalog.sqlite` in Electron's user data directory. Compose uses the persistent `catalog` volume mounted at `/data`. Everyone signed in to the same server can edit its shared metadata, packs, previews and tags. Desktop and server catalogs are independent. Keep a separate backup of the catalog for packs, preview-only settings, saved artwork, uploaded videos and any metadata saved only in the catalog.

Catalog entries are keyed by library root and relative file path. A replacement at the same path can inherit previous details. Moving a file with its JSON restores the credits and tags at its new location. Other catalog data stays associated with the original path. Use a separate Compose project and volume for each NAS library because every container sees its library at `/library`.

## Synology Container Manager

Use a NAS model with Docker Compose support and a compatible Node 24 image. Build the web client and server on your workstation first.

```sh
npm ci --ignore-scripts
npm run build
```

Copy `dist/`, `.dockerignore`, `Dockerfile` and `compose.yaml` into a separate deployment directory on the NAS. Keep the asset folder outside that directory. The container runs as the Node user (UID 1000), which needs permission to read and traverse the asset folder.

Create a private `.env` in the deployment directory. Fill in both values before starting.

```dotenv
LIBRARY_PATH=/volume1/Assets
HOARD_PASSWORD=
```

Create a Container Manager project from the Compose file or use `docker compose up -d --build`. The library defaults to a read-only mount. It can import existing JSON files and keep edits in the catalog. To import assets, extract archives or Unity packages, or save metadata beside assets on the NAS, set `HOARD_READ_ONLY=false` in `.env`, give UID 1000 write access to the desired asset directories and recreate the container. This grants the service write access to the mounted library subject to filesystem permissions. The app can create new files through **Import asset** and write metadata files. Existing asset contents stay unchanged.

The service listens on port 3210. Use the browser with username `hoard` and the password you set. HTTP Basic authentication requires TLS to protect credentials in transit. Use DSM's HTTPS reverse proxy and restrict direct access to the port. Anyone with the password can download any visible file. Only serve trusted asset folders.

Confirm that assets from nested folders appear together, tags persist across restarts, an individual file downloads correctly and the source files remain unchanged. Rebuild and redeploy the distribution after updates.

## Development

- `npm test` runs filesystem and HTTP tests with temporary folders.
- `npm run build` type-checks and builds both entry points.
- `npm run serve` runs the built server on loopback with `HOARD_ROOT` and `HOARD_PASSWORD` set.
- `src/library.ts` handles filesystem access. `src/http.ts` provides the shared gallery, tag, metadata and read-only file endpoints. Desktop and server startup live in separate modules. React uses the same client in both modes.

The browser skips dotfiles, symbolic links, Synology system folders and names containing colons or backslashes. The server scans the entire tree on first access and refresh. It keeps a search index and pack counts in memory until the next scan or catalog change. Large collections can take time to load. Mounted network libraries and File Station connections support selective desktop downloads. The Container Manager service supports browser access and individual downloads. Licenses, version control and editor plugins are [planned](docs/product-plan.md).
