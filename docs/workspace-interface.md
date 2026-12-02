---
status: canonical
authority: interface
reviewed_at: 2026-10-26
supersedes: []
---

# Site interface contract

**TARGET.** Behavior: [PRD](product-prd.md). IA: [product-architecture.md](product-architecture.md). Intent: [vision](../knowledge/vision.md). Language: [voice-and-copy.md](voice-and-copy.md). Plan: [product-masterplan.md](product-masterplan.md). Tokens: [DESIGN.md](../DESIGN.md). Current report routes retain their [legacy contract](../knowledge/report-contract.md) during migration.

This file owns progressive states, Flag detail, and interaction quality. If navigation or object names disagree with [product-architecture.md](product-architecture.md), the architecture wins.

## Experience principle

**Founder correction, October 10:** comprehensive underneath, effortless on the surface. Prioritization must not suppress useful results to create a signup teaser. The overview gives bounded current health, coverage, freshness, monitoring, and important attention; category depth exposes all available results and scope; a Flag owns its observation, evidence, fix guidance, and recovery proof. Keep successful, failed, incomplete, stale, not applicable, and unchecked states distinguishable. Use measured execution receipts rather than inventing a pass ledger from absent Flags. Tile taxonomy and the public loop remain design questions, not fixed marketing requirements.

## One persistent place

First analysis loads directly into the Site shell and becomes its dashboard. Preserve identity and useful discoveries across loading, completion, refresh, retry and account claim. No disposable report followed by another workspace.

Design mobile-first. Desktop reveals more information using the same mental model and routes.

## Primary navigation

Customer chrome follows [product-architecture.md](product-architecture.md). Do not organize around scans, reports, audits, or an Agent tab.

| Destination    | Customer question                                   | Contents                                                                                         |
| -------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Websites       | Which websites are mine?                            | Full-width Site rows at `/dashboard`, preceded by one persistent Analyze control                    |
| Site Overview  | What works and what needs fixing on this website?  | Site identity, monitoring, visible recovery, and a prioritized grid of category summary cards       |
| Pages          | Which pages have problems?                          | Recorded page inventory, page-specific captures and direct Flag actions                            |
| Timeline       | What has changed over time?                          | Recorded checks, findings, rechecks and verified recoveries, with supporting Flag trends           |
| Integrations   | Which tools add context?                             | Supported connections with recognizable logos and plain status                                    |
| Site settings  | How is this Site configured?                        | Page to watch, monitoring cadence and pause/resume, notifications, automatic account checks, and Remove Site |
| Site questions | Explain this evidence                               | Shared floating chat, scoped to the current Site or Flag                                              |

Account, billing and Site switching are supporting controls. Outcomes and Flags are primary content; Pages groups the same findings by recorded URL. Journeys, category health and execution diagnostics remain depth. No Agent | Report split, scores-first hero, raw-check grid, arbitrary dashboard builder or integration marketplace.

The selected Site uses Overview, Pages, Timeline, Integrations, and Settings on desktop and mobile, with All websites as the return action. Timeline and Integrations are views of the same Site dashboard, not separate report products. Production verification remains separate from local implementation. Pages has its own navigation destination. Journeys and diagnostics remain in card depth.

## Home hierarchy

The [card-board experience](card-board-experience.md) owns the selected Site's flat grid. Show categorized findings and automatic checks in an aligned responsive grid. Integrate visitor-action evidence into the relevant category without duplicate rows. Do not render an Add action or a check-configuration wizard. Public evidence works before connections, which enrich the same product.

Site identity, monitoring, and one current result lead. The Flag count is that result only when Flags exist or the evidence is current and clear. Incomplete scope and its recovery action remain visible. Execution detail appears only while work is running, interrupted, partial, or failed. Completed pipeline narration does not remain on Overview. Attention appears inside the related category card, where every Flag is its own action row. Overview is the only categorized Flag list. Flag counters return to its attention categories; individual Flag detail remains available. A quiet Site still supplies scope and freshness in card depth.

## Shared board rules

