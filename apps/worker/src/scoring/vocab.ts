/**
 * The tag vocabulary: one fixed set of skill tags that both sides of a match use.
 *
 * Extraction gives free-text skill labels from a posting ("Experience with K8s"),
 * and the fact bank holds the owner's own wording ("OpenShift (restricted SCC…)").
 * Neither matches the other as text, so both go through `tagsFor`, and the engine
 * compares tags only. A label that names no known tag gets no tag: it is shown as
 * "not a known skill" and never counts for or against the score.
 *
 * Pure and deterministic. Adding a tag or a synonym changes results: bump
 * ENGINE_VERSION in types.ts in the same change.
 */

/** Tag → the phrases that name it, matched case-insensitively on word boundaries. */
const VOCAB: Readonly<Record<string, readonly string[]>> = {
  kubernetes: ['kubernetes', 'k8s', 'k3s', 'eks', 'aks', 'gke', 'openshift'],
  openshift: ['openshift'],
  containers: ['docker', 'containers', 'containerization', 'containerized', 'podman', 'oci images'],
  helm: ['helm'],
  gitops: ['gitops', 'argocd', 'argo cd', 'flux', 'fluxcd'],
  'ci-cd': [
    'ci/cd',
    'ci cd',
    'cicd',
    'continuous integration',
    'continuous delivery',
    'continuous deployment',
    'build pipelines',
    'release pipelines',
    'deployment pipelines',
    'jenkins',
    'gitlab ci',
    'github actions',
    'circleci',
    'buildkite',
    'tekton',
    'argo workflows',
    'azure devops',
  ],
  jenkins: ['jenkins'],
  'gitlab-ci': ['gitlab ci', 'gitlab'],
  'github-actions': ['github actions'],
  monorepo: ['nx', 'bazel', 'monorepo', 'turborepo'],
  testing: ['playwright', 'cypress', 'selenium', 'test automation', 'automated testing'],
  'code-quality': ['sonarqube', 'sonar', 'static analysis'],
  observability: [
    'observability',
    'monitoring',
    'prometheus',
    'grafana',
    'loki',
    'alertmanager',
    'datadog',
    'new relic',
    'splunk',
    'opentelemetry',
    'elk',
    'elasticsearch',
    'fluent bit',
    'fluentd',
    'logging',
    'alerting',
    'tracing',
  ],
  prometheus: ['prometheus', 'promql'],
  grafana: ['grafana'],
  'release-engineering': [
    'release engineering',
    'release management',
    'release process',
    'deployments',
    'deployment automation',
  ],
  'web-servers': [
    'nginx',
    'apache',
    'reverse proxy',
    'reverse proxies',
    'load balancers',
    'load balancing',
    'traefik',
    'envoy',
  ],
  javascript: ['javascript', 'node.js', 'nodejs', 'node'],
  typescript: ['typescript'],
  bash: ['bash', 'shell scripting', 'shell'],
  groovy: ['groovy'],
  python: ['python'],
  go: ['golang', 'go language', 'go lang'],
  rust: ['rust'],
  java: ['java', 'jvm'],
  ruby: ['ruby'],
  'c-sharp': ['c#', '.net', 'dotnet'],
  scripting: ['scripting', 'bash', 'python', 'powershell', 'shell scripting'],
  linux: ['linux', 'unix', 'rhel', 'ubuntu', 'debian', 'centos'],
  git: ['git'],
  yaml: ['yaml'],
  aws: [
    'aws',
    'amazon web services',
    'ec2',
    's3',
    'iam',
    'cloudformation',
    'eks',
    'ecs',
    'lambda',
    'route53',
    'route 53',
    'vpc',
    'cloudtrail',
    'aws organizations',
  ],
  gcp: ['gcp', 'google cloud', 'gke', 'bigquery'],
  azure: ['azure', 'aks'],
  cloud: ['cloud', 'aws', 'gcp', 'azure', 'public cloud', 'cloud platforms', 'cloud infrastructure'],
  iac: [
    'infrastructure as code',
    'iac',
    'terraform',
    'opentofu',
    'pulumi',
    'cloudformation',
    'cdk',
    'crossplane',
  ],
  terraform: ['terraform', 'opentofu'],
  'config-management': ['ansible', 'chef', 'puppet', 'saltstack', 'configuration management'],
  ansible: ['ansible'],
  'cloud-security': [
    'iam',
    'least privilege',
    'least-privilege',
    'oidc',
    'scp',
    'service control policies',
    'sso',
    'zero trust',
    'identity and access management',
    'secrets management',
    'vault',
  ],
  'supply-chain-security': [
    'sbom',
    'cosign',
    'sigstore',
    'trivy',
    'checkov',
    'container scanning',
    'vulnerability scanning',
    'slsa',
  ],
  'container-security': [
    'container security',
    'container hardening',
    'distroless',
    'pod security',
    'network policies',
    'networkpolicies',
  ],
  devsecops: ['devsecops', 'security gates', 'shift left', 'shift-left'],
  finops: ['finops', 'cost optimization', 'cost management', 'cloud cost', 'budgets'],
  networking: ['networking', 'tcp/ip', 'dns', 'vpc', 'subnets', 'firewalls', 'vpn', 'http', 'tls'],
  sql: ['sql', 'postgres', 'postgresql', 'mysql', 'sqlite', 'relational databases'],
  messaging: ['kafka', 'rabbitmq', 'sqs', 'pub/sub', 'nats'],
  'on-call': ['on-call', 'on call', 'incident response', 'incident management', 'pagerduty', 'opsgenie'],
  sre: ['sre', 'site reliability', 'slos', 'slo', 'slis', 'sli', 'error budgets', 'reliability engineering'],
  'platform-engineering': [
    'platform engineering',
    'internal developer platform',
    'developer platform',
    'idp',
    'backstage',
    'developer experience',
    'golden paths',
    'self-service',
  ],
  'ai-agents': ['ai agents', 'agentic', 'llm', 'llms', 'large language models', 'generative ai', 'genai'],
  'customer-facing': [
    'customer-facing',
    'customer facing',
    'technical demos',
    'demos',
    'proof of concept',
    'proofs of concept',
    'presentations',
    'stakeholders',
    'pre-sales',
    'presales',
  ],
  'service-mesh': ['service mesh', 'service meshes', 'istio', 'linkerd', 'consul connect'],
  'policy-as-code': [
    'policy as code',
    'policy-as-code',
    'opa',
    'open policy agent',
    'kyverno',
    'gatekeeper',
    'checkov',
    'sentinel',
  ],
  serverless: ['serverless', 'lambda', 'cloud functions', 'cloudflare workers'],
  storage: ['object storage', 's3', 'minio', 'ceph'],
};

/** Every tag, sorted. */
export const TAGS: readonly string[] = Object.keys(VOCAB).sort();

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\/#]/g, '\\$&');
}

/**
 * One precompiled matcher per tag. "Word boundary" here means not next to a
 * letter or digit, so "node" does not match "nodes" but does match "Node 24",
 * and "c#" or ".net" still match. Built once at module load.
 */
const MATCHERS: readonly { tag: string; re: RegExp }[] = TAGS.map((tag) => ({
  tag,
  re: new RegExp(`(?<![a-z0-9])(?:${VOCAB[tag]!.map(escapeRegex).join('|')})(?![a-z0-9])`, 'i'),
}));

/** The tags a piece of text names, sorted and without duplicates. Unknown text gives []. */
export function tagsFor(text: string): string[] {
  const t = text.slice(0, 2000);
  const tags = MATCHERS.filter((m) => m.re.test(t)).map((m) => m.tag);
  // "Go" is an English word too ("go-to-market"), so the bare word counts only as a
  // whole label, or as the first item of a list ("Go, Python or Java").
  if (!tags.includes('go') && /^\s*go\s*(?:$|[,/(]|or\b|and\b)/i.test(t)) tags.push('go');
  return tags.sort();
}
