import type { HomeLocation } from '../src/lib/visibility';
import type { FakeD1 } from './d1';

/** A made-up home for the tests. The owner's real one is a setting in D1, never in this repository. */
export const HOME: HomeLocation = {
  base: 'Denver, Colorado',
  area: ['Denver', 'Aurora', 'Lakewood', 'Boulder', 'Golden'],
  remoteOk: [
    'US',
    'USA',
    'United States',
    'North America',
    'Global',
    'Worldwide',
    'Anywhere',
    'Colorado',
    'MT',
  ],
  state: { code: 'CO', names: ['Colorado', 'Colo.'] },
};

/** A complete profile config that carries the made-up home. */
export const CONFIG = {
  version: 'home-test',
  weights: { stack: 35, level: 25, culture: 25, logistics: 15 },
  maxRequiredYears: 3,
  ownerYears: 2,
  baseFloor: 0,
  seniorTitleTerms: [],
  dropOnRequiredDegree: false,
  dropOnClearance: false,
  cultureUp: [],
  cultureDown: [],
  excludedTitleTerms: [],
  location: HOME,
};

/** Stores a profile config as the newest version, the way import-profile does. */
export function seedConfig(sqlite: FakeD1['sqlite'], config: object = CONFIG) {
  sqlite
    .prepare('INSERT INTO config_versions (id, config_hash, body) VALUES (?, ?, ?)')
    .run('c1', 'h1', JSON.stringify(config));
}
