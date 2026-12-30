// Return only transfer status to the extension's isolated Fab script.
// Never forward download URLs, browser credentials or local paths.
const inbox = ".dragon-hoard-downloads";
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function status(item) {
  if (!item || !item.filename) return "waiting";
  if (item.state === "interrupted") return "interrupted";
  const parts = item.filename.split(/[\\/]/);
  if (parts.at(-2) !== inbox) return "wrong-folder";
  return item.state === "complete" ? "complete" : "downloading";
}

// Brave's downloads API accepts relative paths only. Check the effective
// destination with our own temporary file before requesting any asset.
async function checkLocation() {
  const filename = "Dragon-Hoard-check-" + crypto.randomUUID() + ".txt";
  const id = await chrome.downloads.download({
    url: "data:text/plain,Dragon%20Hoard%20download%20folder%20check",
    filename,
    saveAs: false,
  });
  try {
    for (let i = 0; i < 80; i++) {
      const [item] = await chrome.downloads.search({ id });
      if (item?.state === "complete") {
        if (item.filename.split(/[\\/]/).pop() !== filename)
          return "wrong-folder";
        await chrome.downloads.removeFile(id);
        return status(item);
      }
      if (item?.state === "interrupted") return "interrupted";
      await wait(250);
    }
    await chrome.downloads.cancel(id);
    return "interrupted";
  } finally {
    await chrome.downloads.erase({ id });
  }
}

async function lookup(name, since) {
  if (
    typeof name !== "string" ||
    name.length > 255 ||
    /[\\/]/.test(name) ||
    !Number.isFinite(since)
  )
    return "interrupted";
  // Match the expected filename, including the suffix Brave adds on conflict.
  const dot = name.lastIndexOf(".");
  if (dot < 1) return "interrupted";
  const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const filenameRegex =
    "(?i)[/\\\\]" +
    escape(name.slice(0, dot)) +
    "( \\([0-9]+\\))?" +
    escape(name.slice(dot)) +
    "$";
  const [item] = await chrome.downloads.search({
    startedAfter: new Date(since).toISOString(),
    filenameRegex,
    orderBy: ["-startTime"],
    limit: 1,
  });
  return status(item);
}

chrome.runtime.onMessage.addListener((request, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0)
    return;
  const result =
    request.type === "location"
      ? checkLocation()
      : lookup(request.name, request.since);
  result.then(respond, () => respond("error"));
  return true;
});
