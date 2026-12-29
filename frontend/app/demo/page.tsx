"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { HomeLoading } from "../../components/home-loading";
import { startDemo } from "../../lib/demo";

export default function DemoPage() {
  const router = useRouter();
  const started = useRef(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    // Leaving during the short start-up ends the demo, so do not pull the visitor back.
    startDemo().then(() => { if (window.location.pathname === "/demo") router.replace("/home"); }, () => setFailed(true));
  }, [router]);

  if (!failed) return <HomeLoading message="Preparing the demo vault…" />;
  return (
    <main className="mx-auto max-w-md px-4 py-10">
      <h1 className="page-title">The demo could not start</h1>
      <p className="supporting mt-3" role="alert">Your browser could not create the sample vault. Reload the page, or try another browser.</p>
      <Link className="btn-secondary mt-5" href="/">Back to sign in</Link>
    </main>
  );
}
