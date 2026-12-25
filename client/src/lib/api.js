const API_ORIGIN = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');
const TOKEN_KEY = 'krikbuzz_auth_token';
const USER_KEY = 'krikbuzz_auth_user';

export function getStoredAuth() {
  try {
    const token = sessionStorage.getItem(TOKEN_KEY);
    const rawUser = sessionStorage.getItem(USER_KEY);
    if (!token || !rawUser) return null;
    return { token, user: JSON.parse(rawUser) };
  } catch {
    return null;
  }
}

export function setStoredAuth(token, user) {
  try {
    sessionStorage.setItem(TOKEN_KEY, token);
    sessionStorage.setItem(USER_KEY, JSON.stringify(user));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function clearStoredAuth() {
  try {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(USER_KEY);
  } catch {
    // Ignore
  }
}

export class ApiError extends Error {
  constructor(status, code, message, retryAfter = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

async function request(path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_ORIGIN}/api${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const rateRemaining = res.headers.get('X-RateLimit-Remaining');
  const rateLimit = res.headers.get('X-RateLimit-Limit');
  const retryAfterHeader = res.headers.get('Retry-After');

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const errCode = data?.error?.code || 'REQUEST_FAILED';
    const errMsg = data?.error?.message || `Request failed with status ${res.status}`;
    throw new ApiError(
      res.status,
      errCode,
      errMsg,
      retryAfterHeader ? Number(retryAfterHeader) : null
    );
  }

  return {
    data,
    rateLimit: rateLimit !== null ? Number(rateLimit) : null,
    rateRemaining: rateRemaining !== null ? Number(rateRemaining) : null,
  };
}

export const api = {
  signup: (payload) => request('/auth/signup', { method: 'POST', body: payload }),
  login: (payload) => request('/auth/login', { method: 'POST', body: payload }),
  getMatches: () => request('/matches'),
  getMatch: (matchId) => request(`/matches/${encodeURIComponent(matchId)}`),
  getScorecard: (matchId) => request(`/matches/${encodeURIComponent(matchId)}/scorecard`),
  getBallsSince: (matchId, since = 0) =>
    request(`/matches/${encodeURIComponent(matchId)}/balls?since=${encodeURIComponent(since)}`),
  getLeaderboard: (matchId) => request(`/matches/${encodeURIComponent(matchId)}/leaderboard`),
  getMyPredictions: (matchId, token) =>
    request(`/matches/${encodeURIComponent(matchId)}/predictions/me`, { token }),
  submitPrediction: (matchId, payload, token) =>
    request(`/matches/${encodeURIComponent(matchId)}/predictions`, {
      method: 'POST',
      body: payload,
      token,
    }),
  getChatHistory: (matchId, limit = 50) =>
    request(`/matches/${encodeURIComponent(matchId)}/chat?limit=${limit}`),
  sendChat: (matchId, text, token) =>
    request(`/matches/${encodeURIComponent(matchId)}/chat`, {
      method: 'POST',
      body: { text },
      token,
    }),
  askMatch: (matchId, question, token = null) =>
    request(`/matches/${encodeURIComponent(matchId)}/ask`, {
      method: 'POST',
      body: { question },
      token: token || undefined,
    }),
  simulateOne: (matchId, token) =>
    request(`/matches/${encodeURIComponent(matchId)}/simulate`, {
      method: 'POST',
      token,
    }),
};
