// One fab-delivery-v1 invocation. fab-run owns scheduling, joins, retries and state.
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync, mkdirSync, lstatSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync, execFileSync } from 'node:child_process'

// The request and its history arrive as JSON from fab-run. These types describe only the fields read here.
interface Evidence {
  changed?: unknown
  statuses?: Record<string, string>
  suggestions?: unknown
  patch?: string
  truncated?: boolean
  // Check IDs on a plan, check results on a check or smoke stage.
  checks?: unknown
  assignments?: Record<string, unknown>
  baseline?: { id?: unknown }
  intermediatePatchOmitted?: boolean
}
interface WorkerResponse {
  outcome?: string
  text?: unknown
  findings?: unknown
  evidence?: Evidence
  branches?: HistoryRecord[]
}
interface HistoryRecord {
  stage?: string
  kind?: string
  answer?: unknown
  response?: WorkerResponse
}
interface DeliveryRequest {
  protocol: string
  kind: string
  stage: string
  model: string
  scope: string
  read_only: boolean
  instructions: string
  prompt: string
  task: string
  history?: HistoryRecord[]
}
interface WorkerVerdict {
  text?: string
  outcome?: string
  assignments?: Record<string, unknown>
  checks?: unknown
  findings?: unknown
  suggestions?: unknown
}
interface CheckEntry { stage: 'check' | 'smoke'; argv: string[]; description: string }
interface CheckRecord {
  id: string
  mandatory: boolean
  command: string
  argv: string[]
  exitCode: number | null
  ok: boolean
  detail?: string
  truncated?: boolean
}
interface DiffEntry { path: string; status: string; oldBuf: Buffer; newBuf: Buffer }
type FileMap = Map<string, Buffer>

const r: DeliveryRequest = JSON.parse(readFileSync(0,'utf8'))
const [binding, program] = process.argv.slice(2) as [string, string]
const model = r.model
const scopes = ['src/city','src/stage','src/mode2','src/render','apps','integrate']
const CHECK_CATALOG: Readonly<Record<string, CheckEntry>> = Object.freeze({
  'build': { stage: 'check', argv: ['build'], description: 'Typecheck and build the game' },
  'build:studio': { stage: 'check', argv: ['build:studio'], description: 'Typecheck and build Studio' },
  'test:geometry': { stage: 'check', argv: ['test:geometry'], description: 'Headless road and marker geometry matrix' },
  'gameplay-builder': { stage: 'smoke', argv: ['test:browser', '--tagsFilter=gameplay-builder'], description: 'Chromium: City Builder editing, navigation and saves' },
  'gameplay-circuit': { stage: 'smoke', argv: ['test:browser', '--tagsFilter=gameplay-circuit'], description: 'Chromium: Race entry, circuit progress and results' },
  'gameplay-driving': { stage: 'smoke', argv: ['test:browser', '--tagsFilter=gameplay-driving'], description: 'Chromium: Driving controls, vehicle contact and handling' },
  'design-camera': { stage: 'smoke', argv: ['test:browser', '--tagsFilter=design-camera'], description: 'Chromium: Chase camera visibility' },
  'design-chrome': { stage: 'smoke', argv: ['test:studio', '--tagsFilter=design-chrome'], description: 'Chromium: Interface specimens in Studio' },
  'design-colours': { stage: 'smoke', argv: ['test:browser', '--tagsFilter=design-colours'], description: 'Chromium: Interface colour references' },
  'design-industrial': { stage: 'smoke', argv: ['test:studio', '--tagsFilter=design-industrial'], description: 'Chromium: Industrial scenery study in Studio' },
  'design-lighting': { stage: 'smoke', argv: ['test:browser', '--tagsFilter=design-lighting'], description: 'Chromium: Lighting, graphic style and post-processing' },
  'design-lookdev': { stage: 'smoke', argv: ['test:studio', '--tagsFilter=design-lookdev'], description: 'Chromium: Live look development studies in Studio' },
  'design-menu': { stage: 'smoke', argv: ['test:studio', '--tagsFilter=design-menu'], description: 'Chromium: Application drawer examples in Studio' },
  'design-markers': { stage: 'smoke', argv: ['test:browser', '--tagsFilter=design-markers'], description: 'Chromium: Race marker presentation and checkpoint cues' },
  'design-scenery': { stage: 'smoke', argv: ['test:browser', '--tagsFilter=design-scenery'], description: 'Chromium: Painted scenery in game views' },
  'studio': { stage: 'smoke', argv: ['test:studio', '--tagsFilter=studio'], description: 'Chromium: Studio navigation and game isolation' },
})
const CHECK_IDS = Object.keys(CHECK_CATALOG)
const BASELINE_ROOT = join(tmpdir(), 'pc-assemble-baselines')
const MAX_PATCH_BYTES = 16000
const MAX_DIFF_BYTES = 24000
const MAX_FILE_DIFF_BYTES = 6000
const MAX_HISTORY_BYTES = 24000
const CHECK_DETAIL_LIMIT = 4000
const CHECK_TOTAL_DETAIL_LIMIT = 8000

