# Dragon Hoard

A desktop and self-hosted asset library for 3D artists and game developers to find, audition and place what they already own. This proposal assumes a solo developer or small studio with existing folders, downloaded packs and a mix of engines.

## Desktop first, with Synology in the first release

Launch offline, choose **Open folder** and start browsing while indexing runs. No account, server setup or file conversion is required. Build this workflow first, then validate the same folder browser against Synology before adding editor extensions.

### The folder tree is the library

The sidebar mirrors real directories at any depth. Keep existing names and relative paths. Allow loose files, mixed formats and nested packs. One possible layout is

```text
Assets/
  Environment/
    Stone Arch/
      Arch.blend
      Arch.glb
      Textures/
        Stone.png
      License.txt
  Audio/
    Footsteps.wav
```

- Expand folders on demand. Click a folder to see its immediate contents, use breadcrumbs to navigate and optionally search all descendants. Provide **Show in file manager** for local paths.
- Group variants in the inspector without moving files or hiding them from the folder view. Tags, packs and collections are optional views over the same files.
- Track external additions, moves and renames with filesystem events and reconciliation scans. Preserve metadata on confirmed moves. Offer manual relinking for ambiguous matches.
- Keep the catalog and preview cache outside the asset tree. A fresh scan can rebuild the folder view. Back up annotations, licenses and variant associations with the catalog.
- Use the same tree for NAS browsing. Sync a file, a folder including descendants or the whole root. Preserve relative paths under a chosen local directory and show dependencies outside the selection before download.

### Synology workflow

Keep a multi-terabyte library on a Synology NAS. From a laptop, find a stone arch, check its source and license, then choose the GLB with 2K textures for Godot. Show the exact download size including dependencies. Leave the Blender source, FBX and 8K maps on the NAS. Open the project offline and verify the materials and attribution still resolve.

## Synology hosting and on-demand downloads

- On a compatible Synology model, deploy the server as a Container Manager project using Compose. Mount existing collections read-only and index them in place. Give uploads, catalog data and disposable caches separate writable locations. Keep SQLite on the server's own volume. A NAS without container support can serve files to a separate host running Dragon Hoard.
- Run search, filtering and pagination on the server. Send only visible catalog entries and lightweight previews while browsing. Request the original explicitly if a preview needs it. Desktop and editor clients use the authenticated API without mounting the NAS share or cloning repositories.
- Default each connected device to **Online only**. Let the user download a variant once, keep it synced, or select all formats. Show cached bytes, remaining transfer and free space before downloading. Resume interrupted transfers and verify file hashes. **Free local space** never deletes NAS originals.
- Make large scans incremental and restartable. Prioritize catalog entries over expensive parsing, cap background workers and skip unchanged files on rescan. Record unavailable shares as offline instead of deleting their catalog records.

## Import formats, source and license

One catalog entry represents an asset. A **variant** is a usable format or configuration, such as BLEND, FBX or GLB with 2K maps. A **revision** records a change over time. Multiple variants can coexist at one revision.

1. Select local or NAS files in place, or upload them into a chosen folder. Choose **New asset**, **Add format to existing asset** or **Update existing format**. Suggest matches by name and folder for review. Never merge automatically by filename alone.
2. Give each variant a stable ID, entry file, dependencies, format, resolution or LOD, size and optional target editor. Allow more than one variant of the same format. Reference shared textures once. Show which formats are available at the selected revision and let the artist set preferred variants per editor.
3. Enter creator, source name, original URL or local origin, acquisition date and optional pack. Select a named license, custom terms or unknown. Attach the original license file or text and record required credit. Accept these details during import and allow later edits.
4. Inherit pack defaults, allow asset and variant overrides and show where the effective terms came from. Keep separate source and license records even for identical file bytes. Preserve the source, terms and attribution used at import in the project record for each selected variant and dependency. Flag missing or conflicting terms for review.
5. Adding an FBX alongside a GLB keeps both selectable. Updating the FBX leaves the GLB untouched. For versioned assets, retain the previous revision and record which source revision each export came from when known. A pinned project continues to request its original variant and revision.

## Artist workflow

