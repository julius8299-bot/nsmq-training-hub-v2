"use client";

import { useCallback, useEffect, useState } from "react";
import { Copy, Users } from "lucide-react";
import { api, ApiError } from "@/lib/client/api";

type JoinCode = { id: string; code: string; label: string; uses: number; maxUses: number; expiresAt: string; createdBy: { name: string } };
type InviteResult = { email: string; url?: string; error?: string };

/** Join codes (students sign themselves up) and bulk invitation links, for coaches and admins. */
export function JoinCodesAndBulkInvites() {
  const [codes, setCodes] = useState<JoinCode[]>([]);
  const [label, setLabel] = useState("");
  const [maxUses, setMaxUses] = useState(30);
  const [days, setDays] = useState(14);
  const [emails, setEmails] = useState("");
  const [results, setResults] = useState<InviteResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const load = useCallback(() => { api<{ codes: JoinCode[] }>("/api/admin/join-codes").then((data) => setCodes(data.codes)).catch(() => setCodes([])); }, []);
  useEffect(load, [load]);
  const origin = typeof window === "undefined" ? "" : window.location.origin;

  const create = async (event: React.FormEvent) => {
    event.preventDefault(); setMessage("");
    try { await api("/api/admin/join-codes", { body: { label, maxUses, days } }); setLabel(""); load(); }
    catch (caught) { setMessage((caught as ApiError).message); }
  };
  const bulk = async () => {
    const list = [...new Set(emails.split(/[\s,;]+/).map((email) => email.trim().toLowerCase()).filter((email) => email.includes("@")))].slice(0, 100);
    if (!list.length) return;
    setBusy(true); setResults([]);
    const done: InviteResult[] = [];
    for (const email of list) {
      try {
        const result = await api<{ acceptanceUrl: string }>("/api/admin/invitations", { body: { email, role: "STUDENT" } });
        done.push({ email, url: result.acceptanceUrl });
      } catch (caught) { done.push({ email, error: (caught as ApiError).message }); }
      setResults([...done]);
    }
    setBusy(false); setEmails("");
  };
  const whatsapp = (text: string) => "https://wa.me/?text=" + encodeURIComponent(text);

  return (
    <div className="panel grid gap-6 p-5">
      <div>
        <h2 className="flex items-center gap-2 font-display text-2xl font-semibold"><Users size={20} /> Join code for a group</h2>
        <p className="mt-1 text-sm text-ink/60">Share one code with a class or team. Each student opens the join page, enters the code, and creates their own student account. Cancel the code when everyone has joined.</p>
        <form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={(event) => void create(event)}>
          <label className="text-sm font-bold">Group name<input required className="field" placeholder="e.g. Form 2 Science pilot" maxLength={100} value={label} onChange={(event) => setLabel(event.target.value)} /></label>
          <label className="text-sm font-bold">Max students<input type="number" min={1} max={500} className="field w-28" value={maxUses} onChange={(event) => setMaxUses(Number(event.target.value))} /></label>
          <label className="text-sm font-bold">Valid for (days)<input type="number" min={1} max={90} className="field w-28" value={days} onChange={(event) => setDays(Number(event.target.value))} /></label>
          <button className="button-primary">Create join code</button>
        </form>
        {message && <p role="alert" className="mt-2 text-sm font-bold text-red-700">{message}</p>}
        <ul className="mt-4 grid gap-2">
          {codes.map((code) => {
            const link = `${origin}/join?code=${code.code}`;
            const text = `Join the Ghanata NSMQ Training Hub: open ${link} and use code ${code.code}`;
            return (
              <li key={code.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-ink/[0.03] px-4 py-3">
                <span>
                  <span className="font-mono text-lg font-bold tracking-wider">{code.code}</span>
                  <span className="ml-3 text-sm text-ink/60">{code.label} · {code.uses}/{code.maxUses} joined · until {new Date(code.expiresAt).toLocaleDateString("en-GB")}</span>
                </span>
                <span className="flex flex-wrap gap-2">
                  <button type="button" className="button-secondary" onClick={() => void navigator.clipboard?.writeText(text)}><Copy size={15} /> Copy message</button>
                  <a className="button-secondary" href={whatsapp(text)} target="_blank" rel="noreferrer">Send on WhatsApp</a>
                  <button type="button" className="text-sm font-bold text-red-700 underline" onClick={() => void api(`/api/admin/join-codes?id=${code.id}`, { method: "DELETE" }).then(load)}>Cancel code</button>
                </span>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="border-t border-ink/10 pt-5">
        <h3 className="font-display text-xl font-semibold">Invite many students at once</h3>
        <p className="mt-1 text-sm text-ink/60">Paste email addresses (one per line, or separated by commas). Each student gets their own one-time link, valid for 3 days.</p>
        <textarea className="field mt-3 min-h-28" placeholder={"ama@example.com\nkofi@example.com"} value={emails} onChange={(event) => setEmails(event.target.value)} />
        <button type="button" className="button-primary mt-3" disabled={busy || !emails.trim()} onClick={() => void bulk()}>{busy ? `Creating links… (${results.length})` : "Create links"}</button>
        {results.length > 0 && (
          <ul className="mt-4 grid gap-2 text-sm">
            {results.map((result) => (
              <li key={result.email} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-ink/[0.03] px-3 py-2">
                <span className="font-bold">{result.email}</span>
                {result.url ? (
                  <span className="flex gap-2">
                    <button type="button" className="button-secondary" onClick={() => void navigator.clipboard?.writeText(result.url!)}><Copy size={14} /> Copy link</button>
                    <a className="button-secondary" href={whatsapp(`Your Ghanata NSMQ Training Hub invitation (valid 3 days): ${result.url}`)} target="_blank" rel="noreferrer">WhatsApp</a>
                  </span>
                ) : <span className="text-red-700">{result.error}</span>}
              </li>
            ))}
          </ul>
        )}
        {results.some((result) => result.url) && <p className="mt-2 text-xs text-ink/55">Copy these now; links are not shown again.</p>}
      </div>
    </div>
  );
}
