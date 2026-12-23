"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { CheckCircle2, X, XCircle } from "lucide-react";

interface Toast {
  id: number;
  kind: "success" | "error";
  message: string;
}

const ToastContext = createContext<{ notify: (kind: Toast["kind"], message: string) => void }>({
  notify: () => {},
});

export function useToast() {
  return useContext(ToastContext);
}

let nextId = 1;

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const pathname = usePathname();
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);

  // An error stays until it is closed, but not after the owner moves to another page.
  useEffect(() => () => setToasts((t) => t.filter((x) => x.kind !== "error")), [pathname]);

  const notify = useCallback((kind: Toast["kind"], message: string) => {
    const id = nextId++;
    setToasts((t) => [...t.filter((x) => x.kind !== "error"), { id, kind, message }]);
    if (kind === "success") setTimeout(() => dismiss(id), 4000);
  }, [dismiss]);

  return (
    <ToastContext.Provider value={{ notify }}>
      {children}
      <div className="fixed right-4 top-4 z-[60] flex w-80 flex-col gap-2" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="card flex items-start gap-2 !p-3 text-sm"
            role={t.kind === "success" ? "status" : "alert"}
          >
            {t.kind === "success" ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
            ) : (
              <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
            )}
            <span className="min-w-0 flex-1 break-words">{t.message}</span>
            {t.kind === "error" && (
              <button type="button" className="-m-2 flex h-10 w-10 shrink-0 items-center justify-center text-muted hover:text-text" aria-label="Dismiss" onClick={() => dismiss(t.id)}>
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
