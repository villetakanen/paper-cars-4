import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const adapterPath = fileURLToPath(new URL('./adapter.ts', import.meta.url))

function invokeAdapter(cwd: string, binding: string, program: string, payload: unknown) {
  const out = execFileSync(process.execPath, [adapterPath, binding, program], {
    cwd,
    input: JSON.stringify(payload),
    encoding: 'utf8',
  })
  return JSON.parse(out.trim())
}

function makePlanEvent(assignments: Record<string, string>, checks: string[], baseline?: { id: string }) {
  return {
    kind: 'work',
    stage: 'plan',
    read_only: true,
    response: {
      outcome: 'completed',
      text: 'planned',
      findings: [],
      evidence: { assignments, checks, ...(baseline ? { baseline } : {}) },
    },
  }
}

const emptyAssignments = {
  'src/city': '', 'src/stage': '', 'src/mode2': '', 'src/render': '',
  'apps': '', 'integrate': 'work',
}

const worker = `#!/usr/bin/env node
const fs = require('node:fs')
const path = require('node:path')
const args = process.argv
const testDir = path.dirname(args[1])
const flag = key => args[args.indexOf(key)+1]
const model = flag('--model')
const append = (name, value) => fs.appendFileSync(path.join(testDir, name), JSON.stringify(value) + '\\n')
const extractCandidate = p => {
  const marker = 'Current cumulative candidate vs pre-run checkout (authoritative):\\n'
  const idx = p.indexOf(marker)
  if (idx === -1) return null
  const rest = p.slice(idx + marker.length)
  return JSON.parse(rest.split('\\n')[0])
}
const response = {text:'ok',findings:[],suggestions:[],outcome:'completed'}
if (model === 'gpt-6.3-astra') {
  const shape = JSON.parse(fs.readFileSync(flag('--output-schema')))
  const prompt = fs.readFileSync(0,'utf8')
  if (shape.properties.assignments) {
    if (!prompt.includes('approved-test-answer')) response.outcome='decision_required'
    response.assignments = Object.fromEntries(shape.properties.assignments.required.map(k=>[k,['src/city','src/mode2'].includes(k)?'assign-'+k:k==='integrate'?'assign-integrate':'']))
    response.checks = ['build:studio','design-colours','gameplay-circuit','build:studio']
  } else {
    const candidate = extractCandidate(prompt)
    const round = fs.existsSync(path.join(testDir,'critique-round-1')) ? 2 : 1
    append('critique-seen.jsonl', {
      round,
      candidate,
      hasObsoleteMarker: prompt.includes('OBSOLETE_STALE_DELTA_MARKER'),
      hasCityV1: prompt.includes('city-v1'),
      hasCommittedLine: prompt.includes('-committed'),
      hasAddedPreRunUntracked: prompt.includes('+pre-run-untracked'),
      hasAdvisoryNote: prompt.includes('Advisory review note'),
      hasDesignFailEvidence: prompt.includes('DESIGN_COLOURS_FAIL_TAIL'),
    })
    if (round === 1) {
      fs.writeFileSync(path.join(testDir,'critique-round-1'),'1')
      response.findings.push('remove stale and add fixed')
    } else {
      response.suggestions.push('Advisory critic note')
    }
  }
  fs.writeFileSync(flag('--output-last-message'),JSON.stringify(response))
} else if (model === 'gemini-helium-high') {
  const p = flag('-p')
  if (p.includes('Correct the latest failing stage')) {
    if (p.includes('DESIGN_COLOURS_FAIL_TAIL') && !fs.existsSync('design-fixed')) {
      fs.writeFileSync('design-fixed','fixed-design\\n')
    } else if (p.includes('remove stale and add fixed')) {
      if (fs.existsSync('stale.txt')) fs.rmSync('stale.txt')
      fs.writeFileSync('src/city/work','city-v2\\n')
      fs.writeFileSync('fixed','ok')
    }
  } else if (p.includes('Assignment: assign-integrate')) {
    fs.appendFileSync('dirty.txt','integrated\\n')
    fs.appendFileSync('untracked.txt','integrated\\n')
    fs.writeFileSync('stale.txt','OBSOLETE_STALE_DELTA_MARKER\\n')
  } else {
    const dir = p.match(/Authorized scope: (src\\/\\w+)/)[1]
    fs.mkdirSync(dir,{recursive:true})
    fs.writeFileSync(dir+'/work',dir==='src/city'?'city-v1\\n':'mode2-v1\\n')
  }
  console.log(JSON.stringify({status:'SUCCESS',structured_output:response}))
} else if (model === 'gemini-4-neon-high') {
  const p = flag('-p')
  const candidate = extractCandidate(p)
  const round = fs.existsSync('fixed') ? 2 : 1
  append('review-seen.jsonl', {
    round,
    candidate,
    hasFileCity: p.includes('File src/city/work'),
    hasFileMode2: p.includes('File src/mode2/work'),
    hasFileDirty: p.includes('File dirty.txt'),
    hasFileUntracked: p.includes('File untracked.txt'),
    hasFileStale: p.includes('File stale.txt'),
    hasFileFixed: p.includes('File fixed'),
    hasObsoleteMarker: p.includes('OBSOLETE_STALE_DELTA_MARKER'),
    hasCityV1: p.includes('city-v1'),
    hasCityV2: p.includes('city-v2'),
    hasCommittedLine: p.includes('-committed'),
    hasAddedPreRunUntracked: p.includes('+pre-run-untracked'),
    hasCritiqueFinding: p.includes('remove stale and add fixed'),
    hasDesignFailEvidence: p.includes('DESIGN_COLOURS_FAIL_TAIL'),
  })
  const valid = candidate && p.includes('File src/city/work') && p.includes('File src/mode2/work') && fs.existsSync('src/city/work') && fs.existsSync('src/mode2/work')
  const out = {...response, suggestions: round === 2 ? ['Advisory review note'] : []}
  console.log(JSON.stringify({status:'SUCCESS',structured_output:valid?out:null}))
} else {
  const argv = args.slice(2)
  append('pnpm-calls.jsonl', argv)
  const allowed = [
    JSON.stringify(['check']),
    JSON.stringify(['test:smoke']),
    JSON.stringify(['build:studio']),
    JSON.stringify(['test:browser','--tagsFilter=design-colours']),
    JSON.stringify(['test:browser','--tagsFilter=gameplay-circuit']),
  ]
  if (!allowed.includes(JSON.stringify(argv))) process.exit(2)
  if (JSON.stringify(argv) === JSON.stringify(['test:browser','--tagsFilter=design-colours']) && !fs.existsSync('design-fixed')) {
    process.stdout.write('x'.repeat(5000) + '\\nDESIGN_COLOURS_FAIL_TAIL\\n')
    process.exit(1)
  }
  process.exit(0)
}
`

