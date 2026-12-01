---
name: space-mango-design
description: Apply Space Mango's distinctive celestial brand identity and user-first product design to websites, landing pages, product interfaces, prototypes, and marketing visuals. Use when designing, auditing, implementing, or generating assets for Space Mango.
---

# Space Mango — Brand & Product Design Skill

**Version:** 1.0 · **Design principle:** *Playful in its imagination. Serious in its simplicity.*

## 0. Read this before designing

This is a **practical design-and-copy skill**, not a license to invent product features. Read `assets/manifest.json`, preview `previews/contact-sheet.jpg`, and use the supplied imagery rather than introducing unrelated cosmic illustrations. The definitive visual reference is the user's original identity in `references/original-celestial-identity.png`. New scene assets translate that personality into polished marketing compositions.

**North star:** **Software should fit you. Not the other way around.**

**One-sentence product story:** Space Mango is your own space for everything you want to do: a place that takes shape around you, brings your world together, and grows with you.

**The launch moment:** A person describes a goal → a useful, goal-shaped space appears → they change the goal → their space changes. Illustrate this with functional UI, not mere decorative orbits.

## Core principles

- **Everything from nothing.** A space begins with a person's idea; don't make them choose a category or configure a system first.
- **Zero to infinity.** Let a small starting idea have room to grow. This is a brand metaphor for possibility, not a claim that unlimited product capabilities exist today.
- **Every space has an identity.** Each space should feel shaped around its purpose and its owner's choices while staying recognizably Space Mango.
- **An app is something you use. A space is something you make your own.** Use this distinction to explain the product simply. Show the person shaping the space rather than presenting it as another fixed app.

**Brand signature:** **Nothing unnecessary. Everything possible. Unmistakably yours.** Keep it as a concise expression of the principles; avoid using “everything possible” as a literal feature or capability claim.

## 1. Who → Why → What → How

| Layer | Express this | Avoid |
|---|---|---|
| **Who** | People with ideas, plans, goals, and lives that cross categories | “power users,” “agent operators” or artificial demographic personas |
| **Why** | “Your life doesn't fit in a chat.” “You shouldn't have to adapt to software.” | “AI-driven orchestration is fragmented.” |
| **What** | “Your own space for everything you want to do.” | “A next-gen AI workspace platform.” |
| **How** | Say what you want → give it shape → refine it → let it grow | Lists of tech frameworks, APIs, and model names before showing a human result |

Homepage order: **Why → What → How → proof → future**. The “iPhone moment for AI” is **internal creative strategy**, not a public comparison or a claim of equivalence.

### Product truth and future labels

The user-provided website copy says the **current** product can accept a goal, create a focused AI space, and refine it through conversation. It describes deep app/tool connections, coordination, sharing, and fully adaptive behavior as **being built toward**. Do **not** depict future capabilities as available today without a verified product update. Label concept interfaces **Illustrative**, and future functionality **Coming**. Never use invented progress percentages, counts, or performance outcomes as evidence.

## 2. Brand personality

- **Yours:** starts with the individual, not a preset template.
- **Alive:** can grow or change with a person's plans (show the difference, not an animation for its own sake).
- **Together:** helps bring relevant things into one view; connected tools and people require accurate availability labels.
- **In control:** the person directs, reviews, changes, and approves.

**Voice:** warm, precise, unhurried, gently curious. Short, declarative headlines. Prefer one thought per line, 3–7 words when possible. Use “you” rather than “we” or “our technology” as the subject. Avoid hype (revolutionary, magical, limitless), tech jargon (agents, orchestration, applets, LLM), and claims about unbuilt features.

**Approved example copy:**

- Hero: **Your life doesn't fit in a chat.**
- Support: **Your own space for everything you want to do.**
- Alternate shift: **Software should fit you.**
- Mechanism: **Start with what you want.**
- Product distinction: **An app is something you use. A space is something you make your own.**
- Brand signature: **Nothing unnecessary. Everything possible. Unmistakably yours.**
- CTA: **Create your space** (only when it actually initiates the current creation flow).
- Signature: **Make space for what matters.**
- Manifesto: **You were never meant to fit the software.**

## 3. Design DNA — expressive outside, quiet inside

**Marketing:** immersive, tactile mango planets and carefully chosen celestial forms; large type; purposeful negative space; warm atmosphere; optional gentle orbital movement.

**Product:** focused layout, understandable navigation, crisp form controls, useful information hierarchy, unobtrusive illustrations, low cognitive load. People must always understand what is real, editable, and clickable.

**Do not** turn the dashboard into a galaxy, place 20 floating emoji-like icons around the hero, or put a gradient on every control. Distinctiveness comes from the coherent relationship between the brand world and the interface, not decoration density.

### Design tokens

See `tokens/space-mango.css` for ready-to-use variables.

