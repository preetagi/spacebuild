import { useEffect, useMemo, useRef, useState } from "react"
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Calendar,
  Check,
  Lock,
  Menu,
  MessageSquare,
  Plane,
  Search,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from "lucide-react"
import "./marketing.css"

type SpaceItem = {
  id: string
  label: string
  meta: string
  done: boolean
}

type SpacePreset = {
  id: string
  chip: string
  prompt: string
  title: string
  subtitle: string
  badge: string
  people: { initials: string; name: string; color: string }[]
  items: SpaceItem[]
  memoryNote: string
}

const HERO_PRESETS: SpacePreset[] = [
  {
    id: "assistant",
    chip: "Morning brief",
    prompt: "Prepare my morning brief and priorities for today",
    title: "Today’s Focus",
    subtitle: "Personal assistant · Updated from your notes",
    badge: "Private to you",
    people: [{ initials: "YO", name: "You", color: "#0f1d3a" }],
    items: [
      { id: "a1", label: "Review Q4 studio budget before 11:00", meta: "Moved from yesterday", done: true },
      { id: "a2", label: "Send final itinerary to Maya & Liam", meta: "Waiting on ryokan link", done: false },
      { id: "a3", label: "Draft onboarding notes for new designer", meta: "Linked to Studio Launch", done: false },
    ],
    memoryNote: "Remembered: You prefer deep work blocks before noon",
  },
  {
    id: "trip",
    chip: "Friends trip",
    prompt: "Plan our autumn trip to Kyoto with Maya and Liam",
    title: "Kyoto in November",
    subtitle: "Shared with 3 friends · Live itinerary",
    badge: "Shared space",
    people: [
      { initials: "MA", name: "Maya", color: "#9a4f00" },
      { initials: "LI", name: "Liam", color: "#1d3b6b" },
      { initials: "YO", name: "You", color: "#0f1d3a" },
    ],
    items: [
      { id: "t1", label: "Book 3 nights in Gion near Shirakawa", meta: "Maya voted yes", done: true },
      { id: "t2", label: "Reserve morning train to Arashiyama", meta: "07:40 departure", done: false },
      { id: "t3", label: "Pin coffee spots & dinner shortlist", meta: "6 places saved", done: false },
    ],
    memoryNote: "Your travel cards & personal tokens stay private to your account",
  },
  {
    id: "team",
    chip: "Team launch",
    prompt: "Coordinate our product launch with design and engineering",
    title: "Studio Launch v1",
    subtitle: "Team space · 4 collaborators",
    badge: "Team space",
    people: [
      { initials: "SA", name: "Sam", color: "#2c4c3b" },
      { initials: "EL", name: "Elena", color: "#9a4f00" },
      { initials: "YO", name: "You", color: "#0f1d3a" },
    ],
    items: [
      { id: "s1", label: "Finalize landing page copy & pricing", meta: "Approved by Elena", done: true },
      { id: "s2", label: "Run end-to-end checkout check", meta: "Assigned to Sam", done: true },
      { id: "s3", label: "Publish changelog & invite beta list", meta: "Scheduled Friday", done: false },
    ],
    memoryNote: "Everyone sees the live plan without sharing personal API keys",
  },
  {
    id: "knowledge",
    chip: "Knowledge vault",
    prompt: "Organize my reading notes on local-first software",
    title: "Local-First Research",
    subtitle: "Personal knowledge · 14 linked notes",
    badge: "Encrypted storage",
    people: [{ initials: "YO", name: "You", color: "#0f1d3a" }],
    items: [
      { id: "k1", label: "CRDT sync tradeoffs & offline conflict rules", meta: "3 highlights", done: true },
      { id: "k2", label: "Key derivation for per-user connector tokens", meta: "Architecture note", done: false },
      { id: "k3", label: "Compare SQLite & Postgres sync latency", meta: "Open question", done: false },
    ],
    memoryNote: "Your knowledge stays structured in your space, not a chat log",
  },
]

