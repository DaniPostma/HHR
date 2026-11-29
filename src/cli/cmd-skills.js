'use strict';

function runSkillsCli(args) {
  const skillManager = require('../skills/skill-manager');
  const cwd = process.cwd();
  const skills = skillManager.listAvailableSkills({ cwd });
  if (args.includes('--json')) {
    console.log(JSON.stringify({ ok: true, count: skills.length, skills }, null, 2));
    process.exit(0);
  }
  console.log(`Available skills (${skills.length}) for ${cwd}:\n`);
  for (const s of skills) {
    const tag = s.builtin ? 'built-in' : 'local';
    console.log(`• ${s.name.padEnd(24)} [${tag}] ${s.description || ''}`);
  }
  process.exit(0);
}

module.exports = { runSkillsCli };
