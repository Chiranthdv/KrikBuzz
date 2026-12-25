import mongoose from 'mongoose';
import { UserModel } from '../auth/model.js';

const playerSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    name: { type: String, required: true },
    role: { type: String, enum: ['batter', 'bowler', 'allrounder', 'keeper'], required: true },
  },
  { _id: false }
);

const teamSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    name: { type: String, required: true },
    shortName: { type: String, required: true },
    color: { type: String, required: true },
    roster: { type: [playerSchema], required: true },
  },
  { _id: false }
);

const scoreSchema = new mongoose.Schema(
  {
    runs: { type: Number, required: true, default: 0 },
    wickets: { type: Number, required: true, default: 0 },
    legalBalls: { type: Number, required: true, default: 0 },
    overs: { type: String, required: true, default: '0.0' },
    runRate: { type: Number, required: true, default: 0 },
  },
  { _id: false }
);

const predictionWindowSchema = new mongoose.Schema(
  {
    cycleId: { type: Number, required: true },
    innings: { type: Number, enum: [1, 2], required: true },
    over: { type: Number, min: 1, max: 20, required: true },
    open: { type: Boolean, required: true, default: false },
    closesAt: { type: Date, default: null },
  },
  { _id: false }
);

const matchSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    name: { type: String, required: true },
    teams: { type: [teamSchema], required: true },
    cycleId: { type: Number, required: true, default: 1 },
    innings: { type: Number, enum: [1, 2], required: true, default: 1 },
    lastSeq: { type: Number, required: true, default: 0 },
    revision: { type: Number, required: true, default: 0 },
    status: {
      type: String,
      enum: ['live', 'innings_break', 'cycle_break'],
      required: true,
      default: 'live',
    },
    score: { type: scoreSchema, required: true },
    target: { type: Number, default: null },
    inningsState: { type: mongoose.Schema.Types.Mixed, required: true },
    currentOverRuns: { type: Number, required: true, default: 0 },
    predictionWindow: { type: predictionWindowSchema, required: true },
    lastResult: { type: String, default: null },
    nextDueAt: { type: Date, default: null },
    updatedAt: { type: Date, default: () => new Date(), required: true },
  },
  {
    collection: 'matches',
    versionKey: false,
    minimize: false,
  }
);

const commentarySubSchema = new mongoose.Schema(
  {
    text: { type: String, default: null },
    source: { type: String, enum: ['ai', 'fallback', null], default: null },
    status: { type: String, enum: ['pending', 'ready', 'fallback'], default: 'pending' },
  },
  { _id: false }
);

const ballSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    seq: { type: Number, required: true },
    cycleId: { type: Number, required: true },
    innings: { type: Number, enum: [1, 2], required: true },
    over: { type: Number, min: 1, max: 20, required: true },
    ball: { type: Number, min: 1, max: 6, required: true },
    batterId: { type: String, required: true },
    bowlerId: { type: String, required: true },
    kind: { type: String, enum: ['normal', 'wide', 'noball', 'wicket'], required: true },
    runsBat: { type: Number, required: true },
    extras: { type: Number, required: true },
    runs: { type: Number, required: true },
    isLegal: { type: Boolean, required: true },
    isWicket: { type: Boolean, required: true },
    dismissal: { type: String, enum: ['bowled', 'caught', null], default: null },
    isFreeHit: { type: Boolean, required: true, default: false },
    scoreAfter: { type: scoreSchema, required: true },
    stateAfter: { type: mongoose.Schema.Types.Mixed, required: true },
    completedOver: { type: Boolean, required: true, default: false },
    commentary: { type: commentarySubSchema, default: () => ({ text: null, source: null, status: 'pending' }) },
    createdAt: { type: Date, default: () => new Date(), required: true },
    committedAt: { type: Date, default: null },
  },
  {
    collection: 'balls',
    versionKey: false,
    minimize: false,
  }
);

