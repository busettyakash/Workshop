import React, { useEffect, useMemo, useState } from 'react'
import { useReducedMotion } from 'motion/react'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import './CustomerStoriesSection.css'

const CUSTOMER_STORIES = [
  {
    id: 'srisai',
    before: 'We moved GST billing, supplier payments, and stock reconciliation off spreadsheets and now close every day',
    highlight: 'faster.',
    author: 'Suresh Reddy',
    company: 'Sri Sai Hardware & Paints',
  },
  {
    id: 'lakshmi',
    before: 'Every quotation, batch unit, and pending customer balance stays in one workspace — our counter team works',
    highlight: 'connected.',
    author: 'Anitha Krishnan',
    company: 'Lakshmi General Stores',
  },
  {
    id: 'agarwal',
    before: 'Checking live purchase cost and net margin before sending an invoice keeps every order',
    highlight: 'accurate.',
    author: 'Mahesh Agarwal',
    company: 'Agarwal Traders',
  },
]

const WORD_DELAY_MS = 110
const HOLD_AFTER_SENTENCE_MS = 2200

export default function CustomerStoriesSection() {
  const prefersReducedMotion = useReducedMotion()
  const [index, setIndex] = useState(0)
  const [isHoverPaused, setIsHoverPaused] = useState(false)
  const [isFocusPaused, setIsFocusPaused] = useState(false)
  const isPaused = isHoverPaused || isFocusPaused

  const active = CUSTOMER_STORIES[index]
  const words = useMemo(
    () => [
      ...active.before.split(' ').map((text) => ({ text, isHighlight: false })),
      { text: active.highlight, isHighlight: true },
    ],
    [active.before, active.highlight]
  )

  const [visibleCount, setVisibleCount] = useState(() => (prefersReducedMotion ? words.length : 1))

  useEffect(() => {
    setVisibleCount(prefersReducedMotion ? words.length : 1)
  }, [index, prefersReducedMotion, words.length])

  useEffect(() => {
    if (prefersReducedMotion) return undefined

    if (visibleCount < words.length) {
      const timer = window.setTimeout(() => {
        setVisibleCount((prev) => Math.min(prev + 1, words.length))
      }, WORD_DELAY_MS)
      return () => window.clearTimeout(timer)
    }

    if (isPaused) return undefined

    const nextTimer = window.setTimeout(() => {
      setIndex((prev) => (prev + 1) % CUSTOMER_STORIES.length)
    }, HOLD_AFTER_SENTENCE_MS)
    return () => window.clearTimeout(nextTimer)
  }, [prefersReducedMotion, isPaused, visibleCount, words.length])

  const handlePrev = () => {
    setIndex((prev) => (prev - 1 + CUSTOMER_STORIES.length) % CUSTOMER_STORIES.length)
  }

  const handleNext = () => {
    setIndex((prev) => (prev + 1) % CUSTOMER_STORIES.length)
  }

  const handleKeyDown = (e) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault()
      handlePrev()
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      handleNext()
    }
  }

  const shownWords = prefersReducedMotion ? words : words.slice(0, visibleCount)
  const isComplete = visibleCount >= words.length

  return (
    <section
      id="customers"
      className="ws-cs-section"
      aria-labelledby="ws-cs-eyebrow"
      onKeyDown={handleKeyDown}
    >
      <div className="ws-cs-inner">
        <p id="ws-cs-eyebrow" className="ws-cs-eyebrow">
          CUSTOMER STORIES
        </p>

        <div className="ws-cs-stage">
          <blockquote className="ws-cs-quote" aria-live="off">
            <span className="ws-cs-quote-ghost" aria-hidden="true">
              <span>“</span>
              {active.before}{' '}
              <span>{active.highlight}</span>
              <span>”</span>
            </span>
            <span className="ws-cs-quote-live">
              <span>“</span>
              {shownWords.map((word, i) => (
                <React.Fragment key={`${active.id}-${i}`}>
                  {i > 0 && ' '}
                  <span className={word.isHighlight ? 'ws-cs-highlight' : 'ws-cs-word'}>
                    {word.text}
                  </span>
                </React.Fragment>
              ))}
              {isComplete && <span>”</span>}
              {!prefersReducedMotion && <span className="ws-cs-caret" aria-hidden="true" />}
            </span>
          </blockquote>
        </div>

        <div className="ws-cs-footer">
          <div className="ws-cs-meta">
            <span className="ws-cs-tagline">Our customers’ words, not ours.</span>
            <span className="ws-cs-author">
              {active.author} · {active.company}
            </span>
          </div>

          <fieldset
            className="ws-cs-controls"
            aria-label="Customer stories navigation"
            onMouseEnter={() => setIsHoverPaused(true)}
            onMouseLeave={() => setIsHoverPaused(false)}
            onFocusCapture={() => setIsFocusPaused(true)}
            onBlurCapture={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) {
                setIsFocusPaused(false)
              }
            }}
          >
            <button
              type="button"
              className="ws-cs-nav-btn"
              onClick={handlePrev}
              aria-label="Previous customer story"
            >
              <ArrowLeft size={20} strokeWidth={2} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="ws-cs-nav-btn"
              onClick={handleNext}
              aria-label="Next customer story"
            >
              <ArrowRight size={20} strokeWidth={2} aria-hidden="true" />
            </button>
          </fieldset>
        </div>
      </div>
    </section>
  )
}
