import { Button } from "@astryxdesign/core/Button";
import { Dialog } from "@astryxdesign/core/Dialog";
import { Divider } from "@astryxdesign/core/Divider";
import { Keyboard, X } from "lucide-react";
import { useMemo } from "react";
import {
  KEYBOARD_SHORTCUTS,
  formatShortcutTokens,
  isMacPlatform,
  type ShortcutGroup,
} from "../lib/commandPalette";
import { useI18n } from "../lib/i18n";

interface ShortcutsDialogProps {
  onClose: () => void;
}

const GROUP_ORDER: readonly ShortcutGroup[] = [
  "navigation",
  "connections",
  "messages",
  "system",
];

export function ShortcutsDialog({ onClose }: ShortcutsDialogProps) {
  const { t } = useI18n();
  const isMac = useMemo(() => isMacPlatform(), []);

  function groupTitle(group: ShortcutGroup): string {
    switch (group) {
      case "navigation":
        return t("shortcuts.groupNavigation");
      case "connections":
        return t("shortcuts.groupConnections");
      case "messages":
        return t("shortcuts.groupMessages");
      case "system":
        return t("shortcuts.groupSystem");
    }
  }

  return (
    <Dialog
      isOpen
      aria-label={t("shortcuts.title")}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      className="workspace-dialog shortcuts-dialog-root"
      width={560}
      maxHeight="80dvh"
      padding={0}
    >
      <div className="shortcuts-shell">
        <header className="shortcuts-header">
          <div className="shortcuts-title-wrap">
            <div className="shortcuts-title-row">
              <Keyboard size={16} strokeWidth={1.8} aria-hidden="true" />
              <h2>{t("shortcuts.title")}</h2>
            </div>
            <p className="shortcuts-subtitle">{t("shortcuts.subtitle")}</p>
          </div>
          <Button
            label={t("common.close")}
            icon={<X size={14} strokeWidth={1.8} aria-hidden="true" />}
            variant="ghost"
            size="sm"
            isIconOnly
            onClick={onClose}
          />
        </header>

        <Divider />

        <div className="shortcuts-body">
          {GROUP_ORDER.map((group) => {
            const entries = KEYBOARD_SHORTCUTS.filter((entry) => entry.group === group);
            if (entries.length === 0) return null;

            return (
              <section key={group} className="shortcuts-group">
                <h3 className="shortcuts-group-title">{groupTitle(group)}</h3>
                <div className="shortcuts-list-card">
                  {entries.map((entry) => {
                    const tokens = formatShortcutTokens(entry.spec, isMac);
                    return (
                      <div key={entry.id} className="shortcuts-row">
                        <span className="shortcuts-row-label">{t(entry.labelKey)}</span>
                        <span className="palette-kbd-group">
                          {tokens.map((tok, i) => (
                            <kbd key={i} className="palette-kbd">
                              {tok}
                            </kbd>
                          ))}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </Dialog>
  );
}

export default ShortcutsDialog;