- The homepage sample and authenticated Site use the same summary, category-row, technology, monitoring, and integration components.
- Summary cards communicate a result or useful operating state. Never use filler counts such as “With 0 Flags,” “Still to check,” “Review areas,” or “Daily schedule.” Prefer Flags, Areas checked, and Daily monitoring active.
- Put the category Flag count and status dot at the top right of each category card, with the dot farthest right. Checking again is one Site-level action in the header beside Copy all fixes; category rechecking belongs in the category detail. A category shows only the setup it needs (website access, connections), below its Flags. Flagged areas share one surface, separated by space. The Flag title opens the Flag; each row carries one quiet copy icon. Highlight each Flag row on hover or keyboard focus.
- One primary button per view. Fix this first carries it (Copy fix) beside View Flag; Copy all fixes then follows as a secondary button. Labels stay short: Copy fix, Copy all fixes, Preview. When some checks could not finish, one plain sentence with a See why link sits at the foot of the overview, after the results.
- When no AI builder is known for the Site, the owner is asked where it was built in one line inside Fix this first, never as a separate panel.
- The app panel on the left opens with a website selector (All websites, then each Site). For a Site it lists Overview, Pages, Timeline and Settings; without one it offers Websites. Billing, API keys, account settings, Docs, Help, theme and sign out live in the account menu at its foot. There are no Site tabs across the top; phones keep the bottom bar for the same four sections.
- The Site header carries the website name with its detected tools on one quiet line beneath it, and on the right the recorded check time, the monitoring schedule, then Copy all fixes and Check again. Label a partial check as partial. After a failed or interrupted attempt, label the retained timestamp as previous results. The Flag list carries no visible heading.
- Pause keeps the schedule available to resume. Choosing Off removes the schedule and disables uptime checks. Settings retain the last completed check in either state.
- Tracking summarizes the strongest recorded browser evidence for the checked pages. Library transfer, event attempts, intentionally stopped requests and confirmed endpoint responses use different explanations. Provider recording needs its own evidence.
- The overview opens with one row: the page preview, Fix this first as the widest card, and two small figure cards (Flags, pages). The fixes start right beneath it. Fix this first names its category, the problem in the same words as the Flag list, and its page in plain words (the root path reads as your homepage), with the handoff at its foot.
- Each Flag shows its priority as five equal bars stacked upward, filled from the bottom to its level in Flag Orange and named for assistive technology (four bars and up is the fix-first band). The bars replace the dot and the priority words.
- Copy all fixes copies in one click, then shows exactly what was copied with Done and a quiet Download the complete file. Rows, Pages and Timeline carry one copy icon and no preview. When the browser blocks copying, one Copy button retries; if it is still blocked, the text stays selected with the keyboard shortcut named.
- Settings panels share the page title's left edge. Each panel leads with its status and controls; its explanation sits in a disclosure after them.
- The Websites list shows each Site as one row with a readable preview. A plan limit is one quiet line under the list with its waitlist link, not a warning. Loading shows the same heading and one row.
- Summary and clear categories stay borderless. Use neutral surfaces and a small priority/count accent for flagged categories, with no glowing cards. Each Flag has its own right-aligned arrow and copy shortcut, visible on hover or keyboard focus and always available on touch screens.
- Clear category rows show only the name, green icon, and status controls. Opening them reveals the complete check list. Flagged categories use orange icons.
- Flag titles name observable failures, such as a page not loading, a measured slow page, or a missing payment form. Detection alone never establishes private integration configuration such as test keys. Flag rows use an orange dot, left indentation, and a hover surface without underlining. Areas checked opens the existing coverage list.
- Give the overall Flag count one primary location in the summary. Site identity stays in the sidebar.
- The Monitoring disclosure lists the owner’s configured priority checks and opens each check’s evidence. Settings retains the detailed schedule and results. Paused schedules do not show a countdown.
- Owners can add a page check beside an eligible recorded page. The button saves the exact public URL and offers schedule setup when needed. The check opens its own evidence and returns to Pages. An owner can pause one of the additional checks to make room for another.
- After copying a prompt, show a temporary bottom-center confirmation with a countdown bar and a link to the public guide at `/docs/fix-with-ai`.
- The complete detected-tool list sits alongside the capture and summary. Use the real product logo when available and pair color with a text state. “Detected” describes evidence of use, not proof that the tool works. A detected tool may become a suggested integration for more data and checks, but it is not connected until the customer connects it.
- Timeline opens with recorded checks, findings, rechecks and verified recoveries. Show incomplete coverage alongside any Flags that were found. A supporting Flag trend appears after the history when at least two completed website-wide results provide counts. The Overview can link to one recently verified fix after current Flags, using the repair date and exact Flag. An open recurrence takes precedence in the Overview. Monitoring cadence and pause/resume belong in Settings.
- Pages explains the current check’s observed discovery limits. Timeline keeps those details with the original check. Reaching the page or link limit, missing source links and ending before discovery finishes are separate recorded facts.
- Repair briefs and Timeline entries open the exact check for the current Site owner. A retained check remains accessible after it leaves the recent Timeline. The detail shows its original date, scope, result, coverage and Flag links when available. A check still underway shows its current execution state.
- Timeline and Integrations replace the board content inside the persistent Site shell. They do not open in a modal.
- Integrations use recognizable logos and plain states such as Connected, Suggested, or Available. Connections add context and do not establish recovery.
- Do not use horizontal or vertical divider lines or card outlines. Use spacing, surface tone and typography to establish hierarchy, following [DESIGN.md](../DESIGN.md). A temporary countdown bar communicates confirmation duration.

