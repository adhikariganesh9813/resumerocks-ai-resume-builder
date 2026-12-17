// Shared test data.
const AdmZip = require('adm-zip');

// A small LinkedIn "Download your data" archive in LinkedIn's real CSV layout.
function linkedinZip() {
  const zip = new AdmZip();
  const add = (name, text) => zip.addFile(name, Buffer.from(text, 'utf8'));
  add('Profile.csv', 'First Name,Last Name,Maiden Name,Address,Birth Date,Headline,Summary,Industry,Zip Code,Geo Location,Twitter Handles,Websites,Instant Messengers\nJane,Doe,,,,Engineer,"I build data systems.",Software,,"Austin, Texas, United States",,"[PORTFOLIO:https://github.com/janedoe]",\n');
  add('Email Addresses.csv', 'Email Address,Confirmed,Primary,Updated On\njane@example.com,Yes,Yes,1/1/24\n');
  add('Positions.csv', 'Company Name,Title,Description,Location,Started On,Finished On\nAcme,Software Engineer,"Built X.\nImproved Y by 20%.","Tokyo, Japan",Sep 2023,Aug 2025\nNewCo,Data Engineer,Builds pipelines with Airflow.,Remote,Sep 2025,\n');
  add('Education.csv', 'School Name,Start Date,End Date,Notes,Degree Name,Activities\nTexas Tech University,2025,2026,,"Master of Science - MS, Computer Science",\n');
  add('Skills.csv', 'Name\nPython\nSQL\nAirflow\nTableau\n');
  add('Languages.csv', 'Name,Proficiency\nJapanese,Professional working proficiency\nNepali,Native or bilingual proficiency\n');
  add('Certifications.csv', 'Name,Url,Authority,Started On,Finished On,License Number\nIBM Data Engineering,,Coursera,Jun 2026,,\n');
  add('Projects.csv', 'Title,Description,Url,Started On,Finished On\nWarehouse ETL,ETL pipeline in Python and SQL using Airflow.,https://github.com/janedoe/etl,,\n');
  add('Courses.csv', 'Name,Number\nAnalysis of Algorithms,CS 5381\n');
  return zip.toBuffer();
}

module.exports = { linkedinZip };
