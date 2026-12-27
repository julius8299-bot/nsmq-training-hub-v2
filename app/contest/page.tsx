"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, RotateCcw, Save, Users } from "lucide-react";
import { LoadState } from "@/components/load-state";
import { PageHeading } from "@/components/page-heading";
import { QuestionRunner } from "@/components/question-runner";
import { Scoreboard } from "@/components/scoreboard";
import { api, ApiError } from "@/lib/client/api";
import {
  CONTEST_DIFFICULTY_LABELS,
  CONTEST_MIX,
  CONTEST_STAGE_LABELS,
  contestRounds,
  orderRound,
  roundCounts,
  shuffleQuestions,
  type ContestDifficulty,
  type ContestStage,
} from "@/lib/contest-mix";
import { ROUND_LABELS } from "@/lib/constants";
import type { PublicQuestion } from "@/lib/types";

const STORAGE_KEY = "nsmq-team-contest-v1";
type Board = { teams: [string, string, string]; scores: [number, number, number] };
const EMPTY_BOARD: Board = { teams: ["Team A", "Team B", "Team C"], scores: [0, 0, 0] };

function loadBoard(): Board {
  try {
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null");
    if (saved && Array.isArray(saved.teams) && Array.isArray(saved.scores) && saved.teams.length === 3) return saved;
  } catch { /* Storage can be unavailable (private mode); fall back to an empty board. */ }
  return EMPTY_BOARD;
}

const ROUND_RULES: Record<string, string> = {
  ROUND_ONE: "Fundamentals. Each school gets its own questions in turn, subject by subject; 3 points each.",
  SPEED_RACE: "Speed Race. 3 questions per subject, open to all schools; +3 right, −1 wrong.",
  PROBLEM_OF_THE_DAY: "Problem of the Day. One multi-step problem, 10 points, 4 minutes.",
  TRUE_FALSE: "True or False. 2 statements per subject for each school; +2 right, −1 wrong.",
  RIDDLE: "Riddles. One per subject, open to all; the earlier the clue, the more points.",
};