Do not force a green overall label when an important Outcome is unverified or stale. A Site can be reachable while Checkout fails. A security or HTTP signal can fail without proving Checkout failed. Distinguish Outcome health from raw signal/category health.

## Outcome, Journey and Page

Use concrete Outcome names such as Checkout and Signup. Supported availability and discovered checkout checks are maintained automatically. A Journey is one browser path underneath a human-facing Outcome. No customer confirmation is required for automatic checks; preserve owner-authored labels and pauses. Preserve edited understanding across future analysis.

Show expectation, state, freshness, related pages/actions, execution methods and verification limits on expansion. A page may contribute to multiple Outcomes or none. Pages outside Journeys remain checkable. Coverage lists actual responsibility and gaps without hundreds of toggles.

## Flag detail

Start with what happened and where. Show affected scope, observed behavior, expected behavior, evidence, and limitations. Add technical detail progressively. Evidence matches the claimed page, viewport and time; missing evidence has an honest state.

Copy fix prompt is the coding-tool handoff for an individual Flag, a selected set, a category, or all open Flags. Every copy control offers a prompt preview; the canonical inline task and original hash define the copied scope. Links give context without granting access. Selecting a Flag opens its detail in place and restores the actual opener when closed. The canonical full detail and history route remains available. Site questions is reserved for grounded product explanation. Support remains a separate conversation in the same floating panel. Keep fix instructions structured around reproduction, expected result and verification criteria. Never automatically message another person or tool.

Recheck shows real progress and retains prior attempts. When a Flag still needs review after a recheck, show the evidence first and keep the next Recheck visible. Previous fix instructions have their own disclosure. A resolved Flag displays the fresh independent proof and its time. Copying instructions and marking a task done leave the observed Flag status intact.

## State requirements

| State                     | Required presentation                                                                                                 |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Learning                  | Persisted discoveries and genuine running work; no generic fake progress or invented results                          |
| Partial                   | Useful confirmed facts plus explicit missing scope; retry where possible                                              |
| Healthy                   | 0 Flags for that scope, plus a useful metric; coverage and latest verification remain available                       |
| Flags present             | Ranked meaningful Flags (counts, not “Needs attention” prose); Recommendations stay in the card, not in notifications |
| Couldn't verify           | What prevented a reliable answer and useful recovery/context action                                                   |
| Stale or delayed          | Last known evidence distinguished from current coverage; never quietly green                                          |
| No Journey inferred       | Useful page checks plus lightweight intent correction; no fabricated journey                                          |
| 0 Flags                   | Successful attention state when coverage supports it; not omniscience; Recommendations may still exist                |
| Fix verification          | Running, persistent failure, inconclusive, verified recovery and recurrence                                           |
| Watch activation          | Account/claim progress and actual scheduling result; retry activation independently of login                          |
| Connection absent/revoked | Existing answer remains usable; missing context explicit                                                              |
| Error                     | Preserve Site/history and offer recovery; no dead-end alternate report page                                           |

## Connections and history

Offer context where its purpose is obvious: commerce inside Buy, Search Console beside a search concern, Meta beside a paid landing page. The Integrations view lists supported connections and their status with real logos. Site settings manages connection configuration without becoming a logo marketplace.

Show significant changes and recoveries with source/time. Avoid event-log noise in Home. Deployment correlation is phrased as timing until evidence supports causality.

## Visual and interaction quality

Keep approved brand tokens and existing accessible primitives. Replace decorative review/how-it-works art with real Site and Flag proof when available. No fake examples presented as live customer output.

Use clear focus order, 44px touch targets, status text alongside color, readable text, keyboard access, reduced motion and loading announcements without excessive screen-reader chatter. Verify at 375, 768 and 1280px, plus zoom/reflow. Desktop must not add essential actions unavailable on mobile.

## Automatic account checks

Settings contains one default-on preference for eligible owned Sites. Explain the reusable test account, occasional disposable signup/deletion tests, plus aliases and automatic email verification. Show redacted account state and separate signup, verification, signed-in-page and deletion results. No field mapping, customer mailbox or cleanup hook is required for this mechanism.

Routine checks reuse the retained account. A disposable signup runs initially, after material form changes, or on an explicit request. Unresolved disposable accounts block replacement. Deletion is exercised on the disposable account; explicit owner cleanup may also delete the retained account. Unsupported flows and incomplete deletion remain visible limitations. Existing Safe Form fixtures retain their separate authorization contract.