Treat [Polydex](https://www.poliigon.com/polydex) as a direction for the artist experience. Start in the editor. Search for weathered stone, compare materials under the same lighting, select a 2K variant and drop it onto the selected mesh. Show the transfer size and whether the files are already available locally. Keep the search, selection and scroll position when returning to the shelf.

- Surface models, materials, decals, brushes, HDRIs and reference boards alongside the game asset categories. Filter by physical scale, topology, triangle count, LOD, rig, texture size and map availability. Leave unknown properties unset.
- Group source files, mesh variants and texture resolutions under one asset. Let artists correct map assignments, real-world scale, UV tiling and OpenGL versus DirectX normal conventions. Save overrides per project without altering originals.
- Show actual asset content in the viewer, author-supplied previews or plain file icons. No image generation or invented artwork. Use existing licensed fixtures for tests.
- Keep a local cache with a size limit and a **Keep offline** option. Distinguish cached previews from downloaded originals. Project copies remain usable after cache eviction.

## Editor extensions

Ship Blender, Unity and Godot extensions as core deliverables. Prototype Blender first. Evaluate Unreal separately. Each extension offers an in-editor shelf connected to the same local or self-hosted library. Test native drag from the shelf independently of dragging files across windows from the desktop app. Browser clients can download bundles.

| Host | First interaction to validate | Fallback and constraints |
| --- | --- | --- |
| Blender extension (Python) | Expose prepared assets through the Asset Browser for dragging objects into the viewport and materials onto meshes. Support append or link for native libraries. | Offer Import at Cursor, Apply to Selection and Set World for HDRIs. Link only from a persistent path. |
| Unity Editor package (C#) | Drag from an EditorWindow into the Scene view or Project window. Import under Assets, then place a prefab or apply a material with Undo. | Offer Add to Project. Preserve existing .meta GUIDs on updates. Select shaders for the active render pipeline. |
| Godot 4 EditorPlugin (GDScript) | Dock stages files under res:// and waits for the filesystem import. Validate placement of scenes and meshes from the FileSystem dock, then test direct viewport drops. | Offer Instantiate at Selection with editor undo. Preserve resource UIDs and external references. |
| Unreal Engine 5 (optional) | Test a Content Browser integration using the editor import pipeline and placement of imported static meshes. | Gate on editor version support and maintenance cost. Start with portable source files. |

**Drop contract.** Resolve a library ID, asset ID, immutable revision, variant and intended action. The local extension requests a dependency list, checks availability and destination conflicts, then stages verified files. Remote services never choose arbitrary local write paths. Keep interactive drops fast by preparing files on selection. For cold downloads show progress and cancellation, then require placement confirmation if the scene has changed. Undo reverses scene edits. Keep shared project files intact.

## Selective sync and per-asset version control

**Sync scope belongs to the device. Version control belongs to the asset.** A workstation can keep the whole library offline while a laptop follows one pack and two individual models. Both see the same version history.

- **Sync now** takes a snapshot of one asset, a multi-selection, folder subtree, pack, collection or the entire accessible library. **Keep synced** remembers the scope and includes future additions. Follow the latest published revision or pin a specific revision per asset. An explicit pin wins over broader sync rules.
- **Preview changes** lists dependencies, transfer size, required disk space and conflicts. Include required files recursively, respect each dependency's own provider and revision, and reuse identical content. Report extra downloads required by a provider. Never silently substitute missing versions.
- **Apply updates** by staging and verifying each asset with its dependencies before replacing the prior local copy. Resume interrupted jobs, retry failed assets individually and report partial completion. Keep the last working copy if a dependency fails. Stopping sync leaves local files in place. Freeing space is a separate action that protects edits and shared dependencies.
- **Publish changes** lets an authorized artist select local edits, review affected files and submit a new version with a message. Check the base revision first. If both sides changed, preserve both versions and ask the artist to resolve the conflict. Group submissions by repository and report each result independently. Never publish unrelated staged files.

In the inspector, choose **Git**, **Git with LFS**, **Lore** or **unversioned** per asset. Allow bulk assignment and library or pack defaults for new assets. Record the effective choice, repository, branch and owned paths on each asset. Changing a default leaves existing assignments intact. For example, a Lore character can reference Git LFS textures and a Git shader. Each shared file has one owner. Embedded clips share the source file's history until exported separately.

Show history filtered to the asset's files, including author, revision, date and message. Offer **Pin**, **Compare** and **Restore as new version** without rolling back unrelated assets. Git LFS uses Git history and path-based tracking rules. Validate those rules before onboarding existing paths. Switching providers requires a reviewed migration that verifies the new copy and retains links to prior history. Unversioned assets support sync and change detection without a promise of historical recovery.

## Version control and reproducible imports

Support ordinary folders, Git including [Git LFS](https://git-lfs.com/), and [Epic Games Lore](https://github.com/EpicGames/lore) as source libraries and project destinations. Detect the source and destination independently. A Lore library can supply a Git project. Use installed clients and their authentication on the machine hosting each workspace.

| Provider | Browse and retrieve | Project writes |
| --- | --- | --- |
| Git | Show branch, commit, relative path and local changes. Resolve pinned files without switching the user's branch. | Respect ignore rules, flag conflicts and show the resulting file list. |
| Git LFS | Check Git attributes and distinguish pointer files from real data. Fetch only requested objects and dependencies when available, verifying size and object ID. | Check tracking patterns and available lock status. Warn about untracked large binaries and block conflicts with known locks. |
| Lore | Use the supported CLI or SDK to identify workspace, branch and immutable revision. Respect sparse workspaces and fetch data on demand. | Check local changes and provider capabilities before writing. Only offer locking when supported by the installed version and server. |

- Begin with read-only discovery. Never scan VCS internals or trigger a full download for thumbnails or hashing. Show unavailable files explicitly. Reconcile status after external branch switches.
- Keep a reviewable `dragon-hoard.lock` project manifest with per-asset provider, stable source IDs, revision, variant, dependency hashes, relative destinations, import settings and importer version. Exclude secrets, absolute machine paths, caches and the catalog database. Mark locally modified sources as unreproducible until captured in a managed revision or committed.
- On update, show changed dependencies and protect artist edits by comparing current files with the last imported hashes. Offer a separate copy or cancel on conflict. Never stage, commit, push, change tracking rules or acquire locks automatically.
- Verify with clean and modified workspaces, missing LFS objects, a sparse Lore workspace, offline operation and a second checkout. The same pinned import must restore identical source bytes while the upstream branch advances.

## One application, two ways to run it

- **Desktop** runs offline without Docker, a login or an external service. Start with Windows, then verify macOS and Linux builds. Add folders from disk, reveal originals, open files in an editor and drag copies into a project.
- **Self-hosted** runs as one Docker container on a PC, home server or NAS. Mount a writable data directory and optional read-only asset folders. Browse from a browser or connect the desktop app. Require first-run owner setup, authenticated access and HTTPS for remote use. Add viewer and editor roles before sharing.
- **Library switcher** lists local and remote libraries separately. Each library has one authoritative service. Desktop clients sync selected assets or the whole library through the service API and explicitly publish edits. Each device keeps its own database.

## Library experience

Lead with the folder tree in the left sidebar. Put collections, projects and saved searches below it. Keep a searchable grid or detailed list in the center. A right inspector holds the preview, related files, notes, source, license and export actions. A persistent player lets people compare sounds without losing their place. Space opens a large preview and arrow keys step through results.

- Browse a whole pack or individual assets. Collapse variants such as resolution, file format and LOD under a single item when the link is clear. Allow manual split and merge.
- Filter by type, tags, dimensions, duration, animation, engine compatibility, source, license and preview status. Combine text with filters such as `skeleton type:model rigged:true`. Save the query as a live collection.
- Track creator, store URL, receipt reference, license text, attribution and usage notes per pack with per-asset overrides. Flag unknown terms. Generate project credits and a list of unresolved licenses for review.
- Give tools their own catalog view with editor, supported versions, platform, installation notes and changelog. Keep references in boards with annotations, source links and optional links to production assets.

## Format roadmap

Use [Hoard's overview](https://github.com/Azazel-Labs/Hoard) and [user reference](https://github.com/Azazel-Labs/Hoard/blob/main/docs/REFERENCE.md) as benchmarks for file handling. This targets overlapping asset formats. Reading Hoard databases, plugins or lockfiles would require a separate interoperability spec.

Preserve and retrieve arbitrary files from day one. Track recognition, metadata, thumbnail, interactive preview, original export and conversion separately for every format. Show which capability failed and why. Never silently substitute a preview for an original.

| Family | First release target | Later coverage |
| --- | --- | --- |
| Models | GLB, glTF with local buffers and textures, OBJ with MTL. Orbit, lighting, wireframe, triangle count | Prioritize FBX, then BLEND via optional headless Blender, DAE, STL, USD, VRM, VOX, 3MF, X3D and SketchUp |
| Animation | List, scrub, loop and vary speed of embedded glTF clips. Link each clip to its rig | FBX takes, BVH, standalone clips and compatible rig selection |
| Images and materials | PNG, JPEG, WebP, GIF. Zoom, alpha, pixel grid and grouped base color, normal and roughness maps on a sphere | TGA, DDS, KTX2, HDR, EXR, PSD composites, packed material channels |
| Sprites and tiles | Manual grid slicing, frame range, FPS, loop and TexturePacker JSON with PNG | Aseprite, Tiled, Starling, libGDX, Cocos2d, Godot, Unity sprite metadata and DragonBones atlases |
| Sound and music | PCM WAV, MP3, Ogg Vorbis, FLAC. Waveform, scrub, loop, duration, channels, sample rate and embedded tags | Stems, BPM and key analysis, MIDI, tracker modules, soundfonts, FMOD and Wwise bank inspection where supported |
| References | Image boards, Markdown and plain text notes, URL bookmarks, PDF and video attachments | PDF pages, MP4 and WebM playback with codec checks, time-coded notes |
| Editor tools and engine content | Catalog scripts, shaders, plugins, manifests and engine packages. Read static metadata where available. Never run imported tools | Extract Unity packages, inspect Unreal package metadata, parse Godot resources and Blender add-on manifests |
| Packs and extras | Folders, ZIP, font files and unknown binaries. Preserve paths, README and license files | 7z, TAR, font specimen previews and store-specific importers |

Maintain a small redistributable fixture set. Test text and binary variants separately. A format earns preview support only after tests verify expected content on both clients. For example, verify a textured mesh, two distinct clips, a trimmed sprite and audio seeking. Record unsupported features such as missing codecs and external dependencies.

## Storage and implementation

1. Share a React and TypeScript UI between a browser and an Electron desktop shell. Use Three.js for models and materials, Canvas for sprite playback and Web Audio for auditioning. Generate compatible audio proxies where webviews lack a decoder.
2. Use a shared TypeScript core with a Node.js HTTP API for the server. Desktop launches a private loopback instance with a per-session credential or connects to a remote API. Keep filesystem access and project writes behind explicit user-selected roots.
3. Keep SQLite with FTS5 on local disk beside each service. Use tables for libraries, packs, revisions, files, assets, variants, variant files, sources, dependency edges, tags, collections, licenses, projects and jobs. Keep large files on disk. Back up the database consistently with managed originals and verify restore. Back up linked folders separately.
4. Index existing files in place. Save uploads and extracted archives as ordinary files under a user-selected writable folder. Preserve directory structure and prompt on collisions. Use hashes to flag duplicates without merging or replacing originals. Mark missing linked files offline, preserve annotations and support relinking. Never delete a source file during rescan.
5. Run a persistent job queue for scanning, hashing, metadata extraction, thumbnails and conversions. Prioritize visible items, bound CPU and memory, resume interrupted work and key disposable previews by input hashes and processor version. Support CPU-only servers.
6. Treat packs as untrusted. Limit expanded bytes, file counts and nesting. Reject unsafe paths and escaping links. Restrict model references to the pack. Run converters in isolated workers without network or script execution. Sanitize rendered notes and serve unknown files as downloads.
7. Resolve dependencies before export. Show missing files, collisions and license notes. Preserve relative paths in a ZIP or desktop folder and include a manifest of source revisions, hashes and credits. Require explicit approval for overwrites. Use the same dependency resolver for portable exports and all editor extensions.

## Delivery gates

| Milestone | Demonstration required |
| --- | --- |
| 1. Standalone desktop | Open a local tree offline. Verify nested folders, loose files, external renames and unchanged file paths and bytes after indexing. Search, preview and export a textured glTF, a sprite sheet and a WAV. Reopen the export offline. |
| 2. Synology | On a supported Synology NAS, index an existing collection without duplicating originals. Sync a nested folder and compare relative paths. Measure client traffic to verify browsing fetches no originals and selecting GLB downloads only its required files. Confirm source and license overrides survive offline use and local eviction leaves NAS files intact. Verify viewer restrictions, interrupted uploads, safe archive rejection, backups and clean restore. Confirm local desktop still works offline. |
| 3. Personal library | Complete first-release format rows. Import a 10,000-file fixture twice without duplicate records. Restart during indexing, reconnect a missing folder and verify notes survive. Measure search latency and thumbnail throughput on documented hardware. |
| 4. Version control | Sync a mixed-provider model on one device and the full library on another. Verify pins, new additions, interruption recovery, edit conflicts and a single-asset restore. Pass the provider checks above. |
| 5. Blender prototype | Place a model and apply a material from the shelf using both local and self-hosted libraries. Save, reopen and verify texture links. |
| 6. Unity and Godot extensions | Validate placement, cancellation, undo, reimport and reference preservation in clean projects. Record supported editor versions and any fallback actions. |
| 7. Compatibility expansion | Validate FBX and BLEND on representative packs. Assess Unreal separately. |

Defer marketplace login, AI tagging, live collaborative editing and automatic two-way replication until the import, preview and export workflow is reliable.
