# Astro source guide

Start here to locate a change. Component-specific responsibilities and dependencies
are documented in each component's frontmatter; input declarations sit beside the
implementation.

## How rendering fits together

`scripts/build_astro.mjs` prepares assets and selects one of three route trees via
`astro.config.mjs`:

| Route tree | Published content |
| --- | --- |
| `entries/practice/pages/` | One practice at the domain root, selected by `SITE_ID`. |
| `entries/preview/pages/` | Selected practices beneath `/previews/<slug>/`. |
| `entries/marketing/pages/` | Marketing pages plus eligible practice previews. |

Practice route entries load data through `lib/practice-data.mjs` and delegate to
`pages/shared/PracticeHome.astro`, `ProviderPage.astro`, `TreatmentPage.astro`, or
`PracticeLegal.astro`.
Preview routes use `lib/preview-paths.mjs` to enumerate paths. Their shared page
implementations also serve standalone practice builds.

Shared pages compose `components/practice/` inside `layouts/PracticeLayout.astro`.
The layout owns the HTML document, metadata, theme setup, and shared runtime scripts;
the shared page owns page composition and page-specific behavior. Marketing routes
compose their own content using `components/marketing/` and `MarketingLayout.astro`.

## Where to make changes

| Change | Start here |
| --- | --- |
| Practice copy, provider facts, contact details, assets, or selected theme | `sites/<slug>/practice.json` and that practice's assets; follow root AGENTS.md evidence rules. |
| Prospect research, source screenshots, or original/unused images | `assessments/<slug>/assessment.md` and `assessments/<slug>/sources/`; keep the site's `source_extraction.md` linked to retained evidence. |
| Homepage section order or page-level interactions | `pages/shared/PracticeHome.astro`. |
| Homepage section navigation or visibility rules | `lib/home-sections.mjs`; keep section IDs and navigation consistent. |
| A section's markup or layout | Its file in `components/practice/`; read the frontmatter description and props. |
| Recognizable concerns and shared specialty copy | `components/practice/RecognizableConcerns.astro`, `lib/care-guidance.mjs`, and `shared/content/care-guidance.json`; see [configuration and content boundaries](../docs/recognizable-concerns-and-conditions.md). |
| Provider presentation and contact fallbacks | `components/practice/ProviderCard.astro`, `ProviderTeam.astro`, `ProviderDirectory.astro`, `ProviderProfile.astro`, and `lib/practice-view.mjs`. |
| Treatment cards, pages and routes | `components/practice/TreatmentCards.astro`, `pages/shared/TreatmentPage.astro`, and `lib/preview-paths.mjs`; see [treatment-page guidance](../docs/treatment-pages.md). |
| Metadata or structured data | `lib/seo.mjs`, `lib/practice-view.mjs`, and the shared page/layout passing the data. |
| Reusable theme appearance | `shared/styles/frontdoor.css`, `shared/themes.json`, and `lib/themes.mjs`. |
| Marketing featured practice and metrics | `marketing/marketing.json` and `lib/marketing-data.mjs`. |
| Marketing page content or a new case study | `entries/marketing/pages/`. |
| Output paths, copied assets, sitemap, or deployment validation | `scripts/build_astro.mjs`, `lib/assets.mjs`, `lib/sitemap.mjs`, and `lib/practice-production.mjs`. |

Paths in the table are relative to `src/` unless they start with `sites/`, `shared/`,
`marketing/`, `assessments/`, or `scripts/`, which are repository-root directories.

## Inputs and browser behavior

