import { db, type Activity, type DayRecord, type Habit } from './db'
import { mergeSnapshots, snapshotKey, type Deletion, type Snapshot } from './syncMerge'

type DataSnapshot = Snapshot<Habit | DayRecord | Activity>
type RemoteFile = { snapshot: DataSnapshot; sha: string }
export type SyncState = 'off' | 'idle' | 'syncing' | 'error'
export type SyncStatus = { state: SyncState; message: string; savedAt?: number }
export type PublicConfig = { owner: string; repo: string; path: string; branch: string }

const publicKey = 'lbl-github-public'
const tokenKey = 'lbl-github-token'
const baseKey = 'lbl-github-base'
const deletionKey = 'lbl-github-deletions'
const emptyStatus: SyncStatus = { state: 'off', message: 'Not connected' }

let status: SyncStatus = emptyStatus
let listener: (status: SyncStatus) => void = () => {}
let dataListener: () => void = () => {}
let pushesEnabled = false
let pushTimer = 0
let queue: Promise<void> = Promise.resolve()

const rememberStatus = (next: SyncStatus) => {
  status = next
  listener(next)
}

export const getSyncStatus = () => status
export const subscribeSyncStatus = (fn: (status: SyncStatus) => void) => {
  listener = fn
  fn(status)
  return () => { if (listener === fn) listener = () => {} }
}
export const setDataListener = (fn: () => void) => { dataListener = fn }
export const enablePushes = () => { pushesEnabled = true }

const readJson = <T,>(key: string): T | null => {
  const raw = localStorage.getItem(key)
  if (!raw) return null
  try { return JSON.parse(raw) as T } catch { return null }
}

const writeJson = (key: string, value: unknown) => {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* the browser copy still works if storage is full */ }
}

export const loadDeletions = (): Deletion[] => readJson<Deletion[]>(deletionKey) ?? []
export const noteDeletion = (id: string) => {
  const deletions = loadDeletions().filter(deletion => deletion.id !== id)
  deletions.push({ id, at: Date.now() })
  writeJson(deletionKey, deletions)
}

const normalizePublic = (config: Partial<PublicConfig>): PublicConfig => ({
  owner: (config.owner ?? '').trim(),
  repo: (config.repo ?? '').trim(),
  path: (config.path ?? '').trim().replace(/^\/+|\/+$/g, '') || 'little-by-little.json',
  branch: (config.branch ?? '').trim() || 'main',
})

export const loadPublicConfig = (): PublicConfig | null => {
  const saved = readJson<Partial<PublicConfig>>(publicKey)
  if (!saved?.owner || !saved.repo) return null
  return normalizePublic(saved)
}
export const hasToken = () => Boolean(localStorage.getItem(tokenKey))
export const isConfigured = () => Boolean(loadPublicConfig() && hasToken())

export const saveConnection = (config: PublicConfig, token?: string) => {
  const next = normalizePublic(config)
  if (!/^[A-Za-z0-9-]+$/.test(next.owner) || !/^[A-Za-z0-9._-]+$/.test(next.repo)) {
    throw new Error('Check the GitHub username and repository name.')
  }
  const previous = loadPublicConfig()
  const moved = !previous || previous.owner !== next.owner || previous.repo !== next.repo || previous.path !== next.path || previous.branch !== next.branch
  if (moved) localStorage.removeItem(baseKey)
  writeJson(publicKey, next)
  if (token?.trim()) localStorage.setItem(tokenKey, token.trim())
}

export const disconnectGithub = () => {
  localStorage.removeItem(tokenKey)
  localStorage.removeItem(baseKey)
  rememberStatus(emptyStatus)
}

const requireConfig = () => {
  const config = loadPublicConfig()
  const token = localStorage.getItem(tokenKey)
  if (!config || !token) throw new Error('Connect a private repository first.')
  return { ...config, token }
}

const messageOf = (error: unknown) => error instanceof Error ? error.message : 'Could not reach GitHub.'

const enqueue = (task: () => Promise<void>) => {
  const run = queue.then(task, task)
  queue = run.then(() => undefined, () => undefined)
  return run
}

