/**
 * Fictional, clearly labeled simulated T20 teams (PDF p. 9).
 * Each team has 11 players with at least 6 bowling options so the
 * max-4-overs and no-consecutive-overs constraints always have valid choices.
 */
export const DEMO_MATCH_ID = 'demo';
export const DEMO_MATCH_NAME = 'Azure Strikers vs Ember Titans (Simulated T20)';

export const SIMULATED_TEAMS = [
  {
    id: 'azr',
    name: 'Azure Strikers',
    shortName: 'AZR',
    color: '#0D9488',
    roster: [
      { id: 'azr-1', name: 'Aarav Mehta', role: 'batter' },
      { id: 'azr-2', name: 'Kabir Nair', role: 'batter' },
      { id: 'azr-3', name: 'Rohan Kulkarni', role: 'batter' },
      { id: 'azr-4', name: 'Vikram Deshmukh', role: 'keeper' },
      { id: 'azr-5', name: 'Dev Patel', role: 'allrounder' },
      { id: 'azr-6', name: 'Siddharth Rao', role: 'allrounder' },
      { id: 'azr-7', name: 'Nikhil Verma', role: 'allrounder' },
      { id: 'azr-8', name: 'Arjun Menon', role: 'bowler' },
      { id: 'azr-9', name: 'Pranav Joshi', role: 'bowler' },
      { id: 'azr-10', name: 'Karan Iyer', role: 'bowler' },
      { id: 'azr-11', name: 'Sameer Bhat', role: 'bowler' },
    ],
  },
  {
    id: 'emb',
    name: 'Ember Titans',
    shortName: 'EMB',
    color: '#D97706',
    roster: [
      { id: 'emb-1', name: 'Asha Reddy', role: 'batter' },
      { id: 'emb-2', name: 'Meera Kapoor', role: 'batter' },
      { id: 'emb-3', name: 'Ishaan Sharma', role: 'batter' },
      { id: 'emb-4', name: 'Zoya Khan', role: 'keeper' },
      { id: 'emb-5', name: 'Tara Sen', role: 'allrounder' },
      { id: 'emb-6', name: 'Harsh Malhotra', role: 'allrounder' },
      { id: 'emb-7', name: 'Riya Bose', role: 'allrounder' },
      { id: 'emb-8', name: 'Yash Choudhary', role: 'bowler' },
      { id: 'emb-9', name: 'Ananya Das', role: 'bowler' },
      { id: 'emb-10', name: 'Varun Gill', role: 'bowler' },
      { id: 'emb-11', name: 'Neha Pillai', role: 'bowler' },
    ],
  },
];

export function buildPlayerDirectory(teams = SIMULATED_TEAMS) {
  const map = new Map();
  for (const team of teams) {
    for (const player of team.roster) {
      map.set(player.id, { ...player, teamId: team.id, teamShortName: team.shortName });
    }
  }
  return map;
}

export function getEligibleBowlerIds(team) {
  return team.roster
    .filter((p) => p.role === 'bowler' || p.role === 'allrounder')
    .map((p) => p.id);
}
