import test from 'node:test'
import assert from 'node:assert/strict'
import { inspect } from './ios-watch.mjs'

const target = { id: '32', branch: 'feature/ios-quick-widget', sha: '123abc' }
const capacity = 'The job was not acquired by Runner of type hosted even after multiple attempts.'

async function check({ job, run, messages = [capacity], changed = {}, peers = [], head = target.sha } = {}) {
  const snapshot = {
    id: 32, name: 'MoneyStat iOS', path: '.github/workflows/ios.yml', repository: { private: false },
    status: 'completed', head_sha: target.sha, head_branch: target.branch, run_attempt: 1, ...run
  }
  let reads = 0
  const posts = []
  const result = await inspect(target, async (path, method) => {
    if (method === 'POST') return posts.push(path)
    if (path === 'actions/runs/32') return reads++ ? { ...snapshot, ...changed } : snapshot
    if (path === `actions/runs/32/attempts/${snapshot.run_attempt}/jobs`) {
      return { jobs: [{ name: 'iphone', id: 61, conclusion: 'cancelled', steps: [], runner_id: 0, ...job }] }
    }
    if (path.startsWith('check-runs/61/annotations')) return messages.map(message => ({ message }))
    if (path.startsWith('actions/workflows/ios.yml/runs?')) return { workflow_runs: peers }
    if (path === 'branches/feature%2Fios-quick-widget') return { commit: { sha: head } }
    assert.fail(path)
  })
  assert.deepEqual(posts, result === 'requested' ? ['actions/jobs/61/rerun'] : [])
  return result
}

test('retries only the unassigned iPhone job, ignoring its own monitor', async () => {
  assert.equal(await check({ peers: [{ id: 33, head_branch: target.branch, display_title: 'Watch iPhone run 32' }] }), 'requested')
})
test('accepts a dynamic run title, but rejects a different run ID', async () => {
  assert.equal(await check({ run: { name: 'MoneyStat iOS · feature/ios-quick-widget', status: 'queued' } }), 'wait')
  await assert.rejects(check({ run: { id: 90 } }), /Unexpected iOS run/)
})
test('allows the last retry, then stops, including replacement SHAs', async () => {
  assert.equal(await check({ run: { run_attempt: 15 } }), 'requested')
  assert.equal(await check({ run: { run_attempt: 16 } }), 'stop')
  assert.equal(await check({ run: { run_attempt: 12, head_commit: { message: 'Fix\n\nIPA-Retries-Used: 4' } } }), 'stop')
})
test('leaves queued, running, successful or concurrently retried jobs alone', async () => {
  for (const status of ['queued', 'in_progress']) assert.equal(await check({ run: { status } }), 'wait')
  assert.equal(await check({ changed: { run_attempt: 2 } }), 'wait')
  assert.equal(await check({ job: { conclusion: 'success' } }), 'success')
})
test('stops for cancellation, missing evidence, code failures and superseded builds', async () => {
  for (const options of [
    { messages: [] }, { messages: [capacity, 'The run was canceled by user'] },
    { job: { runner_id: 54 } }, { job: { steps: [{ conclusion: 'failure' }] } },
    { head: 'new' }, { peers: [{ id: 33, head_branch: target.branch }] }
  ]) assert.equal(await check(options), 'stop')
})
test('never retries another workflow, revision, branch or private repository', async () => {
  for (const run of [{ path: 'other' }, { head_sha: 'abc' }, { head_branch: 'master' }, { repository: { private: true } }]) {
    await assert.rejects(check({ run }), /Unexpected iOS run/)
  }
})
