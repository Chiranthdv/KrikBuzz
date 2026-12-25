import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';

export default function ChatPanel({ matchId, user, token, messages, onOpenAuth, onAuthExpired, tall = false }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const [remaining, setRemaining] = useState(null);

  useEffect(() => {
    setError(null);
    setRemaining(null);
  }, [user?.id, token]);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!user || !token) {
      onOpenAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;

    setSending(true);
    setError(null);
    try {
      const res = await api.sendChat(matchId, trimmed, token);
      if (res.rateRemaining !== null) setRemaining(res.rateRemaining);
      setText('');
    } catch (err) {
      if (err.status === 401) {
        if (onAuthExpired) onAuthExpired('Your session expired. Please sign in again.');
        return;
      }
      if (err.status === 422) {
        setError(`Blocked by moderation: ${err.message}`);
      } else if (err.status === 429) {
        setError(`Rate limit reached (5 messages / 10s). Retry in ${err.retryAfter || 10}s.`);
      } else if (err.status === 503) {
        setError('Chat moderation or limiter is temporarily unavailable (503). Message not sent.');
      } else {
        setError(err.message || 'Could not send message.');
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="flex flex-col rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Fan Chat</h2>
          <p className="text-[11px] text-slate-500">AI-moderated · max 5 msgs / 10s</p>
        </div>
        {remaining !== null && (
          <span className="font-mono-num rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
            {remaining} left
          </span>
        )}
      </div>

      <div
        className="scroll-slim mb-3 flex-1 space-y-2 overflow-y-auto pr-1"
        style={{ maxHeight: tall ? 460 : 280, minHeight: 160 }}
      >
        {messages.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-500">
            No messages yet. Start cheering for your team!
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className="rounded-xl bg-slate-50 px-3 py-2 text-xs ring-1 ring-slate-100">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-teal-700">{m.displayName}</span>
                <span className="font-mono-num text-[10px] text-slate-400">
                  {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>
              <p className="mt-1 break-words text-slate-700">{m.text}</p>
            </div>
          ))
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="mb-2 rounded-lg bg-rose-50 px-3 py-1.5 text-xs text-rose-700 ring-1 ring-rose-200"
        >
          {error}
        </div>
      )}

      {user ? (
        <form onSubmit={handleSubmit} className="space-y-1.5">
          <label htmlFor="chat-input" className="sr-only">
            Chat message
          </label>
          <div className="flex gap-2">
            <input
              id="chat-input"
              type="text"
              value={text}
              maxLength={300}
              onChange={(e) => setText(e.target.value)}
              placeholder="Cheer for your team…"
              className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-teal-500"
            />
            <button
              type="submit"
              disabled={sending || !text.trim()}
              className="shrink-0 rounded-xl bg-[#0d1c2e] px-3.5 py-2 text-xs font-bold text-white transition hover:bg-slate-800 disabled:opacity-50"
            >
              {sending ? '…' : 'Send'}
            </button>
          </div>
          <div className="flex justify-between text-[10px] text-slate-400">
            <span>{sending ? 'Checking moderation…' : 'Only approved messages appear'}</span>
            <span className="font-mono-num">{text.length}/300</span>
          </div>
        </form>
      ) : (
        <button
          type="button"
          onClick={onOpenAuth}
          className="w-full rounded-xl bg-[#0d1c2e] py-2 text-xs font-semibold text-white transition hover:bg-slate-800"
        >
          Sign in to join chat
        </button>
      )}
    </section>
  );
}
