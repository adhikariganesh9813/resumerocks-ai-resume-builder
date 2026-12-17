// AI match score out of 10 for a generated resume against its job posting.
//
// The AI scores four areas; the overall is a fixed weighted average of them,
// computed here, so it is consistent and explainable. Scoring runs at
// temperature 0 so the same resume and posting give (nearly) the same score.

const deepseek = require('./deepseek.service');
const matchScorePrompt = require('../prompts/matchScore.prompt');
const { renderResumeText } = require('./resumeRender.service');
const { noLongDashesDeep } = require('./dashes');

const WEIGHTS = { skills: 0.35, experience: 0.35, education: 0.1, keywords: 0.2 };

const LABELS = [
  [8.5, 'Excellent match'],
  [7, 'Strong match'],
  [5.5, 'Fair match'],
  [4, 'Weak match'],
  [0, 'Poor match'],
];

// Clamp to 0..10 and round to the nearest half point.
function areaScore(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.round(Math.min(10, Math.max(0, n)) * 2) / 2;
}

function shortList(value, max) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v) => typeof v === 'string' && v.trim())
    .map((v) => v.trim().slice(0, 200))
    .slice(0, max);
}

function labelFor(overall) {
  return LABELS.find(([min]) => overall >= min)[1];
}

// Turns the model's answer into a report, or throws if it is unusable.
function normalizeReport(ai) {
  const breakdown = {};
  for (const key of Object.keys(WEIGHTS)) {
    const score = areaScore(ai && ai[key]);
    if (score === null) {
      const err = new Error(`Match score response is missing "${key}".`);
      err.retryable = true;
      throw err;
    }
    breakdown[key] = score;
  }

  const weighted = Object.entries(WEIGHTS).reduce((sum, [key, w]) => sum + breakdown[key] * w, 0);
  const overall = Math.round(weighted * 10) / 10;

  return noLongDashesDeep({
    overall,
    label: labelFor(overall),
    breakdown,
    strengths: shortList(ai.strengths, 4),
    gaps: shortList(ai.gaps, 4),
    verdict: typeof ai.verdict === 'string' ? ai.verdict.trim().slice(0, 300) : '',
  });
}

async function scoreResume(resume, jobDescription) {
  const ask = () =>
    deepseek.chatJson({
      system: matchScorePrompt.SYSTEM_PROMPT,
      user: matchScorePrompt.buildUserPrompt({ resumeText: renderResumeText(resume), jobDescription }),
      temperature: 0,
      timeoutMs: 60000,
    });

  let response = await ask();
  let report;
  try {
    report = normalizeReport(response.json);
  } catch (err) {
    if (!err.retryable) throw err;
    response = await ask();
    report = normalizeReport(response.json);
  }
  return { report, usage: response.usage };
}

module.exports = { scoreResume, _internal: { normalizeReport, areaScore, labelFor, WEIGHTS } };
