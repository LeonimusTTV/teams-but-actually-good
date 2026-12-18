import React from "react";
import syncSVGURL from "../../svgs/sync.svg";
import createIcon from "../../utils/icon";
import {
  NotConnectedError,
  PairingStart,
  checkConnection,
  disconnect,
  downloadSettings,
  getVerificationUrl,
  isConnected,
  startPairing,
  uploadSettings,
  waitForPairing,
} from "../../utils/api";
import { notify } from "../../utils/notifications";
import { DOCS_URL, TBAG_VERSION, notifyRestartNeeded } from "../../utils/plugin-health";
import {
  SnapshotError,
  applySettings,
  buildSnapshot,
  getSettingsData,
  parseSettings,
} from "../../utils/settings-snapshot";

type Busy = "upload" | "download" | "import" | "export" | null;
type Confirm = "upload" | "download" | null;

/** How long a "click again to confirm" button stays armed */
const CONFIRM_TIMEOUT = 5000;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function Sync({ ReactLib }: { ReactLib: typeof React }) {
  void ReactLib;
  const [connected, setConnected] = ReactLib.useState(isConnected());
  const [pairing, setPairing] = ReactLib.useState<PairingStart | null>(null);
  const [busy, setBusy] = ReactLib.useState<Busy>(null);
  const [confirm, setConfirm] = ReactLib.useState<Confirm>(null);
  const pairingAbort = ReactLib.useRef<AbortController | null>(null);
  const fileInput = ReactLib.useRef<HTMLInputElement | null>(null);

  const sessionExpired = () => {
    setConnected(false);
    notify.warning(
      "Sync session expired",
      "Connect again to keep syncing your settings.",
      { dedupeKey: "sync-expired" },
    );
  };

  const handleError = (title: string, error: unknown) => {
    if (error instanceof NotConnectedError) return sessionExpired();
    console.error(`[Sync] ${title}:`, error);
    notify.error(title, errorText(error), { dedupeKey: `sync-error:${title}` });
  };

  // Check the token when the section is opened, stop the login on close
  ReactLib.useEffect(() => {
    if (isConnected()) {
      checkConnection().then((ok) => {
        if (!ok) sessionExpired();
      });
    }
    return () => pairingAbort.current?.abort();
  }, []);

  // Disarm a confirmation after a few seconds
  ReactLib.useEffect(() => {
    if (!confirm) return;
    const timer = setTimeout(() => setConfirm(null), CONFIRM_TIMEOUT);
    return () => clearTimeout(timer);
  }, [confirm]);

  const handleConnect = async () => {
    // Opened right away, while the click still allows popups, and navigated
    // once the pairing exists
    const tab = window.open("about:blank", "_blank");
    const controller = new AbortController();
    pairingAbort.current = controller;

    try {
      const started = await startPairing();
      setPairing(started);
      if (tab) {
        tab.opener = null;
        tab.location.href = getVerificationUrl(started);
      }

      const ok = await waitForPairing(started, controller.signal);
      if (ok) {
        setConnected(true);
        notify.success(
          "Connected",
          "You can now upload and download your settings.",
        );
      } else if (!controller.signal.aborted) {
        notify.warning(
          "Login not confirmed",
          "The login was not confirmed in time. Try again.",
        );
      }
    } catch (error) {
      tab?.close();
      handleError("Couldn't connect", error);
    } finally {
      setPairing(null);
      if (pairingAbort.current === controller) pairingAbort.current = null;
    }
  };

  const handleCancelPairing = () => {
    pairingAbort.current?.abort();
    setPairing(null);
  };

  const handleDisconnect = () => {
    disconnect();
    setConnected(false);
    setConfirm(null);
    notify.info("Disconnected", "Your settings stay on this device.");
  };

  const handleUpload = async () => {
    if (confirm !== "upload") return setConfirm("upload");
    setConfirm(null);
    setBusy("upload");
    try {
      await uploadSettings(await getSettingsData());
      notify.success(
        "Settings uploaded",
        "Your settings are saved in your sync account.",
      );
    } catch (error) {
      handleError("Upload failed", error);
    } finally {
      setBusy(null);
    }
  };

  const handleDownload = async () => {
    if (confirm !== "download") return setConfirm("download");
    setConfirm(null);
    setBusy("download");
    try {
      const response = (await downloadSettings()) as { data?: unknown };
      const remote = response?.data;
      if (
        !remote ||
        (typeof remote === "object" && Object.keys(remote).length === 0)
      ) {
        notify.info(
          "Nothing to download yet",
          "Your sync account has no settings. Upload them from the device that has them first.",
        );
        return;
      }
      await applySettings(parseSettings(response));
      notifyRestartNeeded(
        "Settings downloaded",
        "Restart Teams to apply the settings from your sync account.",
      );
    } catch (error) {
      handleError("Download failed", error);
    } finally {
      setBusy(null);
    }
  };

  const handleExport = async () => {
    setBusy("export");
    try {
      const snapshot = await buildSnapshot(TBAG_VERSION);
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], {
        type: "application/json",
      });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `tbag-settings-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
      notify.success(
        "Settings exported",
        "Keep this file to restore your settings later.",
      );
    } catch (error) {
      handleError("Export failed", error);
    } finally {
      setBusy(null);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow importing the same file again
    if (!file) return;

    setBusy("import");
    try {
      await applySettings(parseSettings(await file.text()));
      notifyRestartNeeded(
        "Settings imported",
        "Restart Teams to apply the imported settings.",
      );
    } catch (error) {
      if (error instanceof SnapshotError) {
        notify.error("Import failed", error.message);
      } else {
        handleError("Import failed", error);
      }
    } finally {
      setBusy(null);
    }
  };

  const isBusy = busy !== null;

  /** @jsx ReactLib.createElement */
  return (
    <div className="tbg-container">
      <div className="tbg-default-display-flex">
        {createIcon(syncSVGURL, ReactLib.createElement)}
        <span>Sync</span>
      </div>

      {pairing ? (
        <div className="tbg-sync-block">
          <p className="tbg-sync-text">
            Log in with Discord in the tab that just opened, then confirm. The
            page should show this code:
          </p>
          <div className="tbg-sync-code">{pairing.userCode}</div>
          <p className="tbg-sync-text tbg-sync-muted">
            Waiting for confirmation…
          </p>
          <div className="tbg-plugin-container">
            <button
              className="tbg-button-primary"
              onClick={() =>
                window.open(getVerificationUrl(pairing), "_blank")?.focus()
              }
            >
              Open the login page
            </button>
            <button
              className="tbg-button-secondary"
              onClick={handleCancelPairing}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : connected ? (
        <div className="tbg-sync-block">
          <p className="tbg-sync-text">
            Connected to your sync account. Upload your settings here, then
            download them on your other browsers and devices.
          </p>
          <div className="tbg-plugin-container">
            <button
              className={
                confirm === "upload"
                  ? "tbg-button-primary tbg-button-confirm"
                  : "tbg-button-primary"
              }
              disabled={isBusy}
              onClick={handleUpload}
            >
              {busy === "upload"
                ? "Uploading…"
                : confirm === "upload"
                  ? "Replace the cloud settings?"
                  : "Upload settings"}
            </button>
            <button
              className={
                confirm === "download"
                  ? "tbg-button-secondary tbg-button-confirm"
                  : "tbg-button-secondary"
              }
              disabled={isBusy}
              onClick={handleDownload}
            >
              {busy === "download"
                ? "Downloading…"
                : confirm === "download"
                  ? "Replace the settings here?"
                  : "Download settings"}
            </button>
            <button
              className="tbg-button-secondary"
              disabled={isBusy}
              onClick={handleDisconnect}
            >
              Disconnect
            </button>
          </div>
        </div>
      ) : (
        <div className="tbg-sync-block">
          <p className="tbg-sync-text">
            Sync your settings between browsers and devices with your Discord
            account.
          </p>
          <div className="tbg-plugin-container">
            <button className="tbg-button-primary" onClick={handleConnect}>
              Connect with Discord
            </button>
          </div>
        </div>
      )}

      <div className="tbg-sync-block">
        <p className="tbg-sync-text">
          Or keep a backup file, no account needed.
        </p>
        <div className="tbg-plugin-container">
          <button
            className="tbg-button-secondary"
            disabled={isBusy}
            onClick={handleExport}
          >
            Export to a file
          </button>
          <button
            className="tbg-button-secondary"
            disabled={isBusy}
            onClick={() => fileInput.current?.click()}
          >
            {busy === "import" ? "Importing…" : "Import from a file"}
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={handleImportFile}
          />
        </div>
      </div>

      <span className="tbg-setting-restart">
        Questions about syncing? See the{" "}
        <a
          href={`${DOCS_URL}/faq`}
          target="_blank"
          rel="noopener noreferrer"
          style={{ textDecoration: "underline", color: "inherit" }}
        >
          documentation
        </a>
        .
      </span>
    </div>
  );
}