ballSchema.index({ matchId: 1, seq: 1 }, { unique: true, name: 'uniq_match_seq' });
ballSchema.index(
  { matchId: 1, cycleId: 1, innings: 1, over: 1, seq: 1 },
  { name: 'idx_match_cycle_innings_over_seq' }
);

const matchCycleSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    cycleId: { type: Number, required: true },
    teams: { type: [String], required: true },
    finalScores: { type: mongoose.Schema.Types.Mixed, required: true },
    target: { type: Number, default: null },
    result: { type: String, required: true },
    startedAt: { type: Date, required: true },
    endedAt: { type: Date, required: true },
  },
  {
    collection: 'matchCycles',
    versionKey: false,
    minimize: false,
  }
);

matchCycleSchema.index({ matchId: 1, cycleId: 1 }, { unique: true, name: 'uniq_match_cycle' });

const batterStatSchema = new mongoose.Schema(
  {
    playerId: { type: String, required: true },
    runs: { type: Number, required: true, default: 0 },
    balls: { type: Number, required: true, default: 0 },
    fours: { type: Number, required: true, default: 0 },
    sixes: { type: Number, required: true, default: 0 },
    out: { type: Boolean, required: true, default: false },
  },
  { _id: false }
);

const bowlerStatSchema = new mongoose.Schema(
  {
    playerId: { type: String, required: true },
    legalBalls: { type: Number, required: true, default: 0 },
    runs: { type: Number, required: true, default: 0 },
    wickets: { type: Number, required: true, default: 0 },
  },
  { _id: false }
);

const inningsStatsSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    cycleId: { type: Number, required: true },
    innings: { type: Number, enum: [1, 2], required: true },
    battingTeamId: { type: String, required: true },
    bowlingTeamId: { type: String, required: true },
    runs: { type: Number, required: true, default: 0 },
    wickets: { type: Number, required: true, default: 0 },
    legalBalls: { type: Number, required: true, default: 0 },
    extras: { type: Number, required: true, default: 0 },
    batterStats: { type: [batterStatSchema], default: [] },
    bowlerStats: { type: [bowlerStatSchema], default: [] },
    status: { type: String, enum: ['in_progress', 'complete'], default: 'in_progress' },
  },
  {
    collection: 'inningsStats',
    versionKey: false,
    minimize: false,
  }
);

inningsStatsSchema.index(
  { matchId: 1, cycleId: 1, innings: 1 },
  { unique: true, name: 'uniq_match_cycle_innings' }
);

const predictionSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    cycleId: { type: Number, required: true },
    innings: { type: Number, enum: [1, 2], required: true },
    over: { type: Number, min: 1, max: 20, required: true },
    userId: { type: String, required: true },
    bucket: { type: String, enum: ['0-5', '6-10', '11+'], required: true },
    status: { type: String, enum: ['pending', 'scored', 'void'], default: 'pending', required: true },
    actualRuns: { type: Number, default: null },
    points: { type: Number, default: null },
    createdAt: { type: Date, default: () => new Date(), required: true },
    scoredAt: { type: Date, default: null },
  },
  {
    collection: 'predictions',
    versionKey: false,
    minimize: false,
  }
);

predictionSchema.index(
  { matchId: 1, cycleId: 1, innings: 1, over: 1, userId: 1 },
  { unique: true, name: 'uniq_prediction_per_user_over' }
);
predictionSchema.index(
  { matchId: 1, cycleId: 1, status: 1, innings: 1, over: 1 },
  { name: 'idx_prediction_settlement' }
);

const overResultSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    cycleId: { type: Number, required: true },
    innings: { type: Number, enum: [1, 2], required: true },
    over: { type: Number, min: 1, max: 20, required: true },
    runs: { type: Number, required: true, default: 0 },
    status: { type: String, enum: ['complete', 'void'], required: true },
    completedAtSeq: { type: Number, required: true },
    settled: { type: Boolean, default: false, required: true },
    settledAt: { type: Date, default: null },
  },
  {
    collection: 'overResults',
    versionKey: false,
    minimize: false,
  }
);

