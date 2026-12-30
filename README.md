# Dragon Hoard

Browse an existing game asset folder on your desktop or serve it from a NAS. This first build reads your files in place. It creates no catalog, previews or sidecar files in the library.

## Desktop

Use Node.js 24 and npm on a computer with a desktop session.

```sh
npm ci
npm start
```

Choose **Open folder** or set `HOARD_ROOT` to start in a particular directory. Use the tree or grid to navigate. Search matches names in the current folder and its descendants, up to 500 results. Refresh after external changes. Select a file to request a preview. **Save a copy** uses the desktop download dialog.

Preview support includes browser-compatible images, audio and video, small plain text files and self-contained GLB models with orbit controls. Codec and WebGL support depend on your device. Image and model previews have a 64 MiB limit. Files without a viewer are still downloadable.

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

Confirm that a nested folder opens, an individual file downloads correctly and the source files remain unchanged. Rebuild and redeploy the distribution after updates.

## Development

- `npm test` runs filesystem and HTTP tests with temporary folders.
- `npm run build` type-checks and builds both entry points.
- `npm run serve` runs the built server on loopback with `HOARD_ROOT` and `HOARD_PASSWORD` set.
- `src/library.ts` handles filesystem access. `src/http.ts` provides the shared read-only API. Desktop and server startup live in separate modules. React uses the same client in both modes.

The browser skips dotfiles, symbolic links, Synology system folders and names containing colons or backslashes. Search walks the tree on demand. Large collections may be slow. The NAS currently uses a browser and individual downloads. Desktop sync, persistent metadata, version control and editor plugins are [planned](docs/product-plan.md).