type AppTabId = "assistant" | "team" | "friends" | "knowledge"

const APP_TABS: {
  id: AppTabId
  label: string
  tag: string
  icon: typeof Calendar
}[] = [
  { id: "assistant", label: "Personal Assistant", tag: "Daily brief", icon: Calendar },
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
    excerpt: "Sharing a space link grants view or edit access to the space, never your OAuth credentials.",
    updated: "Updated yesterday",
  },
  {
    id: "n3",
    category: "Links",
    title: "Kyoto ryokan & train timetable",
    excerpt: "Saved from browser with notes for Maya and Liam.",
    updated: "Updated 3d ago",
  },
]

const POSSIBILITIES = [
  { title: "Something you’re building", detail: "Give a new project or team launch a living home" },
  { title: "Somewhere you’re going", detail: "Plan trips and weekends with friends in one shared view" },
  { title: "Something you’re learning", detail: "Keep notes, sources, and open questions connected" },
  { title: "Something entirely your own", detail: "You don’t need a category for every idea" },
]

const CHAPTERS = [
  { id: "apps", label: "Apps" },
  { id: "collaborate", label: "Collaborate" },
  { id: "how-it-works", label: "How it works" },
  { id: "knowledge", label: "Security" },
  { id: "manifesto", label: "Manifesto" },
]

function BrandMark() {
  return (
    <svg className="brand-mark" width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <rect width="28" height="28" rx="8" fill="#0F1D3A" />
      <circle cx="14" cy="14" r="6" fill="#FF8A00" />
      <circle cx="16.5" cy="11.5" r="2" fill="#FAF7F0" />
    </svg>
  )
}

function useRevealAndChapterObserver() {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [activeChapter, setActiveChapter] = useState<string>("apps")

  useEffect(() => {
    const root = containerRef.current
    if (!root) return

    const revealTargets = root.querySelectorAll<HTMLElement>("[data-reveal]")
    if (!("IntersectionObserver" in window)) {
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
      { threshold: 0.1, rootMargin: "0px 0px -32px 0px" },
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
      { rootMargin: "-35% 0px -55% 0px", threshold: 0 },
    )
    for (const ch of CHAPTERS) {
      const el = root.querySelector<HTMLElement>(`#${ch.id}`)
      if (el) chapterObserver.observe(el)
    }

    return () => {
      revealObserver.disconnect()
      chapterObserver.disconnect()
    }
  }, [])

  return { containerRef, activeChapter }
}