overResultSchema.index(
  { matchId: 1, cycleId: 1, innings: 1, over: 1 },
  { unique: true, name: 'uniq_over_result' }
);
overResultSchema.index({ settled: 1, completedAtSeq: 1 }, { name: 'idx_over_result_unsettled' });

const messageSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    userId: { type: String, required: true },
    displayName: { type: String, required: true },
    text: { type: String, required: true, minlength: 1, maxlength: 300 },
    createdAt: { type: Date, default: () => new Date(), required: true },
    moderationDecision: {
      allowed: { type: Boolean, required: true },
      reasonCode: { type: String, required: true },
      source: { type: String, enum: ['ai', 'local', 'test'], default: 'ai' },
    },
  },
  {
    collection: 'messages',
    versionKey: false,
    minimize: false,
  }
);

messageSchema.index({ matchId: 1, createdAt: 1, _id: 1 }, { name: 'idx_messages_match_time' });

const moderationMetricSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    day: { type: String, required: true },
    reasonCode: { type: String, required: true },
    count: { type: Number, required: true, default: 0 },
  },
  {
    collection: 'moderationMetrics',
    versionKey: false,
    minimize: false,
  }
);

moderationMetricSchema.index(
  { matchId: 1, day: 1, reasonCode: 1 },
  { unique: true, name: 'uniq_moderation_metric' }
);

const outboxSchema = new mongoose.Schema(
  {
    eventId: { type: String, required: true },
    matchId: { type: String, required: true },
    kind: { type: String, required: true },
    payload: { type: mongoose.Schema.Types.Mixed, required: true },
    status: {
      type: String,
      enum: ['pending', 'claimed', 'published', 'failed'],
      default: 'pending',
      required: true,
    },
    attempts: { type: Number, default: 0, required: true },
    nextAttemptAt: { type: Date, default: () => new Date(), required: true },
    claimedUntil: { type: Date, default: null },
    claimToken: { type: String, default: null },
    createdAt: { type: Date, default: () => new Date(), required: true },
  },
  {
    collection: 'outbox',
    versionKey: false,
    minimize: false,
  }
);

outboxSchema.index({ eventId: 1 }, { unique: true, name: 'uniq_outbox_event' });
outboxSchema.index(
  { status: 1, nextAttemptAt: 1, claimedUntil: 1 },
  { name: 'idx_outbox_dispatch' }
);
// Auto-clean only PUBLISHED outbox rows after 24h to preserve free-tier Atlas storage
// (NEVER TTL the authoritative `balls` collection!)
outboxSchema.index(
  { createdAt: 1 },
  {
    name: 'ttl_outbox_published_24h',
    expireAfterSeconds: 86400,
    partialFilterExpression: { status: 'published' },
  }
);

const aiJobSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    kind: { type: String, enum: ['commentary', 'summary'], required: true },
    targetKey: { type: String, required: true },
    seq: { type: Number, default: null },
    summaryKey: { type: String, default: null },
    status: {
      type: String,
      enum: ['pending', 'claimed', 'done', 'fallback', 'failed'],
      default: 'pending',
      required: true,
    },
    attempts: { type: Number, default: 0, required: true },
    nextAttemptAt: { type: Date, default: () => new Date(), required: true },
    claimedUntil: { type: Date, default: null },
    claimToken: { type: String, default: null },
    output: { type: mongoose.Schema.Types.Mixed, default: null },
    errorCode: { type: String, default: null },
    createdAt: { type: Date, default: () => new Date(), required: true },
    updatedAt: { type: Date, default: () => new Date(), required: true },
  },
  {
    collection: 'aiJobs',
    versionKey: false,
    minimize: false,
  }
);

