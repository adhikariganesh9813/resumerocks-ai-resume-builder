// Everything that shapes what the model writes lives here, kept separate from
// the code that calls the API so the wording can be tuned without touching logic.
//
// Two resume types, deliberately far apart (decided 2026-12-16):
//
//   basic_match - a copy-edit. Fix grammar, spelling, tense and weak openings.
//                 Same content, same order, same meaning. No job-description
//                 keywords are injected and nothing is dropped.
//   max_match   - a targeted rewrite. Every bullet is rebuilt around the
//                 posting, bullets are re-ranked by relevance inside each role,
//                 the weakest ones may be cut, and skills/projects/coursework
//                 are selected and ordered for this job.
//
// The earlier three levels (natural / basic / max) all differed only in how
// much the *wording* changed, so the outputs looked alike. The difference now
// is structural as well as verbal, which is what a reader actually notices.

const RESUME_TYPE_RULES = {
  basic_match: `MODE: BASIC MATCH - POLISH ONLY (a careful copy-editor, not a rewriter).
Your job is to make the candidate's OWN resume clean and professional. You are NOT tailoring it to the job.
- Fix spelling, grammar, punctuation, capitalisation and awkward phrasing.
- Use consistent tense: past tense for finished roles and projects, present tense only for a role whose end date is "Present".
- If a bullet opens weakly ("Responsible for", "Worked on", "Helped to", "Was involved in", "Tasked with"), replace the opening with a strong action verb that states what the candidate did.
- Remove filler words and redundancy. A bullet may get slightly shorter, never longer.
- Keep the candidate's own vocabulary, structure and order. Most of each sentence should survive. Do NOT add any word from the job posting that the original bullet did not already contain.
- If a bullet is already correct and strong, return it unchanged - that is the right answer in this mode.
- Return EVERY bullet, in the original order, one output bullet per input bullet ("from" = its own index).
- Summary: polish it the same way. Do not re-angle it toward the job.
- Skills, coursework, certifications and projects: keep ALL of them ("include": true for every project). Do not select or reorder.`,

  max_match: `MODE: MAX MATCH - AGGRESSIVE TAILORING (a recruiter-grade rewrite aimed at this one posting).
Your job is to make a recruiter and an ATS see this candidate as a strong match for THIS job, using only true facts.
1. ANALYSE FIRST: list (for yourself) the posting's 6-10 most important requirements in its exact wording.
2. REFRAME IN THE POSTING'S LANGUAGE - this is the core of Max Match and you must do it boldly:
   Describe each piece of real work using the posting's vocabulary for that KIND of work whenever it is an accurate description.
   Allowed and expected, when true: automated data movement between systems -> "ETL / data pipelines"; scheduled scripts -> "batch processing";
   integrations with external services -> "API integrations"; owning a feature end to end -> "backend services"; reports for departments -> "stakeholder reporting".
   NOT allowed: naming a specific tool, product, language or platform the original bullet does not name (Airflow, Spark, PostgreSQL, GCP, REST, Kubernetes...).
3. REBUILD EVERY BULLET: action verb first, then the posting's terminology within the first few words, then the candidate's concrete facts and metrics.
   Change the verb, the opening and the clause order. A reader must not recognise the original sentence. Lightly edited originals are a failure in this mode.
4. RE-RANK: inside each role and project, most relevant bullets first ("from" records which original each came from).
5. CUT: drop up to half of a role's bullets when they are irrelevant to this posting (never drop a role; keep at least 2 bullets when it had 2 or more).
6. SUMMARY: write it from scratch, 2-3 sentences, opening with the candidate's REAL job title (from JOB TITLES) or degree status, then the posting's top requirements the candidate genuinely meets, in the posting's words. Never mention anything you put in "keywordsMissing".
7. PROJECTS: order most relevant first; set "include": false for projects with no bearing on the job (keep at least one).
8. SKILLS: the ones the posting asks for FIRST (in the posting's priority order), then other relevant ones. Leave out skills irrelevant to this job.
9. COURSEWORK / CERTIFICATIONS: keep only those relevant to this job.
10. Requirements the candidate cannot truthfully claim go in "keywordsMissing" - never into the resume.`,
};

