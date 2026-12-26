import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, accessSync, constants } from 'node:fs'
import { join, isAbsolute } from 'node:path'
import { homedir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
const home = process.env.FAB_HOME || join(homedir(),'.fab')
if (!isAbsolute(home)) throw Error('Use an absolute FAB_HOME outside the checkout')
const config = join(home,'adapters.json')
const data = existsSync(config)?JSON.parse(readFileSync(config,'utf8')):{adapters:{}}
const source = readFileSync(new URL('./adapter.ts',import.meta.url))
const hash = createHash('sha256').update(source).digest('hex').slice(0,16)
const file = join(home,'adapters','paper-cars-'+hash+'.ts')
const find = (tool: string) => execFileSync('/usr/bin/which',[tool],{encoding:'utf8'}).trim().split('\n')[0]!
const bundled = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'
const codex = process.env.PAPER_CARS_CODEX || (existsSync(bundled)?bundled:find('codex'))
const agy = find('agy'), pnpm = find('pnpm')
for (const [harness,model,program] of [
  ['pc-astra','gpt-6.3-astra',codex], ['pc-helium','gemini-helium-high',agy],
  ['pc-neon','gemini-4-neon-high',agy], ['pc-check','pnpm',pnpm], ['pc-smoke','pnpm',pnpm]
] as const) {
  if (!isAbsolute(program)) throw Error('Expected absolute executable')
  accessSync(program,constants.X_OK)
  const prior = data.adapters[harness]
  if (prior && !prior.work.argv[1]?.startsWith(join(home,'adapters','paper-cars-'))) throw Error('Binding conflict: '+harness)
  data.adapters[harness]={models:[model],work:{harness,argv:[process.execPath,file,harness,program],timeout_seconds:1200,read_only:harness!=='pc-helium'},decision:null}
}
mkdirSync(join(home,'adapters'),{recursive:true,mode:0o700})
writeFileSync(file,source,{mode:0o600})
const temp = config+'.'+process.pid
writeFileSync(temp,JSON.stringify(data,null,2)+'\n',{flag:'wx',mode:0o600})
renameSync(temp,config)
