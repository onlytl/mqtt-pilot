import { Minus, Square, X } from "lucide-react";
import { currentWindow } from "mygo-runtime";
import { useState } from "react";
import { useI18n } from "../lib/i18n";

export function WindowControls() {
  const { t } = useI18n();
  const [error, setError] = useState("");

  function run(action: () => Promise<void>) {
    setError("");
    void action().catch(() => setError(t("window.actionFailed")));
  }

  return (
    <div className="window-controls" role="group" aria-label={t("window.controls")}>
      {error ? <span className="window-control-message" role="status">{error}</span> : null}
      <button type="button" aria-label={t("window.minimize")} title={t("window.minimize")} onClick={() => run(currentWindow.minimize)}>
        <Minus size={13} aria-hidden="true" />
      </button>
      <button type="button" aria-label={t("window.maximize")} title={t("window.maximize")} onClick={() => run(currentWindow.toggleMaximize)}>
        <Square size={11} aria-hidden="true" />
      </button>
      <button type="button" className="window-close" aria-label={t("window.close")} title={t("window.close")} onClick={() => run(currentWindow.close)}>
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