export function MarketingHome() {
  const { containerRef: pageRef, activeChapter } = useRevealAndChapterObserver()
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)

  // Interactive hero demo state
  const [activePresetId, setActivePresetId] = useState<string>("assistant")
  const [customInput, setCustomInput] = useState<string>("")
  const [customTitle, setCustomTitle] = useState<string | null>(null)
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {}
    for (const preset of HERO_PRESETS) {
      for (const item of preset.items) {
        initial[item.id] = item.done
      }
    }
    return initial
  })

  // Interactive Apps Showcase state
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

  const activePreset = useMemo(
    () => HERO_PRESETS.find((preset) => preset.id === activePresetId) ?? HERO_PRESETS[0],
    [activePresetId],
  )

  const doneCount = activePreset.items.filter((item) => checkedMap[item.id]).length
  const progressPct = Math.round((doneCount / activePreset.items.length) * 100)

  const filteredKnowledge = useMemo(() => {
    const q = knowledgeQuery.trim().toLowerCase()
    return KNOWLEDGE_CARDS.filter((card) => {
      const matchesCat = knowledgeFilter === "All" || card.category === knowledgeFilter
      const matchesQuery =
        !q || card.title.toLowerCase().includes(q) || card.excerpt.toLowerCase().includes(q)
      return matchesCat && matchesQuery
    })
  }, [knowledgeFilter, knowledgeQuery])

  function handleSelectPreset(id: string) {
    setActivePresetId(id)
    setCustomTitle(null)
  }

  function handleCustomPromptSubmit(event: React.FormEvent) {
    event.preventDefault()
    const trimmed = customInput.trim()
    if (!trimmed) return
    setCustomTitle(trimmed.length > 36 ? `${trimmed.slice(0, 36)}…` : trimmed)
  }

  function toggleHeroItem(itemId: string) {
    setCheckedMap((prev) => ({ ...prev, [itemId]: !prev[itemId] }))
  }

  function toggleTeamTask(id: string) {
    setTeamTasks((prev) => prev.map((t) => (t.id === id ? { ...t, done: !t.done } : t)))
  }

  function toggleTripStop(id: string) {
    setTripStops((prev) =>
      prev.map((s) =>
        s.id === id ? { ...s, picked: !s.picked, votes: s.picked ? s.votes - 1 : s.votes + 1 } : s,
      ),
    )
  }

  return (
    <div className="marketing-page" ref={pageRef}>
      <header className="marketing-nav">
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
          <a className="marketing-nav-cta" href="/?login=1">
            Sign in <ArrowUpRight size={16} strokeWidth={1.5} aria-hidden="true" />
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
        {/* Editorial Hero with merged human photo + interactive live Space Mango preview */}
        <section className="marketing-hero" aria-labelledby="hero-title">
          <div className="hero-top-grid">
            <div className="hero-copy">
              <p className="eyebrow">Space Mango Personal Assistant</p>
              <h1 id="hero-title">Your life doesn’t fit in a chat</h1>
              <p className="hero-lede">
                A personal assistant that understands you, keeps your knowledge yours, and lets you work with friends or
                a team in one place.
              </p>

              <form className="hero-prompt-form" onSubmit={handleCustomPromptSubmit}>
                <label htmlFor="hero-goal-input" className="sr-only">
                  Describe a goal to preview a space
                </label>
                <input
                  id="hero-goal-input"
                  type="text"
                  value={customInput}
                  onChange={(e) => setCustomInput(e.target.value)}
                  placeholder="Try typing a goal, e.g. Plan our Lisbon offsite"
                />
                <button type="submit" className="prompt-submit-btn">
                  Shape space
                </button>
              </form>

              <div className="hero-preset-chips" role="tablist" aria-label="Example spaces">
                {HERO_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    role="tab"
                    aria-selected={activePresetId === preset.id && !customTitle}
                    className={activePresetId === preset.id && !customTitle ? "preset-chip is-active" : "preset-chip"}
                    onClick={() => handleSelectPreset(preset.id)}
                  >
                    {preset.chip}
                  </button>
                ))}
              </div>

              <div className="hero-actions">
                <a className="primary-cta" href="/?create=1">
                  Create your space <ArrowRight size={16} strokeWidth={1.5} aria-hidden="true" />
                </a>
                <a className="text-cta" href="#apps">
                  Explore live apps
                </a>
              </div>
            </div>

            <div className="hero-stage-column">
              <div className="hero-photo-backdrop" aria-hidden="true">
                <img src="/brand/human-solo-focus.jpg" alt="" />
              </div>

              <div className="hero-workbench" aria-live="polite">
                <div key={`${activePreset.id}-${customTitle ?? ""}`} className="workbench-card">
                  <div className="workbench-top">
                    <div>
                      <span className="workbench-prompt-echo">
                        <MessageSquare size={14} strokeWidth={1.5} aria-hidden="true" />
                        {customTitle ? `“${customInput.trim()}”` : `“${activePreset.prompt}”`}
                      </span>
                      <h2>{customTitle ?? activePreset.title}</h2>
                      <p className="workbench-subtitle">{activePreset.subtitle}</p>
                    </div>
                    <span className="workbench-badge">{activePreset.badge}</span>
                  </div>

                  <div className="workbench-progress">
                    <div className="workbench-progress-meta">
                      <span>Progress</span>
                      <span>
                        {doneCount} of {activePreset.items.length} done ({progressPct}%)
                      </span>
                    </div>
                    <div className="workbench-progress-track">
                      <div className="workbench-progress-fill" style={{ width: `${progressPct}%` }} />
                    </div>
                  </div>

                  <ul className="workbench-list">
                    {activePreset.items.map((item) => {
                      const isDone = Boolean(checkedMap[item.id])
                      return (
                        <li key={item.id}>
                          <button
                            type="button"
                            className={isDone ? "workbench-item is-done" : "workbench-item"}
                            onClick={() => toggleHeroItem(item.id)}
                            aria-pressed={isDone}
                          >
                            <span className="check-box" aria-hidden="true">
                              {isDone && <Check size={12} strokeWidth={2} />}
                            </span>
                            <span className="item-copy">
                              <strong>{item.label}</strong>
                              <small>{item.meta}</small>
                            </span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>

                  <div className="workbench-footer">
                    <div className="avatar-stack" aria-label="Participants">
                      {activePreset.people.map((person) => (
                        <span
                          key={person.name}
                          className="avatar-pill"
                          style={{ backgroundColor: person.color }}
                          title={person.name}
                        >
                          {person.initials}
                        </span>
                      ))}
                    </div>
                    <span className="workbench-memory">
                      <Lock size={14} strokeWidth={1.5} aria-hidden="true" />
                      {activePreset.memoryNote}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Chapter Statement */}
        <section className="problem-section" data-reveal aria-labelledby="problem-title">
          <p className="eyebrow">A familiar feeling</p>
          <div className="problem-copy">
            <h2 id="problem-title">You’ve been doing it backwards</h2>
            <div>
              <p>
                You have an idea. First, you find an app. Then you learn how it works. Then you figure out how to make
                your idea fit inside it.
              </p>
              <p>
                Another idea. Another app. Another set of rules. Even AI gives you answers in a chat, then leaves you
                to put the pieces together.
              </p>
              <p className="problem-question">What if your personal assistant started with you instead</p>
            </div>
          </div>
        </section>

        {/* Interactive Apps Stage */}
        <section className="apps-section" id="apps" data-reveal aria-labelledby="apps-title">
          <div className="apps-header">
            <div>
              <p className="eyebrow">Spaces that work like apps</p>
              <h2 id="apps-title">One assistant, shaped into the apps you need</h2>
            </div>
            <p className="apps-lead">
              Switch between real Space Mango views below. Every space adapts to the job — whether it’s your daily
              brief, a team launch, a trip with friends, or your personal knowledge.
            </p>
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
                  <h3>Good morning — here’s what matters today</h3>
                  <p className="panel-copy">
                    Space Mango connects your ongoing goals so you never start from a blank prompt.
                  </p>
                  <div className="brief-rows">
                    <div>
                      <span>09:30</span>
                      <p>Design review with Maya — notes already linked from Tuesday</p>
                    </div>
                    <div>
                      <span>14:00</span>
                      <p>Confirm Kyoto ryokan dates before rate hold expires</p>
                    </div>
                    <div>
                      <span>16:30</span>
                      <p>Review encrypted OAuth status for Google Drive connector</p>
                    </div>
                  </div>
                </div>
                <div className="showcase-panel-card showcase-panel-warm">
                  <span className="panel-kicker">Assistant note</span>
                  <h3>You’re in control</h3>
                  <p className="panel-copy">
                    Every suggestion, summary, or schedule change waits for your approval before anything is saved or
                    shared.
                  </p>
                  <div className="status-row">
                    <Sparkles size={16} strokeWidth={1.5} aria-hidden="true" />
                    <span>Adapts as your plans change</span>
                  </div>
                </div>
              </div>
            )}

            {activeAppTab === "team" && (
              <div className="showcase-panel">
                <div className="showcase-panel-head">
                  <div>
                    <h3>Q4 Studio Launch</h3>
                    <p>Click any task to toggle status · Shared with Maya, Sam, and Elena</p>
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
                        onClick={() => toggleTeamTask(task.id)}
                        aria-pressed={task.done}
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
                    <p>Vote on stops together · Shared via link with Priya & Liam</p>
                  </div>
                  <span className="workbench-badge">Live trip space</span>
                </div>
                <ul className="interactive-app-list">
                  {tripStops.map((stop) => (
                    <li key={stop.id}>
                      <button
                        type="button"
                        className={stop.picked ? "app-row-btn is-done" : "app-row-btn"}
                        onClick={() => toggleTripStop(stop.id)}
                        aria-pressed={stop.picked}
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

        {/* Collaborate & Share — Seamless Edge-Blended Human Photography */}
        <section className="collaborate-section" id="collaborate" data-reveal aria-labelledby="collaborate-title">
          <div className="collaborate-copy">
            <p className="eyebrow">Collaborate and share</p>
            <h2 id="collaborate-title">Work as a team, or with friends</h2>
            <p>
              Great plans happen with people, not in isolated browser tabs. Share a live space with a link so friends
              can plan a trip together or teammates can track a launch in one place.
            </p>
            <ul className="collaborate-points">
              <li>
                <Users size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>Invite friends or teammates into the same live space with one link</span>
              </li>
              <li>
                <Lock size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>Your connected accounts and credentials always stay private to you</span>
              </li>
            </ul>
          </div>
          <div className="human-figure-merged">
            <img
              src="/brand/human-collaboration.jpg"
              alt="Three teammates collaborating naturally around a sunlit wooden table with notebooks and a laptop"
              loading="lazy"
            />
          </div>
        </section>

        {/* Deep Dark Editorial Chapter */}
        <section className="how-section" id="how-it-works" data-reveal aria-labelledby="how-title">
          <div className="how-inner">
            <p className="eyebrow">How it works</p>
            <h2 id="how-title">It starts with you</h2>
            <div className="steps-grid">
              <article>
                <span className="step-number">01</span>
                <h3>Say what you need</h3>
                <p>A project. A trip with friends. Something you want to learn. Start in your own words.</p>
              </article>
              <article>
                <span className="step-number">02</span>
                <h3>Give it shape</h3>
                <p>Turn that idea into a focused space where you can organize your thoughts and move forward.</p>
              </article>
              <article>
                <span className="step-number">03</span>
                <h3>Share or keep it yours</h3>
                <p>Refine it through conversation, invite collaborators when you’re ready, and keep your data yours.</p>
              </article>
            </div>
            <a className="primary-cta" href="/?create=1">
              Start with your idea <ArrowRight size={16} strokeWidth={1.5} aria-hidden="true" />
            </a>
          </div>
        </section>

        {/* Your knowledge, protected */}
        <section className="knowledge-section" id="knowledge" data-reveal aria-labelledby="knowledge-title">
          <div className="knowledge-inner">
            <div className="knowledge-heading">
              <p className="eyebrow">Your knowledge, protected</p>
              <h2 id="knowledge-title">Knowledge that belongs to you</h2>
              <p>
                What you build, decide, and remember shouldn’t be trapped in a feed or exposed when you share a link.
              </p>
            </div>
            <div className="knowledge-grid">
              <article>
                <span className="knowledge-index">01</span>
                <h3>You own your knowledge</h3>
                <p>
                  Your notes, goals, and decisions stay structured inside your spaces, ready whenever you return to
                  them.
                </p>
              </article>
              <article className="knowledge-card-dark">
                <span className="knowledge-index">02</span>
                <h3>Cryptographically secure</h3>
                <p>
                  Connector tokens and OAuth sessions are encrypted with derived keys in isolated private storage,
                  scoped strictly to your verified account.
                </p>
              </article>
              <article>
                <span className="knowledge-index">03</span>
                <h3>Clear boundaries</h3>
                <p>
                  <ShieldCheck size={16} strokeWidth={1.5} aria-hidden="true" className="inline-icon" />
                  Sharing a space never shares your private credentials with collaborators.
                </p>
              </article>
            </div>
          </div>
        </section>

        {/* Possibilities */}
        <section className="possibilities-section" data-reveal aria-labelledby="possibilities-title">
          <div className="possibilities-heading">
            <p className="eyebrow">Room for your ideas</p>
            <h2 id="possibilities-title">Your ideas don’t fit in categories</h2>
            <p>And they shouldn’t have to</p>
          </div>
          <div className="possibility-grid">
            {POSSIBILITIES.map((item, index) => (
              <article key={item.title}>
                <span>0{index + 1}</span>
                <h3>{item.title}</h3>
                <p>{item.detail}</p>
              </article>
            ))}
          </div>
          <p className="possibilities-signoff">One starting point. Your own direction</p>
        </section>

        {/* What's next */}
        <section className="future-section" id="whats-next" data-reveal aria-labelledby="future-title">
          <div className="future-heading">
            <p className="eyebrow">Coming</p>
            <h2 id="future-title">Your space has room to grow</h2>
            <p>
              Today, create a focused space around a goal, share it with people you trust, and refine it as your plans
              change. We’re building toward a world where more of your life can come together in one place.
            </p>
          </div>
          <div className="future-list">
            <article>
              <span>01</span>
              <div>
                <h3>Your tools, together</h3>
                <p>Bring more of what you use into your space</p>
              </div>
            </article>
            <article>
              <span>02</span>
              <div>
                <h3>Deeper team spaces</h3>
                <p>Richer roles and shared workflows for the people you create and work with</p>
              </div>
            </article>
            <article>
              <span>03</span>
              <div>
                <h3>Your plans, moving</h3>
                <p>Help connected tools work toward a shared goal, with you in control</p>
              </div>
            </article>
            <article>
              <span>04</span>
              <div>
                <h3>Your space, evolving</h3>
                <p>Build toward an experience that adapts as your needs change</p>
              </div>
            </article>
          </div>
          <p className="future-footnote">This is where we’re headed</p>
        </section>

        {/* Manifesto */}
        <section className="manifesto-band" id="manifesto" data-reveal aria-labelledby="manifesto-title">
          <div>
            <p className="eyebrow">The Space Mango manifesto</p>
            <h2 id="manifesto-title">You were never meant to fit the software</h2>
            <p>
              For too long, we’ve been learning how to use computers. It’s time computers learned how to work around
              us.
            </p>
            <a className="manifesto-link" href="/manifesto/">
              Read the manifesto <ArrowRight size={16} strokeWidth={1.5} aria-hidden="true" />
            </a>
          </div>
        </section>

        {/* Answers */}
        <section className="answers-section" id="answers" data-reveal aria-labelledby="answers-title">
          <div>
            <p className="eyebrow">Questions, answered</p>
            <h2 id="answers-title">A few things to know</h2>
          </div>
          <div className="answers-list">
            <details>
              <summary>What is Space Mango?</summary>
              <p>
                Your personal assistant and own space, shaped around what you want to do. Start with a goal, build a
                focused space, and keep refining it as your ideas change.
              </p>
            </details>
            <details>
              <summary>Can I collaborate and share with friends or a team?</summary>
              <p>
                Yes. You can share a space via a link so friends or teammates can view and collaborate on the same live
                plan, while your personal connector credentials stay private to your account.
              </p>
            </details>
            <details>
              <summary>Who owns my knowledge and how is it secured?</summary>
              <p>
                Your knowledge lives in your own spaces, not buried in a generic chat thread. Connector tokens and OAuth
                state are encrypted with derived keys in isolated private storage scoped to your verified account.
              </p>
            </details>
            <details>
              <summary>Is it just another AI chat?</summary>
              <p>
                Conversation is how you begin. The goal is an experience built around what you’re doing, not one that
                keeps everything inside a chat.
              </p>
            </details>
          </div>
        </section>

        {/* Closing */}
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
