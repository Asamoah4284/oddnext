"use client";

import Link from "next/link";
import { useState } from "react";
import { HamburgerIcon } from "@/components/Hamburger";
import { BRAND_NAME } from "@/lib/api";
import { TELEGRAM_URL } from "@/lib/telegram";

function TelegramGlyph({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={`${className} fill-current`} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm4.64 6.8c-.15 1.58-.8 5.42-1.13 7.19-.14.75-.42 1-.68 1.03-.58.05-1.02-.38-1.58-.75-.88-.58-1.38-.94-2.23-1.5-.99-.65-.35-1.01.22-1.59.15-.15 2.71-2.48 2.76-2.69a.2.2 0 00-.05-.18c-.06-.05-.14-.03-.21-.02-.09.02-1.49.95-4.22 2.79-.4.27-.76.41-1.08.4-.36-.01-1.04-.2-1.55-.37-.63-.2-1.12-.31-1.08-.66.02-.18.27-.36.74-.55 2.92-1.27 4.86-2.11 5.83-2.51 2.78-1.16 3.35-1.36 3.73-1.36.08 0 .27.02.39.12.1.08.13.19.14.27-.01.06.01.24 0 .38z" />
    </svg>
  );
}

export function Header({
  overlay = false,
  telegramUrl = TELEGRAM_URL,
}: {
  telegramCount?: number;
  telegramUrl?: string;
  overlay?: boolean;
}) {
  const [open, setOpen] = useState(false);

  const handleOpenReveal = (e: React.MouseEvent) => {
    e.preventDefault();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("oddnext:open-reveal-modal"));
      if (window.location.pathname !== "/") {
        window.location.href = "/?reveal=1";
      } else {
        const el = document.getElementById("reveal-input") || document.getElementById("reveal-code");
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          if (el instanceof HTMLInputElement) el.focus();
        }
      }
    }
  };

  return (
    <header
      className={
        overlay
          ? "absolute inset-x-0 top-0 z-40 bg-gradient-to-b from-black/50 to-transparent"
          : "sticky top-0 z-40 border-b border-white/5 bg-paper/75 backdrop-blur-xl"
      }
    >
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
        <Link href="/" className="flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-fire text-sm font-extrabold text-pitch-dark">
            ON
          </span>
          <span className="text-lg font-extrabold tracking-tight">{BRAND_NAME}</span>
        </Link>

        <nav className="hidden items-center gap-5 text-sm text-mute md:flex">
          <a href="#tips" className="flex items-center gap-2 transition hover:text-ink">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-fire opacity-75" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-fire" />
            </span>
            Live boards
          </a>
          <a href="#vip" className="transition hover:text-ink">
            VIP
          </a>
          <a
            href={telegramUrl}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1.5 font-semibold text-[#2aa3d4] transition hover:text-[#5cc0ea]"
          >
            <TelegramGlyph />
            Telegram
          </a>
          <button
            type="button"
            onClick={handleOpenReveal}
            className="rounded-full border border-line bg-surface/80 px-3.5 py-1.5 text-xs font-semibold text-cream transition hover:border-fire/50 hover:bg-surface active:scale-95 cursor-pointer"
          >
            🔑 Reveal code
          </button>
          <Link href="/profile" className="btn-primary">
            Get VIP
          </Link>
        </nav>

        <div className="flex items-center gap-2 md:hidden">
          <a
            href={telegramUrl}
            target="_blank"
            rel="noreferrer"
            aria-label="Join our Telegram channel"
            className="grid h-8 w-8 place-items-center rounded-full bg-[#229ED9] text-white active:scale-95"
          >
            <TelegramGlyph />
          </a>
          <button
            type="button"
            onClick={handleOpenReveal}
            className="rounded-full border border-line bg-surface px-2.5 py-1.5 text-[11px] font-semibold text-cream active:scale-95 cursor-pointer"
          >
            🔑 Code
          </button>
          <Link href="/profile" className="btn-primary px-3 py-1.5 text-xs">
            VIP
          </Link>
          <button
            type="button"
            className="grid h-9 w-9 place-items-center rounded-full border border-white/20 text-ink"
            aria-label={open ? "Close menu" : "Open menu"}
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            <HamburgerIcon open={open} />
          </button>
        </div>
      </div>

      {open && (
        <div className="space-y-3 border-t border-white/10 bg-paper/95 px-5 py-5 text-sm backdrop-blur-xl md:hidden">
          <a href="#tips" onClick={() => setOpen(false)} className="flex items-center gap-2 font-medium">
            <span className="h-2 w-2 rounded-full bg-fire animate-pulse" />
            Live boards
          </a>
          <a href="#vip" onClick={() => setOpen(false)} className="block font-medium">
            VIP Subscription
          </a>
          <a
            href={telegramUrl}
            target="_blank"
            rel="noreferrer"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2 font-semibold text-[#2aa3d4]"
          >
            <TelegramGlyph />
            Join our Telegram channel
          </a>
          <button
            type="button"
            onClick={(e) => {
              setOpen(false);
              handleOpenReveal(e);
            }}
            className="block w-full text-left font-semibold text-fire cursor-pointer"
          >
            🔑 Enter Reveal Code
          </button>
          <Link href="/profile" className="btn-primary mt-2 inline-flex w-full">
            Get VIP Access
          </Link>
        </div>
      )}

    </header>
  );
}