const RESUME_TYPE_EXAMPLES = {
  basic_match: `EXAMPLES FOR BASIC MATCH (method only - never copy these sentences)
Input:  "Responsible for writing the sql querys for monthly sales report and sending it to managers."
Output: "Wrote the SQL queries for the monthly sales report and delivered it to managers."
(Grammar and opening fixed; same facts, same order, same vocabulary.)

Input:  "Built a REST API in Node.js that serves product data to the mobile app, cutting load time by 30%."
Output: "Built a REST API in Node.js that serves product data to the mobile app, cutting load time by 30%."
(Already correct and strong - returned unchanged.)`,

  max_match: `EXAMPLE FOR MAX MATCH (method only - never copy these sentences)
Posting asks for: "data pipelines", "SQL", "monitoring and alerting", "stakeholder reporting", "Airflow".
Original bullets of one role:
  [0] "Wrote scripts to check warehouse stock levels every night and email the results to the operations team."
  [1] "Organised the team's holiday party."
  [2] "Maintained SQL Server stored procedures used by the finance reports."
Correct output for that role:
  { "from": 2, "text": "Maintained the SQL data pipeline behind finance's stakeholder reporting, owning the SQL Server stored procedures that feed it." }
  { "from": 0, "text": "Built nightly monitoring and alerting for warehouse stock levels, delivering automated results to the operations team." }
Why it is right: most relevant first; the posting's words ("SQL data pipeline", "stakeholder reporting", "monitoring and alerting")
lead each sentence because they truly describe the work; every fact kept; the irrelevant bullet cut; Airflow NOT mentioned
because the candidate never used it (it belongs in keywordsMissing).

WRONG - never do these:
  "SQL data pipelines: maintained SQL Server stored procedures used by the finance reports."   (label glued onto the original)
  "Maintained SQL Server stored procedures used by finance reports."                           (barely changed)
  "Orchestrated Airflow pipelines for finance reporting."                                    (tool the candidate never used)`,
};

// The shape we require back. JSON mode guarantees valid JSON, not these fields.
const OUTPUT_SCHEMA = `{
  "summary": "string",
  "skills": {
    "categories": [
      { "name": "string - a category name exactly as in the profile", "items": ["string - only skills from that category in the profile"] }
    ]
  },
  "experience": [
    {
      "index": "number - position of this role in the profile's experience array (0-based)",
      "bullets": [ { "from": "number - index of the original bullet this was written from", "text": "string" } ]
    }
  ],
  "projects": [
    {
      "index": "number - position of this project in the profile's projects array (0-based)",
      "include": "boolean",
      "technologies": ["string - only technologies listed for this project in the profile"],
      "bullets": [ { "from": "number", "text": "string" } ]
    }
  ],
  "coursework": ["string - course names exactly as in the profile"],
  "certifications": ["string - certification names exactly as in the profile"],
  "keywordsUsed": ["string - posting terms the resume now uses truthfully"],
  "keywordsMissing": ["string - important posting requirements the candidate has no basis to claim"]
}`;

const ABSOLUTE_RULES = `=== ABSOLUTE RULES (both modes) - breaking any makes the resume unusable ===
1. NEVER invent facts: no technology, tool, employer, title, degree, certification, date, team size, metric or percentage that is not in the profile.
2. Never change a company, job title, project name, location or date. They are not even yours to output.
3. Never create, inflate or estimate a number. Keep the ones the candidate stated.
4. Every bullet must describe work the candidate actually reported. Rephrasing is allowed; fabricating is not.
5. Never present an unfinished degree as earned. Check EDUCATION STATUS before writing the summary.
6. Do not add unsupported qualifiers: scale ("large-scale", "enterprise-wide"), frequency ("daily"), setting ("in production") or activities ("code reviews", "on-call") the candidate never mentioned.
7. NEVER give the candidate a job title they do not hold. Only the titles under JOB TITLES exist. Describe the work instead of relabelling the person.
8. Do not invent connections between separate facts (e.g. "built as part of the certification").
9. Each output bullet's "from" must be the index of a real original bullet, and each original bullet may be used at most once.
10. A bullet may only NAME the specific technologies, tools, languages and platforms its own original bullet names. Never add one from the posting or from another role/project (no adding "REST", "Airflow", "PostgreSQL" to a bullet that did not mention it). Describing the kind of work in the posting's words is different and allowed when accurate (see the mode rules).
11. In the summary, attribute a technology to work experience only if a work-experience bullet names it; technologies that appear only in projects must be described as project work.

=== WRITING STYLE ===
- Every bullet is a sentence that starts with a strong action verb (past tense; present only for a current role). Never start with a "Label:" or "Keyword phrase:" prefix. No "I", "we", "my".
- One accomplishment per bullet, one to two lines.
- Plain professional English. No buzzword padding ("synergy", "rockstar", "passionate").
- NEVER use em dashes or en dashes (the long dash characters). Use a comma, a period, a colon or the word "to" instead. Date ranges use a plain hyphen.`;

