"use client";

import { copyText } from "@/lib/clipboard";
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { IconCopy, IconCrown, IconRefresh } from "@/components/Icons";

type VipCode = {
  id: string;
  code: string;
  note: string;
  phone: string;
  expiresAt: string;
  active: boolean;
  devicesUsed: number;
  unlockCount: number;
  smsSent: boolean;
  createdAt: string;
};

const DAY_OPTIONS = [1, 3, 7, 14, 30];

/**
 * Admin-issued complimentary VIP codes. They work exactly like a paid VIP code
 * (same reveal box, 2 devices, 3 unlocks a day) but cost nothing and don't count
 * as revenue.
 */
export function AdminVipCodes({ token }: { token: string | null }) {
  const [codes, setCodes] = useState<VipCode[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const [days, setDays] = useState(7);
  const [note, setNote] = useState("");
  const [phone, setPhone] = useState("");
  const [sendSms, setSendSms] = useState(true);
  const [creating, setCreating] = useState(false);
  const [justCreated, setJustCreated] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  async function load() {
    if (!token) return;
    try {
      setLoading(true);
      setError("");
      const res = await apiFetch<{ codes: VipCode[] }>("/api/admin/vip-codes", { token });
      setCodes(res.codes);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load VIP codes");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    try {
      setCreating(true);
      setError("");
      setMessage("");
      const res = await apiFetch<{ code: VipCode; message: string }>("/api/admin/vip-codes", {
        method: "POST",
        token,
        body: JSON.stringify({
          days,
          note: note.trim(),
          phone: phone.trim(),
          sendSms: sendSms && Boolean(phone.trim()),
        }),
      });
      setMessage(res.message);
      setJustCreated(res.code.code);
      setCodes((prev) => [res.code, ...prev]);
      setNote("");
      setPhone("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create VIP code");
    } finally {
      setCreating(false);
    }
  }

  async function handleRevoke(item: VipCode) {
    if (!token) return;
    if (!window.confirm(`Revoke ${item.code}? Anyone using it will lose VIP access immediately.`)) return;
    try {
      setRevokingId(item.id);
      setError("");
      const res = await apiFetch<{ code: VipCode; message: string }>(
        `/api/admin/vip-codes/${item.id}/revoke`,
        { method: "POST", token }
      );
      setMessage(res.message);
      setCodes((prev) => prev.map((c) => (c.id === item.id ? res.code : c)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke code");
    } finally {
      setRevokingId(null);
    }
  }

  function copy(code: string) {
    void copyText(code);
    setCopied(code);
    setTimeout(() => setCopied(null), 2000);
  }

  const activeCount = codes.filter((c) => c.active).length;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-5 sm:flex-row sm:items-center sm:justify-between shadow-xs">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-indigo-600 text-white shadow-xs">
              <IconCrown className="w-5 h-5" />
            </div>
            <h2 className="text-lg font-bold text-slate-900 tracking-tight sm:text-xl">Complimentary VIP Codes</h2>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Give someone free VIP access. The code works on the homepage like a paid VIP code: all boards, up to 2
            devices, 3 unlocks a day. Free codes don&apos;t count as revenue.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 self-start rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 shadow-xs disabled:opacity-50 sm:self-auto"
        >
          <IconRefresh className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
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

      {/* Create form */}
      <form
        onSubmit={handleCreate}
        className="rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-5 shadow-xs space-y-4"
      >
        <h3 className="text-sm font-bold text-slate-900">Generate a new code</h3>

        <div>
          <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
            VIP length
          </span>
          <div className="inline-flex flex-wrap gap-1 rounded-xl border border-slate-200/60 bg-slate-100 p-1">
            {DAY_OPTIONS.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDays(d)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  days === d ? "bg-white text-slate-900 shadow-xs" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {d} day{d === 1 ? "" : "s"}
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Who is it for? (optional)
            <input
              type="text"
              value={note}
              maxLength={120}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Kofi – promo winner"
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium normal-case tracking-normal text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
            />
          </label>
          <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Phone (optional)
            <input
              type="tel"
              value={phone}
              maxLength={20}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="e.g. 0244123456"
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium normal-case tracking-normal text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
            />
          </label>
        </div>

        <label className={`flex items-center gap-2 text-xs ${phone.trim() ? "text-slate-700" : "text-slate-400"}`}>
          <input
            type="checkbox"
            checked={sendSms}
            disabled={!phone.trim()}
            onChange={(e) => setSendSms(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300"
          />
          Send the code to this phone by SMS (Ghana numbers only)
        </label>

        <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
          <button
            type="submit"
            disabled={creating}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-50"
          >
            <IconCrown className="w-3.5 h-3.5" />
            {creating ? "Generating…" : `Generate ${days}-day VIP code`}
          </button>
          <span className="text-[11px] text-slate-400">The clock starts when the code is generated.</span>
        </div>

        {message && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800">
            <p>{message}</p>
            {justCreated && (
              <div className="mt-2 flex items-center gap-2">
                <span className="rounded-lg bg-white px-3 py-1.5 font-mono text-base font-black tracking-widest text-slate-900 border border-emerald-200">
                  {justCreated}
                </span>
                <button
                  type="button"
                  onClick={() => copy(justCreated)}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
                >
                  <IconCopy className="w-3.5 h-3.5" />
                  {copied === justCreated ? "Copied" : "Copy"}
                </button>
              </div>
            )}
          </div>
        )}
      </form>

      {/* List */}
      <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs">
        <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/70 px-4 py-3 sm:px-5">
          <h3 className="text-sm font-bold text-slate-900">Issued codes</h3>
          <span className="rounded-full bg-slate-200/70 px-2 py-0.5 text-[10px] font-bold text-slate-700">
            {activeCount} active · {codes.length} total
          </span>
        </div>

        {loading && codes.length === 0 ? (
          <p className="px-5 py-8 text-center text-xs text-slate-500">Loading…</p>
        ) : codes.length === 0 ? (
          <p className="px-5 py-8 text-center text-xs text-slate-500">No complimentary codes yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {codes.map((c) => (
              <li key={c.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-black tracking-wide text-slate-900">{c.code}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        c.active
                          ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                          : "bg-slate-100 text-slate-500 border border-slate-200"
                      }`}
                    >
                      {c.active ? "Active" : "Expired / revoked"}
                    </span>
                    {c.smsSent && (
                      <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-700 border border-indigo-200">
                        SMS sent
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-slate-500">
                    {[c.note, c.phone].filter(Boolean).join(" · ") || "No note"}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    {c.active ? "Expires" : "Ended"} {formatDateTime(c.expiresAt)} · {c.devicesUsed}/2 devices ·{" "}
                    {c.unlockCount} unlock{c.unlockCount === 1 ? "" : "s"}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => copy(c.code)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    <IconCopy className="w-3.5 h-3.5" />
                    {copied === c.code ? "Copied" : "Copy"}
                  </button>
                  {c.active && (
                    <button
                      type="button"
                      onClick={() => void handleRevoke(c)}
                      disabled={revokingId === c.id}
                      className="rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                    >
                      {revokingId === c.id ? "Revoking…" : "Revoke"}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
