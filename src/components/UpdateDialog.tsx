import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Dialog } from "@astryxdesign/core/Dialog";
import { ArrowRight, Download, ExternalLink, RefreshCw, X } from "lucide-react";
import { useI18n } from "../lib/i18n";
import type { AppIconColor } from "../lib/appIcon";
import type { UpdateInfo, UpdateProgressEvent } from "../mygo";
import { AppIcon } from "./AppIcon";

interface UpdateDialogProps {
  updateInfo: UpdateInfo;
  appIconColor: AppIconColor;
  installing: boolean;
  progress: UpdateProgressEvent | null;
  onInstall: () => void;
  onOpenReleasePage: () => void;
  onClose: () => void;
}

function formatBytesMB(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatReleaseDate(raw: string, locale: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const ts = Date.parse(trimmed);
  if (Number.isNaN(ts)) return trimmed;
  try {
    return new Intl.DateTimeFormat(locale, {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(ts));
  } catch {
    return trimmed.slice(0, 10);
  }
}

export default function UpdateDialog({
  updateInfo,
  appIconColor,
  installing,
  progress,
  onInstall,
  onOpenReleasePage,
  onClose,
}: UpdateDialogProps) {
  const { t, locale } = useI18n();
  const formattedDate = formatReleaseDate(updateInfo.publishedAt, locale);

  const modeHint = updateInfo.canSelfUpdate
    ? t("update.selfUpdateReadyHint")
    : updateInfo.assetName
      ? t("update.manualDownloadHint", { asset: updateInfo.assetName })
      : t("update.manualDownloadGenericHint");

  const progressStageLabel =
    progress?.stage === "restarting"
      ? t("update.restarting")
      : progress?.stage === "downloading"
        ? t("update.downloading")
        : t("update.installing");

  const percent = progress ? Math.max(0, Math.min(100, progress.percent || 0)) : 0;

  return (
    <Dialog
      isOpen
      aria-label={t("update.dialogTitle")}
      onOpenChange={(open) => {
        if (!open && !installing) onClose();
      }}
      className="workspace-dialog update-dialog"
      width={480}
      padding={0}
    >
      <div className="update-dialog-shell">
        <div className="update-dialog-header">
          <div className="update-dialog-hero">
            <AppIcon color={appIconColor} size="md" />
            <div className="update-dialog-title-wrap">
              <h2 className="update-dialog-title">{t("update.dialogTitle")}</h2>
              <div className="update-dialog-versions">
                <Badge variant="neutral" label={`v${updateInfo.currentVersion}`} />
                <ArrowRight size={12} strokeWidth={2} aria-hidden="true" />
                <Badge variant="info" label={`v${updateInfo.latestVersion}`} />
              </div>
            </div>
          </div>

          <Button
            label={t("common.close")}
            icon={<X size={14} strokeWidth={1.8} aria-hidden="true" />}
            variant="ghost"
            size="sm"
            isIconOnly
            isDisabled={installing}
            onClick={onClose}
          />
        </div>

        <div className="update-dialog-body">
          <div className="update-dialog-meta">
            {formattedDate ? (
              <span className="update-dialog-date">
                {t("update.publishedAt", { date: formattedDate })}
              </span>
            ) : null}
            <p className="update-dialog-hint">{modeHint}</p>
          </div>

          <div className="update-dialog-notes-label">{t("update.releaseNotesTitle")}</div>
          <div className="update-dialog-notes-box">
            {updateInfo.releaseNotes.trim() || t("update.noReleaseNotes")}
          </div>

          {installing ? (
            <div className="update-progress-box" role="status">
              <div className="update-progress-top">
                <span>{progressStageLabel}</span>
                <span>
                  {progress && progress.total > 0
                    ? `${percent}% · ${formatBytesMB(progress.downloaded)} / ${formatBytesMB(progress.total)}`
                    : `${percent}%`}
                </span>
              </div>
              <div className="update-progress-track">
                <div className="update-progress-fill" style={{ width: `${percent}%` }} />
              </div>
            </div>
          ) : null}
        </div>

        <div className="update-dialog-footer">
          <Button
            label={t("update.viewReleasePage")}
            icon={<ExternalLink size={13} strokeWidth={1.75} aria-hidden="true" />}
            variant="ghost"
            size="sm"
            isDisabled={installing || !updateInfo.releaseUrl}
            onClick={onOpenReleasePage}
          />

          <div className="update-dialog-footer-right">
            <Button
              label={t("update.laterBtn")}
              variant="secondary"
              size="sm"
              isDisabled={installing}
              onClick={onClose}
            />
            <Button
              label={
                updateInfo.canSelfUpdate
                  ? t("update.installAndRestartBtn")
                  : t("update.downloadBtn")
              }
              icon={
                updateInfo.canSelfUpdate ? (
                  <RefreshCw size={13} strokeWidth={1.8} aria-hidden="true" />
                ) : (
                  <Download size={13} strokeWidth={1.8} aria-hidden="true" />
                )
              }
              variant="primary"
              size="sm"
              isLoading={installing}
              onClick={onInstall}
            />
          </div>
        </div>
      </div>
    </Dialog>
  );
}