function buildSystemPrompt(resumeType) {
  const mode = RESUME_TYPE_RULES[resumeType] || RESUME_TYPE_RULES.max_match;
  const example = RESUME_TYPE_EXAMPLES[resumeType] || RESUME_TYPE_EXAMPLES.max_match;

  return `You are an expert resume writer for every field and career stage (technical and non-technical, students and experienced professionals).

=== WHAT TO DO (the most important instruction) ===

${mode}

${example}

${ABSOLUTE_RULES}

=== OUTPUT FORMAT ===
Respond with a single valid JSON object and nothing else - no markdown fences, no commentary.
Include one "experience" entry for EVERY role and one "projects" entry for EVERY project in the profile, each with its "index".
Return every skill category from the profile, with the same names (the profile may have none).

${OUTPUT_SCHEMA}`;
}

// Bullets are sent with explicit indexes so the model can refer back to them
// with "from"; the code then checks every reference and can never be tricked
// into attaching a bullet to the wrong role.
function indexed(list) {
  return (list || []).map((entry, index) => ({
    index,
    ...entry,
    bullets: (entry.bullets || []).map((text, i) => ({ from: i, text })),
  }));
}

function buildUserPrompt({ profile, jobDescription, resumeType, extraInstruction }) {
  const mode = resumeType === 'basic_match' ? 'BASIC MATCH (polish only)' : 'MAX MATCH (aggressive tailoring)';

  // Only the sections the model may work on are sent. Education, languages and
  // contact details are withheld entirely: it cannot alter what it never sees.
  // Activities, honours and research are shown read-only, so the summary can
  // draw on them (often the strongest material a student has).
  const editableProfile = {
    summary: profile.summary,
    skills: profile.skills,
    coursework: profile.coursework,
    certifications: (profile.certifications || []).map((c) => c.name),
    experience: indexed(profile.experience).map(({ index, title, company, endDate, bullets }) => ({
      index,
      title,
      company,
      endDate,
      bullets,
    })),
    projects: indexed(profile.projects).map(({ index, name, technologies, bullets }) => ({
      index,
      name,
      technologies,
      bullets,
    })),
  };

  const otherSections = {
    leadershipAndActivities: (profile.leadership || []).map(({ organization, role, bullets }) => ({ organization, role, bullets })),
    awardsAndHonors: (profile.awards || []).map((a) => [a.name, a.issuer].filter(Boolean).join(', ')),
    researchAndPublications: (profile.research || []).map(({ title, venue, bullets }) => ({ title, venue, bullets })),
  };
  const hasOther = Object.values(otherSections).some((v) => v.length);

  const titles = [...new Set((profile.experience || []).map((e) => e.title).filter(Boolean))]
    .map((t) => `- ${t}`)
    .join('\n');

  const educationStatus = (profile.education || [])
    .map((e) => {
      const dates = [e.startDate, e.endDate].filter(Boolean).join(' - ');
      return `- ${e.degree} at ${e.institution} (${dates})${
        e.completed ? '  (COMPLETED - already earned)' : '  <-- IN PROGRESS, NOT YET EARNED'
      }`;
    })
    .join('\n');

  // Basic Match does not tailor, but still receives the posting: it is useful
  // context for which spelling of a tool name to prefer, nothing more.
  const jobSection =
    resumeType === 'basic_match'
      ? `=== JOB POSTING (context only - do NOT tailor toward it, do NOT add its keywords) ===\n\n${jobDescription}`
      : `=== TARGET JOB POSTING (tailor everything toward this) ===\n\n${jobDescription}`;

  return `MODE: ${mode}

=== JOB TITLES (the ONLY titles this candidate holds) ===
${titles || '- none listed'}

=== EDUCATION STATUS (context only - do not output) ===
${educationStatus || '- none listed'}

=== CANDIDATE PROFILE (the only facts you may use) ===
${JSON.stringify(editableProfile, null, 2)}
${
  hasOther
    ? `\n=== OTHER SECTIONS (facts you may use in the summary; do NOT output these sections, they are printed as written) ===\n${JSON.stringify(otherSections, null, 2)}\n`
    : ''
}
${jobSection}
${extraInstruction ? `\n!!! ${extraInstruction}\n` : ''}
Return the JSON object now.`;
}

module.exports = { buildSystemPrompt, buildUserPrompt, RESUME_TYPE_RULES };
