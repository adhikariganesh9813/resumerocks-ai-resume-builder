# ResumeRocks — AI Resume Builder

**Live demo:** [mediumblue-caterpillar-247731.hostingersite.com](https://mediumblue-caterpillar-247731.hostingersite.com/)

A full-stack web app that turns a candidate's saved profile and a target job description into a **tailored, ATS-friendly resume and cover letter** using an LLM, with export to **PDF and DOCX**.

I built it to learn core AI-engineering skills hands-on: structured-output prompting, prompt design for controlled rewriting, and guardrails that stop an LLM from inventing facts.

<p align="center">
  <img src="resumerocks-screenshot.webp" alt="ResumeRocks landing page: tailor your resume to every job" width="100%"/>
</p>

## Features

- **Import instead of typing.** Fill the profile from a **LinkedIn profile PDF**, the **LinkedIn data archive (.zip)**, an existing **resume (PDF/DOCX)** or pasted text. The ZIP is parsed field by field; PDFs and Word files are structured by the LLM and every employer, school, certification and skill is checked against the source text. A guided **Import from LinkedIn** pop-up links straight to the user's own LinkedIn profile and shows where *Save to PDF* is; the import merges into the profile (keeping what the user already has) and saves.
- **Continue with LinkedIn** (OpenID Connect) for sign-up/sign-in, pre-filling name and email. LinkedIn's API gives outside apps only name, email and photo, so work history comes from the exports above.
- **Two resume types that actually differ.**
  - `basic_match` — polish only: grammar, spelling, tense, weak openings. Same content, same order, no job keywords added.
  - `max_match` — aggressive tailoring: every bullet rebuilt around the posting's keywords, bullets re-ranked by relevance and weak ones trimmed, skills/projects/coursework selected and ordered for the job.
- **Guardrails against hallucination.** Titles, companies, dates and education never pass through the model. Every rewritten bullet must cite the original it came from; a rewrite that introduces a number the original never stated is reverted; skills and technologies are filtered against the profile.
- **Cover letter** written from the finished resume, told which posting requirements are gaps so it never claims them.
- **Convenience:** "still to fill in" checklist, unsaved-changes guard, Ctrl+S / Ctrl+Enter, remembered resume type, recent applications, one-click "try the other mode".
- **Export** to PDF (PDFKit) and Word (docx). JWT auth with bcrypt; per-user rate limits on AI endpoints.

## Architecture

```mermaid
flowchart TB
    U["User (browser)<br/>HTML · CSS · JS"] -->|REST / JSON| API
    subgraph API["Express 5 API · Node.js"]
        R["Routes: auth · profile · generation · health"] --> C["Controllers"] --> S["Services"]
        S --> P["Prompt builders<br/>resume · cover letter"]
    end
    S --> DB[("MySQL<br/>users · profiles · generations")]
    P --> LLM["DeepSeek LLM<br/>(JSON mode)"]
    S --> EXP["PDF (PDFKit) · DOCX export"]
```

## How a resume is generated

1. Load the user's saved profile from MySQL.
2. Build a prompt from the profile, the job description and the chosen tailoring level.
3. Call the LLM in JSON mode with a level-specific temperature.
4. Validate the response: required fields present, no invented titles or skills, untouched sections preserved.
5. Render the result to the ATS template, save it to history, and export to PDF or DOCX on request.

## Tech stack

Node.js · Express 5 · MySQL (mysql2) · DeepSeek API · JWT · bcrypt · PDFKit · docx · vanilla HTML/CSS/JS · deployed on Hostinger

## Run locally

```bash
npm install
cp .env.example .env   # fill in MySQL, JWT secret, DeepSeek key (LinkedIn optional)
npm start              # http://localhost:3000 — schema upgrades run automatically
npm test               # unit tests, no database needed
npm run test:integration   # end-to-end against an EMPTY test database
```

## Roadmap

- Embedding-based resume ↔ job-description match score (cosine similarity implemented from scratch)

---
Built by [Ganesh Adhikari](https://www.linkedin.com/in/adganesh) · [Portfolio](https://adhikariganesh9813.github.io)
