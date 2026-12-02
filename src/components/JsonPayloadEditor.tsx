import { useTheme } from "@astryxdesign/core/theme";
import { json, jsonParseLinter } from "@codemirror/lang-json";
import { linter, lintGutter } from "@codemirror/lint";
import CodeMirror, { EditorView } from "@uiw/react-codemirror";

// Reuse the extensions so editing the payload does not recreate editor configuration.
const extensions = [
  json(),
  linter(jsonParseLinter()),
  lintGutter(),
  EditorView.contentAttributes.of({ "aria-label": "JSON payload" }),
];

interface JsonPayloadEditorProps {
  value: string;
  onChange: (value: string) => void;
}

/** Edits the original JSON text and reports syntax errors without rewriting the payload. */
export function JsonPayloadEditor({ value, onChange }: JsonPayloadEditorProps) {
  const { mode } = useTheme();

  return (
    <CodeMirror
      value={value}
      onChange={onChange}
      extensions={extensions}
      theme={mode}
      indentWithTab={false}
    />
  );
}
