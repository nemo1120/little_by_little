import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { bootstrapSync, disconnectGithub, getSyncStatus, hasToken, loadPublicConfig, pullLatest, runSync, saveConnection, subscribeSyncStatus, type SyncStatus } from './githubSync'

export default function SyncModal({ onClose }: { onClose: () => void }) {
  const existing = loadPublicConfig()
  const [owner, setOwner] = useState(existing?.owner ?? '')
  const [repo, setRepo] = useState(existing?.repo ?? '')
  const [filePath, setFilePath] = useState(existing?.path ?? 'little-by-little.json')
  const [branch, setBranch] = useState(existing?.branch ?? 'main')
  const [token, setToken] = useState('')
  const [status, setStatus] = useState<SyncStatus>(getSyncStatus())
  const [busy, setBusy] = useState(false)
  const [tokenSaved, setTokenSaved] = useState(hasToken())

  useEffect(() => subscribeSyncStatus(setStatus), [])

  const connect = async () => {
    setBusy(true)
    try {
      await runSync(async () => {
        if (!token.trim() && !hasToken()) throw new Error('Paste a fine-grained token for this repository.')
        saveConnection({ owner, repo, path: filePath, branch }, token)
        await bootstrapSync()
      })
      setToken('')
      setTokenSaved(hasToken())
    } catch { /* the sync status already explains the failure */ }
    finally { setBusy(false) }
  }

  const syncNow = async () => {
    setBusy(true)
    try { await pullLatest() } finally { setBusy(false) }
  }

  const disconnect = () => {
    disconnectGithub()
    setTokenSaved(false)
    setStatus(getSyncStatus())
  }

  return <div className="modal-backdrop" onMouseDown={onClose}><div className="modal sync-modal" onMouseDown={event => event.stopPropagation()}>
    <div className="modal-head"><div><div className="section-kicker">ACROSS DEVICES</div><h2>Sync with GitHub</h2></div><button className="icon-btn" onClick={onClose}><X/></button></div>
    <div className="modal-body">
      <p className="sync-help">The app is hosted on GitHub Pages. Your habits and history are saved as one file in a separate private repository. Add a README to that repository first, then create a fine-grained token for that repository only and set Contents to Read and write. The token stays in this browser.</p>
      <div className="form-row">
        <label>GitHub username<input value={owner} onChange={event => setOwner(event.target.value)} placeholder="your-name" autoComplete="off"/></label>
        <label>Private repository<input value={repo} onChange={event => setRepo(event.target.value)} placeholder="habit-history" autoComplete="off"/></label>
      </div>
      <div className="form-row">
        <label>File path<input value={filePath} onChange={event => setFilePath(event.target.value)} placeholder="little-by-little.json" autoComplete="off"/></label>
        <label>Branch<input value={branch} onChange={event => setBranch(event.target.value)} placeholder="main" autoComplete="off"/></label>
      </div>
      <label>Fine-grained token<input type="password" value={token} onChange={event => setToken(event.target.value)} placeholder={tokenSaved ? 'Token saved in this browser' : 'github_pat_…'} autoComplete="off"/></label>
      <p className={`sync-status ${status.state === 'error' ? 'error' : status.state === 'idle' ? 'ok' : ''}`}>{status.message}</p>
      {tokenSaved && <p className="helper-text">Leave the token blank to keep the one already saved in this browser.</p>}
    </div>
    <div className="modal-foot">
      {tokenSaved && <button className="danger-button" onClick={disconnect} disabled={busy}>Disconnect</button>}
      <div className="spacer"/>
      {tokenSaved && <button className="secondary-button" onClick={() => { void syncNow() }} disabled={busy}>Sync now</button>}
      <button className="primary-button" onClick={() => { void connect() }} disabled={busy || !owner.trim() || !repo.trim()}>{busy ? 'Working…' : tokenSaved ? 'Save and sync' : 'Connect'}</button>
    </div>
  </div></div>
}
