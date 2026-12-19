import test from 'node:test'
import assert from 'node:assert/strict'

process.env.NODE_ENV = 'test'

const { setOutboxExecutor, dispatchDurableWorkflowEvent, processPendingOutboxBatch } = await import('../src/lib/workflowOutbox.js')

test('workflowOutbox exports durable queue primitives', () => {
  assert.equal(typeof setOutboxExecutor, 'function')
  assert.equal(typeof dispatchDurableWorkflowEvent, 'function')
  assert.equal(typeof processPendingOutboxBatch, 'function')
})