const github = async (path: string, token: string, init?: RequestInit) => {
  let response: Response
  try {
    response = await fetch(`https://api.github.com${path}`, {
      ...init,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(init?.headers ?? {}),
      },
    })
  } catch {
    throw new Error('Could not reach GitHub. Your latest changes are still saved in this browser.')
  }
  if (response.status === 401) throw new Error('GitHub rejected that token. Create a new fine-grained token and paste it here.')
  if (response.status === 403) throw new Error('That token cannot change this repository. Set Contents to Read and write for this repository only.')
  return response
}

const assertRepo = async (config: PublicConfig & { token: string }) => {
  const repo = await github(`/repos/${config.owner}/${config.repo}`, config.token)
  if (repo.status === 404) throw new Error('That private repository was not found, or this token cannot see it.')
  if (!repo.ok) throw new Error('GitHub could not open that repository.')
  const body = await repo.json() as { default_branch?: string | null }
  if (!body.default_branch) throw new Error('Add a README to the private repository so it has a first commit, then connect again.')
  const branch = await github(`/repos/${config.owner}/${config.repo}/branches/${encodeURIComponent(config.branch)}`, config.token)
  if (branch.status === 404) throw new Error(`The branch “${config.branch}” does not exist. The repository’s default branch is “${body.default_branch}”.`)
  if (!branch.ok) throw new Error('GitHub could not open that branch.')
}

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/')

const toBase64 = (text: string) => {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  const size = 0x8000
  for (let index = 0; index < bytes.length; index += size) binary += String.fromCharCode(...bytes.subarray(index, index + size))
  return btoa(binary)
}

const fromBase64 = (value: string) => {
  const binary = atob(value.replace(/\n/g, ''))
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

const emptySnapshot = (): DataSnapshot => ({ habits: [], records: [], activities: [], deletions: [] })

const normalizeSnapshot = (value: unknown): DataSnapshot => {
  const raw = value && typeof value === 'object' ? value as Partial<DataSnapshot> : {}
  return {
    habits: Array.isArray(raw.habits) ? raw.habits : [],
    records: Array.isArray(raw.records) ? raw.records : [],
    activities: Array.isArray(raw.activities) ? raw.activities : [],
    deletions: Array.isArray(raw.deletions) ? raw.deletions : [],
  }
}

export const readLocalSnapshot = async (): Promise<DataSnapshot> => ({
  habits: await db.habits.toArray(),
  records: await db.records.toArray(),
  activities: await db.activities.toArray(),
  deletions: loadDeletions(),
})

const applySnapshot = async (snapshot: DataSnapshot) => {
  await db.transaction('rw', db.habits, db.records, db.activities, async () => {
    await db.habits.clear()
    await db.records.clear()
    await db.activities.clear()
    if (snapshot.habits.length) await db.habits.bulkAdd(snapshot.habits as Habit[])
    if (snapshot.records.length) await db.records.bulkAdd(snapshot.records as DayRecord[])
    if (snapshot.activities.length) await db.activities.bulkAdd(snapshot.activities as Activity[])
  })
  writeJson(deletionKey, snapshot.deletions)
}

const rememberBase = (snapshot: DataSnapshot) => writeJson(baseKey, snapshot)
const loadBase = () => {
  const saved = readJson<unknown>(baseKey)
  return saved ? normalizeSnapshot(saved) : null
}

const readRemote = async (config: PublicConfig & { token: string }): Promise<RemoteFile | null> => {
  const response = await github(`/repos/${config.owner}/${config.repo}/contents/${encodePath(config.path)}?ref=${encodeURIComponent(config.branch)}`, config.token)
  if (response.status === 404) return null
  if (!response.ok) throw new Error('GitHub could not read the history file.')
  const body = await response.json() as { content?: string; sha: string; encoding?: string }
  if (!body.content || body.encoding !== 'base64') throw new Error('The history file is not a file this app can read.')
  return { snapshot: normalizeSnapshot(JSON.parse(fromBase64(body.content))), sha: body.sha }
}

const writeRemote = async (config: PublicConfig & { token: string }, snapshot: DataSnapshot, sha?: string) => {
  const response = await github(`/repos/${config.owner}/${config.repo}/contents/${encodePath(config.path)}`, config.token, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: 'Update habit history',
      content: toBase64(JSON.stringify(snapshot, null, 2)),
      branch: config.branch,
      sha,
    }),
  })
  if (response.status === 409 || response.status === 422) {
    const conflict = new Error('The history file changed on another device.')
    conflict.name = 'ConflictError'
    throw conflict
  }
  if (response.status === 404) throw new Error('Add a README to the private repository so it has a first commit, then connect again.')
  if (!response.ok) throw new Error('GitHub could not save the history file.')
}

