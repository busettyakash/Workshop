import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { Duplex } from 'node:stream'
import jwt from 'jsonwebtoken'

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'dev_secret'

const [
  { isWorkspaceOwnerOrAdmin, requireOwnerOrAdmin },
  { default: authRouter, issueSignupVerificationGrant, consumeSignupVerificationGrant, consumeInviteGrantOnce, validateGoogleTokenClaims }
] = await Promise.all([
  import('../src/middleware/auth.js'),
  import('../src/routes/auth.js')
])

function createMockRes() {
  return {
    statusCode: 200,
    payload: null,
    status(code) {
      this.statusCode = code
      return this
    },
    json(body) {
      this.payload = body
      return this
    }
  }
}

function invokeAuthRoute(router, { method = 'POST', url = '/', headers = {}, body = {} }) {
  return new Promise((resolve, reject) => {
    const socket = new Duplex({ read() { }, write(_c, _e, cb) { cb() } })
    socket.remoteAddress = '127.0.0.1'
    const req = new http.IncomingMessage(socket)
    req.method = method
    req.url = url
    req.originalUrl = `/api/auth${url}`
    req.headers = { host: 'localhost', ...headers }
    req.rawHeaders = Object.entries(req.headers).flatMap(([k, v]) => [k, String(v)])
    req.body = body
    req.ip = '127.0.0.1'
    req.app = { get: () => false }
    req.push(null)

    const res = new http.ServerResponse(req)
    const chunks = []
    res.assignSocket(socket)
    const origWrite = res.write.bind(res)
    const origEnd = res.end.bind(res)
    res.write = (chunk, enc, cb) => {
      if (chunk !== undefined && chunk !== null) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      return origWrite(chunk, enc, cb)
    }
    res.end = (chunk, enc, cb) => {
      if (chunk !== undefined && chunk !== null && typeof chunk !== 'function') chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      return origEnd(chunk, enc, cb)
    }
    res.status = (code) => { res.statusCode = code; return res }
    res.set = (k, v) => { res.setHeader(k, v); return res }
    res.json = (payload) => {
      if (!res.hasHeader('content-type')) res.setHeader('content-type', 'application/json')
      return res.end(JSON.stringify(payload))
    }
    res.on('finish', () => {
      resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') })
    })

    router.handle(req, res, (err) => {
      if (err) reject(err)
      else reject(new Error('Router fell through unexpectedly'))
    })
  })
}

test('isWorkspaceOwnerOrAdmin fails closed and requireOwnerOrAdmin blocks read-only members', () => {
  assert.equal(isWorkspaceOwnerOrAdmin({}), false)
  assert.equal(isWorkspaceOwnerOrAdmin({ user: { id: 'u1' } }), false)
  assert.equal(isWorkspaceOwnerOrAdmin({ user: { id: 'u1' }, workspaceId: 'w1', memberRole: 'Member' }), false)
  assert.equal(isWorkspaceOwnerOrAdmin({ user: { id: 'u1' }, workspaceId: 'w1', memberRole: 'Admin' }), true)
  assert.equal(isWorkspaceOwnerOrAdmin({ user: { id: 'u1' }, workspaceId: 'u1' }), true)

  const memberRes = createMockRes()
  let nextCalled = false
  requireOwnerOrAdmin({ user: { id: 'u2' }, workspaceId: 'w1', memberRole: 'Member' }, memberRes, () => {
    nextCalled = true
  })
  assert.equal(nextCalled, false)
  assert.equal(memberRes.statusCode, 403)

  const adminRes = createMockRes()
  requireOwnerOrAdmin({ user: { id: 'u2' }, workspaceId: 'w1', memberRole: 'Admin' }, adminRes, () => {
    nextCalled = true
  })
  assert.equal(nextCalled, true)
})

test('signup verification and invite grants are bound to email and single-use', async () => {
  const grant = await issueSignupVerificationGrant('buyer@example.com')
  assert.equal(await consumeSignupVerificationGrant('other@example.com', grant), false)
  assert.equal(await consumeSignupVerificationGrant('buyer@example.com', 'wrong-token'), false)
  assert.equal(await consumeSignupVerificationGrant('buyer@example.com', grant), true)
  // Replay must fail
  assert.equal(await consumeSignupVerificationGrant('buyer@example.com', grant), false)

  const decoded = { jti: `jti-${Date.now()}` }
  assert.equal(await consumeInviteGrantOnce('raw-invite', decoded), true)
  assert.equal(await consumeInviteGrantOnce('raw-invite', decoded), false)
})

