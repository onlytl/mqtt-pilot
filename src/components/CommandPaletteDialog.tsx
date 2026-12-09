import { Dialog } from "@astryxdesign/core/Dialog";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import {
  Check,
  Hash,
  Search,
  Server,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  buildPaletteSections,
  formatShortcutTokens,
  isMacPlatform,
  type CommandPaletteCategory,
  type CommandPaletteItem,
} from "../lib/commandPalette";
import { useI18n } from "../lib/i18n";

interface CommandPaletteDialogProps {
  items: readonly CommandPaletteItem[];
  recentIds: readonly string[];
  onExecuted?: (item: CommandPaletteItem) => void;
  onClose: () => void;
}

function renderCategoryIcon(category: CommandPaletteCategory) {
  switch (category) {
    case "connections":
      return <Server size={13} strokeWidth={1.75} aria-hidden="true" />;
    case "topics":
      return <Hash size={13} strokeWidth={1.75} aria-hidden="true" />;
    case "preferences":
      return <SlidersHorizontal size={13} strokeWidth={1.75} aria-hidden="true" />;
    default:
      return <Sparkles size={13} strokeWidth={1.75} aria-hidden="true" />;
  }
}

export function CommandPaletteDialog({
  items,
  recentIds,
  onExecuted,
  onClose,
}: CommandPaletteDialogProps) {
  const { t } = useI18n();
  const isMac = useMemo(() => isMacPlatform(), []);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const sections = useMemo(
    () => buildPaletteSections(items, query, recentIds),
    [items, query, recentIds],
  );

  const flatRows = useMemo(() => {
    const out: { key: string; item: CommandPaletteItem }[] = [];
    for (const sec of sections) {
      for (const item of sec.items) {
        out.push({ key: `${sec.category}:${item.id}`, item });
      }
    }
    return out;
  }, [sections]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (flatRows.length > 0 && activeIndex >= flatRows.length) {
      setActiveIndex(flatRows.length - 1);
    }
  }, [activeIndex, flatRows.length]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      `[data-palette-idx="${activeIndex}"]`,
    );
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  function categoryLabel(cat: CommandPaletteCategory): string {
    switch (cat) {
      case "recent":
        return t("palette.categoryRecent");
      case "connections":
        return t("palette.categoryConnections");
      case "topics":
        return t("palette.categoryTopics");
      case "actions":
        return t("palette.categoryActions");
      case "preferences":
        return t("palette.categoryPreferences");
    }
  }

  function executeItem(item: CommandPaletteItem, alt = false) {
    onExecuted?.(item);
    onClose();
    if (alt && item.onAltRun) {
      item.onAltRun();
    } else {
      item.onRun();
    }
  }

  function handleInputKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      return;
    }
    if (flatRows.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % flatRows.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + flatRows.length) % flatRows.length);
    } else if (e.key === "Home") {
      e.preventDefault();
      setActiveIndex(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActiveIndex(flatRows.length - 1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const row = flatRows[activeIndex];
      if (row) executeItem(row.item, e.shiftKey);
    }
  }

  let runningIndex = 0;

  return (
    <Dialog
      isOpen
      aria-label={t("palette.title")}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      className="workspace-dialog palette-dialog-root"
      width={580}
      maxHeight="76dvh"
      padding={0}
    >
      <div className="palette-shell">
        <div className="palette-search-row">
          <Search size={15} strokeWidth={1.85} className="palette-search-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            className="palette-search-input"
            aria-label={t("palette.title")}
            placeholder={t("palette.searchPlaceholder")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleInputKeyDown}
          />
          {query ? (
            <button
              type="button"
              className="palette-clear-btn"
              aria-label={t("common.close")}
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
            >
              <X size={13} strokeWidth={1.9} aria-hidden="true" />
            </button>
          ) : null}
          <kbd className="palette-kbd">Esc</kbd>
        </div>

        <div ref={listRef} className="palette-list" role="listbox" aria-label={t("palette.title")}>
          {sections.length === 0 ? (
            <div className="palette-empty-wrap">
              <EmptyState
                isCompact
                icon={<Search size={22} strokeWidth={1.5} aria-hidden="true" />}
                title={t("palette.emptyTitle")}
                description={t("palette.emptyDesc")}
              />
            </div>
          ) : (
            sections.map((section) => (
              <div key={section.category} className="palette-group">
                <div className="palette-group-label">{categoryLabel(section.category)}</div>
                {section.items.map((item) => {
                  const idx = runningIndex;
                  runningIndex += 1;
                  const isActive = idx === activeIndex;
                  const tokens = item.shortcut ? formatShortcutTokens(item.shortcut, isMac) : null;
                  const dotVariant =
                    item.statusDot === "connected"
                      ? "success"
                      : item.statusDot === "connecting"
                        ? "warning"
                        : "neutral";

                  return (
                    <button
                      key={`${section.category}:${item.id}`}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      data-palette-idx={idx}
                      className={`palette-item${isActive ? " is-active" : ""}`}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={(e) => executeItem(item, e.shiftKey)}
                    >
                      <span className="palette-item-leading">
                        {item.statusDot ? (
                          <StatusDot
                            variant={dotVariant}
                            label={item.title}
                            isPulsing={item.statusDot === "connected" || item.statusDot === "connecting"}
                          />
                        ) : (
                          renderCategoryIcon(item.category)
                        )}
                      </span>

                      <span className="palette-item-text">
                        <span className="palette-item-title">{item.title}</span>
                        {item.subtitle ? (
                          <span className="palette-item-subtitle">{item.subtitle}</span>
                        ) : null}
                      </span>

                      <span className="palette-item-trailing">
                        {item.active ? (
                          <Check size={13} strokeWidth={2.2} className="palette-item-check" aria-hidden="true" />
                        ) : null}
                        {tokens ? (
                          <span className="palette-kbd-group">
                            {tokens.map((tok, i) => (
                              <kbd key={i} className="palette-kbd">
                                {tok}
                              </kbd>
                            ))}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <footer className="palette-footer">
          <span className="palette-footer-hint">
            <kbd className="palette-kbd">↑↓</kbd>
            <span>{t("palette.footerNavigate")}</span>
          </span>
          <span className="palette-footer-hint">
            <kbd className="palette-kbd">↵</kbd>
            <span>{t("palette.footerRun")}</span>
          </span>
          <span className="palette-footer-hint">
            <kbd className="palette-kbd">Shift</kbd>
            <kbd className="palette-kbd">↵</kbd>
            <span>{t("palette.footerSplitRun")}</span>
          </span>
          <span className="palette-footer-hint">
            <kbd className="palette-kbd">Esc</kbd>
            <span>{t("palette.footerClose")}</span>
          </span>
        </footer>
      </div>
    </Dialog>
  );
}

export default CommandPaletteDialog;
