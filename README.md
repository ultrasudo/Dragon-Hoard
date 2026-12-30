# Dragon Hoard

Explore a searchable gallery of game assets on your desktop or NAS. The library combines files from nested directories, preserving their original names and locations. It stores packs, preview images and tags separately from the assets.

## Desktop

Use Node.js 24 and npm on a computer with a desktop session.

```sh
npm ci
npm start
```

Choose **Open library** once. Dragon Hoard remembers the last directory you picked. Set `HOARD_ROOT` to override it at launch. Use **Refresh library** to rescan after adding or changing files.

## Find, preview and tag assets

- Browse **All assets**, filter by type, or search across names, relative paths and tags. Combine a type and a tag to narrow the gallery. Results are paginated in groups of 60.
- Open an asset and type a tag in the inspector. Press Enter or + to save. Remove a tag with its × button. Tags are case-insensitive and support spaces.
- Image cards load reduced WebP previews on demand. Supply an optional cover by placing `Knight.preview.png` next to `Knight.blend` and `Knight.fbx`. Both cards use that cover. JPEG and WebP covers also work. An unmatched cover stays visible as a regular image.
- Play supported audio from its card. Select a card for the full preview or a download. Unsupported assets show a type icon.

Preview support includes browser-compatible images, audio and video, small plain text files and self-contained GLB models with orbit controls. Codec and WebGL support depend on your device. Image and model previews have a 64 MiB limit. Files without a viewer are still downloadable.

## Create and manage packs

Choose **Add pack** in an open library and give the pack a name.

- **Link folder** includes all assets in that library folder and its descendants. Use **Refresh library** to pick up new files. A more specific folder pack takes precedence over a parent pack.
- **Pick assets** lets you search and select files from different folders. These selections override folder membership. Each file can be in one custom pack at a time.

Click **Create pack** to open it. Choose a pack in the sidebar to filter its contents by type, tag or search. **Edit pack** lets you rename it, change its members or remove it. Removing a pack clears its uploaded previews and releases its members, preserving the original files, their tags and individual previews.

Packs group files in the open library without moving them. To add a downloaded ZIP, extract it into the library first, refresh and link the extracted folder. Compressed files appear under **Archives**.

## Add preview images

Open a pack or select an asset in the gallery. Click **Add preview images** to upload images from your device or **Choose from library** to reuse an existing image. Select a preview and choose **Set as cover** to change the thumbnail. Click **Preview images** to review or remove saved images. Changes save immediately.

Each pack or file can have up to 12 PNG, JPEG or WebP previews. Each image can be up to 12 MiB and 40 megapixels. The catalog keeps a scaled WebP copy and a thumbnail. The source image stays untouched.

Audio cards and their players automatically use the first available image in this order.

1. The individual file's chosen cover.
2. Its sibling preview file, such as `Bell.preview.png` for `Bell.wav`.
3. The pack's chosen cover.
4. An existing PNG, JPEG or WebP named `cover`, `folder`, `front`, `thumbnail`, `preview`, `artwork` or the pack name. Dragon Hoard looks in the linked folder itself or among the selected assets of a custom pack.

Removing the last individual preview restores the next available cover. Changing the pack cover updates all tracks that inherit it.

## Catalog storage

Desktop catalog data lives in `catalog.sqlite` in Electron's user data directory. Compose uses the persistent `catalog` volume mounted at `/data`. Back it up separately from the original files. Everyone signed in to the same server can edit the shared packs, previews and tags. Desktop and server catalogs are independent.

Individual previews, explicit pack selections and tags are keyed by library root and relative file path. Moving a file breaks that association and replacing a file at the same path retains its tags. Use a separate Compose project and volume for each NAS library because every container sees its library at `/library`.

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

Create a Container Manager project from the Compose file or use `docker compose up -d --build`. The folder is mounted read-only. The service listens on port 3210. Use the browser with username `hoard` and the password you set. HTTP Basic authentication requires TLS to protect credentials in transit. Use DSM's HTTPS reverse proxy and restrict direct access to the port. Anyone with the password can download any visible file. Only serve trusted asset folders.

Confirm that assets from nested folders appear together, tags persist across restarts, an individual file downloads correctly and the source files remain unchanged. Rebuild and redeploy the distribution after updates.

## Development

- `npm test` runs filesystem and HTTP tests with temporary folders.
- `npm run build` type-checks and builds both entry points.
- `npm run serve` runs the built server on loopback with `HOARD_ROOT` and `HOARD_PASSWORD` set.
- `src/library.ts` handles filesystem access. `src/http.ts` provides the shared gallery, tag and read-only file endpoints. Desktop and server startup live in separate modules. React uses the same client in both modes.

The browser skips dotfiles, symbolic links, Synology system folders and names containing colons or backslashes. The server scans the entire tree on first access and refresh. It keeps a file list in memory, so a large collection can take time to load. The NAS currently uses a browser and individual downloads. Desktop sync, licenses, version control and editor plugins are [planned](docs/product-plan.md).
