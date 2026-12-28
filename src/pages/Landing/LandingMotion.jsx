import React from 'react'
import { motion, useScroll, useSpring } from 'motion/react'

const ATTIO_EASE = [0.22, 1, 0.36, 1]

/**
 * Thin scroll progress line inspired by Magic UI's ScrollProgress.
 * Runs purely on GPU transform (scaleX) so it never causes layout thrashing.
 */
export function ScrollProgressBar() {
  const { scrollYProgress } = useScroll()
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 180,
    damping: 32,
    restDelta: 0.001,
  })

  return (
    <motion.div
      aria-hidden="true"
      className="ws-scroll-progress"
      style={{ scaleX }}
    />
  )
}

/**
 * Subtle below-the-fold scroll reveal with crisp Attio-like easing.
 * Never use this on above-the-fold hero copy so LCP stays immediate.
 */
export function RevealSection({ children, className = '', delay = 0, y = 18 }) {
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 'some' }}
      transition={{ duration: 0.55, delay, ease: ATTIO_EASE }}
    >
      {children}
    </motion.div>
  )
}

/**
 * Subtle row stagger helper for product tables/cards.
 * Keeps items visible immediately while gently settling into place.
 */
export function HoverLiftCard({ children, className = '' }) {
  return (
    <motion.div
      className={className}
      whileHover={{ y: -2 }}
      transition={{ duration: 0.22, ease: ATTIO_EASE }}
    >
      {children}
    </motion.div>
  )
}
