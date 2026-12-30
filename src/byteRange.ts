import type { ServerResponse } from "node:http";

// Single byte ranges cover media seeks and resumable downloads. Unsupported
// units or multipart ranges fall back to a normal response.
export function mediaRange(res: ServerResponse, size: number) {
  res.setHeader("Accept-Ranges", "bytes");
  const match = res.req.headers.range?.trim().match(/^bytes=(\d*)-(\d*)$/i);
  let start = 0;
  let end = size - 1;
  if (match && (match[1] || match[2])) {
    if (match[1]) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
    } else {
      start = Math.max(0, size - Number(match[2]));
    }
    if (start > end) {
      res.writeHead(416, { "Content-Range": "bytes */" + size }).end();
      return;
    }
    res.statusCode = 206;
    res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
  }
  res.setHeader("Content-Length", end - start + 1);
  if (!size || res.req.method === "HEAD") {
    res.end();
    return;
  }
  return { start, end };
}
