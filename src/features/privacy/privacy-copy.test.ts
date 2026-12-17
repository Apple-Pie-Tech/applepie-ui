import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { PRIVACY_CONTACT_EMAIL, PRIVACY_SECTIONS, privacyContactHref } from './privacy-copy.ts';

const allText = PRIVACY_SECTIONS.map((section) => [section.title, ...section.paragraphs].join('\n')).join('\n');

describe('privacy policy copy', () => {
  it('names one contact address and links to it', () => {
    assert.match(PRIVACY_CONTACT_EMAIL, /^[^@\s]+@[^@\s]+\.[a-z]+$/);
    assert.equal(privacyContactHref(), `mailto:${PRIVACY_CONTACT_EMAIL}?subject=Apple%20Pie%20data%20deletion`);
  });

  it('says what the app collects', () => {
    for (const thing of ['voice recordings', 'transcripts', 'email', 'name', 'memory map']) {
      assert.ok(allText.includes(thing), `missing: ${thing}`);
    }
  });

  it('says where data is stored and how long it is kept', () => {
    assert.ok(allText.includes('Amazon Web Services'));
    assert.ok(allText.includes('Supabase'));
    assert.ok(PRIVACY_SECTIONS.some((section) => section.title === 'How long we keep it'));
  });

  it('has a deletion section that names the contact', () => {
    const deletion = PRIVACY_SECTIONS.find((section) => section.title === 'Deleting your data');
    assert.ok(deletion, 'no deletion section');
    assert.ok(deletion.paragraphs.join(' ').includes(PRIVACY_CONTACT_EMAIL));
  });
});
