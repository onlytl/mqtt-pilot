import { useTheme } from "@astryxdesign/core/theme";
import { json, jsonParseLinter } from "@codemirror/lang-json";
import { linter, lintGutter } from "@codemirror/lint";
import CodeMirror, { EditorView } from "@uiw/react-codemirror";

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
  readOnly?: boolean;
}

/** Edits the original JSON text and reports syntax errors without rewriting the payload. */
export function JsonPayloadEditor({
  value,
  onChange,
  onSubmit,
  readOnly = false,
}: JsonPayloadEditorProps) {
  const { mode } = useTheme();

  return (
    <div
      className="json-editor-host"
      onKeyDownCapture={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && onSubmit) {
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
