"use client";

import { useEffect, useRef, useState } from "react";
import { Bot, Send } from "lucide-react";
import { api, ApiError } from "@/lib/client/api";
import { MathText } from "@/components/math-text";

type Message = { role: "user" | "assistant"; content: string };
type Status = { enabled: boolean; remaining: number; limit: number };

let statusCache: Promise<Status> | null = null;
const loadStatus = () => (statusCache ??= api<Status>("/api/tutor").catch(() => ({ enabled: false, remaining: 0, limit: 0 })));

/**
 * AI tutor chat. With a questionId it talks about that question (only after the student has answered);
 * with subject + topic it answers questions about a Learn topic. Hidden when the tutor isn't switched on.
 */
export function TutorChat({ questionId, subject, topic, starter, title = "Ask the tutor" }: {
  questionId?: string; subject?: string; topic?: string; starter?: string; title?: string;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { void loadStatus().then(setStatus); }, []);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [messages, busy]);
  if (!status?.enabled) return null;

  const send = async (text: string) => {
    const content = text.trim();
    if (!content || busy) return;
    const next = [...messages, { role: "user" as const, content }];
    setMessages(next); setDraft(""); setBusy(true); setError("");
    try {
      const result = await api<{ reply: string; remaining: number }>("/api/tutor", { body: { questionId, subject, topic, messages: next } });
      setMessages([...next, { role: "assistant", content: result.reply }]);
      setStatus((current) => current && { ...current, remaining: result.remaining });
    } catch (caught) {
      setError((caught as ApiError).message);
      setMessages(messages);
      setDraft(content);
    } finally { setBusy(false); }
  };

  if (!open) {
    return (
      <button type="button" className="inline-flex items-center gap-2 rounded-full bg-chemistry px-4 py-2 text-sm font-bold text-white shadow-soft hover:opacity-90"
        onClick={() => { setOpen(true); if (starter) void send(starter); }}>
        <Bot size={16} />{starter ? "Explain my mistake" : title}
      </button>
    );
  }
  return (
    <section className="rounded-2xl border border-chemistry/30 bg-white p-4" aria-label="AI tutor">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 font-bold"><Bot size={18} className="text-chemistry" />AI tutor</p>
        <p className="text-xs text-ink/50">{status.remaining} message{status.remaining === 1 ? "" : "s"} left today</p>
      </div>
      <div className="mt-3 grid max-h-96 gap-2 overflow-y-auto">
        {!messages.length && <p className="text-sm text-ink/50">Ask anything about this {questionId ? "question" : "topic"}: why a step works, another method, a similar example.</p>}
        {messages.map((message, index) => (
          <div key={index} className={`max-w-[90%] rounded-2xl px-3 py-2 text-sm leading-6 ${message.role === "user" ? "ml-auto bg-ink text-white" : "bg-ink/[0.05]"}`}>
            <MathText>{message.content}</MathText>
          </div>
        ))}
        {busy && <div className="w-fit rounded-2xl bg-ink/[0.05] px-3 py-2 text-sm text-ink/50">Thinking…</div>}
        <div ref={end} />
      </div>
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
      <form className="mt-3 flex gap-2" onSubmit={(event) => { event.preventDefault(); void send(draft); }}>
        <input className="input flex-1" maxLength={2000} placeholder="Type your question…" value={draft} onChange={(event) => setDraft(event.target.value)} disabled={busy || status.remaining <= 0} />
        <button type="submit" className="button-primary" disabled={busy || !draft.trim() || status.remaining <= 0} aria-label="Send"><Send size={16} /></button>
      </form>
      <p className="mt-2 text-[11px] text-ink/40">AI tutors can make mistakes. The checked answer above is the official one.</p>
    </section>
  );
}
