import { logger } from '../shared/logger.js';

function extractJsonObject(rawText) {
  if (!rawText || typeof rawText !== 'string') {
    throw new Error('Empty LLM response');
  }
  const trimmed = rawText.trim();
  // Strip optional markdown ```json fences
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  return JSON.parse(candidate);
}

/**
 * OpenAI-compatible LLM adapter (works with Groq, Cerebras, OpenRouter,
 * Gemini OpenAI-compatibility endpoint, OpenAI, or self-hosted vLLM/Ollama).
 * Tracks usage metrics and applies a simple circuit breaker per workload.
 */
export function createLlmProvider({
  apiKey = '',
  model = 'openai/gpt-oss-20b',
  baseUrl = 'https://api.groq.com/openai/v1',
  defaultTimeoutMs = 5000,
  failureThreshold = 4,
  cooldownMs = 15000,
} = {}) {
  const cleanBaseUrl = baseUrl.replace(/\/+$/, '');
  const circuits = new Map(); // workload -> { failures, openUntil }
  const metrics = {
    requests: 0,
    successes: 0,
    failures: 0,
    rateLimited429: 0,
    serverErrors5xx: 0,
    timeouts: 0,
    inputTokens: 0,
    outputTokens: 0,
  };

  function isConfigured() {
    return Boolean(apiKey && apiKey.trim().length > 0);
  }

  function getCircuit(workload) {
    let c = circuits.get(workload);
    if (!c) {
      c = { failures: 0, openUntil: 0 };
      circuits.set(workload, c);
    }
    return c;
  }

  function recordFailure(workload, retryAfterSeconds = 0) {
    const c = getCircuit(workload);
    c.failures += 1;
    // Give background commentary a longer cooldown on 429 so free-tier quota
    // stays available for user-facing chat moderation and Ask Q&A.
    const min429CooldownMs = workload === 'commentary' ? 45000 : 10000;
    if (retryAfterSeconds > 0) {
      const waitMs = Math.max(
        retryAfterSeconds * 1000,
        workload === 'commentary' ? min429CooldownMs : 0
      );
      c.openUntil = Date.now() + Math.min(120000, waitMs);
    } else if (c.failures >= failureThreshold) {
      c.openUntil = Date.now() + cooldownMs;
      logger.warn('LLM circuit breaker opened', { workload, openForMs: cooldownMs });
    }
  }

  function recordSuccess(workload) {
    const c = getCircuit(workload);
    c.failures = 0;
    c.openUntil = 0;
  }

  async function completeJson({
    systemPrompt,
    userPrompt,
    maxTokens = 80,
    temperature = 0.2,
    timeoutMs = defaultTimeoutMs,
    workload = 'general',
  }) {
    if (!isConfigured()) {
      const err = new Error('LLM_API_KEY not configured');
      err.code = 'LLM_UNCONFIGURED';
      throw err;
    }

    const circuit = getCircuit(workload);
    if (Date.now() < circuit.openUntil) {
      const err = new Error(`LLM circuit open for workload ${workload}`);
      err.code = 'CIRCUIT_OPEN';
      err.retryAfterSeconds = Math.ceil((circuit.openUntil - Date.now()) / 1000);
      throw err;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    metrics.requests += 1;

    try {
      const res = await fetch(`${cleanBaseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature,
          max_tokens: maxTokens,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        metrics.failures += 1;
        const retryHeader = Number(res.headers.get('retry-after') || 0);
        if (res.status === 429) {
          metrics.rateLimited429 += 1;
          recordFailure(workload, retryHeader || 10);
          const err = new Error('LLM provider rate limited (429)');
          err.code = 'LLM_429';
          err.status = 429;
          err.retryAfterSeconds = retryHeader || 10;
          throw err;
        }
        if (res.status >= 500) {
          metrics.serverErrors5xx += 1;
          recordFailure(workload, retryHeader || 0);
        }
        const err = new Error(`LLM provider returned HTTP ${res.status}`);
        err.code = `LLM_${res.status}`;
        err.status = res.status;
        throw err;
      }

      const data = await res.json();
      const content = data?.choices?.[0]?.message?.content;
      if (data?.usage) {
        metrics.inputTokens += Number(data.usage.prompt_tokens || 0);
        metrics.outputTokens += Number(data.usage.completion_tokens || 0);
      }

      const parsed = extractJsonObject(content);
      recordSuccess(workload);
      metrics.successes += 1;
      return { ...parsed, _source: 'ai' };
    } catch (err) {
      if (err?.name === 'AbortError') {
        metrics.failures += 1;
        metrics.timeouts += 1;
        recordFailure(workload);
        const timeoutErr = new Error(`LLM request timed out after ${timeoutMs}ms`);
        timeoutErr.code = 'LLM_TIMEOUT';
        throw timeoutErr;
      }
      if (!err.code?.startsWith('LLM_')) {
        metrics.failures += 1;
        recordFailure(workload);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    isConfigured,
    completeJson,
    getMetrics: () => ({ ...metrics, configured: isConfigured(), model, baseUrl: cleanBaseUrl }),
  };
}
