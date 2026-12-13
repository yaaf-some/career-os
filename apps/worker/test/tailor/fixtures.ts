/**
 * Synthetic fixtures for the tailoring composer. Every fact, company and requirement here is
 * PLACEHOLDER data (AGENTS.md rule 1).
 */
import type { ComposeInput } from '../../src/tailor/compose';
import type { TailorFact, TemplateSource } from '../../src/tailor/types';

const base = { current: true, retired: false };

export const BANK: TailorFact[] = [
  // Verified production work, citable for cover notes.
  {
    ...base,
    id: 'f-linux',
    versionId: 'v-linux-1',
    tags: ['linux'],
    kind: 'production',
    status: 'verified',
    allowedUses: ['scoring', 'cover'],
    statement: 'Ran Linux servers for a staging stack',
  },
  // A second, weaker (project) fact for the same tag: the next-best citation for a second Linux requirement.
  {
    ...base,
    id: 'f-linux-2',
    versionId: 'v-linux-2-1',
    tags: ['linux'],
    kind: 'project',
    status: 'verified',
    allowedUses: ['scoring', 'cover'],
    statement: 'Maintained Linux hosts for a build farm',
  },
  // Project work, citable only for 'cv' and 'cover' (the cv-only test narrows it).
  {
    ...base,
    id: 'f-tf',
    versionId: 'v-tf-1',
    tags: ['iac', 'terraform'],
    kind: 'project',
    status: 'verified',
    allowedUses: ['scoring', 'cover', 'cv'],
    statement: 'Wrote Terraform modules for a staging stack',
  },
  {
    ...base,
    id: 'f-prom',
    versionId: 'v-prom-1',
    tags: ['observability', 'prometheus'],
    kind: 'production',
    status: 'verified',
    allowedUses: ['scoring', 'cover'],
    statement: 'Built Prometheus alerts for a checkout service',
  },
  {
    ...base,
    id: 'f-docker',
    versionId: 'v-docker-1',
    tags: ['containers'],
    kind: 'production',
    status: 'verified',
    allowedUses: ['scoring', 'cover'],
    statement: 'Ran {{company}} containers for {{why_company}} and **bold** claims',
  },
  {
    ...base,
    id: 'f-base',
    versionId: 'v-base-1',
    tags: ['runbooks'],
    kind: 'production',
    status: 'verified',
    allowedUses: ['cover'],
    statement: 'Wrote runbooks for the on-call rota',
  },
  // Stretch: a lab only reaches a stretch.
  {
    ...base,
    id: 'f-k8s-lab',
    versionId: 'v-k8s-1',
    tags: ['kubernetes'],
    kind: 'lab',
    status: 'verified',
    allowedUses: ['scoring', 'cover'],
    statement: 'Ran a kubernetes lab cluster at home',
  },
  // Not citable: a draft, a wip, a retired fact, a fact not current, a fact without the cover use.
  {
    ...base,
    id: 'f-linux-draft',
    versionId: 'v-linux-d',
    tags: ['linux'],
    kind: 'production',
    status: 'draft',
    allowedUses: ['scoring', 'cover'],
    statement: 'Drafted a claim about Linux',
  },
  {
    ...base,
    id: 'f-linux-retired',
    versionId: 'v-linux-r',
    tags: ['linux'],
    kind: 'production',
    status: 'verified',
    retired: true,
    allowedUses: ['scoring', 'cover'],
    statement: 'Retired claim about Linux',
  },
  {
    ...base,
    id: 'f-linux-old',
    versionId: 'v-linux-o',
    tags: ['linux'],
    kind: 'production',
    status: 'verified',
    current: false,
    allowedUses: ['scoring', 'cover'],
    statement: 'Superseded claim about Linux',
  },
  {
    ...base,
    id: 'f-prom-wrong-use',
    versionId: 'v-prom-w',
    tags: ['prometheus'],
    kind: 'production',
    status: 'verified',
    allowedUses: ['scoring'],
    statement: 'Scoring-only claim about Prometheus',
  },
  {
    ...base,
    id: 'f-tf-wip',
    versionId: 'v-tf-w',
    tags: ['terraform'],
    kind: 'wip',
    status: 'wip',
    allowedUses: ['scoring', 'cover'],
    statement: 'Work in progress on Terraform',
  },
];

export const DEFAULT_TEMPLATE: TemplateSource = {
  id: 'cover-default',
  version: 1,
  text: 'Dear {{company}} team,\n{{why_company}}\n- {{bullets}}\n{{closing}}\nApplying for {{title}}.',
};

export const PLATFORM_TEMPLATE: TemplateSource = {
  id: 'cover-platform',
  version: 2,
  text: 'Application for {{title}} at {{company}}.\n- {{bullets}}\n{{closing}}',
};

export const REQUIREMENTS: ComposeInput['requirements'] = [
  { level: 'nice', skill: 'Terraform', years: null, quote: 'Terraform' },
  { level: 'must', skill: 'Linux', years: null, quote: 'Linux administration' },
  { level: 'must', skill: 'Kubernetes', years: null, quote: 'Kubernetes in production' },
  { level: 'nice', skill: 'Prometheus', years: null, quote: 'Prometheus or similar' },
  { level: 'must', skill: 'Helm', years: null, quote: 'Helm charts' },
  { level: 'must', skill: 'Quantum toaster', years: null, quote: 'Quantum toaster experience' },
];

/** The default input: one must-ordered Linux, a Kubernetes stretch, a Helm gap, an unknown label, and the nice-to-have Terraform and Prometheus. */
export function input(over: Partial<ComposeInput> = {}): ComposeInput {
  return {
    templates: { default: DEFAULT_TEMPLATE },
    family: 'platform',
    citableUses: ['cover'],
    job: { company: 'Example Co', title: 'Platform Engineer' },
    requirements: REQUIREMENTS,
    bank: BANK,
    owner: { whyCompany: 'Example Co builds tooling I want to work on.', closing: 'Happy to talk.' },
    bannedPhrases: [],
    ...over,
  };
}