Practice components commonly receive a validated `config` from `practice.json`.
Optional `hero.imageVariants` entries (`image`, `width`) supply compressed, matching-crop
assets for native responsive image selection. Viewport-width sizing preserves detail
when object-cover enlarges and crops an image, including split desktop layouts.
Optional `fictionalDemo: true` identifies illustrative outreach concepts. These must
be noindex; the shared layout adds a disclosure on every page and omits clinical
entity schemas. Appointment sections show patient-facing consultation copy with a disabled action; location sections display illustrative contact details with disabled phone/directions
actions and omit Google reviews and live office status. Use original fictional identities and explicitly illustrative
assets and facts. Optional `home.conditionsTitle`, `home.conditionsEyebrow`, and
`home.navConditionsLabel` adapt the concerns section's language to the practice.
Teams of five or more generate a complete `/providers/` directory; smaller teams
can enable it with `providerDirectory: true`. Optional `home.featuredProviderSlugs`
selects homepage cards; `providerDirectory: false` explicitly disables the directory.
Selections preserve supplied order and require an enabled directory.
Omit that selection to show the entire team. Names and profile URLs still come from
the single `providers` roster. Compact cards use the existing specialty and credentials;
they do not infer provider locations or availability. Directory and profile routes
share native links and retain preview indexing/action restrictions. Retirement removes
the selected slug and retains an enabled directory; production redirects lead there.
Provider profiles show identity before portraits on mobile and render all supplied
biography paragraphs and nonempty education categories.
Across themes, non-physician profiles combine `credentials` and `specialty` into
one line, such as “PhD · Clinical Psychologist.”
PA-C profiles instead use “Certified Physician Assistant” to avoid repeating the
abbreviation and its meaning. Additional qualifications such as CAQ in Psychiatry
remain in `certifications` and the Education & Training section; clinical focus
belongs in the tagline. Original credentials remain in `practice.json`.
NP profiles use “Nurse Practitioner” on that identity line, with verified degrees
and certifications in Education & Training. NP-specific credentials or an explicit
nurse-practitioner role identify this case; APRN alone does not establish NP status.
PA/NP roles prevent a doctoral title from implying physician status.
Homepage cards, compact directory cards, and provider profiles share this identity
formatting through `providerIdentityLine()`; do not format credentials separately
for each surface.
The reflective variant places hero imagery in normal flow on smaller screens and
uses the `home-provider-solo` hook for desktop introduction/card composition.
The editorial and structured clinical themes' mobile action bar observes the main hero/profile actions and appears once they
leave view; without JavaScript or IntersectionObserver the bar stays available.
Base editorial practices share the spacing and readability improvements while
retaining team cards and the original background-image hero composition. Their
mobile hero height follows its content rather than reserving a tall empty area.
Structured clinical practices use the same responsive spacing and mobile hero behavior;
three-provider teams occupy one row at wide desktop sizes, with two columns on tablets.
The existing provider classification identifies physicians (MD/DO or a supported
physician role); “Dr.” alone does not make someone a physician. Physician profiles
retain separate credential and specialty lines. Missing values do not produce an
empty separator, and long identity lines may wrap on small screens. Keep the two
source fields separate in `practice.json`; no practice-specific display flag is needed.
Optional `footer.frontdoorCredit: true` adds a linked “Website by frontdoor.health”
credit to practice home/treatment and legal footers, including preview builds.
It is omitted by default. Practice home, provider, directory, and treatment footers
group enabled public patient-information destinations when at least three exist;
they link to homepage sections or the directory, never directly to restricted
scheduling/portal/telehealth actions. Mobile provider actions retain their labels.
Optional provider `imagePosition: {"x": 50, "y": 20}` adjusts the portrait focal
position in percentage coordinates (0–100) on introduction cards, directory cards,
and profiles. Omit it to keep the existing top-centered crop.
The optional `privacyPolicy` object supplies a heading, summary, document resources
(`title`/`url`), and sections (`heading`/`paragraphs`) for patient-privacy content
on the privacy page. Shared website privacy disclosures remain separate.
Optional `appointmentSection.telehealth` supplies `heading`, `summary`, `label`
and an HTTPS `url` for scheduled-visit access in homepage/provider appointment
sections. It respects preview action disabling and uses existing-patient CTA tracking.
Optional `appointmentSection.primaryCtaLabel` overrides the scheduling action
label on home and provider pages without changing its destination or tracking.
Optional `appointmentSection.presentation: "standard"` gives fictional demos the
full appointment/contact layout with all patient actions disabled. The default
fictional presentation remains compact; real-practice actions remain unchanged.
`lib/practice-view.mjs` derives display values; layouts receive the resolved theme.
Optional `careGuidance` selects shared psychiatry, psychotherapy, or pulmonology copy with
`contentKeys`, optional concern selection and heading/intro/navigation overrides,
and optional practice-specific `practiceHelp` when it adds information. Multiple keys require explicit
heading, introduction, and four to six unique concern IDs; duplicate concerns merge
into one list. `replaceConditions: true` replaces the homepage conditions section
while retaining its `#conditions` anchor for existing provider links. Otherwise,
the new section precedes the retained condition list at `#care-guidance`.
All selected concerns sections follow the hero and precede providers, including replacements.
Only replacement sections add a header item; all selected sections appear in
patient-information footers. Treatment links reference existing configured slugs,
and appointment actions remain in existing page sections. Shared source metadata
stays internal; it does not establish practice-specific services or credentials.
Concern descriptions are optional; single-phrase concerns render without a description paragraph.
Optional `careOptions` supplies a heading, summary, and `items` with heading/summary
pairs for core services after providers and before conditions. It renders only
when configured and adds a Services navigation item. Advanced treatments remain
in the separate treatment section. Fictional demos disable treatment contact
actions and insurance contact cards.
Optional `treatments` entries generate `/treatment/<slug>/` in standalone builds
and `/previews/<practice>/treatment/<slug>/` in both preview targets. The optional
`treatmentSection` supplies homepage heading/summary. Non-empty lists enable
homepage cards and navigation; omitted/empty lists generate neither. Treatment
pages use the practice phone for contact and ordinary public-resource links;
they never render scheduling, portal, or telehealth destinations. Indexing follows
the practice configuration. Indexable builds discover these routes in the sitemap
and list them in `llms.txt`.
The production `llms.txt` guide summarizes enabled homepage sections, approved
payment and telehealth copy, and explicit practice-level availability. Office
hours come from the displayed `location.hours`, with `location.timeZone`
when supplied and telehealth-only days from `location.weeklyHours`; absent hours
or time zones are not guessed.
Factual details precede page-link sections; larger rosters and treatments get separate
link groups. Indexable standalone pages link to the guide with a route-relative
`rel="describedby"` link. Preview and nonindexable builds publish neither the guide
nor its discovery link.
`build:practice` regenerates and validates the guide on every build; no manual
export or separate release step is needed. Validation checks that every guide
destination exists and every indexable page's discovery link resolves to the file.
Many components already declare a `Props` interface. Document unusual semantics
beside the relevant property rather than maintaining a second list of input types.

