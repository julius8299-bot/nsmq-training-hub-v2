"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Eye, MonitorUp, Pause, Play, RotateCcw, Save, Volume2 } from "lucide-react";
import { MathText, ShortcutView } from "@/components/math-text";
import { PageHeading } from "@/components/page-heading";
import { api, ApiError } from "@/lib/client/api";
import { CHANNEL, STATE_KEY, type DisplayState } from "@/lib/client/contest-channel";
import { useSpeech } from "@/lib/client/use-speech";
import { ROUND_LABELS, ROUND_TYPES, SUBJECT_LABELS, SUBJECTS } from "@/lib/constants";
import type { PublicQuestion, QuestionFeedback } from "@/lib/types";
import { CONTEST_STAGE_LABELS, contestRounds, orderRound, ROUND_SECONDS, roundCounts, type ContestStage } from "@/lib/contest-mix";

type HostQuestion = PublicQuestion & { feedback: QuestionFeedback };
// NSMQ-style scoring presets per round (the quizmaster can still adjust scores by hand).
const AWARDS: Record<string, number[]> = {
  ROUND_ONE: [3, 2, 1], SPEED_RACE: [3, -1], PROBLEM_OF_THE_DAY: [10, 5], TRUE_FALSE: [2, -1], RIDDLE: [5, 4, 3],
};

/**
 * Quizmaster screen for coach-led team contests. The host sees the answer, shortcut and controls;
 * "Open projector screen" opens a second window (drag it to the projector or TV) that shows only
 * the scores, timer, question and revealed clues, never the answer until the host reveals it.
 */