| Token | Hex | Purpose |
|---|---|---|
| Space navy | `#0F1D3A` | Primary text, dark navigation, orbit accents |
| Mango | `#FF8A00` | Primary accent, brand object, selected states |
| Sun | `#FFC76A` | Warm highlights, illustration lighting |
| Cream | `#FAF7F0` | Main brand background |
| Mist | `#E9E6F4` | Quiet background layers, depth |
| Slate | `#8A94A6` | Secondary illustration color, not default body text |
| Body slate | `#53627A` | Secondary text on cream; use tested contrast |
| White | `#FFFFFF` | UI surfaces and crisp contrast areas |

**Suggested distribution:** 65% cream, 25% navy, 7% mango, 3% mist; this is a composition guideline, not a CSS quota.

**Accessibility:** use navy for normal text on cream and mango; do not put small white text on orange or small slate text on cream without checking contrast. Text and controls require WCAG-compliant contrast and clearly visible keyboard focus.

### Typography

- Primary: **Inter** or **SF Pro** if licensed/available on target device. Do not bundle proprietary fonts.
- Hero desktop: `clamp(3.4rem, 7vw, 7.5rem)`, weight 700–800, line-height 0.96–1.03, slightly tight tracking.
- H2: `clamp(2.3rem, 4.5vw, 4.5rem)`; H3: 1.4–2rem.
- Body: 1–1.125rem, line-height 1.55–1.7, maximum reading measure roughly 60–68ch.
- Tiny labels / overlines: 0.72–0.85rem with gentle tracking; never substitute tiny labels for critical instructions.
- Use giant type on a small number of screens. In product UI, prioritize legibility and data.

### Layout and surfaces

- Base spacing system: 8px; useful steps 4, 8, 12, 16, 24, 32, 48, 64, 96, 128.
- Marketing content width: approximately 1200–1320px; prose column 650–760px.
- Desktop hero: one dominant sentence, one support line, one primary CTA, **one** hero object or product reveal.
- Desktop section padding: 80–128px. Mobile: 48–72px, with 20–24px gutters.
- Marketing feature-card corner radius: 20–28px. Product cards: 12–20px. Inputs/buttons: 10–14px.
- Shadows: warm and soft, never floating neon panels or hard black drop shadows.
- Use clear light/dark section breaks; maintain calm scannability.

## 4. Meaningful celestial imagery

Each motif gets exactly one semantic job. These are not interchangeable decoration.

| Motif | Means | Use for | Asset |
|---|---|---|---|
| **Mango planet** | You; your own space | Hero, brand moment, onboarding | `assets/scenes/01-mango-planet-hero.webp`, `assets/illustrations/original-mango-planet.webp` |
| **Galaxy** | Possibilities and growth | Manifesto, high-level horizons | `assets/illustrations/original-galaxy.webp` |
| **Constellation** | Ideas, people, tools connected | Connection stories, relationship diagrams | `assets/illustrations/original-constellation.webp` |
| **Comet** | Moving forward; action | Progress transitions, completion | `assets/illustrations/original-comet.webp` |
| **Star** | New idea; discovery | Small celebratory moments, empty state | `assets/illustrations/original-star.webp` |
| **Orbit** | Relationship or continuity | Motion path that connects a prompt to resulting space | `assets/scenes/04-orbital-horizon.webp` |

Use the original brand assets as the visual source of truth. They are **not transparent PNGs**: use them on warm cream backgrounds, or commission production-grade cutouts with correct shadows. Avoid blind background removal that creates halos. Do not use the 3D motifs as functional icons at 16–20px; use simple line icons in the app.

### Asset selection

| Situation | Preferred asset | Guidance |
|---|---|---|
| Homepage / key campaign | `assets/scenes/01-mango-planet-hero.webp` | Strong right-weighted hero with text-safe left area. Display at supported resolution; no stretched full-screen 4K background. |
| Feature / brand family overview | `assets/scenes/02-celestial-family.webp` | The five visual primitives in one scene. |
| Product explanation | `assets/scenes/03-idea-to-space.webp` | A concept illustration, not a product screenshot. Label if needed. |
| Manifesto transitions / section background | `assets/scenes/04-orbital-horizon.webp` | Quiet atmospheric scene; avoid competing text. |
| Alternate softer hero | `assets/scenes/05-mango-hero-soft.webp` | Use for secondary campaigns. |
| Alternate product concept | `assets/scenes/06-ui-living-space-alt.webp` | Keep conceptual UI separate from real screenshots. |

The supplied scene crops are approximately **833×467px**. Use for cards, image panels, page sections or half-width heroes; request higher-resolution renders for giant retina backgrounds. Original cropped illustrations are approximately **270×272px**; ideal at 96–160 CSS px. Both PNG and WebP are provided.

## 5. The Space Mango signature interaction

Design one **product-revealing** animation rather than a decorative logo animation:

1. **Imagine (0–0.5s):** Visitor types “Help me launch my design studio.” Keep the input still and readable.
2. **Take shape (0.5–1.3s):** A single mango-orange orbit traces toward two or three rounded interface cards. Keep visual continuity of one starting idea.
3. **Useful space (1.3–2.0s):** Show actionable plan, checklist, next decision. This is a clearly marked concept if not the current product UI.
4. **Evolve (on interaction):** User changes a requirement. Relevant cards rearrange or update while focus and reading order remain predictable.

