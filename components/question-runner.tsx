"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Ear, Eye, Lightbulb, Play, RotateCcw, Trophy, Volume2 } from "lucide-react";
import { AnswerInput } from "@/components/answer-input";
import { FeedbackPanel } from "@/components/feedback-panel";
import { QuestionCard } from "@/components/question-card";
import { Timer } from "@/components/timer";
import { api, ApiError, signInHref } from "@/lib/client/api";
import { useSpeech } from "@/lib/client/use-speech";
import type { AttemptResult, Draw, PublicQuestion, RiddleClue } from "@/lib/types";

type Props = {
  questions: PublicQuestion[];
  mode: string;
  /** Practice / element drills: the student's chosen clock (null = untimed). Other modes use the question's limit. */
  timeLimitSeconds?: number | null;
  timed?: boolean;
  onScore?: (points: number) => void;
  /** Called from the end-of-set screen to load a fresh random set. */
  onNewSet?: () => void;
  emptyMessage?: string;
  /** Changes when the page loads a new set, so a repeat of the same questions still starts fresh. */
  runId?: number;
  /** Show a "Start" screen first, so the first clock only runs once the student or team is ready (contest rounds). */
  startScreen?: { title: string; detail?: string };
  /** Told which question (0-based) is on screen, e.g. so a contest can rotate the answering school. */
  onQuestionChange?: (index: number) => void;
};

type Tally = { answered: number; correct: number; points: number };

const AUTO_START_KEY = "nsmq-auto-start-clock";

/** A new set of questions (different IDs) starts a fresh run with a clean score. */
export function QuestionRunner(props: Props) {
  return <Runner key={(props.runId ?? 0) + ":" + props.questions.map((question) => question.id).join(",")} {...props} />;
}