export default function ContestPage() {
  const [contestMode, setContestMode] = useState<"SOLO" | "TEAM">("SOLO");
  const [contestDifficulty, setContestDifficulty] = useState<ContestDifficulty>("STANDARD");
  const [roundIndex, setRoundIndex] = useState(0);
  const [questions, setQuestions] = useState<PublicQuestion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);
  const [version, setVersion] = useState(0);
  const [board, setBoard] = useState<Board>(EMPTY_BOARD);
  const [activeTeam, setActiveTeam] = useState(0);
  const [canHost, setCanHost] = useState(false);
  const [saveMessage, setSaveMessage] = useState("");
  const [shortfall, setShortfall] = useState(0);
  const [soloScore, setSoloScore] = useState(0);
  const [stage, setStage] = useState<ContestStage>("PRELIM");
  const rounds = useMemo(() => contestRounds(stage), [stage]);
  const plan = rounds[Math.min(roundIndex, rounds.length - 1)];
  const round = plan.roundType;
  const schools = contestMode === "TEAM" ? 3 : 1;

  useEffect(() => { setBoard(loadBoard()); }, []);
  useEffect(() => { try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(board)); } catch { /* Not essential. */ } }, [board]);
  useEffect(() => {
    api<{ user: { permissions: string[] } }>("/api/auth/session")
      .then((data) => setCanHost(data.user.permissions.includes("contest:host"))).catch(() => setCanHost(false));
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError(null);
    // NSMQ format: a set number of questions per subject; the difficulty choice decides which levels are drawn,
    // topping up from any level when a subject runs short.
    const levels = Object.keys(CONTEST_MIX[contestDifficulty][round] ?? {}).join(",");
    const fetchSet = (subject: string | null, count: number, difficulties?: string) =>
      api<{ questions: PublicQuestion[] }>("/api/training/questions?" + new URLSearchParams({
        roundType: round, limit: String(Math.min(50, count)), ...(subject ? { subject } : {}), ...(difficulties ? { difficulties } : {}),
      })).then((data) => data.questions);
    let filled = 0;
    Promise.all(roundCounts(plan, schools).map(async ({ subject, count }) => {
      const first = await fetchSet(subject, count, levels);
      if (first.length >= count) return shuffleQuestions(first).slice(0, count);
      const extra = (await fetchSet(subject, count)).filter((question) => !first.some((item) => item.id === question.id));
      filled += Math.max(0, Math.min(count, first.length + extra.length) - first.length);
      return [...first, ...extra].slice(0, count);
    }))
      .then((groups) => {
        if (cancelled) return;
        setQuestions(orderRound(groups.flat(), plan));
        setShortfall(filled);
      })
      .catch((caught) => { if (!cancelled) setError(caught as ApiError); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [contestDifficulty, round, version, plan, schools]);
  // Directed rounds (Round 1, True/False) rotate the schools question by question; open rounds are first to answer.
  const onQuestionChange = useCallback((index: number) => {
    if (contestMode === "TEAM" && plan.directed) setActiveTeam(index % 3);
  }, [contestMode, plan.directed]);

  const scores = useMemo(() => Object.fromEntries(board.teams.map((team, index) => [team, board.scores[index]])), [board]);
  const addPoints = (team: number, points: number) => setBoard((current) => {
    const next = [...current.scores] as Board["scores"];
    next[team] += points;
    return { ...current, scores: next };
  });
  const onScore = contestMode === "TEAM" ? (points: number) => addPoints(activeTeam, points) : (points: number) => setSoloScore((value) => value + points);

  const saveResult = async () => {
    setSaveMessage("");
    try {
      await api("/api/contests", { body: {
        title: `${CONTEST_DIFFICULTY_LABELS[contestDifficulty]} — ${new Date().toLocaleDateString("en-GB")}`,
        teams: board.teams.map((name, index) => ({ name, score: board.scores[index] })),
        roundReached: roundIndex + 1, difficulty: contestDifficulty,
      } });
      setSaveMessage("Result saved. Coaches can see it under Admin → Contests.");
    } catch (caught) { setSaveMessage((caught as ApiError).message); }
  };

  return (
    <div className="page-shell">
      <PageHeading eyebrow="Five-round simulation" title="Full Contest" description="Run a focused solo contest, or put three teams on the board. Team scores are kept on this device until you reset them, and coaches can save the final result." />
      <div className="mb-6 grid gap-4 lg:grid-cols-[1fr_2fr]">
        <div className="panel p-5">
          <p className="text-sm font-bold">Contest mode</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {(["SOLO", "TEAM"] as const).map((value) => (
              <button key={value} type="button" onClick={() => setContestMode(value)} className={`rounded-xl px-3 py-2 text-sm font-bold ${contestMode === value ? "bg-ink text-white" : "bg-ink/5"}`}>{value}</button>
            ))}
          </div>
          {contestMode === "TEAM" && (
            <>
              <label className="mt-4 block text-sm font-bold">Answering team
                <select className="field mt-1" value={activeTeam} onChange={(event) => setActiveTeam(Number(event.target.value))}>
                  {board.teams.map((team, index) => <option key={index} value={index}>{team}</option>)}
                </select>
              </label>
              <div className="mt-3 grid gap-2">
                {board.teams.map((team, index) => (
                  <input key={index} aria-label={`Name of team ${index + 1}`} className="field" maxLength={60} value={team}
                    onChange={(event) => setBoard((current) => { const teams = [...current.teams] as Board["teams"]; teams[index] = event.target.value; return { ...current, teams }; })} />
                ))}
              </div>
            </>
          )}
          <label className="mt-4 block text-sm font-bold">Contest stage
            <select className="field mt-1" value={stage} onChange={(event) => { setStage(event.target.value as ContestStage); setRoundIndex(0); }}>
              {Object.entries(CONTEST_STAGE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className="mt-4 block text-sm font-bold">Contest difficulty
            <select className="field mt-1" value={contestDifficulty} onChange={(event) => setContestDifficulty(event.target.value as ContestDifficulty)}>
              {Object.entries(CONTEST_DIFFICULTY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        </div>
        <div>
          {contestMode === "TEAM" ? (
            <>
              <Scoreboard scores={scores} editable onChange={(team, amount) => addPoints(board.teams.indexOf(team), amount)} />
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <button type="button" className="button-secondary" onClick={() => { if (window.confirm("Reset all three scores to zero?")) setBoard((current) => ({ ...current, scores: [0, 0, 0] })); }}><RotateCcw size={16} /> Reset scores</button>
                {canHost && <button type="button" className="button-primary" onClick={() => void saveResult()}><Save size={16} /> Save result</button>}
                {canHost && <a className="button-secondary" href="/quizmaster">Run it as quizmaster (projector)</a>}
                {saveMessage && <p className="text-sm font-bold text-chemistry">{saveMessage}</p>}
              </div>
            </>
          ) : (
            <div className="rounded-2xl bg-ink p-5 text-white"><p className="text-xs font-bold uppercase text-white/50">Your contest score</p><p className="font-display text-4xl font-semibold text-gold">{soloScore}</p></div>
          )}
        </div>
      </div>
      <div className="mb-5 flex items-center justify-between gap-3 rounded-2xl bg-ink p-4 text-white">
        <button type="button" aria-label="Previous round" disabled={roundIndex === 0} onClick={() => setRoundIndex((value) => value - 1)} className="grid size-10 place-items-center rounded-full bg-white/10 disabled:opacity-30"><ChevronLeft /></button>
        <div className="text-center"><p className="text-xs font-bold uppercase text-gold">Round {roundIndex + 1} of {rounds.length}</p><h2 className="font-display text-xl font-semibold">{ROUND_LABELS[round]}</h2></div>
        <button type="button" aria-label="Next round" disabled={roundIndex >= rounds.length - 1} onClick={() => setRoundIndex((value) => value + 1)} className="grid size-10 place-items-center rounded-full bg-white/10 disabled:opacity-30"><ChevronRight /></button>
      </div>
      <div className="max-w-4xl">
        <LoadState loading={loading} error={error} onRetry={() => setVersion((value) => value + 1)} />
        {!loading && !error && shortfall > 0 && contestDifficulty !== "BEGINNER" && (
          <p className="mb-3 rounded-xl bg-ink/5 px-4 py-2 text-sm">
            Not enough {contestDifficulty === "ADVANCED" ? "hard and final-level" : "questions at these levels"} for this round, so {shortfall} {shortfall === 1 ? "question was" : "questions were"} filled from other levels.
          </p>
        )}
        {!loading && !error && contestMode === "TEAM" && questions.length > 0 && (
          <p className="mb-3 rounded-xl bg-gold/20 px-4 py-2 text-sm font-bold">
            {plan.directed ? `This question is for ${board.teams[activeTeam]}.` : "Open to all teams: set the answering team to whoever answers first."}
          </p>
        )}
        {!loading && !error && (
          <QuestionRunner
            onQuestionChange={onQuestionChange}
            runId={version * 10 + roundIndex}
            questions={questions}
            mode={contestMode === "TEAM" ? "TEAM_CONTEST" : "FULL_CONTEST"}
            timed={round !== "RIDDLE"}
            onScore={onScore}
            onNewSet={() => setVersion((value) => value + 1)}
            startScreen={{
              title: `Round ${roundIndex + 1}: ${ROUND_LABELS[round]}`,
              detail: `${questions.length} question${questions.length === 1 ? "" : "s"}: ${ROUND_RULES[round]}${contestMode === "TEAM" && plan.directed ? ` ${board.teams[0]} answers first.` : ""} Each question waits for you to press Start timer.`,
            }}
          />
        )}
      </div>
      <p className="mt-4 flex items-center gap-2 text-sm text-ink/50"><Users size={16} /> Round 1 answers earn 3 points. Speed Race and True/False wrong answers cost 1 point; running out of time costs nothing. Team answers are not added to anyone&apos;s personal record.</p>
    </div>
  );
}
