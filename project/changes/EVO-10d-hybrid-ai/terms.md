# EVO-10d · Provider terms (read 2026-11-30)

Quotes are copied from the pages as fetched on 2026-11-30, without a login. **This is a reading of public text, not legal advice.** Terms change, so plan step 7 re-reads them before the first live frontier call.

## Verdicts

| # | Use | Verdict | Risk if wrong |
|---|---|---|---|
| T1 | This app runs `claude -p` on the owner's own plan, for the owner only | **Grey.** Anthropic documents `claude -p` on subscription limits, but other clauses cut against an HTTP bridge in front of it | Claude account action |
| T2 | Train a local model on Claude outputs | **Not permitted** without Anthropic's authorization | Account action |
| T3 | Use Claude outputs as a comparison set to choose local models | **Grey.** The usage policy says "train"; the Consumer Terms say "develop or train" | Account action |
| T4 | This app runs `agy -p` on a consumer Google AI plan | **Against the terms as written** | Antigravity and Gemini CLI suspension. Google's general terms also reach the whole Google Account for material or repeated breaches |
| T5 | Train a local model on Gemini outputs | **Not permitted** | Same as T4 |
| T6 | Use Gemini outputs as a comparison set | **Grey, wider than T3:** "develop machine learning models or related AI technology" | Same as T4 |

**On T3 and T6:** the exit policy compares the two sides every week from nightly shadow runs, so it is routine use of frontier results, not a one-off check. No page read mentions model comparison either way.

## Anthropic

### Consumer Terms: <https://www.anthropic.com/legal/consumer-terms> (effective Oct 8, 2025)

Under "You may not access or use, or help another person to access or use, our Services in the following ways":

> To develop any products or services that compete with our Services, including to develop or train any artificial intelligence or machine learning algorithms or models or resell the Services.

> Except when you are accessing our Services via an Anthropic API Key or where we otherwise explicitly permit it, to access the Services through automated or non-human means, whether through a bot, script, or otherwise.

> You also may not make your Account available to anyone else.

On the owner's data:

> We may use Materials to provide, maintain, and improve the Services and to develop other products and services, including training our models, unless you opt out of training through your account settings. Even if you opt out, we will use Materials for model training when: (1) you provide Feedback to us regarding any Materials, or (2) your Materials are flagged for safety review

### Usage Policy: <https://www.anthropic.com/legal/aup> (effective Nov 12, 2026)

> Use outputs to train an AI model (e.g., “model scraping” or “model distillation”) without prior authorization from Anthropic

> Resell, proxy, or otherwise provide access to Claude through unauthorized means, including services that route requests through consumer subscriptions or misrepresent the product or client being used

The second clause is the closest one to the bridge. It sits under reselling and giving access to Claude, and the bridge gives access to nobody but the account holder. Its wording, "services that route requests through consumer subscriptions", is still broad.

### Claude Code legal and compliance: <https://code.claude.com/docs/en/legal-and-compliance> (no date shown)

> Advertised usage limits for Pro, Max, and Ultra plans assume ordinary, individual usage of Claude Code and the Agent SDK.

> OAuth authentication is intended exclusively for purchasers of Claude Free, Pro, Max, Ultra, Team, and Enterprise subscription plans and is designed to support ordinary use of Claude Code and other native Anthropic applications.

> Developers building products or services that interact with Claude’s capabilities, including those using the Agent SDK, should use API key authentication through Claude Console or a supported cloud provider. Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users.

> developers may not collect, store, or intermediate Claude.ai credentials or session tokens

> Nor does it prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription, including where a platform hosts Claude Code

The same page says that preinstalling or running Claude Code inside a product or service **offered to customers** needs the Commercial Terms.

### Claude Agent SDK with your plan: <https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan> (page dated October 30, 2026)

> Update October 7, 2026: Claude Max, Ultra, and Team plans now include monthly API credits. They cover the Claude API, Claude Managed Agents, and the Claude Agent SDK and claude -p when you run them with an API key from your linked Claude Console organization. Nothing changes for your plan: when you’re signed in with your Claude plan, the Claude Agent SDK and claude -p still draw from your subscription limits.

> Update June 15, 2026: We’ve paused the previously-announced changes to Claude Agent SDK usage. For now, nothing has changed: Claude Agent SDK, claude -p, and third-party app usage still draw from your subscription limits.

### Reading of T1

- **For:** the Consumer Terms allow automated access "where we otherwise explicitly permit it". Claude Code documents `claude -p`, and the support page says it draws from subscription limits. The bridge runs the unmodified binary, never handles a credential (the CLI reads its own), and serves one person: the account holder.
- **Against:** "developers building products or services" are told to use API keys, and the usage policy names services that route requests through consumer subscriptions.
- **Conditions the design enforces:** only the admin, only calls the admin started, a low daily cap, no household access, no credential handling and an unmodified binary.
- **If career-os were ever offered to other people with this bridge switched on,** the hosting and "on behalf of their users" clauses would apply. The bridge stays off by default, and the README says it is for the account holder only.

### Anthropic data settings and retention

