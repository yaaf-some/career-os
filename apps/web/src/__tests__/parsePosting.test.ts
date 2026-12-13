import { describe, expect, it } from 'vitest';
import { parsePasted } from '@/app/parsePosting';

const LONG =
  'We are looking for someone to run technical demos for enterprise buyers and own the proof of concept. '.repeat(
    3,
  );

describe('reading what was pasted into Add a job', () => {
  it('takes a bare link, and knows LinkedIn', () => {
    expect(parsePasted('  https://www.linkedin.com/jobs/view/4123456789/?trackingId=x  ')).toEqual({
      url: 'https://www.linkedin.com/jobs/view/4123456789/?trackingId=x',
      via: 'linkedin',
    });
  });

  it('reads a LinkedIn share line', () => {
    expect(
      parsePasted(
        'Check out this job at Acme Corp: Senior Solutions Engineer https://www.linkedin.com/jobs/view/4123456789',
      ),
    ).toEqual({
      url: 'https://www.linkedin.com/jobs/view/4123456789',
      via: 'linkedin',
      company: 'Acme Corp',
      title: 'Senior Solutions Engineer',
    });
  });

  it('reads "Title - Company - Place" and "Title at Company" lines', () => {
    expect(
      parsePasted(
        'Solutions Engineer - Acme - Los Angeles, CA | Indeed.com\nhttps://www.indeed.com/viewjob?jk=abc12345',
      ),
    ).toMatchObject({
      title: 'Solutions Engineer',
      company: 'Acme',
      location: 'Los Angeles, CA',
      via: 'indeed',
    });
    expect(parsePasted('Solutions Engineer at Acme')).toEqual({
      title: 'Solutions Engineer',
      company: 'Acme',
    });
  });

  it('reads a posting copied from LinkedIn on the web', () => {
    const text = `Senior Solutions Engineer\nAcme · Los Angeles, CA (Hybrid) · 2 weeks ago · Over 100 applicants\nApply\nSave\nAbout the job\n${LONG}`;
    const p = parsePasted(`https://www.linkedin.com/jobs/view/4123456789\n${text}`);
    expect(p).toMatchObject({
      title: 'Senior Solutions Engineer',
      company: 'Acme',
      location: 'Los Angeles, CA (Hybrid)',
      via: 'linkedin',
    });
    expect(p.text).toBe(text.trim());
  });

  it('reads a careers page copied whole, and labelled lines', () => {
    expect(parsePasted(`Customer Engineer\nExample Cloud\nRemote, US\n${LONG}`)).toMatchObject({
      title: 'Customer Engineer',
      company: 'Example Cloud',
      location: 'Remote, US',
    });
    expect(
      parsePasted(`Job title: Platform Engineer\nCompany: Mock Networks\nLocation: Burbank, CA\n${LONG}`),
    ).toMatchObject({
      title: 'Platform Engineer',
      company: 'Mock Networks',
      location: 'Burbank, CA',
    });
  });

  it('returns nothing for nothing', () => {
    expect(parsePasted('   ')).toEqual({});
  });
});
