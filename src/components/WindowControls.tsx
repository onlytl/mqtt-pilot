import { Minus, Square, X } from "lucide-react";
import { currentWindow } from "mygo-runtime";
import { useState } from "react";

export function WindowControls() {
  const [error, setError] = useState("");

  function run(action: () => Promise<void>) {
    setError("");
    void action().catch(() => setError("窗口操作未完成"));
  }

  return (
    <div className="window-controls" role="group" aria-label="窗口控制">
      {error ? <span className="window-control-message" role="status">{error}</span> : null}
      <button type="button" aria-label="最小化" title="最小化" onClick={() => run(currentWindow.minimize)}>
        <Minus size={13} aria-hidden="true" />
      </button>
      <button type="button" aria-label="最大化或还原" title="最大化或还原" onClick={() => run(currentWindow.toggleMaximize)}>
        <Square size={11} aria-hidden="true" />
      </button>
      <button type="button" className="window-close" aria-label="关闭窗口" title="关闭窗口" onClick={() => run(currentWindow.close)}>
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