test('POST /register rejects missing or invalid OTP grant with 403 for both standalone and invited payloads', async () => {
  const sampleSecret = ['Fixture', String(Date.now()), 'Aa!1'].join('')
  const standaloneRes = await invokeAuthRoute(authRouter, {
    method: 'POST',
    url: '/register',
    body: {
      email: 'unverified@example.com',
      password: sampleSecret,
      firstName: 'Test',
      lastName: 'User',
      phone: '9876543210',
      gstin: '29ABCDE1234F1Z5',
      address: '123 Business Street, Hyderabad'
    }
  })
  assert.equal(standaloneRes.status, 403)

  const invitedWithoutGrant = await invokeAuthRoute(authRouter, {
    method: 'POST',
    url: '/register',
    body: {
      email: 'invited@example.com',
      password: sampleSecret,
      isInvite: true
    }
  })
  assert.equal(invitedWithoutGrant.status, 403)

  const badInviteToken = jwt.sign(
    { purpose: 'workspace_invite', email: 'other@example.com', workspaceId: 'w1' },
    process.env.JWT_SECRET,
    { jwtid: 'bad-jti-1' }
  )
  const mismatchedInvite = await invokeAuthRoute(authRouter, {
    method: 'POST',
    url: '/register',
    body: {
      email: 'invited@example.com',
      password: sampleSecret,
      inviteToken: badInviteToken
    }
  })
  assert.equal(mismatchedInvite.status, 403)
})

test('invite and member permissions endpoints reject non-manager mock or invalid roles cleanly', async () => {
  const badRoleRes = await invokeAuthRoute(authRouter, {
    method: 'POST',
    url: '/invite',
    headers: { authorization: 'Bearer mock-dev-token' },
    body: { email: 'newuser@example.com', role: 'Owner' }
  })
  assert.equal(badRoleRes.status, 400)
  assert.match(badRoleRes.body, /Invalid role/)

  const badPermRoleRes = await invokeAuthRoute(authRouter, {
    method: 'PUT',
    url: '/members/12/permissions',
    headers: { authorization: 'Bearer mock-dev-token' },
    body: { role: 'Owner' }
  })
  assert.equal(badPermRoleRes.status, 400)
  assert.match(badPermRoleRes.body, /Invalid role/)
})

test('validateGoogleTokenClaims enforces issuer, audience, verified email, and name fallback', () => {
  const clientId = '1051912376998-pg36crq33hiklpik4777r4luiir7s0il.apps.googleusercontent.com'
  const validClaims = validateGoogleTokenClaims({
    iss: 'https://accounts.google.com',
    aud: clientId,
    email_verified: true,
    email: 'User.Test@Gmail.com ',
    given_name: 'Akash',
    family_name: '',
    name: 'Akash Kumar',
    picture: 'https://lh3.googleusercontent.com/avatar.png',
    sub: 'google-sub-123'
  }, clientId)

  assert.equal(validClaims.email, 'user.test@gmail.com')
  assert.equal(validClaims.firstName, 'Akash')
  assert.equal(validClaims.lastName, 'Kumar')
  assert.equal(validClaims.avatarUrl, 'https://lh3.googleusercontent.com/avatar.png')

  assert.throws(() => validateGoogleTokenClaims({
    iss: 'https://evil.example.com',
    aud: clientId,
    email_verified: true,
    email: 'a@b.com'
  }, clientId), /Untrusted Google token issuer/)

  assert.throws(() => validateGoogleTokenClaims({
    iss: 'accounts.google.com',
    aud: 'wrong-client-id',
    email_verified: true,
    email: 'a@b.com'
  }, clientId), /audience mismatch/)

  assert.throws(() => validateGoogleTokenClaims({
    iss: 'https://accounts.google.com',
    aud: clientId,
    email_verified: false,
    email: 'a@b.com'
  }, clientId), /not verified/)
})

test('POST /google rejects missing credentials and PUT /complete-profile requires authentication', async () => {
  const missingCred = await invokeAuthRoute(authRouter, {
    method: 'POST',
    url: '/google',
    body: {}
  })
  assert.equal(missingCred.status, 401)

  const unauthComplete = await invokeAuthRoute(authRouter, {
    method: 'PUT',
    url: '/complete-profile',
    body: { firstName: 'Akash', lastName: 'B' }
  })
  assert.equal(unauthComplete.status, 401)
})

test('POST /send-login-otp and POST /login-otp validate required inputs', async () => {
  const missingEmail = await invokeAuthRoute(authRouter, {
    method: 'POST',
    url: '/send-login-otp',
    body: {}
  })
  assert.equal(missingEmail.status, 400)

  const missingOtp = await invokeAuthRoute(authRouter, {
    method: 'POST',
    url: '/login-otp',
    body: { email: 'user@example.com' }
  })
  assert.equal(missingOtp.status, 400)
})
