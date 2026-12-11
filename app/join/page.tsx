"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/client/api";

/** Self sign-up with a join code from a coach. The account is always a student account. */
export default function JoinPage() {
  const [form, setForm] = useState({ code: "", name: "", email: "", password: "" });
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("code");
    if (code) setForm((current) => ({ ...current, code }));
  }, []);
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: event.target.value });
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setPending(true); setMessage("");
    try { await api("/api/auth/join", { body: form }); window.location.assign("/dashboard"); }
    catch (caught) { setMessage((caught as ApiError).message); setPending(false); }
  };
  return (
    <section className="page-shell max-w-xl">
      <div className="panel p-6 sm:p-8">
        <p className="eyebrow">Ghanata SHS Quiz Team</p>
        <h1 className="mt-3 font-display text-3xl font-semibold">Join with a code</h1>
        <p className="mt-3 text-sm leading-6 text-ink/60">Your coach gives your group a join code, like <strong>NSMQ-7K4P2Q</strong>. Enter it below with your own email and a password you&apos;ll remember.</p>
        <form onSubmit={submit} className="mt-6 grid gap-4">
          <label className="text-sm font-bold">Join code<input required className="field uppercase tracking-wider" maxLength={40} value={form.code} onChange={set("code")} autoComplete="off" /></label>
          <label className="text-sm font-bold">Your name<input required className="field" maxLength={100} value={form.name} onChange={set("name")} autoComplete="name" /></label>
          <label className="text-sm font-bold">Email<input required type="email" className="field" maxLength={254} value={form.email} onChange={set("email")} autoComplete="email" /></label>
          <label className="text-sm font-bold">Choose a password<input required type="password" className="field" minLength={10} maxLength={128} value={form.password} onChange={set("password")} autoComplete="new-password" /></label>
          <p className="text-xs text-ink/60">At least 10 characters. A short phrase works well, e.g. &ldquo;kente blue 2026&rdquo;.</p>
          {message && <p role="alert" className="text-sm text-red-700">{message}</p>}
          <button className="button-primary" disabled={pending}>{pending ? "Creating your account…" : "Create account"}</button>
        </form>
        <Link href="/login" className="mt-5 inline-block text-sm font-bold text-chemistry">Already have an account? Sign in</Link>
      </div>
    </section>
  );
}
