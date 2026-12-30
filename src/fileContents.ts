export const textLimit = 64 * 1024;
const headerLimit = 128;

// Never turn a prefix request into an unbounded NAS download if a proxy
// ignores Range or the original changed since the inspector's HEAD request.
export async function readPrefix(
  url: string,
  size: number,
  limit: number,
  signal: AbortSignal,
) {
  const count = Math.min(size, limit);
  if (!count) return new ArrayBuffer(0);
  const response = await fetch(url, {
    headers: { Range: "bytes=0-" + (count - 1) },
    signal,
  });
  if (
    !(response.status === 206 || (response.status === 200 && size === count)) ||
    Number(response.headers.get("content-length")) !== count ||
    (response.status === 206 &&
      response.headers.get("content-range") !==
        "bytes 0-" + (count - 1) + "/" + size)
  ) {
    await response.body?.cancel();
    throw new Error("File changed or unavailable");
  }
  return response.arrayBuffer();
}

function hex(value: number) {
  return value.toString(16).padStart(2, "0").toUpperCase();
}

function header(bytes: Uint8Array) {
  const lines = [];
  for (let i = 0; i < bytes.length; i += 8) {
    const row = Array.from(bytes.subarray(i, i + 8));
    const ascii = row
      .map((c) => (c >= 32 && c < 127 ? String.fromCharCode(c) : "."))
      .join("");
    lines.push(
      hex(i) + "  " + row.map(hex).join(" ").padEnd(23) + "  " + ascii,
    );
  }
  return lines.join("\n");
}

export function fileContents(bytes: Uint8Array, size: number) {
  const encoding =
    bytes[0] === 255 && bytes[1] === 254
      ? "UTF-16LE"
      : bytes[0] === 254 && bytes[1] === 255
        ? "UTF-16BE"
        : "UTF-8";
  try {
    // Allow an incomplete character only at the end of a truncated sample.
    const text = new TextDecoder(encoding, { fatal: true }).decode(bytes, {
      stream: bytes.length < size,
    });
    if (text.trim() && !/[\x00-\x08\x0b\x0e-\x1f\x7f]/.test(text)) {
      return { label: encoding, text, count: bytes.length, binary: false };
    }
  } catch {
    // Non-Unicode data is still useful for identifying a container or version.
  }
  const sample = bytes.subarray(0, headerLimit);
  return {
    label: "Binary header",
    text: header(sample),
    count: sample.length,
    binary: true,
  };
}