export default function QuizmasterPage() {
  const [teams, setTeams] = useState([{ name: "Team A", score: 0 }, { name: "Team B", score: 0 }, { name: "Team C", score: 0 }]);
  const [round, setRound] = useState<string>("ROUND_ONE");
  const [subject, setSubject] = useState("");
  const [count, setCount] = useState(10);
  const [stage, setStage] = useState<ContestStage>("PRELIM");
  const [standard, setStandard] = useState(true);
  const plan = contestRounds(stage).find((item) => item.roundType === round);
  const directed = Boolean(plan?.directed);
  const [questions, setQuestions] = useState<HostQuestion[]>([]);
  const [index, setIndex] = useState(0);
  const [cluesShown, setCluesShown] = useState(1);
  const [showQuestion, setShowQuestion] = useState(true);
  const [answerRevealed, setAnswerRevealed] = useState(false);
  const [activeTeam, setActiveTeam] = useState<number | null>(null);
  const [timer, setTimer] = useState<DisplayState["timer"]>({ endsAt: null, pausedLeft: null, seconds: 30 });
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const channel = useRef<BroadcastChannel | null>(null);
  const voice = useSpeech();
  const question = questions[index];

  useEffect(() => {
    channel.current = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL);
    const tick = window.setInterval(() => setNow(Date.now()), 250);
    return () => { channel.current?.close(); window.clearInterval(tick); };
  }, []);

  const load = useCallback(async () => {
    setError(""); setSaved("");
    try {
      const fetchSet = (params: Record<string, string>) =>
        api<{ questions: HostQuestion[] }>("/api/contests/host-set?" + new URLSearchParams({ roundType: round, ...params })).then((data) => data.questions);
      let loaded: HostQuestion[];
      if (standard && plan) {
        // NSMQ format for this stage: the right number per subject, sub-questions grouped under one preamble.
        const sets = await Promise.all(roundCounts(plan, 3).map(({ subject: name, count: needed }) =>
          fetchSet({ limit: String(Math.min(40, needed)), ...(name ? { subject: name } : {}), ...(plan.directed ? { grouped: "1" } : {}) })));
        loaded = orderRound(sets.flat(), plan);
      } else {
        loaded = await fetchSet({ limit: String(count), ...(subject ? { subject } : {}) });
      }
      if (!loaded.length) { setError(standard && !plan ? "This round isn't played at this stage." : "No questions match. Try another subject or round."); return; }
      setQuestions(loaded); setIndex(0); setCluesShown(1); setAnswerRevealed(false); setActiveTeam(standard && plan?.directed ? 0 : null);
      setTimer({ endsAt: null, pausedLeft: null, seconds: ROUND_SECONDS[round] });
    } catch (caught) { setError((caught as ApiError).message); }
  }, [round, subject, count, standard, plan]);

  const left = timer.endsAt ? Math.max(0, Math.ceil((timer.endsAt - now) / 1000)) : timer.pausedLeft ?? timer.seconds;
  const display: DisplayState = useMemo(() => ({
    title: "Ghanata NSMQ Contest", round: ROUND_LABELS[round] ?? round, index, total: questions.length, teams, activeTeam,
    preamble: question && showQuestion ? question.preamble ?? null : null,
    question: question && showQuestion ? (question.roundType === "RIDDLE" ? "Who am I?" : question.questionText) : null,
    clues: question?.roundType === "RIDDLE" ? question.feedback.riddleClues.slice(0, cluesShown).map((clue) => `${clue.clueNumber}. ${clue.clueText}`) : [],
    answer: question && answerRevealed ? question.feedback.answer : null,
    timer,
  }), [round, index, questions.length, teams, activeTeam, question, showQuestion, cluesShown, answerRevealed, timer]);

  useEffect(() => {
    channel.current?.postMessage(display);
    try { localStorage.setItem(STATE_KEY, JSON.stringify(display)); } catch { /* The projector falls back to live messages. */ }
  }, [display]);

  const startTimer = () => setTimer((current) => ({ ...current, endsAt: Date.now() + (current.pausedLeft ?? current.seconds) * 1000, pausedLeft: null }));
  const pauseTimer = () => setTimer((current) => ({ ...current, endsAt: null, pausedLeft: current.endsAt ? Math.max(0, Math.ceil((current.endsAt - Date.now()) / 1000)) : current.pausedLeft }));
  const resetTimer = () => setTimer((current) => ({ ...current, endsAt: null, pausedLeft: null }));
  // NSMQ timing: each question carries its own limit (10 s recall, 30 s calculation); the quizmaster can still change it.
  useEffect(() => {
    if (question) setTimer({ endsAt: null, pausedLeft: null, seconds: question.timeLimitSeconds || ROUND_SECONDS[round] || 30 });
  }, [question?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const award = (team: number, points: number) => setTeams((current) => current.map((item, position) => position === team ? { ...item, score: item.score + points } : item));
  const next = () => {
    if (index + 1 >= questions.length) return;
    // Directed rounds move to the next school automatically; open rounds wait for whoever answers first.
    setIndex(index + 1); setCluesShown(1); setAnswerRevealed(false); setActiveTeam(directed && standard ? (index + 1) % 3 : null); resetTimer();
  };
  const read = () => question && void voice.speak(question.roundType === "RIDDLE"
    ? question.feedback.riddleClues.slice(0, cluesShown).map((clue) => `Clue ${clue.clueNumber}. ${clue.clueText}`).join(". ")
    : [question.preamble, question.questionText].filter(Boolean).join(". "));
  const save = async () => {
    try {
      await api("/api/contests", { body: { title: `Contest ${new Date().toLocaleDateString("en-GB")}`, teams: teams.map((team) => ({ name: team.name, score: team.score })), roundReached: ROUND_TYPES.indexOf(round as never) + 1, difficulty: "QUIZMASTER" } });
      setSaved("Result saved to contest history.");
    } catch (caught) { setSaved((caught as ApiError).message); }
  };

  return (
    <div className="page-shell">
      <PageHeading eyebrow="Coach-led contest" title="Quizmaster screen"
        description="You see the answer, shortcut and controls. Open the projector screen in a second window and drag it to the TV or projector: teams see the scores, timer and question, but never the answer until you reveal it." />

      <section className="panel grid gap-4 p-5 lg:grid-cols-[1fr_auto]">
        <div className="grid gap-3 sm:grid-cols-3">
          {teams.map((team, position) => (
            <label key={position} className="text-sm font-bold">Team {position + 1}
              <input className="field" maxLength={60} value={team.name} onChange={(event) => setTeams(teams.map((item, at) => at === position ? { ...item, name: event.target.value } : item))} />
            </label>
          ))}
          <label className="text-sm font-bold">Round
            <select className="field" value={round} onChange={(event) => setRound(event.target.value)}>{ROUND_TYPES.map((value) => <option key={value} value={value}>{ROUND_LABELS[value]}</option>)}</select>
          </label>
          <label className="text-sm font-bold">Contest stage
            <select className="field" value={stage} onChange={(event) => setStage(event.target.value as ContestStage)}>
              {Object.entries(CONTEST_STAGE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 self-end pb-3 text-sm font-bold">
            <input type="checkbox" checked={standard} onChange={(event) => setStandard(event.target.checked)} /> NSMQ standard round
          </label>
          {!standard && (
            <>
              <label className="text-sm font-bold">Subject
                <select className="field" value={subject} onChange={(event) => setSubject(event.target.value)}><option value="">All subjects</option>{SUBJECTS.map((value) => <option key={value} value={value}>{SUBJECT_LABELS[value]}</option>)}</select>
              </label>
              <label className="text-sm font-bold">Questions
                <input type="number" min={1} max={40} className="field" value={count} onChange={(event) => setCount(Number(event.target.value))} />
              </label>
            </>
          )}
          <p className="text-xs leading-5 text-ink/55 sm:col-span-3">{standard
            ? (plan ? `${ROUND_LABELS[round]}: ${plan.roundType === "PROBLEM_OF_THE_DAY" ? "1 problem, 10 points, 4 minutes" : plan.directed ? `${plan.perSubject} per subject for each school (${plan.perSubject * 12} in all), rotating A → B → C, sub-questions grouped under one preamble` : `${plan.perSubject} per subject, open to all schools`}.` : "This round isn't played at this stage (regional qualifiers skip the Problem of the Day).")
            : "Free set: pick any subject and number of questions."}</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <button type="button" className="button-primary" onClick={() => void load()}>{questions.length ? "New set" : "Load questions"}</button>
          <button type="button" className="button-secondary" onClick={() => window.open("/quizmaster/display", "nsmq-display", "popup,width=1280,height=800")}><MonitorUp size={16} />Open projector screen</button>
        </div>
        {error && <p role="alert" className="text-sm font-bold text-red-700">{error}</p>}
      </section>

      <section className="mt-5 grid gap-3 sm:grid-cols-3">
        {teams.map((team, position) => (
          <div key={position} className={`rounded-2xl p-4 text-white ${position === 0 ? "bg-chemistry" : position === 1 ? "bg-physics" : "bg-biology"} ${activeTeam === position ? "ring-4 ring-gold" : ""}`}>
            <button type="button" className="text-left text-xs font-bold uppercase tracking-wider text-white/70" onClick={() => setActiveTeam(activeTeam === position ? null : position)}>{team.name}{activeTeam === position ? " · answering" : " · tap to mark answering"}</button>
            <p className="mt-1 font-display text-4xl font-semibold">{team.score}</p>
            <div className="mt-2 flex flex-wrap gap-1">
              {(AWARDS[round] ?? [1]).map((points) => (
                <button key={points} type="button" className="rounded-full bg-white/20 px-2.5 py-1 text-xs font-bold hover:bg-white/30" onClick={() => award(position, points)}>{points > 0 ? "+" : ""}{points}</button>
              ))}
              {[1, -1].filter((points) => !(AWARDS[round] ?? []).includes(points)).map((points) => (
                <button key={points} type="button" className="rounded-full bg-white/10 px-2.5 py-1 text-xs font-bold" onClick={() => award(position, points)}>{points > 0 ? "+1" : "−1"}</button>
              ))}
            </div>
          </div>
        ))}
      </section>

      {question ? (
        <section className="mt-5 grid gap-5 lg:grid-cols-[1.3fr_1fr]">
          <div className="panel p-6">
            <p className="eyebrow">{ROUND_LABELS[round]} · Question {index + 1} of {questions.length} · {question.subject.toLowerCase()} · {question.topic}</p>
            {question.preamble && (index === 0 || questions[index - 1]?.preamble !== question.preamble)
              ? <p className="mt-3 rounded-xl bg-gold/20 p-3 text-sm"><strong>PREAMBLE (new): read it to all schools first.</strong><br /><MathText>{question.preamble}</MathText></p>
              : question.preamble && <p className="mt-3 text-sm text-ink/60">Preamble (same as before): <MathText>{question.preamble}</MathText></p>}
            {directed && standard && activeTeam !== null && <p className="mt-2 text-sm font-bold text-chemistry">For {teams[activeTeam].name}</p>}
            {question.roundType === "RIDDLE" ? (
              <ol className="mt-3 grid gap-2">
                {question.feedback.riddleClues.map((clue) => (
                  <li key={clue.clueNumber} className={`rounded-xl p-3 text-sm ${clue.clueNumber <= cluesShown ? "bg-gold/20 font-semibold" : "bg-ink/[0.03] text-ink/50"}`}>
                    {clue.clueNumber}. {clue.clueText} <span className="text-xs text-ink/50">({clue.points} pts)</span>
                  </li>
                ))}
              </ol>
            ) : <h2 className="mt-3 font-display text-2xl font-semibold leading-snug"><MathText>{question.questionText}</MathText></h2>}

            <div className="mt-5 flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1 text-xs font-bold text-ink/55">Seconds
                <input type="number" min={5} max={600} className="field w-20 py-1.5" value={timer.seconds} disabled={Boolean(timer.endsAt)}
                  onChange={(event) => setTimer((current) => ({ ...current, seconds: Math.max(5, Math.min(600, Number(event.target.value) || 30)), pausedLeft: null }))} />
              </label>
              <span className={`rounded-full px-4 py-2 font-display text-2xl font-semibold ${left <= 5 && timer.endsAt ? "bg-red-100 text-red-800" : "bg-ink/5"}`}>{left}s</span>
              {timer.endsAt ? <button type="button" className="button-secondary" onClick={pauseTimer}><Pause size={16} />Pause</button>
                : <button type="button" className="button-primary" onClick={startTimer}><Play size={16} />Start clock</button>}
              <button type="button" className="button-secondary" onClick={resetTimer}><RotateCcw size={16} />Reset</button>
              {voice.supported && <button type="button" className="button-secondary" onClick={read}><Volume2 size={16} />Read aloud</button>}
              {question.roundType === "RIDDLE" && cluesShown < question.feedback.riddleClues.length && (
                <button type="button" className="button-secondary" onClick={() => setCluesShown(cluesShown + 1)}>Next clue</button>
              )}
              <label className="ml-auto flex items-center gap-2 text-sm font-bold"><input type="checkbox" checked={showQuestion} onChange={(event) => setShowQuestion(event.target.checked)} />Show question on projector</label>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" className="button-primary" onClick={() => setAnswerRevealed(true)} disabled={answerRevealed}><Eye size={16} />Reveal answer on projector</button>
              <button type="button" className="button-secondary" onClick={next} disabled={index + 1 >= questions.length}>Next question<ChevronRight size={16} /></button>
              <button type="button" className="button-secondary" onClick={() => void save()}><Save size={16} />Save result</button>
            </div>
            {saved && <p className="mt-2 text-sm font-bold text-emerald-700">{saved}</p>}
          </div>

          <aside className="rounded-[1.5rem] bg-ink p-6 text-white">
            <p className="text-xs font-bold uppercase tracking-wider text-gold">For your eyes only</p>
            <p className="mt-2 font-display text-3xl font-semibold"><MathText>{question.feedback.answer}</MathText></p>
            {question.feedback.acceptedAnswers.length > 0 && <p className="mt-1 text-sm text-white/70">Also accept: {question.feedback.acceptedAnswers.join(" · ")}</p>}
            <div className="mt-5 text-sm"><ShortcutView text={question.feedback.shortcutSolution} /></div>
            <p className="mt-5 text-xs font-bold uppercase tracking-wider text-white/50">Common trap</p>
            <p className="mt-1 text-sm text-white/80"><MathText>{question.feedback.commonTrap}</MathText></p>
          </aside>
        </section>
      ) : <p className="mt-6 text-sm text-ink/60">Choose a round and press <strong>Load questions</strong>.</p>}
    </div>
  );
}
