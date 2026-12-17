const { query, withTransaction } = require('../config/db');
const { sanitizeProfile, SKILL_CATEGORIES } = require('./profileShape');
const migrations = require('../config/migrate');

// The optional sections and free skill categories need migration 003. If it
// could not run on this database, profiles keep working the old way.
const sectionsReady = () => migrations.state.sectionsReady;

const idList = (ids) => ids.map(() => '?').join(',');

async function childRows(sql, ids) {
  return ids.length ? query(sql.replace('(?)', `(${idList(ids)})`), ids) : [];
}

async function getProfileRow(userId) {
  const rows = await query('SELECT * FROM profiles WHERE user_id = ?', [userId]);
  if (rows.length === 0) {
    // Older accounts (or a failed signup) may not have a profile row yet.
    const result = await query('INSERT INTO profiles (user_id) VALUES (?)', [userId]);
    return { id: result.insertId, user_id: userId };
  }
  return rows[0];
}

// Returns the full ResumeProfile shape the frontend form expects.
async function getProfile(userId) {
  const profile = await getProfileRow(userId);
  const profileId = profile.id;

  const [skills, education, certifications, coursework, experience, projects, languages] =
    await Promise.all([
      query('SELECT category, value FROM skills WHERE profile_id = ? ORDER BY id', [profileId]),
      query(
        'SELECT institution, location, degree, gpa, start_date, end_date, completed FROM education WHERE profile_id = ? ORDER BY id',
        [profileId]
      ),
      query('SELECT name, issuer FROM certifications WHERE profile_id = ? ORDER BY id', [profileId]),
      query('SELECT course_name FROM coursework WHERE profile_id = ? ORDER BY id', [profileId]),
      query(
        'SELECT id, company, location, title, start_date, end_date FROM experience WHERE profile_id = ? ORDER BY id',
        [profileId]
      ),
      query('SELECT id, name, link FROM projects WHERE profile_id = ? ORDER BY id', [profileId]),
      query('SELECT name, proficiency FROM languages WHERE profile_id = ? ORDER BY id', [profileId]),
    ]);

  const ready = sectionsReady();
  const [leadership, awards, research] = ready
    ? await Promise.all([
        query(
          'SELECT id, organization, role, location, start_date, end_date FROM leadership WHERE profile_id = ? ORDER BY id',
          [profileId]
        ),
        query('SELECT name, issuer, award_date FROM awards WHERE profile_id = ? ORDER BY id', [profileId]),
        query('SELECT id, title, venue, pub_date, link FROM research WHERE profile_id = ? ORDER BY id', [profileId]),
      ])
    : [[], [], []];
  const [leadershipBullets, researchBullets] = await Promise.all([
    childRows(
      'SELECT leadership_id, bullet_text FROM leadership_bullets WHERE leadership_id IN (?) ORDER BY id',
      leadership.map((e) => e.id)
    ),
    childRows(
      'SELECT research_id, bullet_text FROM research_bullets WHERE research_id IN (?) ORDER BY id',
      research.map((e) => e.id)
    ),
  ]);

  // Categories in the order they were first saved.
  const categoryNames = [];
  skills.forEach((row) => {
    if (!categoryNames.includes(row.category)) categoryNames.push(row.category);
  });

  const experienceIds = experience.map((e) => e.id);
  const projectIds = projects.map((p) => p.id);

  const experienceBullets = experienceIds.length
    ? await query(
        `SELECT experience_id, bullet_text FROM experience_bullets
         WHERE experience_id IN (${experienceIds.map(() => '?').join(',')}) ORDER BY id`,
        experienceIds
      )
    : [];

  const projectBullets = projectIds.length
    ? await query(
        `SELECT project_id, bullet_text FROM project_bullets
         WHERE project_id IN (${projectIds.map(() => '?').join(',')}) ORDER BY id`,
        projectIds
      )
    : [];

  const projectTechnologies = projectIds.length
    ? await query(
        `SELECT project_id, technology FROM project_technologies
         WHERE project_id IN (${projectIds.map(() => '?').join(',')}) ORDER BY id`,
        projectIds
      )
    : [];

  return {
    personalInfo: {
      fullName: profile.full_name || '',
      email: profile.contact_email || '',
      phone: profile.phone || '',
      location: profile.location || '',
      linkedin: profile.linkedin_url || '',
      github: profile.github_url || '',
      website: profile.website_url || '',
    },
    summary: profile.summary || '',
    skills: {
      title: profile.skills_title || '',
      categories: categoryNames.map((name) => ({
        name,
        items: skills.filter((s) => s.category === name).map((s) => s.value),
      })),
    },
    education: education.map((e) => ({
      institution: e.institution || '',
      location: e.location || '',
      degree: e.degree || '',
      gpa: e.gpa || '',
      startDate: e.start_date || '',
      endDate: e.end_date || '',
      completed: Boolean(e.completed),
    })),
    certifications: certifications.map((c) => ({
      name: c.name || '',
      issuer: c.issuer || '',
    })),
    coursework: coursework.map((c) => c.course_name),
    experience: experience.map((e) => ({
      company: e.company || '',
      location: e.location || '',
      title: e.title || '',
      startDate: e.start_date || '',
      endDate: e.end_date || '',
      bullets: experienceBullets
        .filter((b) => b.experience_id === e.id)
        .map((b) => b.bullet_text),
    })),
    projects: projects.map((p) => ({
      name: p.name || '',
      link: p.link || '',
      technologies: projectTechnologies
        .filter((t) => t.project_id === p.id)
        .map((t) => t.technology),
      bullets: projectBullets.filter((b) => b.project_id === p.id).map((b) => b.bullet_text),
    })),
    languages: languages.map((l) => ({
      name: l.name || '',
      proficiency: l.proficiency || '',
    })),
    leadership: leadership.map((e) => ({
      organization: e.organization || '',
      role: e.role || '',
      location: e.location || '',
      startDate: e.start_date || '',
      endDate: e.end_date || '',
      bullets: leadershipBullets.filter((b) => b.leadership_id === e.id).map((b) => b.bullet_text),
    })),
    awards: awards.map((a) => ({ name: a.name || '', issuer: a.issuer || '', date: a.award_date || '' })),
    research: research.map((r) => ({
      title: r.title || '',
      venue: r.venue || '',
      date: r.pub_date || '',
      link: r.link || '',
      bullets: researchBullets.filter((b) => b.research_id === r.id).map((b) => b.bullet_text),
    })),
  };
}

