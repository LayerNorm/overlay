"use client";

import { useEffect, useState, type ReactNode } from "react";
import { FilePlus2, Globe, MousePointer2 } from "lucide-react";
import { OverlayMark } from "@/components/brand/OverlayMark";
import { Button } from "@overlay/ui/primitives";

function Use({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="mt-0.5 shrink-0 text-(--muted)" aria-hidden>{icon}</span>
      <div className="min-w-0">
        <p className="text-sm font-medium text-(--foreground)">{title}</p>
        <p className="mt-0.5 text-[13px] leading-relaxed text-(--muted)">{children}</p>
      </div>
    </li>
  );
}

/**
 * Proposed: what the extension reads, agreed to before it reads anything. `chrome-consent.html` plays the extension:
 * it says whether the person has answered, and hears the answer.
 */
export function ConsentScreen() {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source === window.parent && event.data?.mockup === "consent") setOpen(event.data.open);
    };
    window.addEventListener("message", onMessage);
    window.parent.postMessage({ mockup: "consent-ready" }, "*");
    return () => window.removeEventListener("message", onMessage);
  }, []);
  if (!open) return null;
  const answer = (agreed: boolean) => window.parent.postMessage({ mockup: "consent-answer", agreed }, "*");
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="consent-title" className="fixed inset-0 z-10000 overflow-y-auto bg-background text-foreground">
      {/* The buttons come after the text, not pinned over it, so nobody can agree without passing what they agree to. */}
      <div className="mx-auto flex min-h-full w-full max-w-[400px] flex-col justify-center px-6 py-6">
        <OverlayMark size={28} label="" />
        <h1 id="consent-title" className="mt-4 text-lg font-medium">What Overlay can see in Chrome</h1>
        <p className="mt-1.5 text-[13px] leading-relaxed text-(--muted)">
          If you agree, Overlay and the AI and tool providers used for your requests can get the information below. It
          can include private details.
        </p>
        <ul className="mt-5 flex flex-col gap-4">
          <Use icon={<Globe size={16} strokeWidth={1.75} />} title="The tab you’re on">
            Its title and address, when you send a message in your own chats or one-to-one agent threads. You’ll see
            them first and can remove them.
          </Use>
          <Use icon={<FilePlus2 size={16} strokeWidth={1.75} />} title="Pages you add">
            Their title, address, text and any selection, uploaded as soon as you choose Add this page.
          </Use>
          <Use icon={<MousePointer2 size={16} strokeWidth={1.75} />} title="Sites agents use">
            Pages agents open and use, only on sites you allow. This stays off until you turn it on.
          </Use>
        </ul>
        <div className="mt-6 flex flex-col gap-2">
          <Button type="button" variant="primary" className="w-full" onClick={() => answer(true)}>Agree and share my tab</Button>
          <Button type="button" variant="secondary" className="w-full" onClick={() => answer(false)}>Not now</Button>
        </div>
        <p className="mt-3 text-center text-xs leading-relaxed text-(--muted)">
          Not now keeps all three off. Change this anytime in Settings → Browser.{" "}
          <Button asChild variant="link" className="h-auto p-0 text-xs"><a href="https://overlay.works/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a></Button>
        </p>
      </div>
    </div>
  );
}
