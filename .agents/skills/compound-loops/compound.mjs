#!/usr/bin/env node
// Deterministic half of compound-loops. Zero dependencies.
//
//   node compound.mjs status                 what the reports and ledger hold
//   node compound.mjs unlabelled             open findings that still need labels, as JSONL
//   node compound.mjs tally <votes.jsonl>... turn three or more vote files into labels
//   node compound.mjs label --id <id> --mechanism <code> --human-correction <true|false> --by human:<id>
//   node compound.mjs candidates             mechanisms whose open findings pass the threshold
//   node compound.mjs decide --theme <slug> --title <text> --mechanism <code>
//                            --decision <approved|declined|standing|already-fixed>
//                            --by human:<id> --findings <id,id> [--action <text>] [--check <text>]
//   node compound.mjs applied --theme <slug> --ref <commit or path>
//   node compound.mjs cover --theme <slug> --findings <id,id>
//
// Every command takes --dir <reports directory>; the default is
// docs/close-loop-reports. Reports are only read. Labels and decisions are
// appended to <reports directory>/_compound/.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DECISIONS = ['approved', 'declined', 'standing', 'already-fixed'];
const here = path.dirname(fileURLToPath(import.meta.url));
const fail = message => { console.error(`compound: ${message}`); process.exit(2); };

// The codebook is the one list of mechanism codes.
const CODES = [...fs.readFileSync(path.join(here, 'references/codebook.md'), 'utf8').matchAll(/^\d+\.\s+`([a-z-]+)`/gm)].map(m => m[1]);

function parse(argv) {
  const [command, ...rest] = argv;
  const flags = {}, files = [];
  for (let i = 0; i < rest.length; i += 1) {
    if (rest[i].startsWith('--')) {
      if (rest[i + 1] === undefined) fail(`${rest[i]} needs a value`);
      flags[rest[i].slice(2)] = rest[i += 1];
    } else files.push(rest[i]);
  }
  return { command, flags, files };
}

const now = () => process.env.COMPOUND_NOW ?? new Date().toISOString().replace(/\.\d+Z$/, 'Z');
const squash = text => String(text).replace(/\s+/g, ' ').trim();
const lines = file => fs.existsSync(file)
  ? fs.readFileSync(file, 'utf8').split('\n').filter(line => line.trim()).map((line, i) => {
    try { return JSON.parse(line); } catch { fail(`${file} line ${i + 1} is not JSON`); }
  })
  : [];

