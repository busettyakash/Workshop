import rateLimit from 'express-rate-limit'

export const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5000, // High throughput limit for team operations
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    message: 'Too many requests, please try again later.',
    error: 'Too many requests, please try again later.',
  },
})

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: process.env.NODE_ENV === 'development' ? 10000 : 300,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => {
    // Skip rate limiting only in explicit local development mode; never trust client Host headers
    if (process.env.NODE_ENV === 'development') return true
    // Do not rate-limit GET requests like session checks (/auth/me)
    if (req.method === 'GET') return true
    return false
  },
  message: {
    message: 'Too many requests to auth endpoints, please try again later.',
    error: 'Too many requests to auth endpoints, please try again later.',
  },
})

// Tighter per-IP limiter for credential and OTP verification/sending endpoints
export const strictAuthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: process.env.NODE_ENV === 'development' ? 10000 : 15,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => {
    if (process.env.NODE_ENV === 'development') return true
    if (req.method === 'GET') return true
    return false
  },
  message: {
    message: 'Too many login or verification attempts. Please try again in 15 minutes.',
    error: 'Too many login or verification attempts. Please try again in 15 minutes.',
  },
})

// Limiter for email/notification-sending routes
export const emailLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 500, // High limit for team emails
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    message: 'Too many email requests. Please try again later.',
    error: 'Too many email requests. Please try again later.',
  },
})

// High-ceiling per-instance limiter (process-local MemoryStore, matching other limiters)
// applied ahead of request tracing/handlers. Not a deployment-wide shared counter.
export const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10000,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.path === '/health' || req.path === '/api/health',
  message: {
    message: 'Too many requests, please try again later.',
    error: 'Too many requests, please try again later.',
  },
})
