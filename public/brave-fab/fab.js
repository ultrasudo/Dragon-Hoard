(() => {
  // Read only the file rows that Fab has made visible to the signed-in user.
  // Batch actions use a narrower set than manual library import. Ignore
  // executable files and ordinary page text that happens to end in a dot.
  const extensions = new Set(
    [
      "zip rar 7z tar gz tgz bz2 xz zst",
      "uasset umap uexp ubulk uptnl uproject uplugin pak utoc ucas",
      "unitypackage unity prefab asset mat godot tscn tres pck",
      "glb gltf obj fbx blend stl dae usd usda usdc usdz 3ds 3mf vrm ply vox abc x3d max ma mb c4d ztl",
      "anim bvh skel moc3 spine",
      "exr mtl sbs sbsar spp spsm mtlx tga tif tiff hdr dds bin ktx ktx2 basis",
      "png apng jpg jpeg webp gif avif bmp psd psb ase aseprite kra xcf",
      "wav wave mp3 mp4 webm mov flac ogg oga opus m4a aac aif aiff mid midi bank wem",
      "ttf otf woff woff2 fnt pdf txt json",
    ]
      .join(" ")
      .split(" "),
  );
  function assetName(name) {
    const dot = name.lastIndexOf(".");
    return (
      dot > 0 &&
      name.length <= 255 &&
      !/[<>:"/\\|?*\x00-\x1f]/.test(name) &&
      extensions.has(name.slice(dot + 1).toLowerCase())
    );
  }
  const controls = 'button, a[href], [role="button"], [download]';
  const visible = (element) =>
    element.getClientRects().length &&
    getComputedStyle(element).visibility === "visible" &&
    !element.closest('[hidden],[inert],[aria-hidden="true"]');
  const label = (button) =>
    [
      button.innerText,
      button.title,
      button.getAttribute("aria-label"),
      button.ariaLabelledByElements?.map((el) => el.textContent).join(" "),
      button.getAttribute("data-icon"),
      button.getAttribute("data-testid"),
      button.querySelector("title")?.textContent,
    ]
      .filter(Boolean)
      .join(" ")
      .trim();

  function safe(button) {
    if (!visible(button) || button.matches(':disabled,[aria-disabled="true"]'))
      return false;
    // Never interact with account, cart, purchase or license controls.
    return !/\b(cart|buy|purchase|checkout|accept|agree|remove|delete|sign in|add to|license)\b/i.test(
      label(button),
    );
  }
  function explicit(button) {
    return (
      button.hasAttribute("download") ||
      /\bdownloads?\b|^save file/i.test(label(button)) ||
      !!button.querySelector(
        '[data-icon*="download" i], [class*="icon--download" i], [aria-label*="download" i], use[href*="download" i], svg[class*="download" i], i[class*="download" i]',
      )
    );
  }

  // Ignore per-file IDs and data attributes when matching the icon the user
  // demonstrated. Require the same control style and glyph.
  function iconKey(button) {
    const icon = button.querySelector("svg,i,img");
    if (!icon) return null;
    return JSON.stringify([
      button.tagName,
      button.getAttribute("class"),
      icon.tagName,
      icon.getAttribute("class"),
      icon.getAttribute("src"),
      icon.querySelector("use")?.getAttribute("href"),
      ...Array.from(icon.querySelectorAll("path"), (path) =>
        path.getAttribute("d"),
      ),
    ]);
  }

  // Only look for a control within a row containing one visible filename.
  function rows() {
    const scope = document.querySelector("dialog:modal") ?? document.body;
    const found = new Map();
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const name = node.nodeValue.trim();
      if (!assetName(name) || !visible(node.parentElement)) continue;
      found.set(name, node.parentElement);
    }
    for (const el of scope.querySelectorAll(
      "[download],[title],[data-filename]",
    )) {
      const name =
        el.getAttribute("data-filename") ||
        el.getAttribute("download") ||
        el.getAttribute("title");
      if (name && assetName(name) && !found.has(name) && visible(el))
        found.set(name, el);
    }
    const counts = new Map();
    for (const el of found.values()) {
      for (let row = el; row && row !== scope; row = row.parentElement)
        counts.set(row, (counts.get(row) ?? 0) + 1);
    }
    const result = new Map();
    for (const [name, el] of found) {
      for (let row = el; counts.get(row) === 1; row = row.parentElement) {
        const buttons = Array.from(row.querySelectorAll(controls));
        if (row.matches(controls)) buttons.unshift(row);
        const available = buttons.filter(safe);
        const matches = available.filter(explicit);
        if (matches.length === 1) {
          result.set(name, { button: matches[0], known: true });
          break;
        }
        // If Fab uses unlabeled icons, let the user demonstrate the first
        // download. The browser must confirm it before we repeat the action.
        if (
          available.length === 1 &&
          !label(available[0]) &&
          available[0].querySelector("svg,i,img")
        ) {
          result.set(name, { button: available[0], known: false });
        }
      }
    }
    return result;
  }

  const panel = document.createElement("div");
  panel.popover = "manual";
  panel.style.cssText =
    "position:fixed;inset:auto 20px 20px auto;margin:0;padding:0;max-width:calc(100vw - 40px);border:0;border-radius:12px;background:#1b1d21;color:#fff;box-shadow:0 6px 30px #0006";
  const root = panel.attachShadow({ mode: "open" });
  root.innerHTML = `
    <style>
      section{box-sizing:border-box;font:14px/1.45 system-ui;width:330px;max-width:calc(100vw - 40px);padding:15px}
      header{display:flex;align-items:center;justify-content:space-between}
      p{margin:8px 0 12px;color:#c6cbd3;overflow-wrap:anywhere}
      button{font:inherit;cursor:pointer;border:none;border-radius:6px;background:#f4bc6a;color:#21180e;padding:9px 13px;font-weight:600}
      button:disabled{opacity:.6;cursor:default}
      header button{padding:0 5px;font-size:18px;color:white;background:none}
    </style>
    <section><header><b>Dragon Hoard</b><button aria-label="Dismiss Dragon Hoard">×</button></header>
    <p role="status"></p><button id="batch"></button></section>`;
  const message = root.querySelector("p");
  const batch = root.querySelector("#batch");
  const dismiss = root.querySelector("header button");
  let listing = "",
    dismissed = false,
    running = false,
    stopped = false,
    example = null;
  const done = new Set();
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const active = () => !stopped && location.pathname === listing;
  function show() {
    const container = document.querySelector("dialog:modal") ?? document.body;
    if (panel.parentNode !== container) container.append(panel);
    if (!panel.matches(":popover-open")) panel.showPopover();
  }
  function refresh() {
    if (!document.body || document.hidden) return;
    if (running) {
      if (location.pathname !== listing) example?.();
      return;
    }
    if (listing !== location.pathname) {
      listing = location.pathname;
      done.clear();
      dismissed = false;
      message.textContent = "";
    }
    if (dismissed || !/\/listings\//i.test(listing)) {
      if (panel.matches(":popover-open")) panel.hidePopover();
      return;
    }
    const list = rows();
    if (!list.size) {
      if (panel.matches(":popover-open")) panel.hidePopover();
      return;
    }
    show();
    const count = [...list.keys()].filter((name) => !done.has(name)).length;
    batch.disabled = !count;
    batch.textContent = count
      ? (done.size ? "Continue · " : "Download all · ") +
        count +
        (count === 1 ? " file" : " files")
      : "Downloaded";
    if (!message.textContent)
      message.textContent =
        "Use the network inbox as Brave’s download location. Keep this file list open.";
  }

  async function checkFile(name, since) {
    let lastSeen = Date.now();
    // Stop only between files so a resume never repeats the in-flight file.
    while (location.pathname === listing) {
      const status = await chrome.runtime.sendMessage({
        type: "status",
        name,
        since,
      });
      if (status === "complete") return true;
      if (status === "wrong-folder")
        throw new Error(
          "Brave saved outside the network inbox. Check the download location.",
        );
      if (status === "interrupted" || status === "error")
        throw new Error(
          "Download interrupted. Check Brave Downloads before continuing.",
        );
      if (status === "downloading") lastSeen = Date.now();
      if (Date.now() - lastSeen > 30000)
        throw new Error(
          "No download detected for " +
            name +
            ". Check Brave’s automatic download permission or sign in, then retry.",
        );
      await wait(status === "downloading" ? 1000 : 350);
    }
    return false;
  }

  function demonstrate(first) {
    message.textContent =
      "Click the download icon for " +
      first +
      ". I’ll check that file, then repeat the same action for the other rows.";
    return new Promise((resolve) => {
      const finish = (value) => {
        document.removeEventListener("click", capture, true);
        example = null;
        resolve(value);
      };
      function capture(event) {
        if (!event.isTrusted) return;
        const row = rows().get(first);
        if (row && event.composedPath().includes(row.button))
          finish({ key: iconKey(row.button), since: Date.now() - 100 });
      }
      example = () => finish(null);
      document.addEventListener("click", capture, true);
    });
  }

  async function start() {
    const list = rows();
    const queue = [...list.keys()].filter((name) => !done.has(name));
    if (!queue.length) return;
    running = true;
    stopped = false;
    batch.textContent = "Stop after this file";
    dismiss.disabled = true;
    try {
      message.textContent = "Checking Brave’s download folder…";
      const locationStatus = await chrome.runtime.sendMessage({
        type: "location",
      });
      if (locationStatus !== "complete")
        throw new Error(
          "Set Brave’s download location to the .dragon-hoard-downloads folder shown in Dragon Hoard. Turn off “Ask where to save each file” and try again.",
        );
      const first = queue.find((name) => !list.get(name).known);
      let exampleButton;
      if (first && active()) {
        exampleButton = await demonstrate(first);
        if (
          !exampleButton?.key ||
          !(await checkFile(first, exampleButton.since))
        )
          return;
        done.add(first);
      }
      for (const name of queue) {
        if (done.has(name) || !active()) continue;
        const row = rows().get(name);
        if (
          !row ||
          (!row.known &&
            (!exampleButton || iconKey(row.button) !== exampleButton.key))
        )
          throw new Error(
            "Could not identify the download control for " +
              name +
              ". Reopen the file list to continue.",
          );
        message.textContent = done.size + " finished · Downloading " + name;
        const since = Date.now() - 100;
        row.button.click();
        if (await checkFile(name, since)) done.add(name);
      }
      message.textContent = active()
        ? "Finished. Return to Dragon Hoard and choose Review import."
        : "Stopped. Finished downloads stay in the network inbox.";
    } catch (error) {
      message.textContent =
        error.message || "Reload the Fab page and try again.";
    } finally {
      running = false;
      dismiss.disabled = false;
      if (stopped)
        message.textContent =
          "Stopped. Check Brave Downloads before continuing.";
      refresh();
    }
  }
  batch.onclick = (event) => {
    if (!event.isTrusted) return;
    if (running) {
      stopped = true;
      batch.disabled = true;
      example?.();
    } else void start();
  };
  dismiss.onclick = () => {
    dismissed = true;
    panel.hidePopover();
  };
  setInterval(refresh, 1200);
  refresh();
})();