- **Claude Code data usage** (<https://code.claude.com/docs/en/data-usage>, no date shown):
  > We will train new models using data from Free, Pro, Max, and Ultra accounts when this setting is on (including when you use Claude Code from these accounts).

  > Users who allow data use for model improvement: 5-year retention period

  > Users who don’t allow data use for model improvement: 30-day retention period

  > Privacy settings can be changed at any time at claude.ai/settings/data-privacy-controls.
- **Retention** (<https://privacy.claude.com/en/articles/10023548-how-long-do-you-store-my-data>, dated July 1, 2026; it calls the setting "Model Improvement"):
  > We retain inputs and outputs for up to 2 years and trust and safety classification scores for up to 7 years if your chat or session is flagged

  > Where you have provided feedback to us (e.g. by submitting feedback through our thumbs up/down button or sent bug reports), we retain data associated with that submission for 5 years.
- **Pay-per-token guard** (<https://support.claude.com/en/articles/11145838-use-claude-code-with-your-pro-max-or-ultra-plan>): usage credits are a separate switch that lets a plan keep going past its limit. An `ANTHROPIC_API_KEY` in the environment makes Claude Code bill the API instead of the plan.

### How `claude -p` reports a limit

- The [Agent SDK TypeScript reference](https://code.claude.com/docs/en/agent-sdk/typescript) documents `rate_limit_event` with `status` (`allowed`, `allowed_warning`, `rejected`), `resetsAt`, `utilization`, `overageEnabled`, and `errorCode: "credits_required"`. The [Python reference](https://code.claude.com/docs/en/agent-sdk/python) says to back off when the status is `rejected`.
- The [headless docs](https://code.claude.com/docs/en/headless) document a `system/api_retry` event with `error: rate_limit`.
- **Observed on 2.1.332, not in the pages read:** per-window numbers (`unifiedWindows.five_hour` and `.seven_day`, each with `utilization`, `resetsAt` and `status`) and `isUsingOverage`. The event appeared with `--output-format stream-json`, not in the single `json` result. The design treats these two fields as optional.

## Google

### Antigravity Additional Terms: <https://antigravity.google/terms> (no date shown)

They apply together with the Google Terms of Service and Privacy Policy.

> This includes, but is not limited to, using the Service in connection with products not provided by us. Using third party software, tools, or services to access the Service (e.g. using OpenClaw with Antigravity OAuth) is a breach of this Agreement. Such actions may be grounds for suspension or termination of your Antigravity and/or Gemini CLI accounts.

> We use Interactions to evaluate, develop, and improve Google and Alphabet research, products, services and machine learning technologies.

> Google employees and contractors may access, view, review and use Interactions. Please don’t submit confidential information

> Even when your Telemetry is toggled off, Google still uses your data to provide the service, process any feedback and help keep Antigravity safe.

### Antigravity FAQ: <https://antigravity.google/docs/faq> (no date shown)

> Using third-party software, tools, or services to access Antigravity is a violation of our Terms of Service

> Antigravity CLI headless mode (agy -p) is intended for direct scripting and CI workflows. Wrapping agy inside third-party coding agents or applications, or automating account rotation, is not supported under consumer plans.

For third-party tools the FAQ points to a Gemini Enterprise or AI Studio API key. Both are billed separately, and the owner ruled out pay-per-token.

**Reading of T4:** career-os plus the bridge is an application that wraps `agy`. Running it for one person doesn't change that. The [headless docs](https://antigravity.google/docs/cli/headless) support scripts and CI, and the FAQ draws the line at wrapping `agy` inside applications. The tool-denial check in `spec.md` was a direct scripted run.

### Google Terms of Service: <https://policies.google.com/terms?hl=en&gl=US> (effective July 30, 2026)

> using AI-generated content from our services to develop machine learning models or related AI technology

Under "Suspending or terminating your access to Google services":

> Google may suspend or terminate your access to the services or delete your Google Account if any of these things happen:

> you materially or repeatedly breach these terms, service-specific additional terms, or policies

career-os also uses the owner's Google sign-in for Gmail, Drive and Calendar. If that is the same account as the AI plan, T4 puts those at risk too.

### Other Google pages

- [Generative AI Additional Terms](https://policies.google.com/terms/generative-ai) (last modified August 9, 2023): the page says they stopped applying to consumers on May 22, 2024, when the general terms took over the topic.
- [Generative AI Prohibited Use Policy](https://policies.google.com/terms/generative-ai/use-policy) (last modified December 17, 2024): no clause on training or automated access. Its one "automated" line is about high-impact decisions about people made without human supervision, in areas that include employment.
- [Gemini API Additional Terms](https://ai.google.dev/gemini-api/terms) (effective March 23, 2026): API only, read for comparison.
- [Google One terms](https://one.google.com/terms-of-service) (last modified October 1, 2026): they take in the general terms and add no AI-use clause that changes T4 to T6.
- **Plans and quota** ([plans](https://antigravity.google/docs/plans), [usage](https://antigravity.google/docs/cli/commands/usage), no dates): limits refresh every five hours and weekly. The plans page has an AI-credits choice:
  > Never use AI credits automatically; wait until the baseline quota refreshes
- **Quota-exhausted output from `agy -p`:** not documented on any page read, and not triggered.

### Google data settings

- **Antigravity:** "Enable Telemetry", in the Settings panel under Account ([settings docs](https://antigravity.google/docs/settings)). The docs say of the CLI:
  > This choice is saved with your account instead of in settings.json.
- No retention period for Interactions is stated. Deletion is by email request to Antigravity support.
- The terms don't say exactly which uses stop when the toggle is off.
- Gemini Apps has its own activity setting. No page read says that it controls Antigravity data.

## Not read or not available

- No effective date on: Claude Code legal and compliance, data usage, headless and Agent SDK pages; the Antigravity terms, FAQ, settings, plans, usage and headless pages.
- The live account settings pages (claude.ai and Google) need a login and weren't opened. The owner confirms the setting names there.
- Anthropic Commercial Terms (not what a consumer plan uses) and the Google APIs terms (fetched, not read).
- The retention section of the Google Privacy Policy (linked, not fetched). <https://antigravity.google/privacy> redirects to that policy, and no separate Antigravity privacy notice was found.
- The Anthropic Supported Regions Policy.
- Licences of the local candidate models. A licence must be checked before that model is ever trained (EVO-23).
