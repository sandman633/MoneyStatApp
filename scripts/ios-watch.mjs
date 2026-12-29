// Runs on a separate standard Linux runner. No npm dependencies or build code.
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

const interval = 5 * 60_000
const limit = 15
const capacity = /not acquired by (?:a )?runner of type hosted|no hosted runners (?:are )?available|hosted runner capacity/i
const cancelledByUser = /cancel(?:l?ed|lation) by (?!github actions)|user (?:requested|cancelled|canceled)/i

async function api(path, method = 'GET') {
  const res = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/${path}`, {
    method, redirect: 'error', signal: AbortSignal.timeout(30_000),
    headers: { Authorization: `Bearer ${process.env.GH_TOKEN}`, Accept: 'application/vnd.github+json' }
  })
  if (!res.ok) {
    const error = new Error(`${method} ${path}: HTTP ${res.status}`)
    error.permanent = [401, 403, 404, 422].includes(res.status) && res.headers.get('x-ratelimit-remaining') !== '0'
    throw error
  }
  if (method === 'GET') return res.json()
}

// Carry the request budget across replacement commits, including this launch.
export function used(run) {
  const prior = /^IPA-Retries-Used: (\d+)$/m.exec(run.head_commit?.message ?? '')
  return Number(prior?.[1] ?? 0) + run.run_attempt - 1
}

export async function inspect({ id, sha, branch }, request = api) {
  if (!/^[1-9]\d*$/.test(id)) throw new Error('Invalid run ID')
  const path = `actions/runs/${id}`
  const run = await request(path)
  // The API may expose the dynamic run title in "name". Identify the workflow by path.
  if (String(run.id) !== id || run.head_sha !== sha || run.head_branch !== branch
      || run.path !== '.github/workflows/ios.yml' || run.repository.private !== false || !Number.isInteger(run.run_attempt)) {
    throw new Error('Unexpected iOS run, branch, revision or repository')
  }
  const attempt = run.run_attempt
  const jobs = `${path}/attempts/${attempt}/jobs`
  const latest = async () => (await request(jobs)).jobs.find(j => j.name === 'iphone')
  const job = await latest()
  console.log(`Run ${id} attempt ${attempt}, job ${job?.id}: ${job?.conclusion ?? job?.status ?? run.status}, retries ${used(run)}/${limit}`)
  if (job?.conclusion === 'success') return 'success'
  if (run.status !== 'completed') return 'wait'
  if (!job || !['cancelled', 'failure', 'timed_out'].includes(job.conclusion)) return 'stop'

  // Once a runner executed a step, leave diagnosis and log review to the agent.
  const annotations = await request(`check-runs/${job.id}/annotations?per_page=100`)
  const messages = annotations.map(a => [a.title, a.message, a.raw_details].join(' ')).join('\n')
  if (job.runner_id || job.runner_name || job.steps?.length || cancelledByUser.test(messages)
      || !capacity.test(messages) || used(run) >= limit) return 'stop'

  // Recheck identity, branch head, and concurrent runs immediately before the POST.
  const head = await request(`branches/${encodeURIComponent(branch)}`)
  if (head.commit.sha !== sha) return 'stop'
  const peers = await request(`actions/workflows/ios.yml/runs?head_sha=${sha}&per_page=100`)
  if (peers.workflow_runs.some(other => other.head_branch === branch && other.id > run.id
      && !other.display_title?.startsWith('Watch iPhone run '))) return 'stop'
  const current = await request(path)
  if (current.status !== 'completed' || current.run_attempt !== attempt || (await latest())?.id !== job.id) return 'wait'
  await request(`actions/jobs/${job.id}/rerun`, 'POST')
  console.log(`Requested iPhone retry ${used(run) + 1} of ${limit}`)
  return 'requested'
}

async function watch() {
  const { WATCH_RUN: id, GITHUB_SHA: sha, GITHUB_REF_NAME: branch } = process.env
  for (;;) {
    try {
      const result = await inspect({ id, sha, branch })
      if (result === 'stop' || result === 'success') return
      if (result === 'requested') {
        await sleep(10_000)
        const run = await api(`actions/runs/${id}`)
        const { jobs } = await api(`actions/runs/${id}/attempts/${run.run_attempt}/jobs`)
        console.log(`Latest attempt ${run.run_attempt}, iPhone job ${jobs.find(j => j.name === 'iphone')?.id ?? 'pending'}`)
      }
    } catch (error) {
      if (error.permanent || !(error instanceof TypeError || error.name === 'TimeoutError' || error.message.includes('HTTP '))) throw error
      console.warn('Transient API error. Rechecking state before any further action.')
    }
    await sleep(interval)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await watch()
