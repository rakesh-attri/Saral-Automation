import { describe, expect, it } from 'vitest';
import { matchLightningPage } from './layout';

describe('matchLightningPage', () => {
  const tags = [
    'forcegenerated-flexipage_lead_dynamic_forms_lead__create_js___lmt___1796731138000',
  ];
  it('matches the rendered page tag case-insensitively', () => {
    expect(matchLightningPage(tags, 'Lead', ['Lead_Record_Page', 'Lead_Dynamic_Forms'])).toBe(
      'Lead_Dynamic_Forms',
    );
  });
  it('prefers the longest name and needs the object', () => {
    const t = ['forcegenerated-flexipage_lead_page_two_lead__view_js___lmt___1'];
    expect(matchLightningPage(t, 'Lead', ['Lead_Page', 'Lead_Page_Two'])).toBe('Lead_Page_Two');
    expect(matchLightningPage(t, 'Account', ['Lead_Page_Two'])).toBeNull();
    expect(matchLightningPage([], 'Lead', ['Lead_Page'])).toBeNull();
  });
});