function Runner({ questions, mode, timeLimitSeconds, timed = true, onScore, onNewSet, emptyMessage, startScreen: customStart, onQuestionChange }: Props) {
  const startScreen = customStart;
  // Timed questions wait on a "Start timer" button (the student or quizmaster starts each clock), unless the
  // student switched on automatic start. The question text is shown first; the server's clock only begins when
  // the draw is issued, so reading time is never counted.
  const clocked = timed && timeLimitSeconds !== null;
  const [autoStart, setAutoStartState] = useState(false);
  useEffect(() => { try { setAutoStartState(localStorage.getItem(AUTO_START_KEY) === "1"); } catch { /* default off */ } }, []);
  const setAutoStart = (value: boolean) => { setAutoStartState(value); try { localStorage.setItem(AUTO_START_KEY, value ? "1" : "0"); } catch { /* not essential */ } };
  const [awaitingStart, setAwaitingStart] = useState(false);
  const [index, setIndex] = useState(0);
  const [draw, setDraw] = useState<Draw | null>(null);
  const [clues, setClues] = useState<RiddleClue[]>([]);
  const [answer, setAnswer] = useState("");
  const [result, setResult] = useState<AttemptResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [tally, setTally] = useState<Tally>({ answered: 0, correct: 0, points: 0 });
  const [finished, setFinished] = useState(false);
  const [begun, setBegun] = useState(!startScreen);
  const question = questions[index];
  const startedFor = useRef<string | null>(null);
  const submitting = useRef(false);
  const voice = useSpeech();
  const [reading, setReading] = useState(false);
  const spokenClues = useRef(0);

  const start = useCallback(async () => {
    if (!question) return;
    setError(null); setDraw(null); setClues([]); setResult(null); setAnswer("");
    try {
      const next = await api<Draw>("/api/training/draws", {
        body: { questionId: question.id, mode, ...(timeLimitSeconds !== undefined && { timeLimitSeconds }) },
      });
      setDraw(next); setClues(next.clues);
    } catch (caught) { setError(caught as ApiError); }
  }, [question, mode, timeLimitSeconds]);

  useEffect(() => {
    // One draw per question shown (React may run effects twice in development).
    const key = question ? question.id + ":" + index : null;
    if (!begun || !key || startedFor.current === key) return;
    startedFor.current = key;
    spokenClues.current = 0;
    setDraw(null); setClues([]); setResult(null); setAnswer(""); setError(null);
    const manual = clocked && question.roundType !== "RIDDLE" && !autoStart;
    const begin = () => { if (manual) setAwaitingStart(true); else void start(); };
    // With the quizmaster voice on, the question is read first; the clock never runs during reading.
    if (voice.readAloud && question.roundType !== "RIDDLE") {
      setReading(true);
      void voice.speak([question.preamble, question.questionText].filter(Boolean).join(". ")).then(() => { setReading(false); begin(); });
    } else {
      begin();
    }
  }, [question, index, start, voice, begun, clocked, autoStart]);

  useEffect(() => { onQuestionChange?.(index); }, [index, onQuestionChange]);

  const startClock = () => { setAwaitingStart(false); void start(); };

  useEffect(() => {
    if (!voice.readAloud || result || clues.length <= spokenClues.current) return;
    const fresh = clues.slice(spokenClues.current);
    spokenClues.current = clues.length;
    void voice.speak(fresh.map((clue) => `Clue ${clue.clueNumber}. ${clue.clueText}`).join(". "));
  }, [clues, voice, result]);

  const spokenResult = useRef<AttemptResult | null>(null);
  useEffect(() => {
    if (!voice.readAloud || !result || result.revealOnly || spokenResult.current === result) return;
    spokenResult.current = result;
    void voice.speak(result.isCorrect && !result.late ? "Correct." : `The answer is ${result.feedback.answer}.`);
  }, [result, voice]);

  const submit = useCallback(async (options: { answer?: string; timedOut?: boolean; reveal?: boolean } = {}) => {
    const value = (options.answer ?? answer).trim();
    if (!draw || result || submitting.current) return;
    if (!value && !options.timedOut && !options.reveal) return;
    submitting.current = true; setBusy(true); setError(null);
    try {
      const outcome = await api<AttemptResult>("/api/attempts", {
        body: { drawId: draw.drawId, userAnswer: value, ...(options.timedOut && { timedOut: true }), ...(options.reveal && { reveal: true }) },
      });
      setResult(outcome);
      if (!outcome.revealOnly) {
        setTally((current) => ({ answered: current.answered + 1, correct: current.correct + (outcome.isCorrect ? 1 : 0), points: current.points + outcome.pointsAwarded }));
        onScore?.(outcome.pointsAwarded);
      }
    } catch (caught) {
      setError(caught as ApiError);
    } finally { submitting.current = false; setBusy(false); }
  }, [answer, draw, result, onScore]);

  const revealClue = async () => {
    if (!draw || result) return;
    setBusy(true); setError(null);
    try { setClues((await api<{ clues: RiddleClue[] }>(`/api/training/draws/${draw.drawId}/clue`, { body: {} })).clues); }
    catch (caught) { setError(caught as ApiError); }
    finally { setBusy(false); }
  };

  const next = () => {
    if (index === questions.length - 1) { setFinished(true); return; }
    setIndex((value) => value + 1);
  };

  if (!questions.length) {
    return <div className="panel p-8 text-center text-ink/55">{emptyMessage ?? "No questions match this training set yet. Try other filters."}</div>;
  }

  if (!begun && startScreen) {
    return (
      <div className="panel p-8 text-center">
        <h2 className="font-display text-3xl font-semibold">{startScreen.title}</h2>
        <p className="mx-auto mt-2 max-w-xl text-ink/60">{startScreen.detail ?? `${questions.length} question${questions.length === 1 ? "" : "s"}.`}</p>
        <button type="button" className="button-primary mt-6" onClick={() => setBegun(true)}>Start</button>
      </div>
    );
  }

  if (finished) {
    const accuracy = tally.answered ? Math.round((tally.correct / tally.answered) * 100) : 0;
    return (
      <div className="panel p-8 text-center">
        <Trophy className="mx-auto text-gold" size={36} />
        <h2 className="mt-4 font-display text-3xl font-semibold">Set complete</h2>
        <p className="mt-2 text-ink/60">{tally.correct} of {tally.answered} correct ({accuracy}%) · {tally.points} point{tally.points === 1 ? "" : "s"}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          {onNewSet && <button type="button" className="button-primary" onClick={onNewSet}><RotateCcw size={17} /> New set of questions</button>}
          <Link href="/dashboard" className="button-secondary">See my progress</Link>
        </div>
      </div>
    );
  }

  const riddle = question.roundType === "RIDDLE";
  const potd = question.roundType === "PROBLEM_OF_THE_DAY";
  const limit = draw?.timeLimitSeconds ?? null;
  const currentPoints = clues.at(-1)?.points ?? 5;

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-ink/10">
          <div className="h-full bg-chemistry transition-all" style={{ width: `${((index + 1) / questions.length) * 100}%` }} />
        </div>
        <span className="text-sm font-bold text-ink/50">{tally.points} pts</span>
        {timed && limit !== null && draw && (
          <Timer seconds={limit} running={!result && !busy} resetKey={draw.drawId} onExpire={() => void submit({ timedOut: true })} />
        )}
      </div>
      {voice.supported && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          <button type="button" aria-pressed={voice.readAloud} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-bold ${voice.readAloud ? "bg-ink text-gold" : "bg-ink/5 text-ink/70"}`} onClick={() => voice.update({ readAloud: !voice.readAloud })}>
            <Volume2 size={15} /> Quizmaster voice {voice.readAloud ? "on" : "off"}
          </button>
          {voice.readAloud && (
            <button type="button" aria-pressed={voice.listenOnly} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-bold ${voice.listenOnly ? "bg-ink text-gold" : "bg-ink/5 text-ink/70"}`} onClick={() => voice.update({ listenOnly: !voice.listenOnly })}>
              <Ear size={15} /> Listen only {voice.listenOnly ? "on" : "off"}
            </button>
          )}
          {voice.readAloud && voice.voices.length > 0 && (
            <select aria-label="Voice" className="input w-auto max-w-[14rem] py-1.5 text-sm" value={voice.currentVoice}
              onChange={(event) => { voice.update({ voiceName: event.target.value }); void voice.speak("This is the quiz mistress. Good luck."); }}>
              {voice.voices.map((option) => <option key={option.name} value={option.name}>{option.name.replace(/^(Microsoft|Google)\s+/, "")} ({option.lang})</option>)}
            </select>
          )}
          {voice.readAloud && (
            <select aria-label="Speed" className="input w-auto py-1.5 text-sm" value={String(voice.rate)} onChange={(event) => voice.update({ rate: Number(event.target.value) })}>
              <option value="0.85">Slower</option><option value="1">Normal speed</option><option value="1.15">Faster</option>
            </select>
          )}
          {voice.readAloud && !result && question.roundType !== "RIDDLE" && !reading && draw && (
            <button type="button" className="font-bold text-chemistry underline" onClick={() => void voice.speak([question.preamble, question.questionText].filter(Boolean).join(". "))}>Repeat question</button>
          )}
          {reading && <span className="font-bold text-ink/50">Quizmaster is reading… the clock hasn&apos;t started.</span>}
        </div>
      )}
      {clocked && (
        <label className="mb-3 flex w-fit items-center gap-2 text-sm text-ink/60">
          <input type="checkbox" checked={autoStart} onChange={(event) => setAutoStart(event.target.checked)} />
          Start each clock automatically
        </label>
      )}
      <QuestionCard question={question} index={index} total={questions.length} hideText={voice.listenOnly && !result}>
        {error && (
          <div role="alert" className="mb-5 rounded-2xl bg-red-50 p-4 text-sm text-red-800">
            <p className="font-bold">{error.message}</p>
            {error.status === 401
              ? <Link className="mt-2 inline-block font-bold underline" href={signInHref()}>Sign in again</Link>
              : !draw ? <button type="button" className="mt-2 font-bold underline" onClick={() => void start()}>Try again</button> : null}
          </div>
        )}
        {awaitingStart && !draw && !error && (
          <div className="mb-2 flex flex-wrap items-center gap-3 rounded-2xl bg-ink/[0.04] p-4">
            <button type="button" className="button-primary" onClick={startClock} autoFocus><Play size={17} /> Start timer</button>
            <p className="text-sm text-ink/60">Read the question{question.preamble ? " and preamble" : ""}, then start the {(timeLimitSeconds ?? question.timeLimitSeconds) ? `${timeLimitSeconds ?? question.timeLimitSeconds}-second ` : ""}clock when ready.</p>
          </div>
        )}
        {!draw && !error && !reading && !awaitingStart && <p className="text-sm text-ink/50">Getting your question ready…</p>}
        {draw && riddle && (
          <div className="mb-5 space-y-3">
            {clues.map((clue) => (
              <div key={clue.clueNumber} className="flex gap-3 rounded-2xl bg-ink/5 p-4">
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-ink font-bold text-gold">{clue.clueNumber}</span>
                <div><p className="text-xs font-bold uppercase text-ink/40">{clue.points} points</p><p className="mt-1">{clue.clueText}</p></div>
              </div>
            ))}
            {!result && clues.length < question.clueCount && (
              <button type="button" className="button-secondary" disabled={busy} onClick={() => void revealClue()}><Eye size={17} /> Reveal next clue</button>
            )}
            {!result && <p className="flex items-center gap-2 text-sm font-bold text-chemistry"><Lightbulb size={16} /> Answer now for {currentPoints} points.</p>}
          </div>
        )}
        {draw && (
          <AnswerInput
            value={answer}
            onChange={setAnswer}
            onSubmit={(value) => void submit({ answer: value })}
            disabled={busy || Boolean(result)}
            multiline={potd}
            trueFalse={question.roundType === "TRUE_FALSE"}
          />
        )}
        {draw && potd && !result && (
          <button type="button" className="button-secondary mt-3" disabled={busy} onClick={() => void submit({ reveal: true })}>
            <Eye size={17} /> I&apos;m stuck — show the solution
          </button>
        )}
        {result && <FeedbackPanel result={result} questionId={question.id} />}
        {result && (
          <button type="button" className="button-primary mt-5 w-full sm:w-auto" onClick={next}>
            {index === questions.length - 1 ? "Finish set" : "Next question"} <ArrowRight size={17} />
          </button>
        )}
      </QuestionCard>
    </div>
  );
}
