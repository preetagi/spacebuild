import { useEffect, useMemo, useRef, useState } from "react"
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Calendar,
  Check,
  Dumbbell,
  Laptop,
  Lock,
  Menu,
  Music,
  Plane,
  Search,
  ShieldCheck,
  Smartphone,
  Tablet,
  Timer,
  Users,
  X,
} from "lucide-react"
import "./marketing.css"

const FLIP_WORDS = ["box", "apps", "chats"] as const

const BOX_POSSIBILITIES = [
  { id: "work", tag: "Work", title: "Q4 Studio Launch", meta: "4 of 5 tasks ready", tone: "navy" },
  { id: "music", tag: "Music", title: "Acoustic Bridge Notes", meta: "Capo 3 · Am → F → C", tone: "amber" },
  { id: "kitchen", tag: "Kitchen", title: "Miso Ramen Prep", meta: "12m broth timer", tone: "cream" },
  { id: "fitness", tag: "Fitness", title: "Half-Marathon Block", meta: "Week 6 · Tempo 8km", tone: "navy" },
  { id: "leisure", tag: "Friends", title: "Kyoto in November", meta: "Shared with Maya & Liam", tone: "amber" },
] as const

const LIFE_MODES = [
  { id: "work", label: "Work", line: "Run launches, client notes, and budgets on your own terms." },
  { id: "leisure", label: "Leisure", line: "Plan trips, weekend dinners, and reading lists without clutter." },
  { id: "fitness", label: "Fitness", line: "Track training blocks, recovery, and meals in one calm view." },
  { id: "music", label: "Music", line: "Keep lyrics, chord charts, and rehearsal memos together." },
] as const

type AppTabId = "assistant" | "musician" | "team" | "friends" | "knowledge"

const APP_TABS: { id: AppTabId; label: string; tag: string; icon: typeof Calendar }[] = [
  { id: "assistant", label: "Personal Assistant", tag: "Daily brief", icon: Calendar },
  { id: "musician", label: "Musician Notes", tag: "Chords & lyrics", icon: Music },
  { id: "team", label: "Team Workspace", tag: "Product launch", icon: Users },
  { id: "friends", label: "Friends Planner", tag: "Group trip", icon: Plane },
  { id: "knowledge", label: "Knowledge Vault", tag: "Your notes", icon: BookOpen },
]

const KNOWLEDGE_CARDS = [
  {
    id: "n1",
    category: "Notes",
    title: "Design principles for calm interfaces",
    excerpt: "Keep chrome quiet, put richness into real content, and let people edit directly.",
    updated: "Updated 2h ago",
  },
  {
    id: "n2",
    category: "Decisions",
    title: "Why connector tokens stay isolated",
    excerpt: "Sharing a space link grants access to the space, never your OAuth credentials.",
    updated: "Updated yesterday",
  },
  {
    id: "n3",
    category: "Links",
    title: "Kyoto ryokan & train timetable",
    excerpt: "Saved with notes for Maya and Liam.",
    updated: "Updated 3d ago",
  },
]

const CHAPTERS = [
  { id: "autonomy", label: "Your rules" },
  { id: "musician", label: "Creators" },
  { id: "kitchen", label: "Kitchen" },
  { id: "portability", label: "Devices" },
  { id: "apps", label: "Apps" },
  { id: "collaborate", label: "Collaborate" },
  { id: "knowledge", label: "Security" },
]

function BrandMark() {
  return (
    <svg className="brand-mark" width="26" height="26" viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <rect width="28" height="28" rx="8" fill="#0F1D3A" />
      <circle cx="14" cy="14" r="6" fill="#FF8A00" />
      <circle cx="16.5" cy="11.5" r="2" fill="#FAF7F0" />
    </svg>
  )
}

