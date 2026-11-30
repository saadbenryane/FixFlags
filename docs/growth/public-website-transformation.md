# Public website transformation

## Starting inventory

| Surface | Existing behavior and work needed |
| --- | --- |
| Home, product, coverage | The approved hero, browser captures, cart verification, monitoring history, detailed check registry and interactive Site sample are strong. Connect the three outcomes to the product, explain what the anonymous check covers, and clarify why scheduled care matters. |
| Navigation and solutions | Product, AI builders, pricing, docs and changelog are in the header. Agencies and AI builders already have useful URLs. Ads, ecommerce, service, booking and SaaS buyers lack clear destinations. |
| Acquisition | The shared URL form opens a private Site and the worker publishes useful preview evidence before signup. Scope is initially the submitted public page. A creator claim carries existing evidence through signup. Repeated checks, incomplete evidence and provider delays have their own states. Campaign data is read from the submission page, so ordinary navigation can lose it. |
| Pricing and waitlist | One website in open beta. Pro, Team and Agency are waitlist-only under the existing billing policy. The current comparison gives planned plans and add-ons more space than what is available now. |
| Tools and resources | Broken link, link preview and placeholder tools run bounded single-page checks. Guides, blog, Help, Docs, integrations, changelog and the reviewed issue library already serve distinct intent. Retain them and make them easier to find. |
| Search and discovery | Shared metadata, sitemap, robots, llms.txt and existing legacy redirects are in place. Campaigns need an explicit indexing policy. Product and solution pages need distinct intent and internal links. |
| Privacy and trust | Evidence access, authorization and retention have separate public explanations. Browser GA is enabled before a choice on eligible pages. Advertising and journey attribution require a grant. Default analytics policy needs a founder decision with jurisdiction-specific advice before international acquisition. |
| Accessibility and performance | Preserve the site’s typography, motion preferences and mobile menu. Verify at acquisition viewport widths, measure the actual candidate and check sample, consent and URL-form interactions. |

## Implemented

- The homepage keeps the approved promise, real demo store, interactive sample and monitoring timeline. The three outcomes link to concrete examples and capability pages. The final invitation repeats the website form.
- Product, Solutions, Free tools, Resources and Pricing use the existing header and mobile menu. The existing agencies, AI builders and technical coverage addresses remain available. The product overview connects discovery, conversion and monitoring with evidence, repair, verification and scheduled care.
- Paid traffic, ecommerce, services, bookings and SaaS each have a destination with its own example, scope, questions and check input. The ads solution doubles as the paid-traffic landing page. Six other campaign angles use non-indexed pages and the same bounded analysis.
- The free website checker is now an indexable destination at the existing /new address. The existing tools remain available. The placeholder detector reads page copy without application scripts, shows up to 100 matches and wraps long evidence. Public tools require working rate limits. The private preview can show a captured robots tag that requests search exclusion, with a conditional next step. Its absence does not establish crawlability or indexing. Other initial evidence still covers the submitted public page and can arrive incrementally.
- Pricing leads with the free check and one-site beta. Pro, Team and Agency retain the existing planned amounts and waitlist paths. Agency interest uses the existing Team billing infrastructure with an agency source label. The waitlist accepts email directly through the existing admission endpoint. Joining does not purchase a subscription. Entitlements and Stripe launch gates are unchanged.
- Published pages use canonical metadata and sitemap discovery. Campaigns stay out of the sitemap and include a noindex directive. The comparison overview is indexable. Legacy comparison report links retain the private boundary. Resources include practical guides on paid destinations and AI search readiness.
- Campaign fields are bounded and kept in the current browser tab after consent. They carry across ordinary navigation into the existing durable analysis record and are cleared on withdrawal. Ad click identifiers are consented and bounded. The check API retains a referrer origin and path without arbitrary query text.

## Evidence and dependencies

