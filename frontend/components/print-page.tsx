"use client";

import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Prints only its children, in black on white, as soon as it is mounted. */
export function PrintPage({ setPrinting, children }: { setPrinting: (value: boolean) => void; children: ReactNode }) {
  useEffect(() => {
    const done = () => setPrinting(false);
    window.addEventListener("afterprint", done, { once: true });
    window.print();
    return () => window.removeEventListener("afterprint", done);
  }, [setPrinting]);
  return createPortal(<article className="print-sheet">{children}</article>, document.body);
}
