import assert from "node:assert/strict";
import { test } from "node:test";
import { Synology } from "../src/synology";
import { synologyTransport } from "../src/synologyTransport";

const location = {
  address: "http://nas.invalid:5000",
  folder: "/Game Art",
  account: "artist",
};
const auth = { password: "test-only" };
const discovery = () =>
  Response.json({
    success: true,
    data: {
      "SYNO.API.Auth": { path: "entry.cgi", maxVersion: 7 },
      "SYNO.FileStation.List": { path: "entry.cgi", maxVersion: 2 },
    },
  });
function browser(proxy = "DIRECT") {
  const calls: string[] = [];
  return {
    calls,
    resolveProxy: async (url: string) => {
      assert.equal(new URL(url).origin, location.address);
      return proxy;
    },
    fetch: async (url: string, options: RequestInit) => {
      assert.equal(new URL(url).origin, location.address);
      assert.equal(options.credentials, "omit");
      if (options.method === "GET") {
        calls.push("discover");
        assert.equal(options.redirect, "manual");
        assert.equal(options.body, undefined);
        return discovery();
      }
      assert.equal(options.redirect, "error");
      assert.ok(options.body instanceof URLSearchParams);
      const method = options.body.get("method")!;
      calls.push(method);
      if (method === "login") {
        assert.equal(options.body.get("passwd"), auth.password);
        return Response.json({ success: true, data: { sid: "test-session" } });
      }
      assert.equal(options.body.get("_sid"), "test-session");
      return Response.json({
        success: true,
        data: { total: 0, offset: 0, files: [] },
      });
    },
  };
}

test("DSM uses a configured browser proxy for discovery and the complete File Station session", async () => {
  const network = browser("PROXY localhost:1234");
  const client = new Synology(
    location,
    synologyTransport(network, async () =>
      assert.fail("Unexpected direct request"),
    ),
  );
  await client.login(auth);
  assert.equal(await client.available(), true);
  await client.logout();
  assert.deepEqual(network.calls, [
    "discover",
    "login",
    "list",
    "list",
    "logout",
  ]);
});

test("when the direct connection fails, only the credential-free discovery is tried over browser networking", async () => {
  const network = browser();
  const attempts: string[] = [];
  const client = new Synology(
    location,
    synologyTransport(network, async (url, options) => {
      attempts.push(options.method!);
      assert.ok(url.endsWith("SYNO.FileStation.List"));
      throw new TypeError("fetch failed", {
        cause: { code: "UND_ERR_SOCKET" },
      });
    }),
  );
  await client.login(auth);
  await client.logout();
  assert.deepEqual(attempts, ["GET"]);
  assert.deepEqual(network.calls, ["discover", "login", "list", "logout"]);
});

test("a rejected login, an HTTP error or a cancelled discovery never causes a second attempt", async () => {
  for (const scenario of ["login", "response", "cancel"]) {
    const network = browser();
    const attempts: string[] = [];
    const send = synologyTransport(network, async (_url, options) => {
      attempts.push(options.method!);
      if (scenario === "cancel")
        throw new DOMException("Stopped", "AbortError");
      if (scenario === "response") return new Response("", { status: 403 });
      if (options.method === "GET") return discovery();
      throw new TypeError("socket closed during login");
    });
    await assert.rejects(new Synology(location, send).login(auth));
    assert.deepEqual(
      attempts,
      scenario === "login" ? ["GET", "POST"] : ["GET"],
    );
    assert.deepEqual(network.calls, []);
  }
});
