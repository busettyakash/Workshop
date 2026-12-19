import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveBackendOrigin } from '../src/lib/backendUrl.js'

const ENV_KEYS = [
  'NODE_ENV',
  'VERCEL',
  'VERCEL_ENV',
  'BACKEND_URL',
  'FRONTEND_URL',
  'ALLOWED_ORIGINS',
  'VERCEL_BRANCH_URL',
  'VERCEL_URL',
  'VERCEL_PROJECT_PRODUCTION_URL',
  'PORT',
]

function withEnv(overrides, fn) {
  const backup = {}
  for (const k of ENV_KEYS) {
    backup[k] = process.env[k]
    delete process.env[k]
  }
  Object.assign(process.env, overrides)
  try {
    return fn()
  } finally {
    for (const k of ENV_KEYS) {
      if (backup[k] === undefined) delete process.env[k]
      else process.env[k] = backup[k]
    }
  }
}

test('uses explicit BACKEND_URL when configured', () => {
  const result = withEnv(
    { NODE_ENV: 'production', VERCEL: '1', BACKEND_URL: 'https://api.workshop.example/path' },
    () => resolveBackendOrigin({ headers: { origin: 'https://workshop-workspace-stage.vercel.app' } })
  )
  assert.deepEqual(result, { origin: 'https://api.workshop.example' })
})

test('does not trust arbitrary Vercel origin headers when BACKEND_URL is unset', () => {
  const result = withEnv(
    { NODE_ENV: 'production', VERCEL: '1', VERCEL_ENV: 'preview' },
    () => resolveBackendOrigin({ headers: { origin: 'https://workshop-workspace-stage.vercel.app' } })
  )
  assert.deepEqual(result, { errorStatus: 500, errorMessage: 'BACKEND_URL is not configured' })
})

test('falls back to VERCEL_BRANCH_URL on preview when Origin header is absent', () => {
  const result = withEnv(
    {
      NODE_ENV: 'production',
      VERCEL: '1',
      VERCEL_ENV: 'preview',
      VERCEL_BRANCH_URL: 'workshop-workspace-stage.vercel.app',
      VERCEL_PROJECT_PRODUCTION_URL: 'workshop-prod.vercel.app',
    },
    () => resolveBackendOrigin({ headers: {} })
  )
  assert.deepEqual(result, { origin: 'https://workshop-workspace-stage.vercel.app' })
})

test('rejects untrusted non-Vercel origin when no fallback env exists in production', () => {
  const result = withEnv(
    { NODE_ENV: 'production', VERCEL: '1' },
    () => resolveBackendOrigin({ headers: { origin: 'https://evil.example.com' } })
  )
  assert.equal(result.errorStatus, 500)
  assert.equal(result.errorMessage, 'BACKEND_URL is not configured')
})

test('falls back to localhost backend port in local development', () => {
  const result = withEnv(
    { NODE_ENV: 'development', PORT: '5050' },
    () => resolveBackendOrigin({ headers: { origin: 'http://localhost:5173' } })
  )
  assert.deepEqual(result, { origin: 'http://localhost:5050' })
})
