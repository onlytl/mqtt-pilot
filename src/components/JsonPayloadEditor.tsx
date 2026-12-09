import { useTheme } from "@astryxdesign/core/theme";
import { json, jsonParseLinter } from "@codemirror/lang-json";
import { linter, lintGutter } from "@codemirror/lint";
import CodeMirror, { EditorView } from "@uiw/react-codemirror";

import type { PublishShortcutMode } from "../lib/settings";

// Reuse the extensions so editing the payload does not recreate editor configuration.
const extensions = [
  json(),
  linter(jsonParseLinter()),
  lintGutter(),
  EditorView.lineWrapping,
  EditorView.contentAttributes.of({ "aria-label": "JSON payload" }),
];

interface JsonPayloadEditorProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit?: () => void;
  shortcutMode?: PublishShortcutMode;
  readOnly?: boolean;
}

/** Edits the original JSON text and reports syntax errors without rewriting the payload. */
export function JsonPayloadEditor({
  value,
  onChange,
  onSubmit,
  shortcutMode = "ctrlEnter",
  readOnly = false,
}: JsonPayloadEditorProps) {
  const { mode } = useTheme();

  return (
    <div
      className="json-editor-host"
      onKeyDownCapture={(event) => {
        if (!onSubmit || event.key !== "Enter") return;
        const shouldSend =
          shortcutMode === "enter"
            ? !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey
            : event.ctrlKey || event.metaKey;
        if (shouldSend || ((event.ctrlKey || event.metaKey) && event.key === "Enter")) {
          event.preventDefault();
          event.stopPropagation();
          onSubmit();
        }
      }}
    >
      <CodeMirror
        value={value}
        height="100%"
        onChange={onChange}
        extensions={extensions}
        theme={mode}
        readOnly={readOnly}
        indentWithTab={false}
        basicSetup={{
          lineNumbers: true,
          foldGutter: true,
          highlightActiveLine: true,
        }}
      />
    </div>
  );
}
