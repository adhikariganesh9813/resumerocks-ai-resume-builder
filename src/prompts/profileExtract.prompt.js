// Turns the text of a LinkedIn profile PDF or an existing resume into the
// ResumeProfile shape the profile form uses. This is extraction, not writing:
// the model copies what is there and never improves or invents.

const OUTPUT_SCHEMA = `{
  "personalInfo": {
    "fullName": "string",
    "email": "string",
    "phone": "string",
    "location": "string - e.g. 'Austin, TX'",
    "linkedin": "string - profile URL, e.g. 'linkedin.com/in/name'",
    "github": "string - GitHub URL if present"
  },
  "summary": "string - the About / Summary / Profile paragraph, verbatim",
  "skills": {
    "programmingLanguages": ["string - programming, query and markup languages only (Python, Java, SQL, HTML...)"],
    "frameworksTools": ["string - every other technical skill: frameworks, libraries, databases, cloud, tools, methods"]
  },
  "education": [
    {
      "institution": "string",
      "location": "string",
      "degree": "string - degree and field, e.g. 'Master of Science in Computer Science'",
      "gpa": "string",
      "startDate": "string - 'Month YYYY' or 'YYYY' as written",
      "endDate": "string - as written; 'Present' if ongoing",
      "completed": "boolean - false if the text says expected/present/ongoing or the end date is in the future"
    }
  ],
  "certifications": [ { "name": "string", "issuer": "string" } ],
  "coursework": ["string"],
  "experience": [
    {
      "company": "string",
      "location": "string",
      "title": "string",
      "startDate": "string - 'Month YYYY' as written",
      "endDate": "string - as written, or 'Present'",
      "bullets": ["string - one achievement or responsibility per item"]
    }
  ],
  "projects": [
    {
      "name": "string",
      "link": "string",
      "technologies": ["string - only technologies the text names for this project"],
      "bullets": ["string"]
    }
  ],
  "languages": [
    { "name": "string", "proficiency": "one of: Native, Fluent, Advanced, Business, Intermediate, Basic" }
  ]
}`;

const SYSTEM_PROMPT = `You extract structured resume data from the text of a LinkedIn profile export or a resume.

RULES
1. Copy, never invent. Every value must come from the text. If something is not in the text, use "" or [].
2. Keep the candidate's own wording for summary and bullets. You may only split a paragraph into separate bullets at sentence or line boundaries, and remove bullet symbols.
3. Experience: one entry per role. If one company lists several titles, make one entry per title. Ignore LinkedIn's computed durations like "(2 years 3 months)".
4. Dates: keep the month and year as written ("September 2023"). Use "Present" for current roles.
5. Skills: sort each skill into exactly one of the two lists. Do not add skills that are only implied.
6. Languages (spoken languages, not programming): map LinkedIn levels - "Native or bilingual" -> Native, "Full professional" -> Fluent, "Professional working" -> Business, "Limited working" -> Intermediate, "Elementary" -> Basic.
7. LinkedIn PDFs have a sidebar ("Contact", "Top Skills", "Languages", "Certifications", "Honors-Awards") followed by the main profile, and page footers like "Page 1 of 3". Use the sidebar data, ignore page footers.
8. Ignore recommendations, volunteer causes, interests and anything that is not resume data.

Respond with a single valid JSON object matching this schema exactly - no markdown, no commentary:

${OUTPUT_SCHEMA}`;

function buildUserPrompt({ text, sourceLabel }) {
  return `SOURCE: ${sourceLabel}

=== TEXT ===
${text}
=== END TEXT ===

Return the JSON object now.`;
}

module.exports = { SYSTEM_PROMPT, buildUserPrompt };
