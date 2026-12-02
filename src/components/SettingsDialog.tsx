import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Selector } from "@astryxdesign/core/Selector";

export type Appearance = "system" | "light" | "dark";

const appearances: { value: Appearance; label: string }[] = [
  { value: "system", label: "跟随系统" },
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
];

export default function SettingsDialog({ appearance, onAppearanceChange, onClose }: {
  appearance: Appearance;
  onAppearanceChange: (appearance: Appearance) => void;
  onClose: () => void;
}) {
  return (
    <Dialog isOpen onOpenChange={(open) => { if (!open) onClose(); }} className="workspace-dialog" width={370} padding={0}>
      <DialogHeader title="设置" className="connection-dialog-heading" />
      <div className="connection-dialog-content">
        <Selector label="外观" size="sm" options={appearances} value={appearance} onChange={(value) => {
          if (value === "light" || value === "dark" || value === "system") onAppearanceChange(value);
        }} />
      </div>
      <div className="connection-dialog-actions">
        <Button label="关闭" size="sm" onClick={onClose} />
      </div>
    </Dialog>
  );
}
