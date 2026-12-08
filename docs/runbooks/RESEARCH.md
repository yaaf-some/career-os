# Operational Runbooks Research

Findings from industry SRE, incident management, and cloud operational excellence documentation, used to ground the `career-os` and Project Stator runbook standard.

## 1. Runbooks vs. Playbooks vs. Architecture Docs

- **Execution over explanation:** Rootly distinguishes runbooks from general documentation: architecture docs and references are optimized for slow reading and understanding, whereas runbooks are optimized for rapid execution under stress by a responder who may be half-asleep.[6]
- **Scope boundary:** A **runbook** is a deterministic, step-by-step procedure for one specific technical task or failure mode (for example, failing over a database or restarting a service).[7] A **playbook** operates one level higher, guiding responders through a class of incident with roles, decision trees, severity criteria, and communication cadences, referencing individual runbooks as tools.[4][7]
- **Three levels of automation:** Both PagerDuty and Rootly categorize runbooks along an automation spectrum—**manual** (human-executed checklist), **semi-automated** (scripts or one-click actions with human judgment at decision points), and **fully automated** (event-driven self-healing).[4][6] Irreversible data operations should remain manual or semi-automated until proven safe, and automation should graduate from steps that have been executed manually enough times to be trusted.[6]

## 2. Core Anatomy of an Effective Runbook

Across Google SRE, PagerDuty, Rootly, and AWS/Google Cloud guidance, effective runbooks share a consistent structure:

1. **Trigger conditions & alert linkage:** Explicitly name the alert, symptom, dashboard, or HTTP failure that invokes the runbook so responders reach it immediately when paged.[6][13]
2. **Ownership & metadata:** Assign a single responsible owner and record a last-reviewed or last-drilled date; an unmaintained runbook creates false confidence during an outage.[2][6]
3. **Preconditions & access:** List required hosts, permissions, credentials, and pre-flight checks upfront so a responder does not discover missing access mid-procedure.[6]
4. **Exact commands & expected output:** Provide copy-pasteable commands with clear placeholders and state the expected output or exit code at each step.[6] Ambiguous instructions such as "restart the service the usual way" fail the test of whether a competent engineer unfamiliar with the service can execute it at 3 a.m.[6]
5. **Verification:** Define concrete health signals (HTTP status codes, database integrity checks, container health, or resource status) that confirm recovery.[6][11][12]
6. **Rollback & escalation:** Provide an explicit abort or rollback path when a step fails, plus clear escalation criteria so responders know when to stop and page an owner.[5][6]
7. **Tom Limoncelli's 7-section baseline (via PagerDuty):** Service overview (purpose, contacts, bug reporting), build instructions, deploy/from-scratch instructions, common operational tasks, a "pager playbook" mapping every alert to steps, disaster recovery (failover/restore), and SLAs/RPO/RTO.[4]

## 3. Incident Response & Postmortem Integration

- **Incident Command System (ICS) & the 3Cs:** The Google SRE Workbook models incident response on ICS around three goals—**Coordinate**, **Communicate**, and **Maintain Control**—with clearly separated roles: **Incident Commander (IC)**, **Operations Lead (OL)**, and **Communications Lead (CL)**.[1] PagerDuty's Incident Response Guide similarly structures operations into *Before*, *During*, and *After* an incident, defining severity levels (SEV-1 to SEV-3), IC/Deputy/Scribe roles, and auto-remediation.[3]
- **Mitigation-first & early declaration:** Both Google SRE and Atlassian emphasize declaring incidents early, escalating without hesitation, and prioritizing service restoration before deep root-cause debugging.[1][5] When multiple responders collaborate, a live incident document should record working theories, eliminated causes, and debugging output.[1]
- **Blameless postmortems & action items:** Postmortems must be blameless, factual, data-driven, and published promptly.[2] Every user-affecting outage should produce prioritized, owned, and tracked preventative action items—and postmortem findings should feed directly back into updating stale runbooks.[2][7]
- **Continuous drills (Game Days / DiRT):** Google (DiRT, Wheel of Misfortune) and PagerDuty (Failure Friday) treat drills as mandatory muscle memory: teams stage controlled failures using real tools and follow up with a report closing any gaps discovered.[1]

## 4. Cloud Well-Architected & Platform Operations Alignment

- **Operations as code:** AWS Well-Architected Operational Excellence emphasizes treating infrastructure, configuration, and operational procedures as versioned, testable code so responses are consistent and repeatable rather than improvised.[8]
- **Observability, SLOs, and toil reduction:** Google Cloud's Well-Architected Operational Excellence pillar pairs clear incident response procedures with SLOs, observability, and automation to eliminate manual toil and minimize incident impact.[9][10]
- **Platform health semantics:** Modern container and GitOps tooling separates liveness, readiness, and resource health. Kubernetes documents structured debugging for probe failures and pod states (`CrashLoopBackOff`, `ImagePullBackOff`),[11] while Argo CD surfaces explicit `Healthy`, `Progressing`, `Degraded`, and `Suspended` states.[12]
- **Alert-to-triage linkage:** Grafana Alerting links metric and log alert rules directly to notification and triage workflows.[13]

## 5. Implications for `career-os` and Project Stator

- Every runbook in this repository must be **versioned in Git** alongside the scripts it invokes (`scripts/deploy.sh`, `scripts/backup-db.sh`, `scripts/restore-drill.sh`).
- Every runbook must separate **verified/drilled** commands (backed by captured execution output) from **`UNVERIFIED`** steps (documented from code/config but not yet executed live).
- Destructive operations (live database restore, image rollback, `make nuke` in Stator) must include explicit preconditions, non-destructive verification steps, and abort thresholds.

## Sources

[1] https://sre.google/workbook/incident-response — Google SRE Workbook: Incident Response (Ch. 9)
[2] https://sre.google/workbook/postmortem-culture — Google SRE Workbook: Postmortem Culture (Ch. 10)
[3] https://docs.pagerduty.com/ops-guides/incident-response-guide — PagerDuty: Incident Response Guide
[4] https://www.pagerduty.com/resources/automation/learn/what-is-a-runbook — PagerDuty: What is a Runbook?
[5] https://www.atlassian.com/incident-management/handbook — Atlassian: Incident Management Handbook
[6] https://docs.rootly.com/glossary/runbook — Rootly: What Is a Runbook?
[7] https://docs.rootly.com/glossary/runbook-vs-playbook — Rootly: Runbook vs Playbook
[8] https://docs.aws.amazon.com/wellarchitected/latest/framework/operational-excellence.html — AWS Well-Architected: Operational Excellence
[9] https://docs.cloud.google.com/architecture/framework/operational-excellence — Google Cloud Well-Architected: Operational Excellence
[10] https://docs.cloud.google.com/architecture/framework/operational-excellence/manage-incidents-and-problems — Google Cloud Well-Architected: Manage Incidents and Problems
[11] https://kubernetes.io/docs/tasks/debug — Kubernetes: Monitoring, Logging, and Debugging
[12] https://argo-cd.readthedocs.io/en/stable/operator-manual/health — Argo CD: Resource Health
[13] https://grafana.com/docs/grafana/latest/alerting — Grafana Alerting Documentation
