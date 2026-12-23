"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Printer } from "lucide-react";
import { parseShare } from "../lib/shamir";

/** Prints one recovery share on its own page. The name is only used on paper; it is never sent or saved. */
export function PrintShare({ share }: { share: string }) {
  const [name, setName] = useState("");
  const [printing, setPrinting] = useState(false);
  const { index, threshold, total, generation } = parseShare(share);
  const others = threshold - 1;

  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(false);
    window.addEventListener("afterprint", done, { once: true });
    window.print();
    return () => window.removeEventListener("afterprint", done);
  }, [printing]);

  return (
    <div className="mt-4 border-t border-border pt-4">
      <label className="label" htmlFor={`share-name-${index}`}>Who is share {index} for?</label>
      <div className="flex flex-wrap gap-2">
        <input id={`share-name-${index}`} className="input !w-auto min-w-0 flex-1" placeholder="Their name" maxLength={80} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
        <button type="button" className="btn-secondary text-sm" onClick={() => setPrinting(true)}>
          <Printer className="h-4 w-4" />
          Print sheet
        </button>
      </div>
      <p className="mt-1.5 text-xs leading-relaxed text-muted">The name appears only on the printed page. Use a printer you trust, and do not save the page to a shared folder.</p>
      {printing && createPortal(
        <article className="print-sheet">
          <h1>LegacyLock recovery share</h1>
          <p className="print-name">For: {name.trim() || "______________________________"}</p>
          <p>Share {index} of {total}. {threshold === 1 ? "This share works on its own." : `Any ${threshold} shares together open the vault.`}</p>
          <code>{share.match(/.{1,4}/g)?.map((group, i) => <span key={i}>{group} </span>)}</code>
          <h2>Until it is needed</h2>
          <ol>
            <li>Keep this page somewhere safe and private, where you can find it years from now.</li>
            <li>Do not photograph it, email it or give it to anyone else.</li>
            <li>{others === 0
              ? "After release, this page alone can open the messages. Protect it like a house key."
              : `On its own it opens nothing. You will need ${others} more ${others === 1 ? "share" : "shares"} from the other trusted people.`}</li>
          </ol>
          <h2>When the vault is released</h2>
          <ol>
            <li>LegacyLock will email you. Go to <strong>{window.location.host}/access/login</strong> yourself instead of following links from people you do not know.</li>
            <li>Ask for a sign-in link with the email address where you were invited.</li>
            {others > 0 && <li>Meet or call the other trusted people and bring your shares together.</li>}
            <li>Type each share exactly as printed, including capital letters, dashes and the LLS1- at the start. Spaces do not matter.</li>
          </ol>
          <p className="print-set">Set {generation.slice(0, 8)}, printed {new Date().toLocaleDateString(undefined, { dateStyle: "long" })}. Only shares from the same set work together.</p>
        </article>,
        document.body,
      )}
    </div>
  );
}