// One record per finding, whatever the report version. The id never changes
// because reports are immutable: run id, then the finding's 1-based position.
function readFindings(dir) {
  if (!fs.existsSync(dir)) fail(`no reports directory at ${dir}`);
  const findings = [], skipped = [];
  let reports = 0;
  for (const name of fs.readdirSync(dir).filter(n => n.endsWith('.json')).sort()) {
    let report;
    try { report = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')); } catch { skipped.push(name); continue; }
    if (!report || typeof report.run_id !== 'string' || typeof report.recorded_at !== 'string') { skipped.push(name); continue; }
    reports += 1;
    const items = report.schema_version === 1 ? report.findings : report.issues;
    (Array.isArray(items) ? items : []).forEach((item, index) => {
      const parts = report.schema_version === 1
        ? [['Summary', item.summary], ['Classification', item.classification]]
        : [['Observation', item.observation], ['Effect', item.effect], ['Interpretation', item.interpretation]];
      findings.push({
        id: `${report.run_id}#${index + 1}`,
        run: report.run_id,
        recorded_at: report.recorded_at,
        loop: squash(report.loop ?? report.work_ref ?? ''),
        text: parts.filter(([, value]) => value).map(([label, value]) => `${label}: ${squash(value)}`).join('\n'),
      });
    });
  }
  return { findings, reports, skipped };
}

function load(dir) {
  const store = path.join(dir, '_compound');
  const { findings, reports, skipped } = readFindings(dir);
  const byId = new Map(findings.map(f => [f.id, f]));
  const labels = new Map(lines(path.join(store, 'labels.jsonl')).map(l => [l.id, l]));
  const themes = new Map();
  for (const event of lines(path.join(store, 'ledger.jsonl'))) {
    const theme = themes.get(event.theme) ?? { theme: event.theme, findings: [] };
    if (event.event === 'decision') {
      Object.assign(theme, { title: event.title, mechanism: event.mechanism, decision: event.decision, decided_by: event.by, decided_at: event.at, action: event.action ?? null, check: event.check ?? null });
    } else if (event.event === 'applied') {
      Object.assign(theme, { applied_at: event.at, ref: event.ref });
    }
    theme.findings = [...new Set([...theme.findings, ...(event.findings ?? [])])];
    themes.set(event.theme, theme);
  }
  const covered = new Map();
  for (const theme of themes.values()) {
    for (const id of theme.findings) covered.set(id, theme.theme);
    // A finding recorded after the fix was applied means the fix did not hold.
    theme.recurred = theme.applied_at
      ? theme.findings.filter(id => byId.has(id) && Date.parse(byId.get(id).recorded_at) > Date.parse(theme.applied_at))
      : [];
  }
  return { store, findings, byId, reports, skipped, labels, themes, covered };
}

function append(store, file, record) {
  fs.mkdirSync(store, { recursive: true });
  fs.appendFileSync(path.join(store, file), `${JSON.stringify(record)}\n`);
}

const need = (flags, name) => flags[name] ?? fail(`--${name} is required`);
const ids = value => value.split(',').map(id => id.trim()).filter(Boolean);
const bool = value => (value === 'true' ? true : value === 'false' ? false : fail('--human-correction must be true or false'));
const mechanism = value => (CODES.includes(value) ? value : fail(`unknown mechanism ${value}; use one of ${CODES.join(', ')}`));
const human = value => (/^human:\S+$/.test(value) ? value : fail('--by must name the deciding human as human:<id>'));
const open = state => state.findings.filter(f => !state.covered.has(f.id));
const describe = theme => ({ theme: theme.theme, title: theme.title, decision: theme.decision, decided_by: theme.decided_by, decided_at: theme.decided_at, action: theme.action, check: theme.check, applied_at: theme.applied_at ?? null, ref: theme.ref ?? null, findings: theme.findings.length, recurred: theme.recurred });

function checkFindings(state, list, theme) {
  if (!list.length) fail('--findings needs at least one finding id');
  for (const id of list) {
    if (!state.byId.has(id)) fail(`no finding ${id} in the reports`);
    const owner = state.covered.get(id);
    if (owner && owner !== theme) fail(`finding ${id} already belongs to theme ${owner}`);
  }
}

const commands = {
  status(state) {
    const unlabelled = open(state).filter(f => !state.labels.has(f.id)).length;
    console.log(`reports: ${state.reports}${state.skipped.length ? ` (skipped as unreadable: ${state.skipped.join(', ')})` : ''}`);
    console.log(`findings: ${state.findings.length}; covered by a decision: ${state.covered.size}; open: ${open(state).length}; open without a label: ${unlabelled}`);
    if (!state.themes.size) console.log('ledger: empty');
    for (const theme of state.themes.values()) {
      const stage = theme.decision !== 'approved' ? theme.decision : theme.applied_at ? `applied ${theme.applied_at}` : 'approved, not applied';
      console.log(`theme ${theme.theme}: ${stage}; ${theme.findings.length} findings${theme.recurred.length ? `; RECURRED after the fix in ${theme.recurred.join(', ')}` : ''}`);
    }
  },

  unlabelled(state) {
    for (const f of open(state).filter(f => !state.labels.has(f.id))) console.log(JSON.stringify({ id: f.id, text: f.text }));
  },

  // A label needs a strict majority among at least three valid votes, on both
  // the mechanism and the human-correction flag. Everything else goes to the human.
  tally(state, flags, files) {
    if (files.length < 3) fail('tally needs at least three vote files, one per labeller');
    const votes = new Map(), rejected = [];
    files.forEach(file => {
      const seen = new Set();
      for (const vote of lines(file)) {
        const finding = state.byId.get(vote.id);
        const quote = squash(vote.quote ?? '');
        const reason = !finding ? 'unknown finding id'
          : seen.has(vote.id) ? 'second vote for the same finding in one file'
          : !CODES.includes(vote.mechanism) ? 'mechanism is not in the codebook'
          : typeof vote.human_correction !== 'boolean' ? 'human_correction is not true or false'
          : quote.split(' ').length < 3 || !squash(finding.text).includes(quote) ? 'quote is not copied from the finding'
          : null;
        if (reason) { rejected.push({ file, id: vote.id ?? null, reason }); continue; }
        seen.add(vote.id);
        votes.set(vote.id, [...(votes.get(vote.id) ?? []), { ...vote, quote }]);
      }
    });
    const majority = values => {
      const counts = new Map();
      for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
      const [top, count] = [...counts].sort((a, b) => b[1] - a[1])[0];
      return count * 2 > values.length ? top : null;
    };
    const result = { labelled: [], split: [], short: [], rejected };
    for (const f of open(state).filter(f => !state.labels.has(f.id))) {
      const cast = votes.get(f.id) ?? [];
      if (cast.length < 3) { result.short.push({ id: f.id, valid_votes: cast.length }); continue; }
      const code = majority(cast.map(v => v.mechanism));
      const corrected = majority(cast.map(v => v.human_correction));
      if (code === null || corrected === null) { result.split.push({ id: f.id, text: f.text, votes: cast.map(v => ({ mechanism: v.mechanism, human_correction: v.human_correction })) }); continue; }
      const label = { id: f.id, mechanism: code, human_correction: corrected, quote: cast.find(v => v.mechanism === code).quote, votes: cast.map(v => v.mechanism), by: 'vote', at: now() };
      append(state.store, 'labels.jsonl', label);
      result.labelled.push(f.id);
    }
    console.log(JSON.stringify(result, null, 2));
  },

  label(state, flags) {
    const id = need(flags, 'id');
    if (!state.byId.has(id)) fail(`no finding ${id} in the reports`);
    append(state.store, 'labels.jsonl', { id, mechanism: mechanism(need(flags, 'mechanism')), human_correction: bool(need(flags, 'human-correction')), quote: null, votes: [], by: human(need(flags, 'by')), at: now() });
    console.log(`labelled ${id}`);
  },

  // Threshold: three loops on two days, or any loop where a human had to correct the agent.
  candidates(state) {
    const labelled = open(state).filter(f => state.labels.has(f.id));
    const groups = CODES.map(code => {
      const found = labelled.filter(f => state.labels.get(f.id).mechanism === code);
      const corrections = found.filter(f => state.labels.get(f.id).human_correction).length;
      const loops = new Set(found.map(f => f.run)).size;
      const days = new Set(found.map(f => f.recorded_at.slice(0, 10))).size;
      return {
        mechanism: code, loops, days, human_corrections: corrections,
        passes: (loops >= 3 && days >= 2) || corrections >= 1,
        findings: found.map(f => ({ id: f.id, recorded_at: f.recorded_at, loop: f.loop, human_correction: state.labels.get(f.id).human_correction, quote: state.labels.get(f.id).quote, text: f.text })),
        prior_decisions: [...state.themes.values()].filter(t => t.mechanism === code).map(describe),
      };
    }).filter(group => group.findings.length);
    console.log(JSON.stringify({
      open_without_label: open(state).length - labelled.length,
      recurred: [...state.themes.values()].filter(t => t.recurred.length).map(describe),
      candidates: groups.filter(g => g.passes).sort((a, b) => b.human_corrections - a.human_corrections || b.loops - a.loops).map(({ passes, ...group }) => group),
      below_threshold: groups.filter(g => !g.passes).map(g => ({ mechanism: g.mechanism, loops: g.loops, days: g.days, findings: g.findings.map(f => f.id) })),
    }, null, 2));
  },

  decide(state, flags) {
    const theme = need(flags, 'theme');
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(theme)) fail('--theme must be a lowercase slug such as preview-port');
    const decision = need(flags, 'decision');
    if (!DECISIONS.includes(decision)) fail(`--decision must be one of ${DECISIONS.join(', ')}`);
    const list = ids(need(flags, 'findings'));
    checkFindings(state, list, theme);
    if (decision === 'approved' && !flags.action) fail('an approved decision needs --action, the change the human approved');
    if (['approved', 'already-fixed'].includes(decision) && !flags.check) fail(`an ${decision} decision needs --check, the command or file that shows whether the fix holds`);
    append(state.store, 'ledger.jsonl', { event: 'decision', theme, title: squash(need(flags, 'title')), mechanism: mechanism(need(flags, 'mechanism')), decision, by: human(need(flags, 'by')), at: now(), findings: list, action: flags.action ?? null, check: flags.check ?? null });
    console.log(`recorded ${decision} for ${theme}, covering ${list.length} findings`);
  },

  applied(state, flags) {
    const theme = state.themes.get(need(flags, 'theme')) ?? fail(`no theme ${flags.theme} in the ledger`);
    if (theme.decision !== 'approved') fail(`theme ${theme.theme} is ${theme.decision}; only an approved action can be applied`);
    if (theme.applied_at) fail(`theme ${theme.theme} was already applied at ${theme.applied_at}`);
    append(state.store, 'ledger.jsonl', { event: 'applied', theme: theme.theme, at: now(), ref: need(flags, 'ref') });
    console.log(`recorded ${theme.theme} as applied`);
  },

  cover(state, flags) {
    const theme = state.themes.get(need(flags, 'theme')) ?? fail(`no theme ${flags.theme} in the ledger`);
    const list = ids(need(flags, 'findings'));
    checkFindings(state, list, theme.theme);
    append(state.store, 'ledger.jsonl', { event: 'cover', theme: theme.theme, at: now(), findings: list });
    console.log(`added ${list.length} findings to ${theme.theme}`);
  },
};

const { command, flags, files } = parse(process.argv.slice(2));
if (!commands[command]) fail(`unknown command ${command ?? '(none)'}; use one of ${Object.keys(commands).join(', ')}`);
commands[command](load(flags.dir ?? 'docs/close-loop-reports'), flags, files);
