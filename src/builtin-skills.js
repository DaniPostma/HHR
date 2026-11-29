'use strict';

// builtin-skills.js — HHR built-in expert engineering skills index.
// Skill definitions live cleanly per category under src/skills/packs/.

const { makeSkill } = require('./skills/skill-builder');
const languagesFrontend = require('./skills/packs/languages-frontend');
const backendData = require('./skills/packs/backend-data');
const infraWorkflow = require('./skills/packs/infra-workflow');
const securityQualityArch = require('./skills/packs/security-quality-arch');

const RAW_SKILLS = [
  ...languagesFrontend,
  ...backendData,
  ...infraWorkflow,
  ...securityQualityArch,
];

const BUILTIN_SKILLS = Object.freeze(RAW_SKILLS.map(makeSkill));
const BY_NAME = new Map(BUILTIN_SKILLS.map((s) => [s.name.toLowerCase(), s]));

function listBuiltinSkills() {
  return BUILTIN_SKILLS.slice();
}

function getBuiltinSkill(name) {
  const key = String(name || '').trim().toLowerCase();
  if (!key) return null;
  return BY_NAME.get(key) || null;
}

module.exports = {
  BUILTIN_SKILLS,
  listBuiltinSkills,
  getBuiltinSkill,
};
