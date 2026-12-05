---
name: cinematic-product-storytelling
description: Plan, build, and review product launch pages that use illustration, scroll, and working demos to explain why a product matters. Use for cinematic or Apple-inspired product pages, whether making a private prototype or public launch.
---

# Cinematic product storytelling

## Start with why, then prove it

1. Specify the person, where they get stuck, and what gets easier today. Write one sentence in their language. Do not lead with architecture, a generic vision, or a list of features.
2. Make the human promise and a concrete route to proof visible on the first screen. If the brief calls for a human-first opening, cue the result through the CTA instead of forcing a dashboard into the hero. Within five seconds, a first-time visitor should understand why to keep going and where to try it.
3. Storyboard **friction → reveal → proof → what changes next → invitation**. Give each section a new job. For a long page, group 10–15 beats into roughly three acts and reserve two or three full cinematic moments. Use shorter text and static imagery between them.
4. Prove the promise early. Let a visitor make one real change and see the expected result. For example, restrict a sample lodging expense to its actual guests and verify that only those guests owe their shares. Don't make the visitor watch media or read a tutorial before trying.
5. **Feature-claims gate:** For each claim, record its evidence and classify it as shipped, working only in the demo, or concept. Write shipped claims only after verification. Label simulated data, scripted examples, and prototype-only behavior where they appear. Present concepts explicitly as such or omit them. Never imply a static mockup is live, a fixed preset is open-ended generation, or local demo state is real account persistence. If capability and copy conflict, narrow the copy.

## Choose the motion that explains the idea

| Need | Pattern |
| --- | --- |
| Tell a fixed sequence | Independent timed clip with a poster and labeled playback controls. Do not call entry-triggered playback scroll-scrubbing. |
| Show a reversible transformation | True scroll scrub: map native section progress to a pinned visual, so the same scroll position always yields the same state. Let the stage release before the visitor reaches working controls. |
| Show depth without changing meaning | Subtle decorative parallax; never make legibility or an essential result depend on it. |
| Guide the eye within one composition | A brief entrance stagger. Keep headings and controls readable without animation or JavaScript. |
| Explore alternatives | User-controlled gallery or tabs; expose names, active state, keyboard navigation, and visible focus. |
| Show the product working | Real inputs, meaningful output, and a way to undo or reset; no animation required to understand the result. |

Use sticky navigation when it helps orientation and jumping between sections. Preserve native scrolling, links, browser controls, and reading order. Avoid stacking interaction, timed playback, and scrubbing in the same scene.

## Art direction and fallbacks

Art-direct original or appropriately licensed imagery, copy, layout, and motion. Reference other sites for storytelling mechanics, not for their assets, code, trademarks, copy, signature composition, or exact visual timing. Choose the brand's own palette, type, and subject. Design wide and narrow crops around the key subject; don't shrink a desktop poster into unreadable mobile UI. Reserve dimensions, prioritize the first screen's assets, and defer below-fold media. Provide a static poster, text equivalent, and a meaningful state if media, script, or animation fails.

On narrow screens, replace long pins with stacked steps or brief transitions; keep the live demo usable by touch. Respect `prefers-reduced-motion`: remove parallax, scroll-scrubbing, and autoplay; show equivalent readable states, with optional user-initiated playback where appropriate.

## QA before handoff

- **Comprehension:** At desktop and mobile widths, show the first screen for five seconds. Ask what the visitor can do and why they would bother. Revise if they only remember the animation.
- **Proof and integrity:** Run the reference scenario with realistic sample data. Check the output, empty/error state, and reset or undo where offered. Audit each visible claim against the evidence and prototype labels.
- **Motion:** Scroll forward and backward and verify equal progress renders equal scrub state. Test after reload mid-page and direct anchor navigation. Verify clips can pause and operate independently.
- **Responsive and accessible:** Check narrow and wide views, actual touch or touch emulation, keyboard, browser zoom, and reduced motion. Focus stays visible; sticky chrome does not cover anchor targets; normal scrolling, reading order, and demo behavior survive fallback.
- **Loading:** In a slow-load check, the first screen stays understandable, delayed media does not shift controls, and unneeded below-fold assets do not block interaction. Record checks actually run and state any gaps.

## Reference

[Apple iPhone 18 Pro product page](https://www.apple.com/iphone-18-pro/) (reviewed December 5, 2026). Study how its product navigation, independent timed clips, pinned scroll-scrub sequences for camera and battery, user-controlled galleries, and staggered entries serve different jobs. Look at responsive treatment and deferred media as delivery choices, not as visuals to recreate. This is a reference, not a dependency or a template.
