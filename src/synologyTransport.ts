import type { Session } from "electron";

type Send = (url: string, options: RequestInit) => Promise<Response>;
interface BrowserNetwork {
  resolveProxy: Session["resolveProxy"];
  fetch: Send;
}

// Choose one route for the whole DSM session. Only API discovery is safe to
// retry. A failed POST may already have signed in or modified files on the NAS.
export function synologyTransport(
  network: BrowserNetwork,
  direct: Send = fetch,
): Send {
  const browser: Send = (url, options) =>
    network.fetch(url, { ...options, credentials: "omit" });
  let send: Send | undefined;
  return async (url, options) => {
    if (send) return send(url, options);
    if (options.method !== "GET" || options.body)
      throw new Error("Discover the DSM API before signing in.");

    const route = await network.resolveProxy(url);
    options.signal?.throwIfAborted();
    if (route === "DIRECT") {
      try {
        const response = await direct(url, options);
        send = direct;
        return response;
      } catch (error) {
        options.signal?.throwIfAborted();
        if (!(error instanceof TypeError)) throw error;
        // Node's resolver may fail on a hostname Chromium can reach over a VPN.
      }
    }
    send = browser;
    return send(url, options);
  };
}
