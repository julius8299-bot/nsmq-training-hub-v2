/** What the projector window shows. Sent from the host window over a BroadcastChannel (same device, two windows). */
export type DisplayState = {
  title: string;
  round: string;
  index: number;
  total: number;
  teams: { name: string; score: number }[];
  activeTeam: number | null;
  preamble: string | null;
  question: string | null;
  clues: string[];
  answer: string | null;
  timer: { endsAt: number | null; pausedLeft: number | null; seconds: number };
};
export const CHANNEL = "nsmq-quizmaster";
export const STATE_KEY = "nsmq-quizmaster-display";
