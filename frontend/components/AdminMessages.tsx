"use client";

import { useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { IconBell, IconRefresh, IconSend } from "@/components/Icons";

type Audience = "all" | "vip" | "recent";

type BroadcastItem = {
  id: string;
  message: string;
  audience: Audience;
  status: "sending" | "done";
  total: number;
  sent: number;
  failed: number;
  skippedNigeria: number;
  createdBy: string;
  createdAt: string;
  finishedAt: string | null;
};

const AUDIENCES: { id: Audience; label: string; hint: string }[] = [
  { id: "all", label: "All customers", hint: "Everyone who has ever paid" },
  { id: "vip", label: "Active VIP", hint: "VIP passes that haven't expired" },
  { id: "recent", label: "Last 30 days", hint: "Paid in the last 30 days" },
];

const SMS_LENGTH = 153; // characters per SMS part for multi-part messages
const MAX_LENGTH = 459;

/** Send an SMS to every paying Ghana customer (Nigerian numbers can't receive SMS). */
export function AdminMessages({ token }: { token: string | null }) {
  const [message, setMessage] = useState("");
  const [audience, setAudience] = useState<Audience>("all");
  const [audienceCount, setAudienceCount] = useState<{ ghana: number; nigeria: number } | null>(null);
  const [testPhone, setTestPhone] = useState("");
  const [broadcasts, setBroadcasts] = useState<BroadcastItem[]>([]);
  const [busy, setBusy] = useState<"" | "test" | "send">("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const pollRef = useRef<number | null>(null);

  const parts = message.length <= 160 ? 1 : Math.ceil(message.length / SMS_LENGTH);
  const sending = broadcasts.some((b) => b.status === "sending");

  async function loadBroadcasts() {
    if (!token) return;
    try {
      const res = await apiFetch<{ broadcasts: BroadcastItem[] }>("/api/admin/messages", { token });
      setBroadcasts(res.broadcasts);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load messages");
    }
  }

  useEffect(() => {
    void loadBroadcasts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    setAudienceCount(null);
    apiFetch<{ ghana: number; nigeria: number }>(`/api/admin/messages/audience?audience=${audience}`, { token })
      .then((res) => {
        if (!cancelled) setAudienceCount({ ghana: res.ghana, nigeria: res.nigeria });
      })
      .catch(() => {
        if (!cancelled) setAudienceCount(null);
      });
    return () => {
      cancelled = true;
    };
  }, [token, audience]);

  // Poll progress while a broadcast is sending
  useEffect(() => {
    if (!sending) {
      if (pollRef.current) window.clearInterval(pollRef.current);
      pollRef.current = null;
      return;
    }
    pollRef.current = window.setInterval(() => void loadBroadcasts(), 3000);
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sending]);

  async function sendTest() {
    if (!token || !message.trim() || !testPhone.trim()) return;
    try {
      setBusy("test");
      setError("");
      setNotice("");
      const res = await apiFetch<{ message: string }>("/api/admin/messages", {
        method: "POST",
        token,
        body: JSON.stringify({ message: message.trim(), audience, testPhone: testPhone.trim() }),
      });
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Test SMS failed");
    } finally {
      setBusy("");
    }
  }

  async function sendToAll() {
    if (!token || !message.trim()) return;
    const count = audienceCount?.ghana ?? 0;
    const label = AUDIENCES.find((a) => a.id === audience)?.label ?? "customers";
    if (
      !window.confirm(
        `Send this SMS to ${count} customer${count === 1 ? "" : "s"} (${label})?\n\n` +
          `It uses about ${count * parts} SMS credit${count * parts === 1 ? "" : "s"} and can't be undone.`
      )
    ) {
      return;
    }
    try {
      setBusy("send");
      setError("");
      setNotice("");
      const res = await apiFetch<{ broadcast: BroadcastItem; message: string }>("/api/admin/messages", {
        method: "POST",
        token,
        body: JSON.stringify({ message: message.trim(), audience }),
      });
      setNotice(res.message);
      setBroadcasts((prev) => [res.broadcast, ...prev]);
      setMessage("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send message");
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-5 sm:flex-row sm:items-center sm:justify-between shadow-xs">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-xs">
              <IconBell className="w-5 h-5" />
            </div>
            <h2 className="text-lg font-bold text-slate-900 tracking-tight sm:text-xl">Message Customers</h2>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Send an SMS to every customer who has paid. Only Ghana numbers can receive SMS; Nigerian numbers are skipped.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadBroadcasts()}
          className="inline-flex items-center gap-1.5 self-start rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 shadow-xs sm:self-auto"
        >
          <IconRefresh className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      {error && (
        <div className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs sm:text-sm text-rose-700">
          <span>{error}</span>
          <button type="button" onClick={() => setError("")} className="ml-2 text-xs font-bold hover:underline">
            Dismiss
          </button>
        </div>
      )}
      {notice && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs sm:text-sm text-emerald-800">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice("")} className="ml-2 text-xs font-bold hover:underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Composer */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-5 shadow-xs space-y-4">
        <div>
          <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">Send to</span>
          <div className="flex flex-wrap gap-2">
            {AUDIENCES.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => setAudience(a.id)}
                className={`rounded-xl border px-3 py-2 text-left text-xs transition ${
                  audience === a.id
                    ? "border-indigo-300 bg-indigo-50 text-indigo-900"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                <span className="block font-bold">{a.label}</span>
                <span className="block text-[10px] opacity-70">{a.hint}</span>
              </button>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-slate-500">
            {audienceCount
              ? `${audienceCount.ghana} Ghana number${audienceCount.ghana === 1 ? "" : "s"} will receive it` +
                (audienceCount.nigeria > 0 ? ` · ${audienceCount.nigeria} Nigerian number${audienceCount.nigeria === 1 ? "" : "s"} skipped` : "")
              : "Counting recipients…"}
          </p>
        </div>

        <label className="block">
          <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">Message</span>
          <textarea
            value={message}
            maxLength={MAX_LENGTH}
            onChange={(e) => setMessage(e.target.value)}
            rows={4}
            placeholder="e.g. Today's 100+ odds slip is live! Unlock it now at oddnext.vercel.app"
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
          />
          <span className="mt-1 flex justify-between text-[11px] text-slate-400">
            <span>
              {message.length}/{MAX_LENGTH} characters · {message.length === 0 ? 0 : parts} SMS per person
            </span>
            {audienceCount && message.length > 0 && (
              <span>≈ {audienceCount.ghana * parts} SMS credits total</span>
            )}
          </span>
        </label>

        <div className="flex flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex items-end gap-2">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Test number
              <input
                type="tel"
                value={testPhone}
                onChange={(e) => setTestPhone(e.target.value)}
                placeholder="Your phone"
                className="mt-1.5 w-40 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium normal-case tracking-normal text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
              />
            </label>
            <button
              type="button"
              onClick={() => void sendTest()}
              disabled={busy !== "" || !message.trim() || !testPhone.trim()}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {busy === "test" ? "Sending…" : "Send test"}
            </button>
          </div>

          <button
            type="button"
            onClick={() => void sendToAll()}
            disabled={busy !== "" || sending || !message.trim() || !audienceCount?.ghana}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-50"
          >
            <IconSend className="w-3.5 h-3.5" />
            {sending
              ? "Another message is sending…"
              : busy === "send"
                ? "Starting…"
                : `Send to ${audienceCount?.ghana ?? 0} customer${audienceCount?.ghana === 1 ? "" : "s"}`}
          </button>
        </div>
      </div>

      {/* History */}
      <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs">
        <div className="border-b border-slate-100 bg-slate-50/70 px-4 py-3 sm:px-5">
          <h3 className="text-sm font-bold text-slate-900">Sent messages</h3>
        </div>
        {broadcasts.length === 0 ? (
          <p className="px-5 py-8 text-center text-xs text-slate-500">No messages sent yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {broadcasts.map((b) => {
              const done = b.sent + b.failed;
              const pct = b.total > 0 ? Math.round((done / b.total) * 100) : 100;
              return (
                <li key={b.id} className="px-4 py-3 sm:px-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-400">
                      {formatDateTime(b.createdAt)} · {AUDIENCES.find((a) => a.id === b.audience)?.label ?? b.audience}
                      {b.createdBy ? ` · by ${b.createdBy}` : ""}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold border ${
                        b.status === "sending"
                          ? "bg-amber-50 text-amber-700 border-amber-200"
                          : "bg-emerald-50 text-emerald-700 border-emerald-200"
                      }`}
                    >
                      {b.status === "sending" ? `Sending ${pct}%` : "Finished"}
                    </span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{b.message}</p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {b.sent} sent · {b.failed} failed · {b.total} total
                    {b.skippedNigeria > 0 ? ` · ${b.skippedNigeria} Nigerian skipped` : ""}
                  </p>
                  {b.status === "sending" && (
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div className="h-full rounded-full bg-indigo-500 transition-all" style={{ width: `${pct}%` }} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