- A capability listed in the registry has an evaluator and an evidence contract. Provider and production performance require separate evidence. Focus indicators with complex clipping or unresolved contrast remain outside measured keyboard evidence. PageSpeed coverage needs provider measurements. Google Analytics, Search Console and Shopify connection availability are documented in the integration guides. Automatic account lifecycle and active contact, reservation or purchase completion require their own supported and authorized setup.
- The anonymous preview covers one public page. Broader customer journeys appear in the saved Site when supported. The check distinguishes observations from what it could not establish. No analytics receipt, ranking, conversion lift or lost sales can be inferred from a page check.
- The founder chose to keep the existing GA default pending legal review. Check acquisition countries, cookies and provider settings before international traffic expansion. Advertising and additional attribution still require an explicit grant. [CNIL audience measurement guidance](https://www.cnil.fr/en/sheet-ndeg16-use-analytics-your-websites-and-applications)
- Search and AI readiness concerns observable eligibility and content signals. Search volume, paid acquisition costs and keyword difficulty remain unvalidated. Vendor sources identify distinct search and purchase intents but do not provide FixFlags demand data. [Google Search guidance](https://developers.google.com/search/docs/appearance/ai-features)
- Existing comparison claims were checked against the cited product pages. Further opportunities include accessibility governance, store monitoring and SEO reporting comparisons when supported by concrete buyer questions. [Siteimprove](https://www.siteimprove.com/) · [Silktide](https://silktide.com/governance/) · [SiteGuru](https://www.siteguru.co/) · [Ahrefs](https://ahrefs.com/site-audit) · [Search Atlas](https://searchatlas.com/)

## Commercial validation

- The existing planned prices come from the billing policy. The proposed Essential, Business and revised Agency prices are hypotheses. Confirm realized per-site check, browser, provider and support costs before committing to tiers. The $50,000 MRR ambition is a target.
- Use durable analysis admissions for distinct valid checks, then cohort by eligible traffic source and count first useful previews, claimed Sites, active schedules, waitlist interest and paid retention once available. Reused runs are a separate event. Waitlist reporting should deduplicate by plan and customer, accounting for leads that later attach to accounts.
- Test the ads landing page against the homepage first. Keep the submitted destination type comparable and test whether more visitors receive useful evidence and save a Site. Use distinct campaign tags per variant.
- Test a product sample link against the same default headline and free check. Compare first useful results and saved Sites alongside sample use. Keep pricing tests to presentation until approved pricing and paid entitlements are ready.

## Search intent

| Destination | Primary intent |
| --- | --- |
| Home | Understand FixFlags and start a free check |
| /new | Run a free website check |
| /tools and individual tools | Check a particular link, preview or page-copy problem |
| /how-it-works and /coverage | Evaluate the product, examine the evidence and understand the scope |
| /product/search-readiness | Inspect readiness for search and AI discovery |
| /product/conversion | Find friction in actions customers take |
| /product/website-monitoring | Evaluate scheduled monitoring and website care |
| /solutions | Find checks for an ad destination, shop, service, appointment, signup or client website |
| /resources, /guides and /compare | Learn how to solve a problem and choose an appropriate tool |
| /pricing and /waitlist | Understand open beta and register interest in a planned paid option |

Use `/solutions/paid-traffic` for ads about a paid destination. The other six campaign angles use `/campaign/` and should carry bounded UTM tags for attribution. The growth readiness check found no configured reporting credentials for GA4 or Search Console in this workspace. Search demand and live event receipt remain unverified.

## Local verification

- The production-mode candidate compiled and type-checked. The SEO registry, metadata, public route contracts, billing plans, UI and copy guards passed.
- The marketing JavaScript budget passed at 175 KB gzip for the shared shell and 57 KB for homepage-specific scripts. App and report controls used only on error or after interaction load on demand.
- One unthrottled Chromium pass at 390px and 1280px measured LCP between 36 and 84 ms and observed no layout shift on the homepage, pricing and paid-traffic landing page. These are local measurements without analytics providers. Production Core Web Vitals and INP require real visitor data.
- All 48 cases passed in the Chromium public suite. That included real limited previews for ecommerce, services, SaaS and booking fixtures, the Agency waitlist, menu and form interaction, disclosure and sample behavior, cookie choices, redirects and crawl metadata. All three existing free tools read the hosted FixFlags privacy and security page from the local application. Four WebKit smoke tests covered the mobile homepage and navigation, 200% sample reflow, and the authentication shell.
- The isolated worker returned an observed HTTP 503 with a next step before signup. A separate campaign visit carried consented tags across navigation, published title and indexing evidence, and preserved the same private check through email verification, Site claim and a fresh password login. The saved Site had its expected monitoring schedule and uptime target.
- A controlled owner run executed a scoped Search recheck, verified agreement between the Site and MCP results, and independently confirmed a published title repair. The same Site stayed accessible across four viewport widths in light and dark themes.
- The verification receipt, mobile and desktop captures, and local performance observations are in `test-results/runtime/public-website-transformation/`.

## Public preview completion

The signed-out preview waits for confirmed evidence before presenting the save action during an active check. Returning users can sign in to the same Site, and signed-in visitors can save a check while it runs. When a check ends without confirmed evidence, trying another page takes priority, with a same-Site retry offered where the existing admission policy allows it. New observations appear in a persistent live region, and focus stays on the sample link when the results arrive. [Preview component](../../components/sites/SiteResultsGate.tsx)

Focused tests covered waiting, limited and empty results, privacy loss, the same-Site continuation, and retry after an interrupted request. The combined working tree passed 82 relevant tests, and the isolated public candidate passed 94 focused tests, production compilation, type checking, focused lint, and the marketing JavaScript budgets at 175 KB for the shell and 57 KB for the homepage, both gzip. The separate platform session owns Watch reliability, central release integration and hosted acceptance. [Completion plan](../product-masterplan.md#required-delivery-order)

On isolated production build `hAjGh3NfTGrhFhKVduFs4`, Chromium at 390px showed an observed HTTP 503 and a next action before signup. A separate run carried a consented campaign through the mobile menu into an exact-page check, showed recorded evidence and denied access to a different browser, then verified email and claimed the same Site with the original evidence intact. A fresh password login reopened the same page's Site. Both runs used real local application and worker processes with disposable PostgreSQL, Redis and controlled website, mail and storage transports. The receipts are `completion-preview.json` and `completion-claim.json` in `test-results/runtime/public-website-transformation/`. Production release acceptance remains open.
