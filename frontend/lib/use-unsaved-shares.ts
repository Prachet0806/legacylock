"use client";

import { useEffect } from "react";
import { setSharesOnScreen } from "./crypto-session";

const WARNING = "Your new recovery shares are not finished. If you leave, they are lost and you start again.";

/** While new recovery shares are on screen: allow a longer absence, and ask before leaving. */
export function useUnsavedShares(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    setSharesOnScreen(true);
    const onUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    // Links inside the app do not unload the page, so they need their own question.
    const onClick = (event: MouseEvent) => {
      const link = event.target instanceof Element && event.target.closest("a[href]");
      if (link && !window.confirm(WARNING)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", onUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      setSharesOnScreen(false);
      window.removeEventListener("beforeunload", onUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [active]);
}

export const SHARES_CLEARED = "Your recovery shares were cleared because this page was left for too long or the vault was locked. Start again, and throw away any shares you saved from this attempt.";