const str = {type:'string'}
const object = (properties: Record<string, unknown>) => ({type:'object',properties,required:Object.keys(properties),additionalProperties:false})
const outcome = {type:'string',enum:['completed','decision_required','blocked']}
const schema = r.stage === 'plan'
  ? object({
      text: str,
      outcome,
      assignments: object(Object.fromEntries(scopes.map(k => [k, str]))),
      checks: { type: 'array', items: { type: 'string', enum: CHECK_IDS } },
    })
  : object({
      text: str,
      outcome,
      findings: { type: 'array', items: str },
      suggestions: { type: 'array', items: str },
    })
const done = (text: string, extra: Record<string, unknown> = {}) => ({text,model,findings:[],outcome:'completed',...extra})
const options = {encoding:'utf8',maxBuffer:16*1024*1024} as const
const sha256 = (buf: Buffer) => createHash('sha256').update(buf).digest('hex')
const byPath = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

function truncateUtf8(text: string | null | undefined, maxBytes: number, mode: 'head' | 'tail' = 'head') {
  const buf = Buffer.from(text ?? '', 'utf8')
  if (buf.length <= maxBytes) return { text: text ?? '', truncated: false }
  if (maxBytes <= 0) return { text: '', truncated: true }
  if (mode === 'tail') {
    let start = buf.length - maxBytes
    while (start < buf.length && (buf[start]! & 0xc0) === 0x80) start++
    return { text: buf.subarray(start).toString('utf8'), truncated: true }
  }
  let end = maxBytes
  while (end > 0 && (buf[end]! & 0xc0) === 0x80) end--
  return { text: buf.subarray(0, end).toString('utf8'), truncated: true }
}

function validateChecks(value: unknown): string[] {
  if (!Array.isArray(value)) throw Error('Invalid checks selection: expected array')
  const seen = new Set<string>()
  for (const id of value) {
    if (typeof id !== 'string' || !Object.hasOwn(CHECK_CATALOG, id)) {
      throw Error('Unknown check selection: ' + String(id).slice(0, 80))
    }
    seen.add(id)
  }
  return [...seen]
}

function latestPlanEvidence(history: HistoryRecord[] | undefined) {
  const event = [...(history ?? [])].reverse().find(
    h => h.stage === 'plan' && h.kind === 'work' && h.response?.outcome === 'completed' && h.response?.evidence
  )
  return event?.response?.evidence
}

function formatSuggestions(text: string, suggestions: string[]) {
  if (!suggestions.length) return text
  const block = '\nAdvisory suggestions (non-blocking):\n' + suggestions.map(s => '- ' + s).join('\n')
  return truncateUtf8(text.trim() + block, 6000, 'head').text
}

function files(): FileMap {
  const paths = execFileSync('git',['ls-files','-co','--exclude-standard','-z'],options).split('\0').filter(Boolean).sort(byPath)
  return new Map(paths.filter(p => existsSync(p) && lstatSync(p).isFile()).map(p => [p, readFileSync(p)] as const))
}

