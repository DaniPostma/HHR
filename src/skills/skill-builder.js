'use strict';

function makeSkill({ name, description, category, principles, patterns, pitfalls, commands, checklist }) {
  const md = [
    '---',
    `name: ${name}`,
    `description: ${description}`,
    `category: ${category}`,
    '---',
    '',
    `# ${name}`,
    '',
    description,
    '',
    '## Core Principles',
    ...principles.map((p) => `- ${p}`),
    '',
    '## Architecture & Patterns',
    ...patterns.map((p) => `- ${p}`),
    '',
    '## Common Bugs & Pitfalls',
    ...pitfalls.map((p) => `- ${p}`),
    '',
    '## Verification & Commands',
    ...commands.map((c) => `- \`${c}\``),
    '',
    '## Code Review Checklist',
    ...checklist.map((c) => `- [ ] ${c}`),
    '',
  ].join('\n');

  return Object.freeze({
    name,
    description,
    category,
    builtin: true,
    path: `builtin:${name}`,
    directory: name,
    content: md,
  });
}

module.exports = { makeSkill };
