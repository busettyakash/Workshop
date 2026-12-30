import React, { useEffect, useRef, useState } from 'react'
import './GridBackground.css'

const OFFSETS = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
  diagonal: [-1, 1],
}

export default function GridBackground({
  children,
  size = 48,
  color,
  speed = 4,
  direction = 'diagonal',
  reveal = true,
  fade = 72,
  className,
}) {
  const ref = useRef(null)
  const [shown, setShown] = useState(!reveal)

  useEffect(() => {
    if (!reveal) {
      setShown(true)
      return undefined
    }
    const el = ref.current
    if (
      !el
      || typeof IntersectionObserver === 'undefined'
      || window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      setShown(true)
      return undefined
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShown(true)
          io.disconnect()
        }
      },
      { threshold: 0.1 }
    )
    io.observe(el)
    return () => io.disconnect()
  }, [reveal])

  const [dx, dy] = OFFSETS[direction] ?? OFFSETS.diagonal
  const style = {
    '--ui-gb-size': `${size}px`,
    '--ui-gb-dx': `${dx * size}px`,
    '--ui-gb-dy': `${dy * size}px`,
    '--ui-gb-speed': `${Math.max(speed, 0)}s`,
    '--ui-gb-fade': `${fade}%`,
    ...(color ? { '--ui-gb-line': color } : {}),
  }

  return (
    <div
      ref={ref}
      className={['ui-gb', className].filter(Boolean).join(' ')}
      style={style}
      data-reveal={reveal ? '' : undefined}
      data-shown={shown ? '' : undefined}
      data-static={speed > 0 ? undefined : ''}
    >
      <div className="ui-gb-grid" aria-hidden="true">
        <div className="ui-gb-reveal">
          <div className="ui-gb-lines" />
        </div>
      </div>
      <div className="ui-gb-content">{children}</div>
    </div>
  )
}
