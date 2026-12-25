"use client";

import { useState } from "react";
import { Download, Printer } from "lucide-react";
import { PrintPage } from "./print-page";
import { CopyButton } from "./ui";

/** An opened message, set like a letter, with ways to keep it. */
export function MessageText({ title, text }: { title: string; text: string }) {
  const [printing, setPrinting] = useState(false);

  function onSave() {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${title}.txt`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  return (
    <>
      <div className="whitespace-pre-wrap break-words rounded-xl bg-raised p-4 text-base leading-7">{text}</div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn-ghost text-sm" onClick={() => setPrinting(true)}>
          <Printer className="h-4 w-4" />
          Print
        </button>
        <button type="button" className="btn-ghost text-sm" onClick={onSave}>
          <Download className="h-4 w-4" />
          Save as a file
        </button>
        <CopyButton text={text} label="Copy" />
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted">Printed and saved copies are not encrypted. Keep them somewhere private.</p>
      {printing && (
        <PrintPage setPrinting={setPrinting}>
          <h1>{title}</h1>
          <p className="print-text">{text}</p>
        </PrintPage>
      )}
    </>
  );
}