export function MarketingHome() {
  const pageRef = useRef<HTMLDivElement | null>(null)
  const boxStageRef = useRef<HTMLDivElement | null>(null)

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [activeChapter, setActiveChapter] = useState<string>("autonomy")
  const [flipIndex, setFlipIndex] = useState(0)
  const [boxOpen, setBoxOpen] = useState(0.18)

  // Autonomy rules & life modes
  const [activeLifeMode, setActiveLifeMode] = useState<(typeof LIFE_MODES)[number]["id"]>("work")
  const [rules, setRules] = useState({
    askBeforeSaving: true,
    keepNotesPrivate: true,
    adaptToRoutine: true,
  })

  // Musician interactive notes
  const [musicNotes, setMusicNotes] = useState([
    { id: "m1", text: "Verse 2: switch to fingerpicking on Am → F", tag: "Chords", done: true },
    { id: "m2", text: "Record 45s acoustic bridge memo before 6 PM", tag: "Studio", done: false },
    { id: "m3", text: "Share rough setlist with Maya for Friday", tag: "Live", done: false },
  ])

  // Kitchen tablet interactive steps
  const [kitchenSteps, setKitchenSteps] = useState([
    { id: "k1", text: "Char ginger, garlic & scallions in sesame oil", time: "4 min", done: true },
    { id: "k2", text: "Simmer dashi & white miso gently (no boil)", time: "12 min", done: false },
    { id: "k3", text: "Soft-boil eggs & top with toasted nori", time: "6 min", done: false },
  ])
  const [kitchenTimerOn, setKitchenTimerOn] = useState(false)

  // Portability device switcher
  const [activeDevice, setActiveDevice] = useState<"laptop" | "tablet" | "phone">("laptop")

  // Apps stage
  const [activeAppTab, setActiveAppTab] = useState<AppTabId>("assistant")
  const [knowledgeFilter, setKnowledgeFilter] = useState<"All" | "Notes" | "Decisions" | "Links">("All")
  const [knowledgeQuery, setKnowledgeQuery] = useState("")
  const [teamTasks, setTeamTasks] = useState([
    { id: "tm1", title: "Ship responsive landing page", owner: "Maya", done: true },
    { id: "tm2", title: "Verify encrypted token isolation", owner: "Sam", done: true },
    { id: "tm3", title: "Invite 12 design partners to shared space", owner: "You", done: false },
  ])
  const [tripStops, setTripStops] = useState([
    { id: "tr1", place: "Fushimi Inari early walk", votes: 3, picked: true },
    { id: "tr2", place: "Nishiki Market lunch", votes: 2, picked: false },
    { id: "tr3", place: "Philosopher’s Path afternoon", votes: 3, picked: true },
  ])

  // Continuous flipping word timer
  useEffect(() => {
    const id = window.setInterval(() => {
      setFlipIndex((prev) => (prev + 1) % FLIP_WORDS.length)
    }, 2200)
    return () => window.clearInterval(id)
  }, [])

  // Scroll-scrubbed 3D box + parallax cutouts + reveal + active chapter
  useEffect(() => {
    const scroller = pageRef.current
    if (!scroller) return

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const revealTargets = scroller.querySelectorAll<HTMLElement>("[data-reveal]")

    if (reducedMotion) {
      setBoxOpen(1)
      revealTargets.forEach((el) => el.setAttribute("data-visible", "true"))
      return
    }

    const revealObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.setAttribute("data-visible", "true")
            revealObserver.unobserve(entry.target)
          }
        }
      },
      { root: scroller, threshold: 0.1, rootMargin: "0px 0px -32px 0px" },
    )
    revealTargets.forEach((el) => revealObserver.observe(el))

    const chapterObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.target.id) {
            setActiveChapter(entry.target.id)
          }
        }
      },
      { root: scroller, rootMargin: "-35% 0px -55% 0px", threshold: 0 },
    )
    for (const ch of CHAPTERS) {
      const el = scroller.querySelector<HTMLElement>(`#${ch.id}`)
      if (el) chapterObserver.observe(el)
    }

    let rafId = 0
    const updateScrollEffects = () => {
      rafId = 0
      const vh = scroller.clientHeight || window.innerHeight
      const scrollTop = scroller.scrollTop

      // 3D box opening progress across first 520px of scroll
      const progress = Math.min(1, Math.max(0.18, 0.18 + (scrollTop / 420) * 0.82))
      setBoxOpen(progress)

      // Parallax cutouts
      const parallaxEls = scroller.querySelectorAll<HTMLElement>("[data-parallax]")
      parallaxEls.forEach((el) => {
        const speed = Number(el.dataset.parallax || "0")
        const rect = el.getBoundingClientRect()
        const centerOffset = rect.top + rect.height / 2 - vh / 2
        const shift = Math.max(-48, Math.min(48, -centerOffset * speed))
        el.style.transform = `translate3d(0, ${shift.toFixed(1)}px, 0)`
      })
    }

    const onScroll = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(updateScrollEffects)
      }
    }

    scroller.addEventListener("scroll", onScroll, { passive: true })
    updateScrollEffects()

    return () => {
      scroller.removeEventListener("scroll", onScroll)
      if (rafId) window.cancelAnimationFrame(rafId)
      revealObserver.disconnect()
      chapterObserver.disconnect()
    }
  }, [])

  const filteredKnowledge = useMemo(() => {
    const q = knowledgeQuery.trim().toLowerCase()
    return KNOWLEDGE_CARDS.filter((card) => {
      const matchesCat = knowledgeFilter === "All" || card.category === knowledgeFilter
      const matchesQuery =
        !q || card.title.toLowerCase().includes(q) || card.excerpt.toLowerCase().includes(q)
      return matchesCat && matchesQuery
    })
  }, [knowledgeFilter, knowledgeQuery])

  const activeLife = LIFE_MODES.find((m) => m.id === activeLifeMode) ?? LIFE_MODES[0]
  const flapAngle = Math.round(boxOpen * 128) // 23deg -> 128deg open

  return (
    <div className="marketing-page" ref={pageRef}>
      {/* Apple-style slim floating pill header */}
      <header className="marketing-nav-wrap">
        <div className="marketing-nav-pill">
          <a className="marketing-wordmark" href="/" aria-label="Space Mango home">
            <BrandMark />
            <span>Space Mango</span>
          </a>
          <nav aria-label="Main navigation">
            {CHAPTERS.map((ch) => (
              <a key={ch.id} href={`#${ch.id}`} className={activeChapter === ch.id ? "is-current" : undefined}>
                {ch.label}
              </a>
            ))}
          </nav>
          <div className="marketing-nav-actions">
            <a className="nav-quiet-link" href="/?login=1">
              Sign in
            </a>
            <a className="nav-pill-cta" href="/?create=1">
              Create space
            </a>
            <button
              type="button"
              className="mobile-menu-btn"
              aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen((open) => !open)}
            >
              {mobileMenuOpen ? <X size={18} strokeWidth={1.5} /> : <Menu size={18} strokeWidth={1.5} />}
            </button>
          </div>
        </div>
      </header>

      {mobileMenuOpen && (
        <div className="mobile-nav-drawer" role="dialog" aria-label="Mobile navigation">
          {CHAPTERS.map((ch) => (
            <a key={ch.id} href={`#${ch.id}`} onClick={() => setMobileMenuOpen(false)}>
              {ch.label}
            </a>
          ))}
          <a className="primary-cta" href="/?create=1">
            Create your space <ArrowRight size={16} strokeWidth={1.5} aria-hidden="true" />
          </a>
        </div>
      )}

      <main>
        {/* Chapter 1: Centered Hero with Flipping Word + Scroll-Opening 3D Box */}
        <section className="hero-chapter" aria-labelledby="hero-title">
          <div className="hero-centered">
            <p className="eyebrow">Space Mango Personal Assistant</p>
            <h1 id="hero-title">
              Your life doesn’t fit in a{" "}
              <span className="flip-slot" aria-live="polite">
                <span key={FLIP_WORDS[flipIndex]} className="flip-word">
                  {FLIP_WORDS[flipIndex]}
                </span>
              </span>
            </h1>
            <p className="hero-sub">
              Work. Leisure. Fitness. Music. You imagine it—your space opens around what you want.
            </p>
            <div className="hero-actions">
              <a className="primary-cta" href="/?create=1">
                Create your space <ArrowRight size={16} strokeWidth={1.5} aria-hidden="true" />
              </a>
              <a className="text-cta" href="#autonomy">
                See what unfolds
              </a>
            </div>
          </div>

          {/* 3D Box that opens as you scroll, releasing infinite possibilities */}
          <div className="box-stage" ref={boxStageRef}>
            <div className="box-emerging-grid" style={{ opacity: Math.min(1, boxOpen * 1.15) }}>
              {BOX_POSSIBILITIES.map((card, i) => {
                const spread = (boxOpen - 0.18) / 0.82
                const offsetX = (i - 2) * spread * 14
                const offsetY = -spread * (28 + (i % 2) * 18)
                const scale = 0.88 + spread * 0.12
                return (
                  <div
                    key={card.id}
                    className={`emerging-card tone-${card.tone}`}
                    style={{
                      transform: `translate3d(${offsetX.toFixed(1)}px, ${offsetY.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`,
                    }}
                  >
                    <span>{card.tag}</span>
                    <strong>{card.title}</strong>
                    <small>{card.meta}</small>
                  </div>
                )
              })}
            </div>

            <div className="cube-scene" aria-hidden="true">
              <div className="cube-body">
                <div className="cube-face cube-front">
                  <span className="cube-seal">Space Mango</span>
                </div>
                <div className="cube-face cube-back" />
                <div className="cube-face cube-left" />
                <div className="cube-face cube-right" />
                <div className="cube-face cube-bottom" />
                <div
                  className="cube-flap cube-flap-left"
                  style={{ transform: `rotateZ(${-flapAngle}deg)` }}
                />
                <div
                  className="cube-flap cube-flap-right"
                  style={{ transform: `rotateZ(${flapAngle}deg)` }}
                />
                <div
                  className="cube-flap cube-flap-back"
                  style={{ transform: `rotateX(${flapAngle}deg)` }}
                />
              </div>
              <div className="cube-glow" style={{ opacity: boxOpen * 0.85 }} />
            </div>
            <p className="box-hint">Scroll to open the box</p>
          </div>
        </section>

        {/* Chapter 2: Be the boss of your life */}
        <section className="autonomy-chapter" id="autonomy" data-reveal aria-labelledby="autonomy-title">
          <div className="chapter-centered">
            <p className="eyebrow">You’re the boss</p>
            <h2 id="autonomy-title">Be the boss of your life</h2>
            <p className="chapter-lead">
              Work how you want. Rest how you want. Not what AI tells you.
            </p>

            <div className="life-pills" role="tablist" aria-label="Life areas">
              {LIFE_MODES.map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  role="tab"
                  aria-selected={activeLifeMode === mode.id}
                  className={activeLifeMode === mode.id ? "life-pill is-active" : "life-pill"}
                  onClick={() => setActiveLifeMode(mode.id)}
                >
                  {mode.label}
                </button>
              ))}
            </div>
            <p className="life-mode-caption" key={activeLife.id}>
              {activeLife.line}
            </p>

            <div className="rules-bar" role="group" aria-label="Your assistant rules">
              <button
                type="button"
                className={rules.askBeforeSaving ? "rule-toggle is-on" : "rule-toggle"}
                onClick={() => setRules((r) => ({ ...r, askBeforeSaving: !r.askBeforeSaving }))}
                aria-pressed={rules.askBeforeSaving}
              >
                <span className="rule-dot" />
                Ask before saving
              </button>
              <button
                type="button"
                className={rules.keepNotesPrivate ? "rule-toggle is-on" : "rule-toggle"}
                onClick={() => setRules((r) => ({ ...r, keepNotesPrivate: !r.keepNotesPrivate }))}
                aria-pressed={rules.keepNotesPrivate}
              >
                <span className="rule-dot" />
                Keep personal notes private
              </button>
              <button
                type="button"
                className={rules.adaptToRoutine ? "rule-toggle is-on" : "rule-toggle"}
                onClick={() => setRules((r) => ({ ...r, adaptToRoutine: !r.adaptToRoutine }))}
                aria-pressed={rules.adaptToRoutine}
              >
                <span className="rule-dot" />
                Adapt to my routine
              </button>
            </div>
          </div>
        </section>

        {/* Chapter 3: Musician managing his notes (Background-free Cutout + Parallax) */}
        <section className="persona-chapter" id="musician" data-reveal aria-labelledby="musician-title">
          <div className="persona-grid">
            <div className="cutout-stage" data-parallax="0.06">
              <img
                src="/brand/cutout-musician.png"
                alt="A musician holding an acoustic guitar and an open notebook"
                loading="lazy"
              />
            </div>
            <div className="persona-content">
              <p className="eyebrow">For creators & musicians</p>
              <h2 id="musician-title">Keep your chords, lyrics, and studio notes in one place</h2>
              <p className="persona-short">
                No folders to maintain. Capture a melody note between takes and pick up right where you left off.
              </p>
              <div className="mini-app-card">
                <div className="mini-app-head">
                  <Music size={16} strokeWidth={1.5} aria-hidden="true" />
                  <span>Songwriting · Track 04</span>
                </div>
                <ul className="mini-check-list">
                  {musicNotes.map((note) => (
                    <li key={note.id}>
                      <button
                        type="button"
                        className={note.done ? "mini-row is-done" : "mini-row"}
                        onClick={() =>
                          setMusicNotes((prev) => prev.map((n) => (n.id === note.id ? { ...n, done: !n.done } : n)))
                        }
                        aria-pressed={note.done}
                      >
                        <span className="check-box" aria-hidden="true">
                          {note.done && <Check size={12} strokeWidth={2} />}
                        </span>
                        <span className="mini-row-text">{note.text}</span>
                        <span className="mini-row-tag">{note.tag}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* Chapter 4: Kitchen Tablet while cooking (Background-free Cutout + Parallax) */}
        <section className="persona-chapter persona-chapter-white" id="kitchen" data-reveal aria-labelledby="kitchen-title">
          <div className="persona-grid persona-grid-flip">
            <div className="persona-content">
              <p className="eyebrow">Hands-free in the kitchen</p>
              <h2 id="kitchen-title">Your tablet becomes a calm kitchen companion</h2>
              <p className="persona-short">
                Check off prep steps, run a broth timer, and keep your recipes clean—without digging through ad-filled
                blogs.
              </p>
              <div className="mini-app-card">
                <div className="mini-app-head">
                  <Timer size={16} strokeWidth={1.5} aria-hidden="true" />
                  <span>Weeknight Miso Ramen</span>
                  <button
                    type="button"
                    className={kitchenTimerOn ? "timer-chip is-on" : "timer-chip"}
                    onClick={() => setKitchenTimerOn((v) => !v)}
                  >
                    {kitchenTimerOn ? "11:48 running" : "Start 12m timer"}
                  </button>
                </div>
                <ul className="mini-check-list">
                  {kitchenSteps.map((step) => (
                    <li key={step.id}>
                      <button
                        type="button"
                        className={step.done ? "mini-row is-done" : "mini-row"}
                        onClick={() =>
                          setKitchenSteps((prev) => prev.map((s) => (s.id === step.id ? { ...s, done: !s.done } : s)))
                        }
                        aria-pressed={step.done}
                      >
                        <span className="check-box" aria-hidden="true">
                          {step.done && <Check size={12} strokeWidth={2} />}
                        </span>
                        <span className="mini-row-text">{step.text}</span>
                        <span className="mini-row-tag">{step.time}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
            <div className="cutout-stage" data-parallax="-0.06">
              <img
                src="/brand/cutout-kitchen.png"
                alt="A person in a linen apron cooking while reading a tablet on a stand"
                loading="lazy"
              />
            </div>
          </div>
        </section>

        {/* Chapter 5: Portability — Screen inside Laptop / Tablet / Phone */}
        <section className="portability-chapter" id="portability" data-reveal aria-labelledby="portability-title">
          <div className="chapter-centered">
            <p className="eyebrow">Portable by design</p>
            <h2 id="portability-title">Your space moves with you</h2>
            <p className="chapter-lead">
              Start on your laptop at a desk, check it on a kitchen tablet, or update it from your phone on a run.
            </p>

            <div className="device-switcher" role="tablist" aria-label="Device preview">
              <button
                type="button"
                role="tab"
                aria-selected={activeDevice === "laptop"}
                className={activeDevice === "laptop" ? "device-tab is-active" : "device-tab"}
                onClick={() => setActiveDevice("laptop")}
              >
                <Laptop size={16} strokeWidth={1.5} aria-hidden="true" /> Laptop
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeDevice === "tablet"}
                className={activeDevice === "tablet" ? "device-tab is-active" : "device-tab"}
                onClick={() => setActiveDevice("tablet")}
              >
                <Tablet size={16} strokeWidth={1.5} aria-hidden="true" /> Kitchen Tablet
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeDevice === "phone"}
                className={activeDevice === "phone" ? "device-tab is-active" : "device-tab"}
                onClick={() => setActiveDevice("phone")}
              >
                <Smartphone size={16} strokeWidth={1.5} aria-hidden="true" /> Phone
              </button>
            </div>
          </div>

          <div className="device-stage" key={activeDevice}>
            {activeDevice === "laptop" && (
              <div className="laptop-frame">
                <div className="laptop-screen">
                  <div className="screen-topbar">
                    <span>Space Mango · Studio Launch</span>
                    <span className="screen-pill">Synced</span>
                  </div>
                  <div className="screen-columns">
                    <div className="screen-col">
                      <strong>Active Sprint</strong>
                      <p>Design review with Maya · 14:00</p>
                      <p>Finalize release notes · Ready</p>
                    </div>
                    <div className="screen-col">
                      <strong>Fitness & Break</strong>
                      <p>
                        <Dumbbell size={14} strokeWidth={1.5} aria-hidden="true" /> 6km evening run
                      </p>
                      <p>Stretch & hydrate at 17:30</p>
                    </div>
                  </div>
                </div>
                <div className="laptop-base" />
              </div>
            )}

            {activeDevice === "tablet" && (
              <div className="tablet-frame">
                <div className="tablet-screen">
                  <div className="screen-topbar">
                    <span>Kitchen · Dinner Prep</span>
                    <span className="screen-pill">Hands-free</span>
                  </div>
                  <div className="tablet-grid">
                    <div>
                      <strong>Ingredients</strong>
                      <p>Miso paste, dashi, scallions, soft egg</p>
                    </div>
                    <div>
                      <strong>Timer</strong>
                      <p className="big-timer">12:00</p>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeDevice === "phone" && (
              <div className="phone-frame">
                <div className="phone-screen">
                  <div className="screen-topbar">
                    <span>Kyoto Trip</span>
                    <span className="screen-pill">Live</span>
                  </div>
                  <p className="phone-line">Maya added 2 ryokan options in Gion</p>
                  <p className="phone-line">Morning train: 07:40 from Kyoto Station</p>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Chapter 6: Interactive Apps Stage */}
        <section className="apps-section" id="apps" data-reveal aria-labelledby="apps-title">
          <div className="apps-header">
            <div>
              <p className="eyebrow">One assistant. Infinite spaces</p>
              <h2 id="apps-title">Shape any app you need</h2>
            </div>
            <p className="apps-lead">Click through live Space Mango views below.</p>
          </div>

          <div className="apps-tabs" role="tablist" aria-label="Space Mango app views">
            {APP_TABS.map((tab) => {
              const Icon = tab.icon
              const isActive = activeAppTab === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={isActive ? "app-tab is-active" : "app-tab"}
                  onClick={() => setActiveAppTab(tab.id)}
                >
                  <Icon size={16} strokeWidth={1.5} aria-hidden="true" />
                  <span>{tab.label}</span>
                  <small>{tab.tag}</small>
                </button>
              )
            })}
          </div>

          <div className="app-stage" key={activeAppTab}>
            {activeAppTab === "assistant" && (
              <div className="showcase-panel showcase-panel-grid">
                <div className="showcase-panel-card">
                  <span className="panel-kicker">Context remembered</span>
                  <h3>Good morning — here’s your day</h3>
                  <div className="brief-rows">
                    <div>
                      <span>09:30</span>
                      <p>Design review with Maya — notes linked from Tuesday</p>
                    </div>
                    <div>
                      <span>14:00</span>
                      <p>Confirm Kyoto ryokan dates before rate hold expires</p>
                    </div>
                    <div>
                      <span>18:00</span>
                      <p>Guitar rehearsal — Track 04 bridge memo ready</p>
                    </div>
                  </div>
                </div>
                <div className="showcase-panel-card showcase-panel-warm">
                  <span className="panel-kicker">Your rules</span>
                  <h3>Always under your control</h3>
                  <p className="panel-copy">Every change waits for your approval.</p>
                </div>
              </div>
            )}

            {activeAppTab === "musician" && (
              <div className="showcase-panel">
                <div className="showcase-panel-head">
                  <div>
                    <h3>Track 04 — Acoustic Demo</h3>
                    <p>Chords, lyrics, and studio memos</p>
                  </div>
                  <span className="workbench-badge">92 BPM · Capo 3</span>
                </div>
                <ul className="interactive-app-list">
                  {musicNotes.map((note) => (
                    <li key={note.id}>
                      <button
                        type="button"
                        className={note.done ? "app-row-btn is-done" : "app-row-btn"}
                        onClick={() =>
                          setMusicNotes((prev) => prev.map((n) => (n.id === note.id ? { ...n, done: !n.done } : n)))
                        }
                      >
                        <span className="check-box" aria-hidden="true">
                          {note.done && <Check size={12} strokeWidth={2} />}
                        </span>
                        <span className="app-row-title">{note.text}</span>
                        <span className="app-row-owner">{note.tag}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {activeAppTab === "team" && (
              <div className="showcase-panel">
                <div className="showcase-panel-head">
                  <div>
                    <h3>Q4 Studio Launch</h3>
                    <p>Shared with Maya, Sam, and Elena</p>
                  </div>
                  <span className="workbench-badge">
                    {teamTasks.filter((t) => t.done).length} / {teamTasks.length} complete
                  </span>
                </div>
                <ul className="interactive-app-list">
                  {teamTasks.map((task) => (
                    <li key={task.id}>
                      <button
                        type="button"
                        className={task.done ? "app-row-btn is-done" : "app-row-btn"}
                        onClick={() =>
                          setTeamTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, done: !t.done } : t)))
                        }
                      >
                        <span className="check-box" aria-hidden="true">
                          {task.done && <Check size={12} strokeWidth={2} />}
                        </span>
                        <span className="app-row-title">{task.title}</span>
                        <span className="app-row-owner">{task.owner}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {activeAppTab === "friends" && (
              <div className="showcase-panel">
                <div className="showcase-panel-head">
                  <div>
                    <h3>Kyoto Autumn Trip</h3>
                    <p>Shared via link with Priya & Liam</p>
                  </div>
                  <span className="workbench-badge">Live trip</span>
                </div>
                <ul className="interactive-app-list">
                  {tripStops.map((stop) => (
                    <li key={stop.id}>
                      <button
                        type="button"
                        className={stop.picked ? "app-row-btn is-done" : "app-row-btn"}
                        onClick={() =>
                          setTripStops((prev) =>
                            prev.map((s) =>
                              s.id === stop.id
                                ? { ...s, picked: !s.picked, votes: s.picked ? s.votes - 1 : s.votes + 1 }
                                : s,
                            ),
                          )
                        }
                      >
                        <span className="check-box" aria-hidden="true">
                          {stop.picked && <Check size={12} strokeWidth={2} />}
                        </span>
                        <span className="app-row-title">{stop.place}</span>
                        <span className="app-row-owner">{stop.votes} votes</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {activeAppTab === "knowledge" && (
              <div className="showcase-panel">
                <div className="knowledge-toolbar">
                  <div className="knowledge-search">
                    <Search size={16} strokeWidth={1.5} aria-hidden="true" />
                    <input
                      type="search"
                      value={knowledgeQuery}
                      onChange={(e) => setKnowledgeQuery(e.target.value)}
                      placeholder="Search your knowledge"
                      aria-label="Search your knowledge"
                    />
                  </div>
                  <div className="knowledge-filters" role="group" aria-label="Filter notes">
                    {(["All", "Notes", "Decisions", "Links"] as const).map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        className={knowledgeFilter === cat ? "filter-pill is-active" : "filter-pill"}
                        onClick={() => setKnowledgeFilter(cat)}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="knowledge-cards-preview">
                  {filteredKnowledge.map((card) => (
                    <article key={card.id}>
                      <span className="knowledge-tag">{card.category}</span>
                      <h4>{card.title}</h4>
                      <p>{card.excerpt}</p>
                      <small>{card.updated}</small>
                    </article>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Chapter 7: Collaborate & Share (Background-free Team Cutout + Parallax) */}
        <section className="persona-chapter" id="collaborate" data-reveal aria-labelledby="collaborate-title">
          <div className="persona-grid">
            <div className="persona-content">
              <p className="eyebrow">Collaborate and share</p>
              <h2 id="collaborate-title">Work as a team, or with friends</h2>
              <p className="persona-short">
                Share a live space with one link. Plan a trip together or ship a launch—while your personal accounts stay
                private.
              </p>
              <ul className="collaborate-points">
                <li>
                  <Users size={16} strokeWidth={1.5} aria-hidden="true" />
                  <span>One shared link for teammates or friends</span>
                </li>
                <li>
                  <Lock size={16} strokeWidth={1.5} aria-hidden="true" />
                  <span>Your credentials never leave your account</span>
                </li>
              </ul>
            </div>
            <div className="cutout-stage" data-parallax="0.06">
              <img
                src="/brand/cutout-team.png"
                alt="Two teammates smiling while looking at a laptop and notebook together"
                loading="lazy"
              />
            </div>
          </div>
        </section>

        {/* Chapter 8: Deep Dark Security & Knowledge Chapter */}
        <section className="security-chapter" id="knowledge" data-reveal aria-labelledby="knowledge-title">
          <div className="security-inner">
            <p className="eyebrow">Your knowledge, protected</p>
            <h2 id="knowledge-title">Knowledge that belongs to you</h2>
            <p className="security-sub">
              Structured around your life, never locked in a feed, and protected by cryptographic isolation.
            </p>
            <div className="security-grid">
              <article>
                <span>01</span>
                <h3>You own your knowledge</h3>
                <p>Your notes, goals, and decisions stay inside your spaces, ready whenever you return.</p>
              </article>
              <article>
                <span>02</span>
                <h3>Cryptographically secure</h3>
                <p>
                  Connector tokens and OAuth sessions are encrypted with derived keys in isolated storage scoped to
                  your verified account.
                </p>
              </article>
              <article>
                <span>03</span>
                <h3>Clear boundaries</h3>
                <p>
                  <ShieldCheck size={16} strokeWidth={1.5} aria-hidden="true" className="inline-icon" />
                  Sharing a space never shares your private credentials with collaborators.
                </p>
              </article>
            </div>
          </div>
        </section>

        {/* Chapter 9: Manifesto, FAQ & Closing */}
        <section className="manifesto-band" id="manifesto" data-reveal aria-labelledby="manifesto-title">
          <div>
            <p className="eyebrow">The Space Mango manifesto</p>
            <h2 id="manifesto-title">You were never meant to fit the software</h2>
            <p>Computers should adapt to how you live and work—not the other way around.</p>
            <a className="manifesto-link" href="/manifesto/">
              Read the manifesto <ArrowRight size={16} strokeWidth={1.5} aria-hidden="true" />
            </a>
          </div>
        </section>

        <section className="answers-section" id="answers" data-reveal aria-labelledby="answers-title">
          <div>
            <p className="eyebrow">Questions, answered</p>
            <h2 id="answers-title">A few things to know</h2>
          </div>
          <div className="answers-list">
            <details>
              <summary>What is Space Mango?</summary>
              <p>
                Your personal assistant and own space—built around your work, leisure, fitness, or creative projects.
              </p>
            </details>
            <details>
              <summary>Can I share with friends or a team?</summary>
              <p>
                Yes. Share any space via a link so friends or teammates collaborate live, while your personal connector
                credentials stay private.
              </p>
            </details>
            <details>
              <summary>Who owns my knowledge and how is it secured?</summary>
              <p>
                Your knowledge lives in your own spaces, and connector tokens are encrypted with derived keys scoped to
                your verified account.
              </p>
            </details>
          </div>
        </section>

        <section className="closing-section" data-reveal aria-labelledby="closing-title">
          <BrandMark />
          <h2 id="closing-title">Make space for what matters</h2>
          <p>You bring the idea. We’ll give it a place to begin.</p>
          <a className="closing-cta" href="/?create=1">
            Create your space <ArrowRight size={16} strokeWidth={1.5} aria-hidden="true" />
          </a>
        </section>
      </main>

      <footer className="marketing-footer">
        <a className="marketing-wordmark" href="/" aria-label="Space Mango home">
          <BrandMark />
          <span>Space Mango</span>
        </a>
        <span>Your world. Your space</span>
        <a href="/?login=1">
          Sign in <ArrowUpRight size={16} strokeWidth={1.5} aria-hidden="true" />
        </a>
      </footer>
    </div>
  )
}
