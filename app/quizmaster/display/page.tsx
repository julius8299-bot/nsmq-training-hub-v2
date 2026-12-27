"use client";

import { useEffect, useState } from "react";
import { MathText } from "@/components/math-text";
import { CHANNEL, STATE_KEY, type DisplayState } from "@/lib/client/contest-channel";

/** Projector view for a coach-led contest. Receives state from the Quizmaster window; shows no answer until revealed. */
export default function ProjectorDisplay() {
  const [state, setState] = useState<DisplayState | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    try { const saved = localStorage.getItem(STATE_KEY); if (saved) setState(JSON.parse(saved)); } catch { /* wait for the host */ }
    const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL);
    if (channel) channel.onmessage = (event: MessageEvent<DisplayState>) => setState(event.data);
    const onStorage = (event: StorageEvent) => { if (event.key === STATE_KEY && event.newValue) setState(JSON.parse(event.newValue)); };
    window.addEventListener("storage", onStorage);
    const tick = window.setInterval(() => setNow(Date.now()), 200);
    return () => { channel?.close(); window.removeEventListener("storage", onStorage); window.clearInterval(tick); };
  }, []);

  if (!state) return <main className="fixed inset-0 z-[60] grid place-items-center bg-ink text-2xl text-white/70">Waiting for the quizmaster…</main>;
  const left = state.timer.endsAt ? Math.max(0, Math.ceil((state.timer.endsAt - now) / 1000)) : state.timer.pausedLeft ?? state.timer.seconds;
  const colors = ["bg-chemistry", "bg-physics", "bg-biology"];
  return (
    <main className="fixed inset-0 z-[60] flex flex-col gap-6 overflow-auto bg-ink p-8 text-white">
      <header className="flex items-center justify-between">
        <p className="font-display text-2xl font-semibold text-gold">{state.title}</p>
        <p className="text-xl text-white/70">{state.round}{state.total ? ` · Question ${state.index + 1} of ${state.total}` : ""}</p>
      </header>
      <section className="grid grid-cols-3 gap-5">
        {state.teams.map((team, position) => (
          <div key={position} className={`rounded-3xl p-6 ${colors[position]} ${state.activeTeam === position ? "ring-8 ring-gold" : ""}`}>
            <p className="text-xl font-bold uppercase tracking-wider text-white/80">{team.name}</p>
            <p className="font-display text-7xl font-semibold">{team.score}</p>
          </div>
        ))}
      </section>
      <section className="flex flex-1 flex-col justify-center rounded-3xl bg-white/[0.06] p-10">
        {state.preamble && <div className="border-l-4 border-gold pl-5"><p className="text-sm font-bold uppercase tracking-[0.25em] text-gold">Preamble</p><p className="mt-2 text-2xl text-white/80"><MathText>{state.preamble}</MathText></p></div>}
        {state.question && <p className="mt-4 font-display text-5xl font-semibold leading-tight"><MathText>{state.question}</MathText></p>}
        {state.clues.length > 0 && (
          <ol className="mt-6 grid gap-3 text-3xl">{state.clues.map((clue) => <li key={clue}><MathText>{clue}</MathText></li>)}</ol>
        )}
        {state.answer && <p className="mt-8 rounded-2xl bg-gold px-6 py-4 font-display text-4xl font-semibold text-ink">Answer: <MathText>{state.answer}</MathText></p>}
      </section>
      <footer className="flex justify-center">
        <span className={`rounded-full px-10 py-4 font-display text-6xl font-semibold ${left <= 5 && state.timer.endsAt ? "bg-red-600" : "bg-white/10"}`}>{left}s</span>
      </footer>
    </main>
  );
}
