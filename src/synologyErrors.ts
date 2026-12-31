export class SynologyError extends Error {
  constructor(
    message: string,
    readonly status = 502,
  ) {
    super(message);
  }
}

export function connectionError(address: string, error: unknown) {
  const { hostname, protocol, port } = new URL(address);
  const servicePort = port || (protocol === "https:" ? "443" : "80");
  const cause =
    error instanceof Error
      ? (error.cause as NodeJS.ErrnoException | undefined)
      : undefined;
  switch (cause?.code) {
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return new SynologyError(
        "Could not resolve the DSM hostname " +
          hostname +
          ". Check the address and Twingate DNS.",
      );
    case "ECONNREFUSED":
      return new SynologyError(
        "Connection refused on port " +
          servicePort +
          ". Check the DSM port in your browser and the Twingate resource.",
      );
    case "ETIMEDOUT":
    case "UND_ERR_CONNECT_TIMEOUT":
      return new SynologyError(
        "The connection to DSM timed out. Check that Twingate allows port " +
          servicePort +
          ".",
      );
    case "SELF_SIGNED_CERT_IN_CHAIN":
    case "DEPTH_ZERO_SELF_SIGNED_CERT":
    case "UNABLE_TO_VERIFY_LEAF_SIGNATURE":
    case "UNABLE_TO_GET_ISSUER_CERT_LOCALLY":
      return new SynologyError(
        "The DSM HTTPS certificate is not trusted. Check the certificate chain on your NAS.",
      );
    case "ERR_TLS_CERT_ALTNAME_INVALID":
      return new SynologyError(
        "The HTTPS certificate does not match " +
          hostname +
          ". Use the hostname on the DSM certificate.",
      );
  }
  return new SynologyError(
    protocol === "http:"
      ? "Cannot reach DSM over HTTP. Check Twingate, the address and port."
      : "Cannot reach DSM securely. Check Twingate, the HTTPS address, port and certificate.",
  );
}

export function redirectError(address: string, location: string | null) {
  const target = location && URL.parse(location, address);
  if (
    target &&
    target.protocol === "https:" &&
    target.hostname === new URL(address).hostname &&
    target.origin !== address &&
    !target.username &&
    !target.password
  )
    return new SynologyError(
      "DSM redirected the connection. Enter " +
        target.origin +
        " as the DSM address and check that Twingate allows this port.",
    );
  return new SynologyError(
    "The address redirected to another page. Enter the direct DSM address and port from your browser.",
  );
}

const loginErrors: Record<number, string> = {
  104: "DSM does not support this sign-in API version.",
  400: "Check your DSM account name and password.",
  401: "This DSM account is disabled.",
  402: "This account needs permission to sign in to DSM and use File Station.",
  403: "Enter a current two-factor verification code.",
  404: "The verification code was rejected. Enter a new code.",
  406: "DSM requires two-factor authentication. Check your sign-in settings in DSM.",
  407: "DSM has blocked this connection's IP address. Check Auto Block in DSM.",
  408: "Your DSM password has expired. Contact your NAS administrator.",
  409: "Your DSM password has expired. Change it in DSM before reconnecting.",
  410: "Sign in to DSM to change your password before reconnecting.",
};

export function loginError(code: number | undefined) {
  const fallback =
    "DSM sign-in failed. Check your account and File Station access.";
  if (code === undefined) return new SynologyError(fallback);
  return new SynologyError(
    (loginErrors[code] ?? fallback) + " (DSM " + code + ")",
  );
}