test('native FAB pauses, joins scopes, reruns selected checks, avoids stale deltas and completes with advisory suggestions', t => {
  const dir = mkdtempSync(join(tmpdir(),'pc-fab-test-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const cwd = join(dir,'checkout'), home = join(dir,'home'), tmp = join(dir,'tmp')
  mkdirSync(cwd)
  mkdirSync(tmp)
  cpSync(fileURLToPath(new URL('.',import.meta.url)),join(cwd,'workflows/assemble'),{recursive:true})
  for (const name of ['agy','codex','pnpm']) writeFileSync(join(dir,name),worker,{mode:0o755})
  const env = {...process.env,FAB_HOME:home,TMPDIR:tmp,PATH:dir+':'+process.env.PATH,PAPER_CARS_CODEX:join(dir,'codex')}
  const run = (bin: string,...args: string[])=>execFileSync(bin,args,{cwd,env,encoding:'utf8'})
  run('git','init','-q')
  run('git','config','user.email','test@example.com')
  run('git','config','user.name','Test')
  writeFileSync(join(cwd,'clean.txt'),'clean\n')
  writeFileSync(join(cwd,'dirty.txt'),'committed\n')
  run('git','add','clean.txt','dirty.txt')
  run('git','commit','-q','-m','baseline')
  writeFileSync(join(cwd,'dirty.txt'),'pre-run-dirty\n')
  writeFileSync(join(cwd,'untracked.txt'),'pre-run-untracked\n')
  run(process.execPath,'workflows/assemble/install.ts')
  const fab = (...args: string[])=>JSON.parse(run('fab-run',...args).trim().split('\n').at(-1)!)
  const pause = fab('run','--factory','workflows/assemble/factory.yaml','--scope','.','--task','fixture')
  assert.equal(pause.pending?.kind,'decision_required')
  assert.equal(pause.workspace,'managed')
  assert.equal(existsSync(join(tmp,'pc-assemble-baselines')),false)
  const end = fab('resume','--run',pause.run_id,'--candidate',pause.pending.candidate,'--answer','approved-test-answer')
  assert.equal(end.status,'completed',JSON.stringify(end.pending??end.error))
  assert.equal(end.attempts.check,3)
  assert.equal(end.attempts.smoke,3)
  assert.equal(end.attempts.review,2)
  assert.equal(end.attempts.critique,2)
  assert.equal(end.attempts.repair,2)
  assert.equal(end.path,pause.path)
  assert.equal(end.integration,'pending')
  const baseline = end.history.find(h => h.stage === 'plan' && h.kind === 'work').response.evidence.baseline
  const admin = execFileSync('git',['rev-parse','--absolute-git-dir'],{cwd:end.path,encoding:'utf8'}).trim()
  assert.equal(baseline.gitDir,admin)
  const manifest = join(admin,'pc-assemble-baselines',baseline.id,'manifest.json')
  assert.ok(existsSync(manifest))
  assert.equal(existsSync(join(tmp,'pc-assemble-baselines')),false)
  assert.equal(existsSync(join(cwd,'fixed')),false)
  assert.equal(readFileSync(join(cwd,'dirty.txt'),'utf8'),'pre-run-dirty\n')
  assert.match(run('fab-run','diff','--run',end.run_id),/diff --git a\/fixed b\/fixed/)
  assert.equal(fab('apply','--run',end.run_id).integration,'applied')
  assert.equal(readFileSync(join(cwd,'dirty.txt'),'utf8'),'pre-run-dirty\nintegrated\n')
  assert.equal(readFileSync(join(cwd,'fixed'),'utf8'),'ok')
  assert.equal(fab('discard','--run',end.run_id).removed,true)
  assert.equal(existsSync(manifest),false)
  assert.equal(fab('inspect',end.run_id).status,'completed')
  assert.equal(existsSync(join(cwd,'stale.txt')),false)

  const readJsonl = (name: string) => readFileSync(join(dir,name),'utf8').trim().split('\n').map(line => JSON.parse(line))
  const pnpmCalls = readJsonl('pnpm-calls.jsonl')
  assert.deepEqual(pnpmCalls, [
    ['check'], ['build:studio'],
    ['test:smoke'], ['test:browser','--tagsFilter=design-colours'], ['test:browser','--tagsFilter=gameplay-circuit'],
    ['check'], ['build:studio'],
    ['test:smoke'], ['test:browser','--tagsFilter=design-colours'], ['test:browser','--tagsFilter=gameplay-circuit'],
    ['check'], ['build:studio'],
    ['test:smoke'], ['test:browser','--tagsFilter=design-colours'], ['test:browser','--tagsFilter=gameplay-circuit'],
  ])

  const reviews = readJsonl('review-seen.jsonl')
  const r1 = reviews.filter(x => x.round === 1)
  const r2 = reviews.filter(x => x.round === 2)
  assert.equal(r1.length, 2)
  assert.equal(r2.length, 2)
  for (const r of r1) {
    assert.equal(r.candidate.baselineAvailable, true)
    assert.equal(r.candidate.changed.includes('clean.txt'), false)
    assert.equal(r.candidate.changed.includes('dirty.txt'), true)
    assert.equal(r.candidate.changed.includes('untracked.txt'), true)
    assert.equal(r.candidate.changed.includes('stale.txt'), true)
    assert.equal(r.candidate.statuses['dirty.txt'], 'modified')
    assert.equal(r.candidate.statuses['untracked.txt'], 'modified')
    assert.equal(r.hasCommittedLine, false)
    assert.equal(r.hasAddedPreRunUntracked, false)
    assert.equal(r.hasFileDirty, true)
    assert.equal(r.hasFileUntracked, true)
    assert.equal(r.hasFileStale, true)
  }
  for (const r of r2) {
    assert.equal(r.candidate.baselineAvailable, true)
    assert.equal(r.candidate.changed.includes('clean.txt'), false)
    assert.equal(r.candidate.changed.includes('dirty.txt'), true)
    assert.equal(r.candidate.changed.includes('untracked.txt'), true)
    assert.equal(r.candidate.changed.includes('stale.txt'), false)
    assert.equal(r.candidate.changed.includes('fixed'), true)
    assert.equal(r.candidate.statuses['dirty.txt'], 'modified')
    assert.equal(r.candidate.statuses['untracked.txt'], 'modified')
    assert.equal(r.hasFileStale, false)
    assert.equal(r.hasObsoleteMarker, false)
    assert.equal(r.hasCityV1, false)
    assert.equal(r.hasCityV2, true)
    assert.equal(r.hasCommittedLine, false)
    assert.equal(r.hasAddedPreRunUntracked, false)
    assert.equal(r.hasCritiqueFinding, true)
    assert.equal(r.hasDesignFailEvidence, false)
  }

  const critiques = readJsonl('critique-seen.jsonl')
  assert.equal(critiques.length, 2)
  assert.equal(critiques[0].candidate.statuses['dirty.txt'], 'modified')
  assert.equal(critiques[0].candidate.statuses['untracked.txt'], 'modified')
  assert.equal(critiques[0].hasCommittedLine, false)
  assert.equal(critiques[0].hasAddedPreRunUntracked, false)
  assert.equal(critiques[0].candidate.changed.includes('stale.txt'), true)
  assert.equal(critiques[1].candidate.statuses['dirty.txt'], 'modified')
  assert.equal(critiques[1].candidate.statuses['untracked.txt'], 'modified')
  assert.equal(critiques[1].candidate.changed.includes('stale.txt'), false)
  assert.equal(critiques[1].candidate.changed.includes('fixed'), true)
  assert.equal(critiques[1].hasObsoleteMarker, false)
  assert.equal(critiques[1].hasCityV1, false)
  assert.equal(critiques[1].hasCommittedLine, false)
  assert.equal(critiques[1].hasAddedPreRunUntracked, false)
  assert.equal(critiques[1].hasAdvisoryNote, true)
  assert.equal(critiques[1].hasDesignFailEvidence, false)
})

test('adapter rejects unknown checks, deduplicates valid checks and returns structured check evidence', t => {
  const dir = mkdtempSync(join(tmpdir(),'pc-adapter-checks-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const cwd = join(dir,'checkout')
  mkdirSync(cwd)
  execFileSync('git',['init','-q'],{cwd})

  const codexBad = join(dir,'codex-bad')
  writeFileSync(codexBad,`#!/usr/bin/env node
const fs = require('node:fs')
const args = process.argv
fs.writeFileSync(args[args.indexOf('--output-last-message')+1], JSON.stringify({
  text:'bad', outcome:'completed',
  assignments:${JSON.stringify(emptyAssignments)},
  checks:['build; echo hacked']
}))
`,{mode:0o755})
  const badPlan = invokeAdapter(cwd,'pc-astra',codexBad,{
    protocol:'fab-delivery-v1', kind:'work', stage:'plan', scope:'.', model:'gpt-6.3-astra',
    read_only:true, instructions:'', prompt:'plan', task:'t', history:[],
  })
  assert.equal(badPlan.outcome,'execution_failed')
  assert.match(badPlan.text,/Unknown check selection/)

  const pnpmLog = join(dir,'pnpm.log')
  const pnpmStub = join(dir,'pnpm-stub')
  writeFileSync(pnpmStub,`#!/usr/bin/env node
const fs = require('node:fs')
const argv = process.argv.slice(2)
fs.appendFileSync(${JSON.stringify(pnpmLog)}, JSON.stringify(argv)+'\\n')
if (argv.includes('--tagsFilter=design-colours')) {
  process.stderr.write('err-'.repeat(1500)+'TAIL_MARKER')
  process.exit(1)
}
process.exit(0)
`,{mode:0o755})

  const badCheck = invokeAdapter(cwd,'pc-check',pnpmStub,{
    protocol:'fab-delivery-v1', kind:'work', stage:'check', scope:'.', model:'pnpm',
    read_only:true, instructions:'', prompt:'', task:'t',
    history:[makePlanEvent(emptyAssignments,['toString'])],
  })
  assert.equal(badCheck.outcome,'execution_failed')
  assert.equal(existsSync(pnpmLog),false)

  const checkOk = invokeAdapter(cwd,'pc-check',pnpmStub,{
    protocol:'fab-delivery-v1', kind:'work', stage:'check', scope:'.', model:'pnpm',
    read_only:true, instructions:'', prompt:'', task:'t',
    history:[makePlanEvent(emptyAssignments,['build','test:geometry','build','design-colours'])],
  })
  assert.equal(checkOk.outcome,'completed')
  assert.deepEqual(checkOk.evidence.checks.map((c: Record<string, unknown>) => ({id:c.id, mandatory:c.mandatory, command:c.command, argv:c.argv, exitCode:c.exitCode, ok:c.ok})), [
    {id:'check', mandatory:true, command:'pnpm', argv:['check'], exitCode:0, ok:true},
    {id:'build', mandatory:false, command:'pnpm', argv:['build'], exitCode:0, ok:true},
    {id:'test:geometry', mandatory:false, command:'pnpm', argv:['test:geometry'], exitCode:0, ok:true},
  ])

  const smokeFail = invokeAdapter(cwd,'pc-smoke',pnpmStub,{
    protocol:'fab-delivery-v1', kind:'work', stage:'smoke', scope:'.', model:'pnpm',
    read_only:true, instructions:'', prompt:'', task:'t',
    history:[makePlanEvent(emptyAssignments,['build','design-colours'])],
  })
  assert.equal(smokeFail.outcome,'findings')
  assert.equal(smokeFail.evidence.checks[0].argv[0],'test:smoke')
  assert.equal(smokeFail.evidence.checks[0].ok,true)
  assert.equal(smokeFail.evidence.checks[1].id,'design-colours')
  assert.deepEqual(smokeFail.evidence.checks[1].argv,['test:browser','--tagsFilter=design-colours'])
  assert.equal(smokeFail.evidence.checks[1].exitCode,1)
  assert.equal(smokeFail.evidence.checks[1].truncated,true)
  assert.match(smokeFail.evidence.checks[1].detail,/TAIL_MARKER$/)
  assert.ok(Buffer.byteLength(smokeFail.evidence.checks[1].detail,'utf8') <= 4000)
})

test('adapter signals truncation, falls back without baseline and preserves advisory suggestions', t => {
  const dir = mkdtempSync(join(tmpdir(),'pc-adapter-bound-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const cwd = join(dir,'checkout')
  mkdirSync(cwd)
  execFileSync('git',['init','-q'],{cwd})

  const codexPlan = join(dir,'codex-plan')
  writeFileSync(codexPlan,`#!/usr/bin/env node
const fs = require('node:fs')
const args = process.argv
fs.writeFileSync(args[args.indexOf('--output-last-message')+1], JSON.stringify({
  text:'planned', outcome:'completed',
  assignments:${JSON.stringify(emptyAssignments)},
  checks:[]
}))
`,{mode:0o755})
  const planRes = invokeAdapter(cwd,'pc-astra',codexPlan,{
    protocol:'fab-delivery-v1', kind:'work', stage:'plan', scope:'.', model:'gpt-6.3-astra',
    read_only:true, instructions:'', prompt:'plan', task:'t', history:[],
  })
  assert.equal(planRes.outcome,'completed')
  assert.deepEqual(planRes.evidence.checks,[])
  const baseline = planRes.evidence.baseline

  for (let i = 0; i < 6; i++) {
    writeFileSync(join(cwd,'big-'+i+'.txt'), Array.from({length:250}, (_, n) => 'line-'+i+'-'+n+'-'+ 'x'.repeat(20)).join('\n'))
  }

  const promptLog = join(dir,'prompt.txt')
  const neonStub = join(dir,'neon-stub')
  writeFileSync(neonStub,`#!/usr/bin/env node
const fs = require('node:fs')
const args = process.argv
fs.writeFileSync(${JSON.stringify(promptLog)}, args[args.indexOf('-p')+1])
console.log(JSON.stringify({status:'SUCCESS', structured_output:{
  text:'looks good', outcome:'completed', findings:[], suggestions:['Consider splitting helper']
}}))
`,{mode:0o755})

  const staleHistory = [
    makePlanEvent(emptyAssignments,[],baseline),
    {kind:'decision',stage:'plan',answer:'keep-decision',response:{outcome:'completed',text:'approved'}},
    {kind:'work',stage:'repair',read_only:false,response:{outcome:'completed',text:'r1',findings:[],evidence:{changed:['stale-only.txt'],patch:'STALE_INTERMEDIATE_PATCH'}}},
    ...Array.from({length:12}, (_, i) => ({
      kind:'work',stage:'repair',read_only:false,
      response:{outcome:'completed',text:'repeat-'+i+'-'+'z'.repeat(2500),findings:[],evidence:{changed:['big-0.txt'],patch:'OBSOLETE_'+i}},
    })),
  ]

  const reviewRes = invokeAdapter(cwd,'pc-neon',neonStub,{
    protocol:'fab-delivery-v1', kind:'work', stage:'review', scope:'.', model:'gemini-4-neon-high',
    read_only:true, instructions:'', prompt:'audit', task:'t', history:staleHistory,
  })
  assert.equal(reviewRes.outcome,'completed')
  assert.deepEqual(reviewRes.findings,[])
  assert.deepEqual(reviewRes.evidence.suggestions,['Consider splitting helper'])
  assert.match(reviewRes.text,/Advisory suggestions/)

  const prompt = readFileSync(promptLog,'utf8')
  assert.equal(prompt.includes('STALE_INTERMEDIATE_PATCH'),false)
  assert.equal(prompt.includes('OBSOLETE_0'),false)
  assert.match(prompt,/keep-decision/)
  assert.match(prompt,/Read the listed current files directly/)
  assert.match(prompt,/Prior evidence was truncated/)
  const marker = 'Current cumulative candidate vs pre-run checkout (authoritative):\n'
  const cand = JSON.parse(prompt.slice(prompt.indexOf(marker) + marker.length).split('\n')[0]!)
  assert.equal(cand.baselineAvailable,true)
  assert.equal(cand.truncated,true)
  assert.equal(cand.changed.length,6)
  assert.ok(cand.truncatedFiles.length > 0)
  assert.ok(cand.omittedFiles.length > 0)

  assert.equal(prompt.includes(baseline.gitDir),false)
  assert.equal(prompt.includes(baseline.id),false)
  const store = join(cwd,'.git','pc-assemble-baselines',baseline.id)
  assert.ok(existsSync(join(store,'manifest.json')))
  rmSync(store,{recursive:true,force:true})
  const fallbackRes = invokeAdapter(cwd,'pc-neon',neonStub,{
    protocol:'fab-delivery-v1', kind:'work', stage:'review', scope:'.', model:'gemini-4-neon-high',
    read_only:true, instructions:'', prompt:'audit', task:'t',
    history:[makePlanEvent(emptyAssignments,[],baseline), {kind:'work',stage:'integrate',read_only:false,response:{outcome:'completed',text:'i',findings:[],evidence:{changed:['hist-path.txt'],patch:'DROP_ME'}}}],
  })
  assert.equal(fallbackRes.outcome,'completed')
  const fbPrompt = readFileSync(promptLog,'utf8')
  const fbCand = JSON.parse(fbPrompt.slice(fbPrompt.indexOf(marker) + marker.length).split('\n')[0]!)
  assert.equal(fbCand.baselineAvailable,false)
  assert.equal(fbCand.truncated,true)
  assert.deepEqual(fbCand.changed,['hist-path.txt'])
  assert.equal(fbPrompt.includes('DROP_ME'),false)
})

test('adapter drops blank suggestions and still rejects non-array suggestions', t => {
  const dir = mkdtempSync(join(tmpdir(),'pc-adapter-suggestions-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const cwd = join(dir,'checkout')
  mkdirSync(cwd)
  execFileSync('git',['init','-q'],{cwd})

  const makeNeonStub = (name: string, output: unknown) => {
    const stub = join(dir, name)
    writeFileSync(stub,`#!/usr/bin/env node
console.log(JSON.stringify({status:'SUCCESS', structured_output:${JSON.stringify(output)}}))
`,{mode:0o755})
    return stub
  }

  const basePayload = {
    protocol:'fab-delivery-v1', kind:'work', stage:'review', scope:'.', model:'gemini-4-neon-high',
    read_only:true, instructions:'', prompt:'audit', task:'t',
    history:[makePlanEvent(emptyAssignments,[])],
  }

  const blankFiltered = invokeAdapter(cwd,'pc-neon',makeNeonStub('neon-blank',{
    text:'clean', outcome:'completed', findings:[], suggestions:['','note'],
  }),basePayload)
  assert.equal(blankFiltered.outcome,'completed')
  assert.deepEqual(blankFiltered.findings,[])
  assert.deepEqual(blankFiltered.evidence.suggestions,['note'])
  assert.match(blankFiltered.text,/Advisory suggestions/)
  assert.match(blankFiltered.text,/- note/)

  const onlyBlank = invokeAdapter(cwd,'pc-neon',makeNeonStub('neon-only-blank',{
    text:'needs answer', outcome:'decision_required', findings:[], suggestions:['   ',''],
  }),basePayload)
  assert.equal(onlyBlank.outcome,'decision_required')
  assert.equal(onlyBlank.evidence,undefined)

  const nonArray = invokeAdapter(cwd,'pc-neon',makeNeonStub('neon-non-array',{
    text:'bad', outcome:'completed', findings:[], suggestions:'note',
  }),basePayload)
  assert.equal(nonArray.outcome,'execution_failed')
  assert.match(nonArray.text,/Invalid suggestions/)
})