const freshSampleIds = new Set(['demo-workout', 'demo-practice', 'demo-focus', 'demo-read', 'demo-home'])
const hasRows = (snapshot: DataSnapshot) => snapshot.habits.length + snapshot.records.length + snapshot.activities.length + snapshot.deletions.length > 0
const untouchedSample = (snapshot: DataSnapshot) => !snapshot.records.length && !snapshot.activities.length && !snapshot.deletions.length && snapshot.habits.every(habit => freshSampleIds.has(habit.id) && !habit.updatedAt)

const reconcile = async (config: PublicConfig & { token: string }) => {
  const remote = await readRemote(config)
  const stored = await readLocalSnapshot()
  const local = remote && untouchedSample(stored) && !untouchedSample(remote.snapshot) ? { habits: [], records: [], activities: [], deletions: stored.deletions } : stored
  let merged = mergeSnapshots(loadBase(), local, remote?.snapshot ?? null)
  if (!remote && !hasRows(merged)) {
    rememberStatus({ state: 'idle', message: 'Connected. Changes will be saved to the private repository.' })
    return
  }
  const sameAsLocal = snapshotKey(merged) === snapshotKey(local)
  const sameAsRemote = Boolean(remote && snapshotKey(merged) === snapshotKey(remote.snapshot))
  if (!sameAsRemote) {
    rememberStatus({ state: 'syncing', message: 'Saving to GitHub…' })
    try {
      await writeRemote(config, merged, remote?.sha)
    } catch (error) {
      if (!(error instanceof Error) || error.name !== 'ConflictError') throw error
      const latest = await readRemote(config)
      merged = mergeSnapshots(loadBase(), await readLocalSnapshot(), latest?.snapshot ?? null)
      await writeRemote(config, merged, latest?.sha)
    }
  }
  if (snapshotKey(merged) !== snapshotKey(local)) {
    await applySnapshot(merged)
    dataListener()
  }
  rememberBase(merged)
  if (!sameAsLocal || !sameAsRemote || status.state !== 'idle') {
    rememberStatus({ state: 'idle', message: 'Saved to your private GitHub repository.', savedAt: Date.now() })
  }
}

export const bootstrapSync = () => enqueue(async () => {
  const config = requireConfig()
  rememberStatus({ state: 'syncing', message: 'Connecting to GitHub…' })
  await assertRepo(config)
  await reconcile(config)
})

const pushNow = () => enqueue(async () => {
  if (!isConfigured()) return
  const config = requireConfig()
  rememberStatus({ state: 'syncing', message: 'Saving to GitHub…' })
  await reconcile(config)
})

export const schedulePush = () => {
  if (!pushesEnabled || !isConfigured()) return
  window.clearTimeout(pushTimer)
  pushTimer = window.setTimeout(() => { void pushNow().catch(error => rememberStatus({ state: 'error', message: messageOf(error) })) }, 700)
}

export const pullLatest = () => {
  if (!pushesEnabled || !isConfigured()) return Promise.resolve()
  return enqueue(async () => {
    const config = requireConfig()
    await reconcile(config)
  }).catch(error => { rememberStatus({ state: 'error', message: messageOf(error) }) })
}

export const runSync = async (task: () => Promise<void>) => {
  try {
    await task()
  } catch (error) {
    rememberStatus({ state: 'error', message: messageOf(error) })
    throw error
  }
}
