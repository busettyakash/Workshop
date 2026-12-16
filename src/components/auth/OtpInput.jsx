import { useEffect, useRef, useState } from 'react'
import './OtpInput.css'

const toChars = (value, length) =>
  new Array(length).fill('').map((_, i) => String(value || '')[i] || '')

/** Six one-digit boxes for an email verification code. */
export default function OtpInput({ value = '', onChange, length = 6, disabled = false, autoFocus = false }) {
  const refs = useRef([])
  const [chars, setChars] = useState(() => toChars(value, length))

  useEffect(() => {
    if (autoFocus) refs.current[0]?.focus()
  }, [autoFocus])

  // The page clears the code (for example after a resend), so clear the boxes too.
  useEffect(() => {
    if (!value) setChars(new Array(length).fill(''))
  }, [value, length])

  const setDigit = (index, digit) => {
    const next = chars.slice()
    next[index] = digit
    setChars(next)
    onChange(next.join(''))
  }

  const handleChange = (index, raw) => {
    const typed = raw.replace(/\D/g, '')
    if (!typed) {
      setDigit(index, '')
      return
    }
    setDigit(index, typed.slice(-1))
    if (index < length - 1) refs.current[index + 1]?.focus()
  }

  const handleKeyDown = (index, e) => {
    if (e.key === 'Backspace') {
      e.preventDefault()
      if (chars[index]) {
        setDigit(index, '')
      } else if (index > 0) {
        setDigit(index - 1, '')
        refs.current[index - 1]?.focus()
      }
    } else if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault()
      refs.current[index - 1]?.focus()
    } else if (e.key === 'ArrowRight' && index < length - 1) {
      e.preventDefault()
      refs.current[index + 1]?.focus()
    }
  }

  const handlePaste = (e) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, length)
    if (!pasted) return
    e.preventDefault()
    const next = toChars(pasted, length)
    setChars(next)
    onChange(next.join(''))
    refs.current[Math.min(pasted.length, length - 1)]?.focus()
  }

  return (
    <div className="ws-otp-row">
      {chars.map((digit, index) => (
        <input
          key={`otp-digit-${index + 1}`}
          ref={(el) => { refs.current[index] = el }}
          className="ws-otp-box"
          type="text"
          inputMode="numeric"
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          maxLength={1}
          value={digit}
          disabled={disabled}
          aria-label={`Digit ${index + 1}`}
          onChange={(e) => handleChange(index, e.target.value)}
          onKeyDown={(e) => handleKeyDown(index, e)}
          onPaste={handlePaste}
        />
      ))}
    </div>
  )
}
