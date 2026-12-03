import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import type { ReactNode } from "react";
import { useI18n } from "../lib/i18n";

export function ExplorerDialog({
  title,
  deleting,
  pending,
  error,
  width,
  footerStart,
  action,
  onClose,
  children,
}: {
  title: string;
  deleting: boolean;
  pending: boolean;
  error: string;
  width?: number;
  footerStart?: ReactNode;
  action: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <Dialog
      isOpen
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
      purpose={pending ? "required" : "form"}
      className="workspace-dialog"
      width={width ?? (deleting ? 370 : 430)}
      maxHeight="90dvh"
      padding={0}
    >
      <form action={action} className="connection-dialog">
        <DialogHeader title={title} className="connection-dialog-heading" />
        <div className="connection-dialog-content">
          {children}
          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        <div className="connection-dialog-actions">
          <div className="connection-dialog-actions-start">{footerStart}</div>
          <div className="connection-dialog-actions-end">
            <Button label={t("common.cancel")} variant="secondary" size="sm" isDisabled={pending} onClick={onClose} />
            <Button
              label={deleting ? t("common.delete") : t("common.save")}
              type="submit"
              size="sm"
              variant={deleting ? "destructive" : "primary"}
              isLoading={pending}
            />
          </div>
        </div>
      </form>
    </Dialog>
  );
}