aiJobSchema.index(
  { kind: 1, matchId: 1, targetKey: 1 },
  { unique: true, name: 'uniq_ai_job_target' }
);
aiJobSchema.index(
  { status: 1, nextAttemptAt: 1, claimedUntil: 1 },
  { name: 'idx_ai_jobs_claim' }
);
// Auto-clean finished AI job docs after 24h (commentary text is already persisted on `balls`)
aiJobSchema.index(
  { updatedAt: 1 },
  {
    name: 'ttl_ai_jobs_finished_24h',
    expireAfterSeconds: 86400,
    partialFilterExpression: { status: { $in: ['done', 'fallback', 'failed'] } },
  }
);

const summarySchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    cycleId: { type: Number, required: true },
    innings: { type: Number, enum: [1, 2], required: true },
    asOfSeq: { type: Number, required: true },
    highlights: { type: [String], required: true },
    source: { type: String, enum: ['ai', 'fallback'], required: true },
    createdAt: { type: Date, default: () => new Date(), required: true },
  },
  {
    collection: 'summaries',
    versionKey: false,
    minimize: false,
  }
);

summarySchema.index(
  { matchId: 1, cycleId: 1, innings: 1 },
  { unique: true, name: 'uniq_summary_innings' }
);

const simulatorCommandSchema = new mongoose.Schema(
  {
    commandId: { type: String, required: true },
    matchId: { type: String, required: true },
    status: {
      type: String,
      enum: ['pending', 'processed', 'failed'],
      default: 'pending',
      required: true,
    },
    requestedBy: { type: String, required: true },
    resultSeq: { type: Number, default: null },
    createdAt: { type: Date, default: () => new Date(), required: true },
    processedAt: { type: Date, default: null },
  },
  {
    collection: 'simulatorCommands',
    versionKey: false,
    minimize: false,
  }
);

simulatorCommandSchema.index({ commandId: 1 }, { unique: true, name: 'uniq_simulator_command' });
simulatorCommandSchema.index(
  { matchId: 1, status: 1, createdAt: 1 },
  { name: 'idx_simulator_commands_pending' }
);

const writerLeaseSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    ownerId: { type: String, required: true },
    epoch: { type: Number, required: true, default: 1 },
    leaseUntil: { type: Date, required: true },
    updatedAt: { type: Date, default: () => new Date(), required: true },
  },
  {
    collection: 'writerLeases',
    versionKey: false,
    minimize: false,
  }
);

export const MatchModel = mongoose.models.Match || mongoose.model('Match', matchSchema);
export const BallModel = mongoose.models.Ball || mongoose.model('Ball', ballSchema);
export const MatchCycleModel =
  mongoose.models.MatchCycle || mongoose.model('MatchCycle', matchCycleSchema);
export const InningsStatsModel =
  mongoose.models.InningsStats || mongoose.model('InningsStats', inningsStatsSchema);
export const PredictionModel =
  mongoose.models.Prediction || mongoose.model('Prediction', predictionSchema);
export const OverResultModel =
  mongoose.models.OverResult || mongoose.model('OverResult', overResultSchema);
export const MessageModel = mongoose.models.Message || mongoose.model('Message', messageSchema);
export const ModerationMetricModel =
  mongoose.models.ModerationMetric ||
  mongoose.model('ModerationMetric', moderationMetricSchema);
export const OutboxModel = mongoose.models.Outbox || mongoose.model('Outbox', outboxSchema);
export const AiJobModel = mongoose.models.AiJob || mongoose.model('AiJob', aiJobSchema);
export const SummaryModel = mongoose.models.Summary || mongoose.model('Summary', summarySchema);
export const SimulatorCommandModel =
  mongoose.models.SimulatorCommand ||
  mongoose.model('SimulatorCommand', simulatorCommandSchema);
export const WriterLeaseModel =
  mongoose.models.WriterLease || mongoose.model('WriterLease', writerLeaseSchema);

export const ALL_MODELS = [
  UserModel,
  MatchModel,
  BallModel,
  MatchCycleModel,
  InningsStatsModel,
  PredictionModel,
  OverResultModel,
  MessageModel,
  ModerationMetricModel,
  OutboxModel,
  AiJobModel,
  SummaryModel,
  SimulatorCommandModel,
  WriterLeaseModel,
];
