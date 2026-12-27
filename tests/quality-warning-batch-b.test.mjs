import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();

const cases = {
  'frontend/remix': /loader|action|nested route/i,
  'frontend/state-management': /state|store|transition/i,
  'frontend/styling': /style|css|design token/i,
  'integrations/api-contracts': /request|response|schema|contract/i,
  'integrations/search': /search|index|query/i,
  'iot/iot-embedded': /device|firmware|sensor|mqtt/i,
  'networking/networking-protocols': /protocol|tcp|udp|dns/i,
  'networking/networking-security': /firewall|tls|security|network/i,
  'networking/networking': /network|routing|dns|protocol/i,
  'professional/pro-market-analysis': /market|competitor|pricing|tam/i,
  'professional/professional-communication': /communication|audience|message/i,
  'sec/sec-threat-modeling': /threat|asset|stride|trust boundary/i,
  'ux/interaction-design': /interaction|feedback|error|flow/i,
  'ux/ux-accessibility': /accessib|keyboard|screen reader|contrast/i,
  'ux/ux-prototyping': /prototype|wireframe|interaction/i,
  'ux/ux-research': /research|interview|usability|evidence/i,
};

for (const [skill, marker] of Object.entries(cases)) {
  test(`${skill} has executable contract evidence`, () => {
    const file = path.join(root, '.agents', 'skills', skill, 'SKILL.md');
    const source = fs.readFileSync(file, 'utf8');
    assert.match(source, /^fixturesPath:\s+tests\/quality-warning-batch-b\.test\.mjs$/m);
    assert.match(source, marker, `fixture marker for ${skill} is missing`);
    assert.match(source, /^##\s+(Contract|Process|Steps|Workflow|Procedure|Invocation|Rules)\b/im);
    assert.match(source, /evidence|verify|validation|test|fixture/i);
  });
}