function createBaseline() {
  const id = randomBytes(16).toString('hex')
  const dir = join(BASELINE_ROOT, id)
  const blobsDir = join(dir, 'blobs')
  mkdirSync(blobsDir, { recursive: true, mode: 0o700 })
  const snapshot = files()
  const manifest: [string, string, number][] = []
  for (const [path, buf] of snapshot.entries()) {
    const hash = sha256(buf)
    const blobPath = join(blobsDir, hash)
    if (!existsSync(blobPath)) writeFileSync(blobPath, buf, { mode: 0o600 })
    manifest.push([path, hash, buf.length])
  }
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest), { mode: 0o600 })
  return { id }
}

function removeBaseline(id: unknown) {
  if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id)) return
  rmSync(join(BASELINE_ROOT, id), { recursive: true, force: true })
}

function buildDiff(entries: DiffEntry[], maxTotal: number, maxPerFile: number) {
  const dir = mkdtempSync(join(tmpdir(), 'pc-evidence-'))
  let patch = ''
  let bytesUsed = 0
  const truncatedFiles: string[] = []
  const omittedFiles: string[] = []
  let truncated = false
  try {
    for (const entry of entries) {
      const header = '\nFile ' + entry.path + ' [' + entry.status + ']\n'
      const headerBytes = Buffer.byteLength(header, 'utf8')
      const remaining = maxTotal - bytesUsed
      if (remaining <= headerBytes) {
        omittedFiles.push(entry.path)
        truncated = true
        continue
      }
      writeFileSync(join(dir, 'old'), entry.oldBuf ?? '')
      writeFileSync(join(dir, 'new'), entry.newBuf ?? '')
      const diff = spawnSync('git', ['diff', '--no-index', '--no-ext-diff', '--no-color', '-U6', 'old', 'new'], { ...options, cwd: dir })
      if (diff.status !== 0 && diff.status !== 1) throw Error('Could not capture change evidence')
      const fileLimit = Math.min(maxPerFile, remaining - headerBytes)
      const sliced = truncateUtf8(diff.stdout, fileLimit, 'head')
      let chunk = header + sliced.text
      if (sliced.truncated) {
        const note = '\n...[diff truncated; read ' + entry.path + ' directly]\n'
        const noteBytes = Buffer.byteLength(note, 'utf8')
        if (bytesUsed + Buffer.byteLength(chunk, 'utf8') + noteBytes <= maxTotal) {
          chunk += note
        } else {
          const tighter = truncateUtf8(diff.stdout, Math.max(0, fileLimit - noteBytes), 'head')
          chunk = header + tighter.text + (Buffer.byteLength(header + tighter.text + note, 'utf8') <= remaining ? note : '')
        }
        truncatedFiles.push(entry.path)
        truncated = true
      }
      patch += chunk
      bytesUsed += Buffer.byteLength(chunk, 'utf8')
    }
    return { patch, truncated, truncatedFiles, omittedFiles }
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

function diffEntries(beforeMap: FileMap, afterMap: FileMap) {
  const paths = [...new Set([...beforeMap.keys(), ...afterMap.keys()])].sort(byPath)
  const entries: DiffEntry[] = []
  for (const path of paths) {
    const oldBuf = beforeMap.get(path)
    const newBuf = afterMap.get(path)
    if (oldBuf && newBuf && oldBuf.equals(newBuf)) continue
    const status = !oldBuf ? 'added' : !newBuf ? 'deleted' : 'modified'
    entries.push({ path, status, oldBuf: oldBuf ?? Buffer.alloc(0), newBuf: newBuf ?? Buffer.alloc(0) })
  }
  return entries
}

function changes(before: FileMap) {
  const entries = diffEntries(before, files())
  const diffResult = buildDiff(entries, MAX_PATCH_BYTES, MAX_FILE_DIFF_BYTES)
  return {
    changed: entries.map(e => e.path),
    statuses: Object.fromEntries(entries.map(e => [e.path, e.status])),
    patch: diffResult.patch,
    truncated: diffResult.truncated,
    ...(diffResult.truncatedFiles.length ? { truncatedFiles: diffResult.truncatedFiles } : {}),
    ...(diffResult.omittedFiles.length ? { omittedFiles: diffResult.omittedFiles } : {}),
  }
}

function collectHistoryPaths(history: HistoryRecord[] | undefined) {
  const paths = new Set<string>()
  for (const event of history ?? []) {
    for (const record of event.response?.branches ?? [event]) {
      const changed = record.response?.evidence?.changed
      for (const path of Array.isArray(changed) ? changed : []) {
        if (typeof path === 'string' && path) paths.add(path)
      }
    }
  }
  return [...paths].sort(byPath)
}

function cumulativeCandidate(baselineId: unknown, history: HistoryRecord[] | undefined) {
  const validId = typeof baselineId === 'string' && /^[a-f0-9]{32}$/.test(baselineId)
  const dir = validId ? join(BASELINE_ROOT, baselineId) : ''
  const manifestPath = dir ? join(dir, 'manifest.json') : ''
  const blobsDir = dir ? join(dir, 'blobs') : ''
  if (!validId || !existsSync(manifestPath) || !existsSync(blobsDir)) {
    const fallback = collectHistoryPaths(history)
    return {
      baselineAvailable: false,
      changed: fallback,
      statuses: {},
      patch: '',
      truncated: true,
      truncatedFiles: [],
      omittedFiles: fallback,
      note: 'Pre-run baseline snapshot is unavailable; read all listed current files directly from the checkout.',
    }
  }
  const manifest: [string, string, number][] = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const baselineMap = new Map(manifest.map(([p, hash, size]) => [p, { hash, size }] as const))
  const currentMap = files()
  const paths = [...new Set([...baselineMap.keys(), ...currentMap.keys()])].sort(byPath)
  const entries: DiffEntry[] = []
  const missingBlobs: string[] = []
  for (const path of paths) {
    const base = baselineMap.get(path)
    const cur = currentMap.get(path)
    if (!base && cur) {
      entries.push({ path, status: 'added', oldBuf: Buffer.alloc(0), newBuf: cur })
      continue
    }
    if (base && !cur) {
      const blobPath = join(blobsDir, base.hash)
      if (!existsSync(blobPath)) {
        missingBlobs.push(path)
        continue
      }
      entries.push({ path, status: 'deleted', oldBuf: readFileSync(blobPath), newBuf: Buffer.alloc(0) })
      continue
    }
    if (base && cur) {
      if (cur.length === base.size && sha256(cur) === base.hash) continue
      const blobPath = join(blobsDir, base.hash)
      if (!existsSync(blobPath)) {
        missingBlobs.push(path)
        continue
      }
      entries.push({ path, status: 'modified', oldBuf: readFileSync(blobPath), newBuf: cur })
    }
  }
  const diffResult = buildDiff(entries, MAX_DIFF_BYTES, MAX_FILE_DIFF_BYTES)
  const allChanged = [...new Set([...entries.map(e => e.path), ...missingBlobs])].sort(byPath)
  const statuses: Record<string, string> = Object.fromEntries(entries.map(e => [e.path, e.status]))
  for (const p of missingBlobs) statuses[p] = 'unknown'
  return {
    baselineAvailable: missingBlobs.length === 0,
    changed: allChanged,
    statuses,
    patch: diffResult.patch,
    truncated: diffResult.truncated || missingBlobs.length > 0,
    truncatedFiles: diffResult.truncatedFiles,
    omittedFiles: [...diffResult.omittedFiles, ...missingBlobs],
  }
}

function check() {
  const stage: CheckEntry['stage'] = binding === 'pc-check' ? 'check' : 'smoke'
  const planEvidence = latestPlanEvidence(r.history)
  if (!planEvidence) throw Error('Missing foreman plan context for verification')
  const selectedIds = validateChecks(planEvidence.checks)
  const mandatoryArgv = stage === 'check' ? ['check'] : ['test:smoke']
  const planned = [
    { id: mandatoryArgv[0]!, mandatory: true, argv: mandatoryArgv },
    ...selectedIds
      .filter(id => CHECK_CATALOG[id]!.stage === stage)
      .map(id => ({ id, mandatory: false, argv: [...CHECK_CATALOG[id]!.argv] })),
  ]
  const raw = []
  for (const entry of planned) {
    const result = spawnSync(program, entry.argv, options)
    if (result.error || result.signal) throw Error('Cannot run pnpm ' + entry.argv.join(' '))
    raw.push({ entry, status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' })
  }
  const failedRaw = raw.filter(item => item.status !== 0)
  const perFailureCap = failedRaw.length
    ? Math.min(CHECK_DETAIL_LIMIT, Math.max(1000, Math.floor(CHECK_TOTAL_DETAIL_LIMIT / failedRaw.length)))
    : CHECK_DETAIL_LIMIT
  let remaining = CHECK_TOTAL_DETAIL_LIMIT
  let anyTruncated = false
  const results = raw.map(item => {
    const record: CheckRecord = {
      id: item.entry.id,
      mandatory: item.entry.mandatory,
      command: 'pnpm',
      argv: item.entry.argv,
      exitCode: item.status,
      ok: item.status === 0,
    }
    if (item.status !== 0) {
      const combined = [item.stdout, item.stderr].filter(s => s && s.trim()).join('\n')
      const limit = Math.min(perFailureCap, remaining)
      const sliced = truncateUtf8(combined, limit, 'tail')
      record.detail = sliced.text
      if (sliced.truncated) {
        record.truncated = true
        anyTruncated = true
      }
      remaining = Math.max(0, remaining - Buffer.byteLength(sliced.text, 'utf8'))
    }
    return record
  })
  const failed = results.filter(x => !x.ok)
  const text = results.map(x => 'pnpm ' + x.argv.join(' ') + ' exited ' + x.exitCode).join('; ')
  const evidence = {
    stage,
    selectedChecks: selectedIds,
    command: 'pnpm',
    exitCode: failed.length ? failed[0]!.exitCode : 0,
    checks: results,
    ...(anyTruncated ? { truncated: true } : {}),
  }
  if (!failed.length) return done(text, { evidence })
  const findings = failed.map(x => {
    const header = 'pnpm ' + x.argv.join(' ') + ' exited ' + x.exitCode
    if (!x.detail) return header
    return header + '\n' + (x.truncated ? '[truncated to tail]\n' : '') + x.detail
  })
  return done(text, { outcome: 'findings', findings, evidence })
}

function prepareHistory(stage: string, rawHistory: HistoryRecord[] | undefined) {
  const items = structuredClone(rawHistory ?? [])
  const stripIntermediate = ['review', 'critique', 'repair'].includes(stage)
  const lastIndex = (predicate: (event: HistoryRecord) => boolean) => {
    for (let i = items.length - 1; i >= 0; i--) {
      if (predicate(items[i]!)) return i
    }
    return -1
  }
  const latestPlan = lastIndex(h => h.stage === 'plan' && h.kind === 'work' && h.response?.outcome === 'completed')
  const latestCheck = lastIndex(h => h.stage === 'check' && h.kind === 'work')
  const latestSmoke = lastIndex(h => h.stage === 'smoke' && h.kind === 'work')
  const latestReview = lastIndex(h => h.stage === 'review' && h.kind === 'work')
  const latestCritique = lastIndex(h => h.stage === 'critique' && h.kind === 'work')
  const latestRepair = lastIndex(h => h.stage === 'repair' && h.kind === 'work')

  for (let i = 0; i < items.length; i++) {
    const event = items[i]!
    const records = event.response?.branches ?? [event]
    for (const record of records) {
      const response = record.response
      const ev = response?.evidence
      if (!response || !ev) continue
      if (event.stage === 'plan' && Object.hasOwn(ev, 'baseline')) {
        delete ev.baseline
      }
      if (stripIntermediate && ['develop', 'integrate', 'repair'].includes(event.stage ?? '') && (ev.patch !== undefined || ev.truncated)) {
        response.evidence = {
          ...(Array.isArray(ev.changed) ? { changed: ev.changed } : {}),
          ...(ev.statuses ? { statuses: ev.statuses } : {}),
          ...(Array.isArray(ev.suggestions) && ev.suggestions.length ? { suggestions: ev.suggestions } : {}),
          intermediatePatchOmitted: true,
        }
      }
      if (stripIntermediate && event.stage === 'check' && i !== latestCheck) {
        if (Array.isArray(ev.checks)) {
          response.evidence = {
            ...ev,
            checks: ev.checks.map(({ detail, ...rest }: CheckRecord) => (detail !== undefined ? { ...rest, supersededDetailOmitted: true } : rest)),
          }
        }
        if (Array.isArray(response.findings) && response.findings.length) {
          response.findings = response.findings.map((f: unknown) => typeof f === 'string' ? f.split('\n')[0] : f)
        }
      }
      if (stripIntermediate && event.stage === 'smoke' && i !== latestSmoke) {
        if (Array.isArray(ev.checks)) {
          response.evidence = {
            ...ev,
            checks: ev.checks.map(({ detail, ...rest }: CheckRecord) => (detail !== undefined ? { ...rest, supersededDetailOmitted: true } : rest)),
          }
        }
        if (Array.isArray(response.findings) && response.findings.length) {
          response.findings = response.findings.map((f: unknown) => typeof f === 'string' ? f.split('\n')[0] : f)
        }
      }
    }
  }

  if (!stripIntermediate) {
    let budget = MAX_HISTORY_BYTES
    let truncated = false
    for (const event of [...items].reverse()) {
      for (const record of event.response?.branches ?? [event]) {
        const evidence = record.response?.evidence
        if (!evidence?.patch) continue
        const bytes = Buffer.byteLength(evidence.patch, 'utf8')
        if (bytes > budget) {
          delete evidence.patch
          evidence.truncated = true
          truncated = true
        } else {
          budget -= bytes
        }
      }
    }
    return { history: items, truncated, omittedEvents: 0 }
  }

  const protectedIndices = new Set<number>()
  for (const idx of [latestPlan, latestCheck, latestSmoke, latestReview, latestCritique, latestRepair]) {
    if (idx >= 0) protectedIndices.add(idx)
  }
  for (let i = 0; i < items.length; i++) {
    const h = items[i]!
    if (h.kind !== 'work' || h.response?.outcome === 'decision_required' || h.answer !== undefined) {
      protectedIndices.add(i)
    }
  }

  const size = () => Buffer.byteLength(JSON.stringify(items), 'utf8')
  let omittedEvents = 0
  if (size() > MAX_HISTORY_BYTES) {
    const droppable = items.map((_, i) => i).filter(i => !protectedIndices.has(i))
    const dropped = new Set<number>()
    for (const idx of droppable) {
      dropped.add(idx)
      omittedEvents++
      const candidate = items.filter((_, i) => !dropped.has(i))
      if (Buffer.byteLength(JSON.stringify(candidate), 'utf8') <= MAX_HISTORY_BYTES) break
    }
    const kept = items.filter((_, i) => !dropped.has(i))
    items.length = 0
    items.push(...kept)
  }

  let trimmed = false
  if (size() > MAX_HISTORY_BYTES) {
    for (const event of items) {
      for (const record of event.response?.branches ?? [event]) {
        const response = record.response
        const checks = response?.evidence?.checks
        if (Array.isArray(checks)) {
          for (const c of checks as CheckRecord[]) {
            if (typeof c.detail === 'string' && c.detail.length > 600) {
              c.detail = truncateUtf8(c.detail, 600, 'tail').text + '\n[truncated]'
              c.truncated = true
              trimmed = true
            }
          }
        }
        if (response && Array.isArray(response.findings)) {
          response.findings = response.findings.map((f: unknown) => {
            if (typeof f === 'string' && Buffer.byteLength(f, 'utf8') > 1000) {
              trimmed = true
              return truncateUtf8(f, 1000, 'tail').text + '\n[truncated]'
            }
            return f
          })
        }
        if (response && typeof response.text === 'string' && Buffer.byteLength(response.text, 'utf8') > 800) {
          response.text = truncateUtf8(response.text, 800, 'head').text + '\n[truncated]'
          trimmed = true
        }
      }
      if (size() <= MAX_HISTORY_BYTES) break
    }
  }
  return { history: items, truncated: omittedEvents > 0 || trimmed, omittedEvents }
}

function codex(prompt: string): WorkerVerdict {
  const dir = mkdtempSync(join(tmpdir(),'pc-astra-'))
  try {
    const path = join(dir,'schema.json'), out = join(dir,'result.json')
    writeFileSync(path,JSON.stringify(schema))
    execFileSync(program,['exec','--ephemeral','--sandbox','read-only','--model',model,
      '-c','model_reasoning_effort="high"','--output-schema',path,'--output-last-message',out,'-'],
      {...options,input:prompt,stdio:['pipe','ignore','pipe']})
    return JSON.parse(readFileSync(out,'utf8'))
  } finally { rmSync(dir,{recursive:true,force:true}) }
}

function agy(prompt: string): WorkerVerdict {
  const args = ['--no-server','--model',model,'--mode',r.read_only?'plan':'accept-edits',
    '--sandbox','--output-format','json','--json-schema',JSON.stringify(schema),'-p',prompt]
  const reply = JSON.parse(execFileSync(program,args,options))
  if (reply.status !== 'SUCCESS' || (reply.model && reply.model !== model)) throw Error('AGY failed or model mismatch')
  const data = reply.structured_output ?? reply.response
  if (!data && !r.read_only) return {outcome:'completed',text:'Inspect file changes',findings:[],suggestions:[]}
  if (!data) throw Error('No review verdict. Denied actions: '+JSON.stringify(reply.denied_actions??[]).slice(0,200))
  return typeof data === 'string' ? JSON.parse(data.trim().replace(/^```(?:json)?\s*|\s*```$/g,'')) : data
}

function work() {
  if (r.protocol !== 'fab-delivery-v1' || r.kind !== 'work' || r.read_only !== (binding !== 'pc-helium')) throw Error('Invalid delivery binding')
  if (['pc-check','pc-smoke'].includes(binding)) return check()
  const planEvidence = latestPlanEvidence(r.history)
  const plan = planEvidence?.assignments
  let assignment = r.prompt
  if (['develop','integrate'].includes(r.stage)) {
    const key = r.stage==='develop'?r.scope:'integrate'
    const assigned = plan?.[key]
    if (typeof assigned !== 'string') throw Error('Missing foreman assignment for '+key)
    assignment = assigned.trim()
    if (!assignment) return done('No work assigned to '+key)
  }
  const prepared = prepareHistory(r.stage, r.history)
  const parts = [
    'You are a factory worker, never the operator. Do not delegate, stage, commit, push or launch another factory.',
    r.instructions,
    r.prompt,
    'Authorized scope: ' + r.scope,
    'Assignment: ' + assignment,
  ]
  if (r.stage === 'plan') {
    const catalogLines = CHECK_IDS.map(id => {
      const entry = CHECK_CATALOG[id]!
      return '- ' + id + ' (' + entry.stage + ': pnpm ' + entry.argv.join(' ') + ') — ' + entry.description
    }).join('\n')
    parts.push(
      'Use an empty string for every unused slot. Assign at least one slot for completed work.',
      'Select as few additional task-specific check IDs from the allowlist below as the task needs in "checks" (empty array [] if mandatory check and test:smoke suffice). Each check or smoke stage runs its mandatory check and selected extras sequentially inside a single 1200-second timeout, so avoid unnecessary tags. Never emit commands or shell text:\n' + catalogLines
    )
  } else {
    parts.push(
      'Put only demonstrated, actionable defects within scope in "findings" (empty array means clean). Put non-blocking advisory ideas in "suggestions" (suggestions stay visible without triggering repairs). Require proportional tests. Route genuinely missing verification through available verification or decision_required for the operator. Never send developers on shell or evidence-gathering errands. If unable to finish, return blocked or decision_required.'
    )
  }
  if (['review', 'critique'].includes(r.stage)) {
    const candidate = cumulativeCandidate(planEvidence?.baseline?.id, r.history)
    parts.push(
      'Current cumulative candidate vs pre-run checkout (authoritative):\n' + JSON.stringify(candidate)
    )
    if (candidate.truncated || !candidate.baselineAvailable) {
      parts.push('NOTICE: Cumulative candidate evidence is truncated or incomplete. Read the listed current files directly from the checkout before reporting findings.')
    }
  }
  if (prepared.truncated) {
    parts.push('NOTICE: Prior evidence was truncated (' + prepared.omittedEvents + ' older events omitted). Read current files directly from the checkout when needed.')
  }
  parts.push(
    'Original request: ' + r.task,
    'Prior evidence, oldest first: ' + JSON.stringify(prepared.history),
    'Return only JSON matching ' + JSON.stringify(schema)
  )
  const prompt = parts.join('\n')
  const before = !r.read_only ? files() : null
  let pendingBaseline = r.stage === 'plan' ? createBaseline() : null
  try {
    const v = binding === 'pc-astra' ? codex(prompt) : agy(prompt)
    if (!v?.text?.trim() || !outcome.enum.includes(v.outcome ?? '')) throw Error('Malformed worker result')
    if (r.stage === 'plan') {
      if (v.outcome !== 'completed') {
        if (pendingBaseline) removeBaseline(pendingBaseline.id)
        pendingBaseline = null
        return done(v.text, { outcome: v.outcome })
      }
      if (!scopes.every(k => typeof v.assignments?.[k] === 'string') || !(Object.values(v.assignments ?? {}) as string[]).some(x => x.trim())) {
        throw Error('Empty plan')
      }
      const checks = validateChecks(v.checks)
      const baseline = pendingBaseline
      pendingBaseline = null
      return done(v.text, { evidence: { assignments: v.assignments, checks, baseline } })
    }
    const rawSuggestions = v.suggestions ?? []
    if (!Array.isArray(rawSuggestions) || !rawSuggestions.every((x): x is string => typeof x === 'string')) {
      throw Error('Invalid suggestions')
    }
    const suggestions = rawSuggestions.map(x => x.trim()).filter(Boolean)
    const suggestionEvidence = suggestions.length ? { suggestions } : {}
    if (v.outcome !== 'completed') {
      return done(formatSuggestions(v.text, suggestions), {
        outcome: v.outcome,
        ...(suggestions.length ? { evidence: suggestionEvidence } : {}),
      })
    }
    if (!Array.isArray(v.findings) || !v.findings.every((x): x is string => typeof x === 'string' && Boolean(x.trim()))) {
      throw Error('Invalid findings')
    }
    const findings: string[] = v.findings
    if (before) {
      const evidence = changes(before)
      if (!evidence.changed.length || findings.length) {
        return done('Developer blocked: ' + v.text + ' ' + findings.join(' '), {
          outcome: 'blocked',
          ...(suggestions.length ? { evidence: suggestionEvidence } : {}),
        })
      }
      return done(formatSuggestions(v.text, suggestions), {
        evidence: { ...evidence, ...suggestionEvidence },
      })
    }
    return done(formatSuggestions(v.text, suggestions), {
      findings,
      outcome: findings.length ? 'findings' : 'completed',
      ...(suggestions.length ? { evidence: suggestionEvidence } : {}),
    })
  } catch (error) {
    if (pendingBaseline) removeBaseline(pendingBaseline.id)
    throw error
  }
}

try { console.log(JSON.stringify(work())) }
catch (error) {
  const failure = error as { stderr?: Buffer; message: string }
  const detail = failure.stderr?.toString().slice(-600) || failure.message.slice(0,240)
  console.log(JSON.stringify(done(binding+' '+detail,{outcome:'execution_failed',failure:r.read_only?'transient':'runner'})))
}