**Performance / accessibility:** total passive hero animation preferably ≤2s; avoid layout jank, full-screen particle systems, parallax tied to every scroll event, auto-rotating carousels, or text that changes before people can read it. Honor `prefers-reduced-motion: reduce` with an immediate static final state. For assistive tech, expose the real state changes through text, not motion alone.

**The reveal must show the product**. A planet floating over clouds is a brand image, not a substitute for a demonstration.

## 6. Component rules

- **Top nav:** mark + wordmark left; no more than 3–4 meaningful links; one clear CTA right. Use real accessible labels and link targets.
- **Hero:** Why-led headline, plain-English support text, CTA, then either interactive demo or clearly labeled concept.
- **Cards:** show a decision, task, status, or next step. Avoid vanity KPIs, made-up percentages, and placeholder “intelligence” metrics.
- **Inputs:** obvious focus states, sample prompt suggestions, clear submit action.
- **Adaptive view:** components adapt to goal while retaining accessible navigation, consistent shortcuts, predictable controls, and human override.
- **Modals:** use only for decisions that require interruption; support escape, focus trap, and close.
- **Mobile:** single-column narrative with readable type, 44px+ targets, no floating planets covering CTA or text.
- **Footer:** concise brand signature, essential navigation, clearly labeled product status.

## 7. Homepage structure (recommended)

1. **Why:** “Your life doesn't fit in a chat.”
2. **What:** “Your own space for everything you want to do.”
3. **Show:** One idea turns into a useful space with a real interaction (or illustrated demo).
4. **How:** “Start with what you want. Give it shape. Make it yours.”
5. **Possibilities:** Only 3 highly concrete stories instead of a 20-icon category catalog.
6. **What's coming:** Tool connection, sharing, and broader coordination *when not yet available*.
7. **Belief:** “Software should fit you. Not the other way around.” → manifesto.
8. **CTA:** “Make space for what matters.”

Manifesto pages should use large type, restrained atmosphere, and a clear conviction. **Do not** reproduce the homepage feature catalog there.

## 8. Figma / frontend implementation workflow

When asked to design or code a Space Mango experience:

1. Identify target: **marketing**, **product**, or **hybrid**.
2. Confirm known user goal and distinguish shipped features from concepts. If unclear, label concepts, don't guess.
3. Write the page's **Who, Why, What, How** as four short sentences before selecting visual assets.
4. Choose **one** signature image and at most **two** supporting motifs per screen.
5. Reuse supplied imagery; do not auto-generate mismatched space clipart.
6. Build responsive layout at **1440px desktop** and **390px mobile**; test 320, 768, and 1024 too.
7. Validate contrast, keyboard focus, text zoom, semantic headings, and reduced-motion behavior.
8. Perform the Jobs-style five-second check: Can a newcomer name the pain, the promised change, and the next action without explanation?
9. Audit whether any page makes a speculative feature look live. Fix before release.

### Quick quality gates

- [ ] **Clarity:** a first-time visitor understands what changes for them in 5 seconds.
- [ ] **Proof:** visitors see one concrete result, not 20 possibilities.
- [ ] **Distinctiveness:** the mango planet and celestial motifs feel original to Space Mango.
- [ ] **Restraint:** the brand imagery never hides the practical UI.
- [ ] **Truth:** future features marked Coming; demonstrations labeled where needed.
- [ ] **Accessibility:** contrast, responsive layout, focus, alt text, reduced motion.
- [ ] **Conversion:** one primary CTA and no dead buttons.

## 9. Do / don't

**Do:** preserve cream-and-navy base; make mango orange meaningful; lead with a human frustration; use brand imagery with semantic intent; show a believable idea → space transformation; add meaningful micro-interactions; test mobile-first; maintain warm, precise copy.

**Don't:** copy Apple's visual brand, typography assets, or UI; write “iPhone moment of AI” on the public homepage; lead with agents or AI infrastructure; overdecorate the page with galaxies; treat imagined screens as features already shipped; use glowing glassmorphism everywhere; create illegible cream-on-orange text; use irrelevant icons as the central story.

## 10. Working with these files

- `references/` contains the original user-supplied asset sheet and a recent mood-board reference.
- `assets/scenes/` contains six independent generated marketing compositions (PNG and WebP).
- `assets/illustrations/` contains ten individually cropped original celestial identity illustrations (PNG and WebP; cream background).
- `assets/manifest.json` lists paths and formats.
- `tokens/space-mango.css` contains CSS custom properties, utility examples, and reduced-motion handling.
- `prompts/image-prompts.md` contains recipes for additional on-brand art.
- `examples/landing-hero.html` demonstrates a responsive marketing hero.

This guide provides usable assets and rules, not a complete production logo package or a Figma source file. For production, source vector logos and high-resolution standalone art should be created or exported and reviewed by a designer.
