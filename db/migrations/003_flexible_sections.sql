-- Resumes for every background (2026-12-17).
--
-- Applied automatically at startup by src/config/migrate.js (it checks before
-- altering, so running this by hand first is also fine). Existing data is kept:
-- the two old skill categories are ordinary text values after this change.

-- Skill categories are named by the user ("Clinical Skills", "Software", ...).
ALTER TABLE skills MODIFY category VARCHAR(100) NOT NULL;

-- "Skills" or "Technical Skills" heading, and a portfolio / personal website.
ALTER TABLE profiles ADD COLUMN skills_title VARCHAR(50) NULL AFTER summary;
ALTER TABLE profiles ADD COLUMN website_url VARCHAR(255) NULL AFTER github_url;

-- Leadership & Activities: clubs, student organizations, team roles.
CREATE TABLE IF NOT EXISTS leadership (
  id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  profile_id    INT UNSIGNED NOT NULL,
  organization  VARCHAR(255),
  role          VARCHAR(255),
  location      VARCHAR(255),
  start_date    VARCHAR(50),
  end_date      VARCHAR(50),
  CONSTRAINT fk_leadership_profile FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS leadership_bullets (
  id             INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  leadership_id  INT UNSIGNED NOT NULL,
  bullet_text    TEXT NOT NULL,
  CONSTRAINT fk_leadership_bullets_leadership FOREIGN KEY (leadership_id) REFERENCES leadership(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Awards & Honors: scholarships, dean's list, competitions.
CREATE TABLE IF NOT EXISTS awards (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  profile_id  INT UNSIGNED NOT NULL,
  name        VARCHAR(255),
  issuer      VARCHAR(255),
  award_date  VARCHAR(50),
  CONSTRAINT fk_awards_profile FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Research & Publications: papers, posters, research projects.
CREATE TABLE IF NOT EXISTS research (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  profile_id  INT UNSIGNED NOT NULL,
  title       VARCHAR(500),
  venue       VARCHAR(255),
  pub_date    VARCHAR(50),
  link        VARCHAR(500),
  CONSTRAINT fk_research_profile FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS research_bullets (
  id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  research_id  INT UNSIGNED NOT NULL,
  bullet_text  TEXT NOT NULL,
  CONSTRAINT fk_research_bullets_research FOREIGN KEY (research_id) REFERENCES research(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
