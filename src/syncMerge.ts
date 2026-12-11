export type Stamped = { id: string; updatedAt?: number }
export type Deletion = { id: string; at: number }
export type Snapshot<T extends Stamped = Stamped> = {
  habits: T[]
  records: T[]
  activities: T[]
  deletions: Deletion[]
}

const missing = '∅'

const canonicalize = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>
    const sorted: Record<string, unknown> = {}
    for (const key of Object.keys(source).sort()) {
      if (source[key] !== undefined) sorted[key] = canonicalize(source[key])
    }
    return sorted
  }
  return value
}

const stable = (value: unknown) => value === undefined ? missing : JSON.stringify(canonicalize(value))

export const snapshotKey = <T extends Stamped>(snapshot: Snapshot<T>) => stable({
  habits: sortById(snapshot.habits),
  records: sortById(snapshot.records),
  activities: sortById(snapshot.activities),
  deletions: [...snapshot.deletions].sort((a, b) => a.id.localeCompare(b.id)),
})

const sortById = <T extends Stamped>(items: T[]) => [...items].sort((a, b) => a.id.localeCompare(b.id))

const mergeDeletionLists = (...lists: Deletion[][]) => {
  const times = new Map<string, number>()
  for (const list of lists) {
    for (const deletion of list) times.set(deletion.id, Math.max(times.get(deletion.id) ?? 0, deletion.at))
  }
  return [...times].map(([id, at]) => ({ id, at })).sort((a, b) => a.id.localeCompare(b.id))
}

const kept = <T extends Stamped>(items: T[], deletions: Map<string, number>) => sortById(items.filter(item => {
  const deletedAt = deletions.get(item.id)
  return deletedAt == null || deletedAt < (item.updatedAt ?? 0)
}))

const unionTable = <T extends Stamped>(primary: T[], secondary: T[], deletions: Map<string, number>) => {
  const chosen = new Map<string, T>()
  for (const item of secondary) chosen.set(item.id, item)
  for (const item of primary) {
    const other = chosen.get(item.id)
    if (!other) {
      chosen.set(item.id, item)
      continue
    }
    const primaryTime = item.updatedAt ?? 0
    const otherTime = other.updatedAt ?? 0
    if (primaryTime >= otherTime) chosen.set(item.id, item)
  }
  return kept([...chosen.values()], deletions)
}

const threeWayTable = <T extends Stamped>(base: T[], local: T[], remote: T[], deletions: Map<string, number>) => {
  const baseMap = new Map(base.map(item => [item.id, item]))
  const localMap = new Map(local.map(item => [item.id, item]))
  const remoteMap = new Map(remote.map(item => [item.id, item]))
  const ids = new Set([...baseMap.keys(), ...localMap.keys(), ...remoteMap.keys()])
  const chosen: T[] = []
  for (const id of ids) {
    const baseItem = baseMap.get(id)
    const localItem = localMap.get(id)
    const remoteItem = remoteMap.get(id)
    const localChanged = stable(localItem) !== stable(baseItem)
    const remoteChanged = stable(remoteItem) !== stable(baseItem)
    let pick: T | undefined
    if (localChanged && remoteChanged) {
      const localTime = localItem?.updatedAt ?? 0
      const remoteTime = remoteItem?.updatedAt ?? 0
      pick = localTime >= remoteTime ? localItem : remoteItem
    } else if (localChanged) pick = localItem
    else if (remoteChanged) pick = remoteItem
    else pick = remoteItem ?? localItem ?? baseItem
    if (pick) chosen.push(pick)
  }
  return kept(chosen, deletions)
}

export const mergeSnapshots = <T extends Stamped>(base: Snapshot<T> | null, local: Snapshot<T>, remote: Snapshot<T> | null): Snapshot<T> => {
  if (!remote) return {
    habits: sortById(local.habits),
    records: sortById(local.records),
    activities: sortById(local.activities),
    deletions: mergeDeletionLists(local.deletions),
  }
  const deletions = mergeDeletionLists(base?.deletions ?? [], local.deletions, remote.deletions)
  const deletedAt = new Map(deletions.map(deletion => [deletion.id, deletion.at]))
  const combine = <Row extends Stamped>(baseRows: Row[] | undefined, localRows: Row[], remoteRows: Row[]) => (
    base ? threeWayTable(baseRows ?? [], localRows, remoteRows, deletedAt) : unionTable(localRows, remoteRows, deletedAt)
  )
  return {
    habits: combine(base?.habits, local.habits, remote.habits),
    records: combine(base?.records, local.records, remote.records),
    activities: combine(base?.activities, local.activities, remote.activities),
    deletions,
  }
}
