# DevOps Master Reference — Small Scale (`career-os`) to Enterprise Scale (`stator`)

*Reference diagrams:* `mockups/02-stator-simulated-enterprise-cloud.jpg`, `mockups/08-stator-zero-trust-ai-agent-and-supply-chain.jpg`

## 1\. 2026 Industry Trends \-\> Shipped Portfolio Artifacts

| Trend | Engineering Principle | Concrete Artifact in Career-OS / Stator |
| :---- | :---- | :---- |
| **1\. The Slop Maintainer** | Enforce deterministic invariants over boilerplate | Strict CI quality gates (lint, Trivy CVE/IaC, SBOM, tests) blocking low-signal PRs. |
| **2\. Open Source Slopocalypse** | Automated provenance & contribution contracts | Self-hosted [Forgejo](https://forgejo.org/) \+ [Woodpecker CI](https://woodpecker-ci.org/docs/administration/configuration/forges/forgejo) with signed commits & branch protection. |
| **3\. Disposable Software** | Zero-SaaS-tax internal tools | `career-os` as a one-command self-hosted personal OS ([Coolify](https://coolify.io/docs/core/what-is-coolify) / [Dokploy](https://dokploy.com/) / [Podman Quadlets](https://docs.podman.io/en/latest/markdown/podman-quadlet-basic-usage.7.html)). |
| **4\. Zero-Dependency Minimalism** | Shrink supply chain to defeat slop-squatting | Musl Rust `scratch` images (\~15–25 MB), Rust+[Lightpanda](https://lightpanda.io/) replacing Node.js, [Google Modern Web Guidance 1.0](https://developer.chrome.com/blog/modern-web-guidance-v1). |
| **5\. Era of AI Agents** | Never give agents root or Docker sockets | Ephemeral [Firecracker](https://firecracker-microvm.github.io/) KVM microVMs (\~125 ms boot) or [gVisor](https://gvisor.dev/) \+ short-lived [OpenBao](https://openbao.org/) leases. |
| **6\. Rise of the Harness** | Reliability lives in the harness, not prompts | [LiteLLM](https://www.litellm.ai/) routing/caching/caps \+ strict JSON extraction \+ deterministic Rust scoring. |
| **7\. Ramageddon** | Aggressive idle-RAM budgeting | [Floci](https://floci.io/aws/) (\~13 MiB idle), [Forgejo](https://forgejo.org/) over [GitLab CE](https://learnwithhasan.com/guide/self-host-gitlab/) (\~5.5 GB idle), [Authentik](https://goauthentik.io/) (\<400 MB idle), [VictoriaMetrics](https://docs.victoriametrics.com/), 4-bit MLX on 16 GB M2. |
| **8\. Self-Hosting & Repatriation** | Own the control plane | [Headscale](https://headscale.net/stable/ref/oidc/), [Pangolin](https://github.com/fosrl/pangolin), [Caddy DNS-01](https://caddyserver.com/docs/modules/dns.providers.cloudflare), [Litestream](https://litestream.io/) \-\> R2, dual-target [OpenTofu](https://opentofu.org/). |
| **9\. Vulnerability Hunger Games** | Continuous active defense | Self-hosted [Trivy](https://trivy.dev/docs/latest/advanced/self-hosting/) DBs, [CrowdSec](https://www.crowdsec.net/) IPS, `npm ci --ignore-scripts` \+ 7-day release cooldowns. |
| **10\. Humanoid Robotics & Edge Fleet Ops** | Zero-touch immutable hardware fleets | [Talos Linux](https://www.siderolabs.com/talos-linux) (no SSH, no shell, zero drift) \+ [K3s](https://k3s.io/) \+ [Argo CD](https://argo-cd.readthedocs.io/en/latest/operator-manual/metrics/). |

## 2\. Large Scale: Stator Self-Hosted Simulated-Enterprise Mirror (Labs 00–11 & Lab D)

**Repo:** [stator-labs/stator](https://github.com/stator-labs/stator) \| **Scenario:** 30-engineer company running 4 workloads (marketing site, catalog/orders API, nightly batch job, support-triage AI agent).

| Lab | AWS Target | Self-Hosted Sovereign Mirror | Key Proof |
| :---- | :---- | :---- | :---- |
| **00 · Account Foundation** | AWS Budgets, GitHub OIDC, remote state | [Authentik](https://goauthentik.io/) OIDC \+ [OpenBao](https://openbao.org/) \+ [Floci](https://floci.io/aws/) / [LocalStack](https://docs.localstack.cloud/aws/getting-started/) \+ [StackPort](https://stackport.cloud/) \+ dual-target [OpenTofu](https://opentofu.org/) | `$0` local IAM/S3/SQS provisioning, zero static keys. |
| **01 · Supply Chain** | Signed, pinned Actions | [Forgejo](https://forgejo.org/) \+ [Woodpecker CI](https://woodpecker-ci.org/docs/administration/configuration/forges/forgejo) \+ self-hosted [Trivy](https://trivy.dev/docs/latest/advanced/self-hosting/) DB \+ SBOM \+ npm hardening | Defense assuming provenance can lie ([CVE-2026-45321](https://nvd.nist.gov/vuln/detail/CVE-2026-45321)). |
| **02 · Serverless vs K8s** | Lambda vs EKS cost | Floci/containers vs K3s benchmarks in [VictoriaMetrics](https://docs.victoriametrics.com/) | Quantified latency, RAM, and \$/mo trade-offs. |
| **03 · Ephemeral EKS** | EKS Auto Mode, Gateway API, Argo CD | [K3s](https://k3s.io/) (\<70 MB) on [Talos Linux](https://www.siderolabs.com/talos-linux) \+ Gateway API \+ [Argo CD](https://argo-cd.readthedocs.io/en/latest/operator-manual/metrics/) | Immutable, zero-SSH GitOps cluster. |
| **04 · Golden Path** | Self-service scaffolding | Forgejo templates \+ Woodpecker standard pipelines \+ OpenTofu registry | Guardrailed developer onboarding. |
| **05 · Agent Sandboxing** | AWS Nitro Sandboxes | [Firecracker](https://firecracker-microvm.github.io/) microVMs (\~125 ms KVM boot) or [gVisor](https://gvisor.dev/) | Hardware/kernel isolation for support-triage agent. |
| **06 · Agent Identity** | Short-lived IAM roles | [OpenBao](https://openbao.org/) dynamic leases \+ Authentik non-human identities | Auto-revoked tokens \+ per-run audit trail. |
| **07 · AI Cost Attribution** | Bedrock via AI gateway | [LiteLLM](https://www.litellm.ai/) per-team/agent/ticket virtual keys, spend caps, local MLX | Real AI FinOps across cloud \+ local models. |
| **08 · SLOs & AIOps** | OTel \-\> SLOs \+ human approval | OTel \-\> [VictoriaMetrics](https://docs.victoriametrics.com/) \+ governed agent proposing GitOps PRs | Low-RAM SRE \+ safe human-in-the-loop AIOps. |
| **09 & 11 · Repatriation & Build vs Buy** | KubeVirt, CloudNativePG, TCO | Real measured AWS vs self-hosted \$/mo and idle MiB receipts | Empirical cloud repatriation business case. |
| **10 & D · DR & Disconnected** | RPO/RTO \+ Zarf bundle | Litestream/Restic restore drill \+ air-gapped Zarf bundle \+ local MLX | Verified recovery \+ sovereign offline delivery. |

## 3\. Strategic Sequencing Verdict (5-Advisor Panel)

Time-box `career-os` security \+ infra \+ LiteLLM wins to **1–2 weekends max** (Google Docs write-guards, Cloudflare DNS-01, Litestream R2, LiteLLM \+ `Gemma 4 E4B`/`Qwen3.5-9B` MLX), then put primary focus into `stator` Labs 00–05 and active job applications.