Add `sites/<slug>/assets/favicon.svg` to link a practice favicon on every page.
The normal practice and preview builds copy the file to the published assets.

Astro renders these pages to static HTML. Explicit scripts provide interactions:
email-copy buttons depend on `CopyEmailScript`, Lucide placeholders need icon
initialization, and Google ratings and the preview-request form own browser handlers.
Keep those dependencies with the containing page when moving components.

Practice and preview routes share markup but differ in route depth, indexing, and
configured action availability. Preserve relative asset links and propagate
`isPreview` through homepage/provider composition. Shared CSS scopes appearance by
theme and design variant; prefer those rules over practice-specific overrides.

## Maintaining documentation and verifying changes

Keep frontmatter comments concise: purpose, meaningful inputs, and non-obvious
constraints. Update them when behavior changes. Avoid caller inventories or comments
that repeat markup. Frontmatter comments are source documentation, not public HTML.

Follow the root AGENTS.md verification routing. For shared Astro changes, run
`npm run verify:change`; browser tests and baseline guidance live in
`tests/verification/README.md`. For visual changes, also inspect the built pages at
mobile and desktop sizes using the repository's documented `file://` workflow.

Listed `financialPolicy.fees` entries support an optional `description` string, rendered below the amount and duration to explain what the session includes.
