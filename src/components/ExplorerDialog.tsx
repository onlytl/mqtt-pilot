import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import type { ReactNode } from "react";

export function ExplorerDialog({ title, deleting, pending, error, action, onClose, children }: {
  title: string;
  deleting: boolean;
  pending: boolean;
  error: string;
  action: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog isOpen onOpenChange={(open) => { if (!open && !pending) onClose(); }}
      purpose={pending ? "required" : "form"} className="workspace-dialog" width={deleting ? 370 : 430} maxHeight="90dvh" padding={0}>
      <form action={action} className="connection-dialog">
        <DialogHeader title={title} className="connection-dialog-heading" />
        <div className="connection-dialog-content">
          {children}
          {error ? <p className="form-error" role="alert">{error}</p> : null}
        </div>
        <div className="connection-dialog-actions">
          <Button label="取消" variant="secondary" size="sm" isDisabled={pending} onClick={onClose} />
          <Button label={deleting ? "删除" : "保存"} type="submit" size="sm"
            variant={deleting ? "destructive" : "primary"} isLoading={pending} />
        </div>
      </form>
    </Dialog>
  );
}
