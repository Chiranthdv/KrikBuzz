import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';

export default function ChatPanel({ matchId, user, token, messages, onOpenAuth, onAuthExpired }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const [remaining, setRemaining] = useState(null);

  // Clear stale errors and rate hints whenever signed-in user changes (login/logout)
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
    <section className="flex h-full min-h-[340px] flex-col rounded-2xl border border-slate-800/80 bg-[#0d1422] p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-white">Fan Chat</h2>
          <p className="text-[11px] text-slate-400">AI-moderated · max 5 msgs / 10s</p>
        </div>
        {remaining !== null && (
          <span className="font-mono-num rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
            {remaining} left
          </span>
        )}
      </div>

      {/* Message stream (pure React text nodes — XSS-safe) */}
      <div className="scroll-slim mb-3 flex-1 space-y-2 overflow-y-auto pr-1" style={{ maxHeight: 320 }}>
        {messages.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
            No messages yet. Start cheering for your side!
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className="rounded-xl bg-slate-900/75 px-3 py-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-teal-300">{m.displayName}</span>
                <span className="font-mono-num text-[10px] text-slate-500">
                  {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>
              <p className="mt-1 break-words text-slate-200">{m.text}</p>
            </div>
          ))
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="mb-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200"
        >
          {error}
        </div>
      )}

      {user ? (
        <form onSubmit={handleSubmit} className="space-y-2">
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
              placeholder="Say something nice about the match…"
              className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-teal-400"
            />
            <button
              type="submit"
              disabled={sending || !text.trim()}
              className="shrink-0 rounded-xl bg-teal-500 px-3.5 py-2 text-xs font-bold text-slate-950 transition hover:bg-teal-400 disabled:opacity-50"
            >
              {sending ? '…' : 'Send'}
            </button>
          </div>
          <div className="flex justify-between text-[10px] text-slate-500">
            <span>{sending ? 'Checking moderation…' : 'Only approved text is broadcast'}</span>
            <span className="font-mono-num">{text.length}/300</span>
          </div>
        </form>
      ) : (
        <button
          type="button"
          onClick={onOpenAuth}
          className="w-full rounded-xl border border-teal-500/40 bg-teal-500/10 py-2 text-xs font-semibold text-teal-300 transition hover:bg-teal-500/20"
        >
          Sign in to join chat
        </button>
      )}
    </section>
  );
}
