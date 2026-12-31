import { useState, type SubmitEvent } from "react";
import { Dialog } from "./Dialog";
import type { SynologyLocation } from "./synology";

export function SynologyDialog({
  location,
  close,
  connected,
}: {
  location?: SynologyLocation;
  close: () => void;
  connected: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [address, setAddress] = useState(location?.address ?? "");
  const http = URL.parse(address)?.protocol === "http:";
  async function signIn(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const value = (name: string) => String(fields.get(name) ?? "");
    setBusy(true);
    setError("");
    try {
      const message = await window.desktop!.connectSynology(
        {
          address,
          folder: value("folder"),
          account: value("account"),
        },
        { password: value("password"), otp: value("otp") },
      );
      if (message) setError(message);
      else connected();
    } catch {
      setError("Could not connect to File Station. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      title="Connect to Synology"
      subtitle={http ? "File Station over HTTP" : "File Station over HTTPS"}
      busy={busy}
      close={close}
    >
      <form id="synology-login" onSubmit={signIn} autoComplete="off">
        <p>
          If you use Twingate, connect it first. Start the library path with the
          shared folder name shown in File Station.
        </p>
        <fieldset disabled={busy}>
          <label className="field">
            DSM address
            <input
              type="url"
              name="address"
              required
              placeholder="https://nas.example.com:5001"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
            />
          </label>
          <label className="field">
            Library folder
            <input
              name="folder"
              required
              placeholder="/Assets/Game Art"
              defaultValue={location?.folder}
            />
          </label>
          <label className="field">
            DSM account
            <input name="account" required defaultValue={location?.account} />
          </label>
          <label className="field">
            Password
            <input name="password" type="password" required />
          </label>
          <label className="field">
            Two-factor code (if enabled)
            <input
              name="otp"
              inputMode="numeric"
              autoComplete="one-time-code"
            />
          </label>
        </fieldset>
        <p>
          Dragon Hoard remembers the address, folder and account. Your password
          and code are used only for sign-in.
        </p>
      </form>
      {http && (
        <p className="http-warning" role="status">
          HTTP sends your password, verification code and files without
          encryption. Use it only on a trusted network.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <footer>
        <button
          type="button"
          className="cancel"
          disabled={busy}
          onClick={close}
        >
          Cancel
        </button>
        <button
          type="submit"
          form="synology-login"
          className="primary"
          disabled={busy}
        >
          {busy ? "Connecting…" : http ? "Connect via HTTP" : "Connect"}
        </button>
      </footer>
    </Dialog>
  );
}