// Replaces the user's entire profile. The form always submits the complete
// picture, so child rows are cleared and re-inserted rather than diffed —
// all inside one transaction so a failure can't leave a half-saved profile.
async function saveProfile(userId, rawProfileData) {
  // Trimmed, cut to column sizes and stripped of empty entries before any write.
  const profileData = sanitizeProfile(rawProfileData);
  const profile = await getProfileRow(userId);
  const profileId = profile.id;

  const personal = profileData.personalInfo || {};
  const ready = sectionsReady();

  await withTransaction(async (conn) => {
    await conn.execute(
      `UPDATE profiles SET full_name = ?, contact_email = ?, phone = ?, location = ?,
         linkedin_url = ?, github_url = ?, summary = ? WHERE id = ?`,
      [
        personal.fullName || null,
        personal.email || null,
        personal.phone || null,
        personal.location || null,
        personal.linkedin || null,
        personal.github || null,
        profileData.summary || null,
        profileId,
      ]
    );
    if (ready) {
      await conn.execute('UPDATE profiles SET website_url = ?, skills_title = ? WHERE id = ?', [
        personal.website || null,
        (profileData.skills && profileData.skills.title) || null,
        profileId,
      ]);
    }

    // Bullets/technologies are removed automatically via ON DELETE CASCADE
    // when their parent experience/project rows go.
    for (const table of [
      'skills',
      'education',
      'certifications',
      'coursework',
      'experience',
      'projects',
      'languages',
      ...(ready ? ['leadership', 'awards', 'research'] : []),
    ]) {
      await conn.execute(`DELETE FROM ${table} WHERE profile_id = ?`, [profileId]);
    }

    const categories = (profileData.skills && profileData.skills.categories) || [];
    for (const category of categories) {
      // Before migration 003 the column only accepts the two original names.
      if (!ready && !SKILL_CATEGORIES.includes(category.name)) continue;
      for (const value of category.items || []) {
        await conn.execute('INSERT INTO skills (profile_id, category, value) VALUES (?, ?, ?)', [
          profileId,
          category.name,
          value,
        ]);
      }
    }

    for (const entry of profileData.education || []) {
      await conn.execute(
        `INSERT INTO education (profile_id, institution, location, degree, gpa, start_date, end_date, completed)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          profileId,
          entry.institution || null,
          entry.location || null,
          entry.degree || null,
          entry.gpa || null,
          entry.startDate || null,
          entry.endDate || null,
          entry.completed ? 1 : 0,
        ]
      );
    }

    for (const entry of profileData.certifications || []) {
      await conn.execute('INSERT INTO certifications (profile_id, name, issuer) VALUES (?, ?, ?)', [
        profileId,
        entry.name || null,
        entry.issuer || null,
      ]);
    }

    for (const course of profileData.coursework || []) {
      await conn.execute('INSERT INTO coursework (profile_id, course_name) VALUES (?, ?)', [
        profileId,
        course,
      ]);
    }

    for (const entry of profileData.experience || []) {
      const [result] = await conn.execute(
        `INSERT INTO experience (profile_id, company, location, title, start_date, end_date)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          profileId,
          entry.company || null,
          entry.location || null,
          entry.title || null,
          entry.startDate || null,
          entry.endDate || null,
        ]
      );
      for (const bullet of entry.bullets || []) {
        await conn.execute(
          'INSERT INTO experience_bullets (experience_id, bullet_text) VALUES (?, ?)',
          [result.insertId, bullet]
        );
      }
    }

    for (const entry of profileData.projects || []) {
      const [result] = await conn.execute(
        'INSERT INTO projects (profile_id, name, link) VALUES (?, ?, ?)',
        [profileId, entry.name || null, entry.link || null]
      );
      for (const tech of entry.technologies || []) {
        await conn.execute(
          'INSERT INTO project_technologies (project_id, technology) VALUES (?, ?)',
          [result.insertId, tech]
        );
      }
      for (const bullet of entry.bullets || []) {
        await conn.execute('INSERT INTO project_bullets (project_id, bullet_text) VALUES (?, ?)', [
          result.insertId,
          bullet,
        ]);
      }
    }

    for (const entry of profileData.languages || []) {
      await conn.execute('INSERT INTO languages (profile_id, name, proficiency) VALUES (?, ?, ?)', [
        profileId,
        entry.name || null,
        entry.proficiency || null,
      ]);
    }

    if (!ready) return;

    for (const entry of profileData.leadership || []) {
      const [result] = await conn.execute(
        `INSERT INTO leadership (profile_id, organization, role, location, start_date, end_date)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          profileId,
          entry.organization || null,
          entry.role || null,
          entry.location || null,
          entry.startDate || null,
          entry.endDate || null,
        ]
      );
      for (const bullet of entry.bullets || []) {
        await conn.execute('INSERT INTO leadership_bullets (leadership_id, bullet_text) VALUES (?, ?)', [
          result.insertId,
          bullet,
        ]);
      }
    }

    for (const entry of profileData.awards || []) {
      await conn.execute('INSERT INTO awards (profile_id, name, issuer, award_date) VALUES (?, ?, ?, ?)', [
        profileId,
        entry.name || null,
        entry.issuer || null,
        entry.date || null,
      ]);
    }

    for (const entry of profileData.research || []) {
      const [result] = await conn.execute(
        'INSERT INTO research (profile_id, title, venue, pub_date, link) VALUES (?, ?, ?, ?, ?)',
        [profileId, entry.title || null, entry.venue || null, entry.date || null, entry.link || null]
      );
      for (const bullet of entry.bullets || []) {
        await conn.execute('INSERT INTO research_bullets (research_id, bullet_text) VALUES (?, ?)', [
          result.insertId,
          bullet,
        ]);
      }
    }
  });

  return getProfile(userId);
}

module.exports = { getProfile, saveProfile };
