import { Catalog } from "./catalog";
import { join } from "node:path";
import { homedir } from "node:os";
import { createApp } from "./http";
import { Library } from "./library";

const { HOARD_ROOT, HOARD_PASSWORD } = process.env;
if (!HOARD_ROOT || !HOARD_PASSWORD)
  throw new Error("Set HOARD_ROOT and HOARD_PASSWORD before starting.");
const library = await Library.open(HOARD_ROOT);
const auth =
  "Basic " + Buffer.from("hoard:" + HOARD_PASSWORD).toString("base64");
const catalog = new Catalog(
  join(process.env.HOARD_DATA ?? homedir(), ".dragon-hoard.sqlite"),
);
createApp(() => library, auth, catalog).listen(
  3210,
  process.env.HOARD_HOST ?? "127.0.0.1",
  () => console.log("Dragon Hoard listening on port 3210"),
);
