import { ArrowRight, ArrowUpRight } from "lucide-react"
import "./marketing.css"

const possibilities = [
  { title: "Something you’re building.", detail: "Give a new project a place to begin." },
  { title: "Somewhere you’re going.", detail: "Bring your plans and decisions into focus." },
  { title: "Something you’re learning.", detail: "Shape a space around the way you want to learn." },
  { title: "Something entirely your own.", detail: "You don’t need a category for every idea." },
]

export function MarketingHome() {
  return (
    <div className="marketing-page">
      <header className="marketing-nav">
        <a className="marketing-wordmark" href="/" aria-label="Space Mango home">
          <img src="/brand/space-mango-orbit.png" alt="" />
          <span>Space Mango</span>
        </a>
        <nav aria-label="Main navigation">
          <a href="#how-it-works">How it works</a>
          <a href="#whats-next">What’s next</a>
          <a href="#manifesto">Manifesto</a>
        </nav>
        <a className="marketing-nav-cta" href="/?login=1">Sign in <ArrowUpRight size={15} aria-hidden="true" /></a>
      </header>

      <main>
        <section className="marketing-hero" aria-labelledby="hero-title">
          <img className="hero-art" src="/brand/space-mango-hero.webp" alt="A mango-colored planet with a glowing orbit above soft clouds." />
          <div className="hero-copy">
            <h1 id="hero-title">Your life doesn’t fit in a chat.</h1>
            <p className="hero-lede">Neither should your ideas.</p>
            <p className="hero-description">Meet Space Mango. Your own space for everything you want to do. A place that takes shape around you, brings your world together, and grows with you.</p>
            <div className="hero-actions">
              <a className="primary-cta" href="/?create=1">Create your space <ArrowRight size={17} aria-hidden="true" /></a>
              <a className="text-cta" href="#how-it-works">See how it works</a>
            </div>
          </div>
          <span className="hero-caption">A space that starts with you.</span>
        </section>

        <section className="problem-section" aria-labelledby="problem-title">
          <p className="eyebrow">A familiar feeling</p>
          <div className="problem-copy">
            <h2 id="problem-title">You’ve been doing it backwards.</h2>
            <div>
              <p>You have an idea. First, you find an app. Then you learn how it works. Then you figure out how to make your idea fit inside it.</p>
              <p>Another idea. Another app. Another set of rules. Even AI gives you answers in a chat, then leaves you to put the pieces together.</p>
              <p className="problem-question">What if software started with you instead?</p>
            </div>
          </div>
        </section>

        <section className="shift-section" aria-labelledby="shift-title">
          <div className="shift-copy">
            <p className="eyebrow">A different starting point</p>
            <h2 id="shift-title">Start with what you want.</h2>
            <p>Not with an app. Not with a template. Not with someone else’s way of doing things.</p>
            <p>Just tell Space Mango what you’re trying to do. Your space takes shape around your goal, and you can keep making it yours.</p>
            <a className="text-cta" href="/?create=1">Start with your idea <ArrowRight size={16} aria-hidden="true" /></a>
          </div>
          <div className="idea-card" aria-label="Illustrative example of a focused space for launching a design studio">
            <div className="idea-prompt"><span>You say</span><p>“Help me launch my little design studio.”</p></div>
            <div className="space-card">
              <span className="space-card-label"><img src="/brand/space-mango-orbit.png" alt="" /> Your space</span>
              <h3>My Studio Launch</h3>
              <ul>
                <li><span>01</span> What needs to happen</li>
                <li><span>02</span> What you’ve decided</li>
                <li><span>03</span> What to work on next</li>
                <li><span>04</span> Ideas worth keeping</li>
              </ul>
              <span className="space-card-note">Change the plan. Your space can change with it.</span>
            </div>
            <p className="illustrative-note">Illustrative example of a focused space.</p>
          </div>
        </section>

        <section className="how-section" id="how-it-works" aria-labelledby="how-title">
          <p className="eyebrow">How it works</p>
          <h2 id="how-title">It starts with you.</h2>
          <div className="steps-grid">
            <article><span className="step-number">01</span><h3>Say what you need.</h3><p>A project. A plan. Something you want to learn. Start in your own words.</p></article>
            <article><span className="step-number">02</span><h3>Give it shape.</h3><p>Turn that idea into a focused space where you can organize your thoughts and move forward.</p></article>
            <article><span className="step-number">03</span><h3>Make it yours.</h3><p>Refine it through conversation. Change direction. Add what matters. Keep going.</p></article>
          </div>
          <a className="primary-cta" href="/?create=1">Start with your idea <ArrowRight size={17} aria-hidden="true" /></a>
        </section>

        <section className="possibilities-section" aria-labelledby="possibilities-title">
          <div className="possibilities-heading">
            <p className="eyebrow">Room for your ideas</p>
            <h2 id="possibilities-title">Your ideas don’t fit in categories.</h2>
            <p>And they shouldn’t have to.</p>
          </div>
          <div className="possibility-grid">
            {possibilities.map((item, index) => <article key={item.title}><span>0{index + 1}</span><h3>{item.title}</h3><p>{item.detail}</p></article>)}
          </div>
          <p className="possibilities-signoff">One starting point. Your own direction.</p>
        </section>

        <section className="future-section" id="whats-next" aria-labelledby="future-title">
          <div className="future-heading">
            <p className="eyebrow">Coming</p>
            <h2 id="future-title">Your space has room to grow.</h2>
            <p>Today, create a focused AI space around a goal and refine it as your plans change. We’re building toward a world where more of your life can come together in one place.</p>
          </div>
          <div className="future-list">
            <article><span>01</span><div><h3>Your tools, together.</h3><p>Bring more of what you use into your space.</p></div></article>
            <article><span>02</span><div><h3>Your people, included.</h3><p>Make room for the people you create and work with.</p></div></article>
            <article><span>03</span><div><h3>Your plans, moving.</h3><p>Help connected tools work toward a shared goal, with you in control.</p></div></article>
            <article><span>04</span><div><h3>Your space, evolving.</h3><p>Build toward an experience that adapts as your needs change.</p></div></article>
          </div>
          <p className="future-footnote">This is where we’re headed.</p>
        </section>

        <section className="manifesto-band" id="manifesto" aria-labelledby="manifesto-title">
          <img src="/brand/space-mango-idea-to-space.webp" alt="An idea taking shape as a focused digital space." loading="lazy" />
          <div><p className="eyebrow">The Space Mango manifesto</p><h2 id="manifesto-title">You were never meant to fit the software.</h2><p>For too long, we’ve been learning how to use computers. It’s time computers learned how to work around us.</p><a className="manifesto-link" href="/manifesto/">Read the manifesto <ArrowRight size={16} aria-hidden="true" /></a></div>
        </section>

        <section className="answers-section" id="answers" aria-labelledby="answers-title">
          <div><p className="eyebrow">Questions, answered</p><h2 id="answers-title">A few things to know.</h2></div>
          <div className="answers-list">
            <details><summary>What is Space Mango?</summary><p>Your own AI space, shaped around what you want to do. Start with a goal, create a focused space, and keep refining it as your ideas change.</p></details>
            <details><summary>What can I do today?</summary><p>Describe a goal and create a focused AI space around it. You can return to that space and refine it through conversation.</p></details>
            <details><summary>Will Space Mango connect my other tools?</summary><p>That’s part of what we’re building toward. Connections between tools, shared spaces, and coordinated actions are coming.</p></details>
            <details><summary>Is it just another AI chat?</summary><p>Conversation is how you begin. The goal is an experience built around what you’re doing, not one that keeps everything inside a chat.</p></details>
          </div>
        </section>

        <section className="closing-section" aria-labelledby="closing-title">
          <img src="/brand/space-mango-orbit.png" alt="" />
          <h2 id="closing-title">Make space for what matters.</h2>
          <p>You bring the idea. We’ll give it a place to begin.</p>
          <a className="closing-cta" href="/?create=1">Create your space <ArrowRight size={17} aria-hidden="true" /></a>
        </section>
      </main>

      <footer className="marketing-footer">
        <a className="marketing-wordmark" href="/" aria-label="Space Mango home"><img src="/brand/space-mango-orbit.png" alt="" /><span>Space Mango</span></a>
        <span>Your world. Your space.</span>
        <a href="/?login=1">Sign in <ArrowUpRight size={14} aria-hidden="true" /></a>
      </footer>
    </div>
  )
}
