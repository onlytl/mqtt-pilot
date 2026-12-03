import { useToast, type ToastOptions } from "@astryxdesign/core/Toast";
import { createContext, useCallback, useContext, type ReactNode } from "react";
import type { AppSettings } from "./settings";

export type AppToastOptions = ToastOptions & {
  /** Bypasses notificationLevel filtering (used by the Settings preview button). */
  force?: boolean;
};

export type AppShowToastFn = (options: AppToastOptions) => () => void;

const noopDismiss = () => {};
const AppToastContext = createContext<AppShowToastFn | null>(null);

/**
 * Wraps Astryx `useToast()` with user-configured notification level and auto-hide duration.
 */
export function AppToastProvider({
  settings,
  children,
}: {
  settings: Pick<AppSettings, "notificationLevel" | "notificationDurationMs">;
  children: ReactNode;
}) {
  const rawShowToast = useToast();

  const showToast = useCallback<AppShowToastFn>(
    ({ force, ...options }) => {
      if (!force) {
        if (settings.notificationLevel === "off") {
          return noopDismiss;
        }
        if (settings.notificationLevel === "errors" && options.type !== "error") {
          return noopDismiss;
        }
      }

      return rawShowToast({
        ...options,
        autoHideDuration: options.autoHideDuration ?? settings.notificationDurationMs,
      });
    },
    [rawShowToast, settings.notificationLevel, settings.notificationDurationMs],
  );

  return <AppToastContext.Provider value={showToast}>{children}</AppToastContext.Provider>;
}

/**
 * Dispatches toast notifications honoring global notification settings.
 */
export function useAppToast(): AppShowToastFn {
  const ctx = useContext(AppToastContext);
  const fallback = useToast();
  return ctx ?? fallback;
}
