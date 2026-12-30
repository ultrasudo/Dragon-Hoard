import assert from "node:assert/strict";
import { test } from "node:test";
import { fileContents, readPrefix, textLimit } from "../src/fileContents";

test("source code, markup, UTF-16 and truncated characters stay plain text", () => {
  for (const text of [
    "<script>throw 1</script>",
    "shader_type spatial;\n",
    "道具 ⚒️",
  ]) {
    for (const data of [
      Buffer.from(text),
      Buffer.from("\ufeff" + text, "utf16le"),
    ]) {
      assert.equal(fileContents(data, data.length).text, text);
    }
  }
  const clipped = Buffer.from("A€").subarray(0, 3);
  assert.equal(fileContents(clipped, 4).text, "A");
  assert.equal(fileContents(clipped, 3).binary, true);
});

test("binary preview is bounded and preserves byte offsets", () => {
  const sample = Buffer.alloc(2048);
  sample.write("abcd");
  const info = fileContents(sample, sample.length);
  assert.equal(info.count, 128);
  assert.equal(info.text.split("\n").length, 16);
  assert.ok(info.text.startsWith("00  61 62 63 64 00 00 00 00  abcd....\n08"));
});

test("preview cancels a full response if range was ignored and rejects changed files", async (t) => {
  let canceled = false;
  const controller = new AbortController();
  const size = textLimit + 1000;
  const fetchMock = t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response(
        new ReadableStream({
          cancel() {
            canceled = true;
          },
        }),
        { headers: { "content-length": String(size) } },
      ),
  );
  await assert.rejects(readPrefix("/file", size, textLimit, controller.signal));
  assert.ok(canceled);
  fetchMock.mock.mockImplementation(
    async () =>
      new Response("1234", {
        status: 206,
        headers: { "content-length": "4", "content-range": "bytes 0-3/8" },
      }),
  );
  await assert.rejects(readPrefix("/file", 5, 4, controller.signal));
  const result = await readPrefix("/file", 8, 4, controller.signal);
  assert.equal(Buffer.from(result).toString(), "1234");
});
