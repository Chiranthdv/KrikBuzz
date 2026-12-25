import { z } from 'zod';
import { InningsStatsModel, OverResultModel } from '../matches/models.js';
import { formatOvers } from '../matches/engine.js';

const summaryOutputSchema = z.object({
  highlights: z.array(z.string().min(1).max(160)).length(3),
});

export function buildFallbackHighlights({ innings, stats, topScorer, bestOver, playerDir }) {
  const h1 = `Innings ${innings} closed at ${stats.runs}/${stats.wickets} in ${formatOvers(stats.legalBalls)} overs (${stats.extras} extra${stats.extras === 1 ? '' : 's'}).`;
  const h2 = topScorer
    ? `Top scorer: ${playerDir.get(topScorer.playerId)?.name || topScorer.playerId} with ${topScorer.runs} runs off ${topScorer.balls} balls.`
    : 'No batter recorded runs during this innings.';
  const h3 = bestOver
    ? `Highest completed over: Over ${bestOver.over} yielded ${bestOver.runs} runs.`
    : 'No completed over was recorded before the innings ended.';
  return [h1, h2, h3];
}

/**
 * G2: Generate 3 validated short highlights for a completed innings from stored DB facts.
 */
export async function generateInningsSummary({
  matchId,
  cycleId,
  innings,
  asOfSeq,
  playerDir,
  llmProvider,
  timeoutMs = 5000,
}) {
  const stats = await InningsStatsModel.findOne({ matchId, cycleId, innings }).lean();
  if (!stats) {
    return {
      highlights: [
        `Innings ${innings} concluded at ball ${asOfSeq}.`,
        'Detailed batting figures were unavailable.',
        'Proceeding to the next phase of the match.',
      ],
      source: 'fallback',
    };
  }

  const scorers = [...(stats.batterStats || [])].sort((a, b) => b.runs - a.runs);
  const topScorer = scorers[0] && scorers[0].runs > 0 ? scorers[0] : null;
  const completedOvers = await OverResultModel.find({
    matchId,
    cycleId,
    innings,
    status: 'complete',
  })
    .sort({ runs: -1, over: 1 })
    .limit(1)
    .lean();
  const bestOver = completedOvers[0] || null;

  const fallback = buildFallbackHighlights({ innings, stats, topScorer, bestOver, playerDir });

  if (!llmProvider || !llmProvider.isConfigured()) {
    return { highlights: fallback, source: 'fallback' };
  }

  const facts = {
    innings,
    totalRuns: stats.runs,
    wickets: stats.wickets,
    overs: formatOvers(stats.legalBalls),
    extras: stats.extras,
    topScorer: topScorer
      ? {
          name: playerDir.get(topScorer.playerId)?.name || topScorer.playerId,
          runs: topScorer.runs,
          balls: topScorer.balls,
        }
      : null,
    highestCompletedOver: bestOver ? { over: bestOver.over, runs: bestOver.runs } : null,
  };

  try {
    const raw = await llmProvider.completeJson({
      systemPrompt: [
        'Write exactly 3 short factual highlights summarizing a completed simulated T20 innings.',
        'Use ONLY the numbers and names provided. Return ONLY JSON: {"highlights":["...","...","..."]}.',
      ].join(' '),
      userPrompt: `Innings facts: ${JSON.stringify(facts)}`,
      maxTokens: 160,
      temperature: 0.25,
      timeoutMs,
      workload: 'summary',
    });

    const parsed = summaryOutputSchema.safeParse(raw);
    if (!parsed.success) {
      return { highlights: fallback, source: 'fallback' };
    }
    return { highlights: parsed.data.highlights.map((h) => h.trim()), source: 'ai' };
  } catch {
    return { highlights: fallback, source: 'fallback' };
  }
}
