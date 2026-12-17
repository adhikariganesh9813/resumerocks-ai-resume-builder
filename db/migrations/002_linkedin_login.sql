-- Sign in with LinkedIn.
--
-- Applied automatically at startup by src/config/migrate.js (it checks before
-- altering, so running this by hand first is also fine).
--
-- Accounts created through LinkedIn have no password, and are found again by
-- LinkedIn's stable member id ("sub"), not by email, since a member can change
-- their LinkedIn email.

ALTER TABLE users MODIFY password_hash VARCHAR(255) NULL;
ALTER TABLE users ADD COLUMN linkedin_sub VARCHAR(100) NULL UNIQUE AFTER password_hash;
