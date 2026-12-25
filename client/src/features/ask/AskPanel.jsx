import { useState } from 'react';
import { api } from '../../lib/api.js';

const EXAMPLE_PROMPTS = [
  'What is the current score and run rate?',
  'Who is the top scorer?',
  'Who has taken the most wickets?',
  'What happened in the last over?',
  'What is the target?',
];

export default function AskPanel({ matchId, token }) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [history, setHistory] = useState([]);

  async function ask(q) {
    const trimmed = q.trim();
    if (!trimmed) return;
    setLoading(true);
    setError(null);
    setQuestion(trimmed);
    try {
      const { data } = await api.askMatch(matchId, trimmed, token);
      setHistory((prev) => [
        {
          id: Date.now(),
          question: trimmed,
          answer: data.answer,
          asOfSeq: data.asOfSeq,
          intent: data.intent,
        },
        ...prev.slice(0, 7),
      ]);
      setQuestion('');
    } catch (err) {
      setError(err.message || 'Failed to answer question');
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="rounded-2xl border border-slate-800/80 bg-[#0d1422] p-4">
      <div className="mb-3">
        <h2 className="text-sm font-bold text-white">Ask the Match</h2>
        <p className="text-[11px] text-slate-400">
          Grounded strictly in MongoDB facts · refuses out-of-scope stats
        </p>
      </div>

      <div className="mb-3 flex flex-wrap gap-1.5">
        {EXAMPLE_PROMPTS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            disabled={loading}
            onClick={() => ask(prompt)}
            className="rounded-full border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-teal-500/60 hover:text-teal-200 disabled:opacity-50"
          >
            {prompt}
          </button>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(question);
        }}
        className="flex gap-2"
      >
        <label htmlFor="ask-input" className="sr-only">
          Ask a question about the match
        </label>
        <input
          id="ask-input"
          type="text"
          maxLength={300}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about score, top scorer, wickets, target…"
          className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-teal-400"
        />
        <button
          type="submit"
          disabled={loading || !question.trim()}
          className="shrink-0 rounded-xl bg-teal-500 px-3.5 py-2 text-xs font-bold text-slate-950 transition hover:bg-teal-400 disabled:opacity-50"
        >
          {loading ? '…' : 'Ask'}
        </button>
      </form>

      {error && (
        <div
          role="alert"
          className="mt-2.5 flex items-center justify-between rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => ask(question)}
            className="ml-2 font-semibold underline"
          >
            Retry
          </button>
        </div>
      )}

      {history.length > 0 && (
        <div className="mt-3 space-y-2">
          {history.map((item) => (
            <div key={item.id} className="rounded-xl bg-slate-900/75 p-3 text-xs">
              <p className="font-medium text-slate-400">{item.question}</p>
              <p className="mt-1 font-medium leading-relaxed text-slate-100">{item.answer}</p>
              <div className="mt-1.5 flex items-center gap-2 text-[10px]">
                <span className="font-mono-num rounded bg-teal-500/15 px-1.5 py-0.5 font-semibold text-teal-300">
                  asOfSeq #{item.asOfSeq}
                </span>
                {item.intent === 'unsupported' && (
                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-semibold text-amber-300">
                    Refusal / Out of scope
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
