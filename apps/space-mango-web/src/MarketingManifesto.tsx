import { useEffect } from "react"
import { ArrowRight, ArrowUpRight } from "lucide-react"
import "./marketing.css"
import "./marketing-manifesto.css"

function updateMeta(selector: string, attribute: "name" | "property", key: string, content: string) {
  let element = document.querySelector<HTMLMetaElement>(selector)
  if (!element) {
    element = document.createElement("meta")
    element.setAttribute(attribute, key)
    document.head.append(element)
  }
  element.content = content
}

export function MarketingManifesto() {
  useEffect(() => {
    const originalTitle = document.title
    const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')
    const originalCanonical = canonical?.href
    const originalDescription = document.querySelector<HTMLMetaElement>('meta[name="description"]')?.content
    const title = "The Space Mango Manifesto | Software should fit you"
    const description = "A different relationship with software starts here: a space shaped around what you want to do, and room to grow with you."
    document.title = title
    if (canonical) canonical.href = `${window.location.origin}/manifesto/`
    updateMeta('meta[name="description"]', "name", "description", description)
    updateMeta('meta[property="og:url"]', "property", "og:url", `${window.location.origin}/manifesto/`)
    updateMeta('meta[property="og:title"]', "property", "og:title", title)
    updateMeta('meta[property="og:description"]', "property", "og:description", description)
    updateMeta('meta[name="twitter:title"]', "name", "twitter:title", title)
    updateMeta('meta[name="twitter:description"]', "name", "twitter:description", description)
    return () => {
      document.title = originalTitle
      if (canonical && originalCanonical) canonical.href = originalCanonical
      if (originalDescription) updateMeta('meta[name="description"]', "name", "description", originalDescription)
    }
  }, [])

  return (
    <div className="marketing-page manifesto-page">
      <header className="marketing-nav manifesto-nav">
        <a className="marketing-wordmark" href="/" aria-label="Space Mango home"><img src="/brand/space-mango-orbit.png" alt="" /><span>Space Mango</span></a>
        <nav aria-label="Main navigation"><a href="/#how-it-works">How it works</a><a href="/#whats-next">What’s next</a><a href="/" aria-current="page">Home</a></nav>
        <a className="marketing-nav-cta" href="/?login=1">Sign in <ArrowUpRight size={15} aria-hidden="true" /></a>
      </header>

      <main>
        <section className="manifesto-opening" aria-labelledby="manifesto-title">
          <img src="/brand/space-mango-hero.webp" alt="A mango-colored planet with a glowing orbit, set against a warm sky." />
          <div className="manifesto-opening-copy">
            <p className="eyebrow">The Space Mango Manifesto</p>
            <h1 id="manifesto-title">Software should fit you.</h1>
            <p className="manifesto-opening-lede">Not the other way around.</p>
            <a className="primary-cta" href="#life-in-motion">Read the manifesto <ArrowRight size={16} aria-hidden="true" /></a>
          </div>
        </section>

        <section className="manifesto-chapter" id="life-in-motion" aria-labelledby="life-title">
          <p className="eyebrow">01 / The way we work</p>
          <h2 id="life-title">Your life isn’t a collection of apps.</h2>
          <div className="manifesto-prose"><p>For decades, we’ve learned to speak the language of computers. We’ve learned their menus, their buttons, their folders, their rules—and which app does what.</p><p>When our ideas don’t quite fit, we change the way we work. Somewhere along the way, we forgot who software was supposed to serve.</p><p className="manifesto-emphasis">Us.</p><p>You don’t wake up thinking about software. You think about a business you want to start, a place you want to see, something you want to learn, someone you want to help.</p><p>These things don’t fit neatly into categories. They overlap. They change. They grow. Your life was never meant to work any other way.</p></div>
        </section>

        <section className="manifesto-chapter manifesto-chapter-tint" aria-labelledby="begin-title">
          <p className="eyebrow">02 / A place to begin</p>
          <h2 id="begin-title">What if you could just begin?</h2>
          <div className="manifesto-prose"><p>Without choosing the right app. Without learning a new system. Without figuring out how to make everything fit.</p><p>What if you could simply say what you want, and watch a space take shape around it? A place for your ideas. A place for your plans. A place that feels like yours, because it started with you.</p></div>
        </section>

        <section className="manifesto-image-break" aria-label="An idea taking shape as a space"><img src="/brand/space-mango-idea-to-space.webp" alt="An idea becoming a focused space." loading="lazy" /></section>

        <section className="manifesto-chapter" aria-labelledby="grow-title">
          <p className="eyebrow">03 / Room to change</p>
          <h2 id="grow-title">Your space should grow with you.</h2>
          <div className="manifesto-prose"><p>Because you aren’t standing still. The project you start today might become a business tomorrow. A passing interest might become a lifelong passion. A small plan might grow into something you never imagined.</p><p>Your software shouldn’t hold you to the person you were when you first opened it. It should make room for who you’re becoming.</p></div>
        </section>

        <section className="manifesto-chapter manifesto-chapter-tint" aria-labelledby="control-title">
          <p className="eyebrow">04 / Always yours</p>
          <h2 id="control-title">You should always be in control.</h2>
          <div className="manifesto-prose"><p>A space that knows what matters should help you make better decisions. A space that connects your world should make things easier to understand. A space that can act should never forget who it’s acting for.</p><p>You decide what matters. You decide what changes. You decide what happens next. The technology should work for you.</p><p className="manifesto-emphasis">Never the other way around.</p></div>
        </section>

        <section className="manifesto-today" aria-labelledby="today-title">
          <div><p className="eyebrow">Today and what’s next</p><h2 id="today-title">We’re starting with one idea.</h2><p>Today, Space Mango lets you describe what you want to do and shape a focused AI space around it. You can return to your space and refine it through conversation.</p></div>
          <div className="manifesto-coming"><span>Coming</span><p>We’re building toward a future where your tools can come together, your spaces can be shared, and more of the work can move forward with you.</p></div>
        </section>

        <section className="manifesto-ending" aria-labelledby="ending-title">
          <img src="/brand/space-mango-orbit.png" alt="" />
          <p className="eyebrow">This is your space</p>
          <h2 id="ending-title">Your world. Your space.</h2>
          <p>Not a box to fit into. Not another system to learn. Made for you, and made to grow.</p>
          <a className="closing-cta" href="/?create=1">Create your space <ArrowRight size={17} aria-hidden="true" /></a>
          <span className="manifesto-signature">Make space for what matters.</span>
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
