import { fixtureUrl } from './fixture-url.mjs'
import { checkAuthLimit, checkGateway } from './security-check.mjs'
import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const project = 'seatsync-test-' + randomUUID()
const mode = process.argv[2] || 'browser'
if (!['browser', 'load'].includes(mode)) throw Error('Expected browser or load')
const env = { ...process.env, JWT_SECRET: randomBytes(48).toString('base64'), DB_PASSWORD: randomUUID() }
const args = ['compose', '-p', project, '-f', 'compose.yaml', '-f', 'compose.test.yaml']
const options = { cwd: root, env, encoding: 'utf8' }
function compose(...command) {
  execFileSync('docker', [...args, ...command], { ...options, stdio: 'inherit' })
}
const evidence = root + 'backend/target/' + project
mkdirSync(evidence, {recursive:true})
console.log('Isolated project', project, 'evidence', evidence)
try {
  compose('up', '-d', '--build', '--wait', '--wait-timeout', '240')
  const gateway = fixtureUrl(project)
  await checkGateway(gateway)
  console.log('All four services healthy; gateway privacy and authentication checks passed')
  const script = mode === 'browser' ? ['--test', 'browser/checkout.test.mjs'] : [root + 'tools/load-run.mjs', project, evidence]
  const run = spawnSync(process.execPath, script, {cwd:root + 'frontend', stdio:'inherit',
    env:{...env, SEATSYNC_TEST_PROJECT:project, SEATSYNC_EVIDENCE:evidence}})
  if (run.error) throw run.error
  process.exitCode = run.status ?? 1
  if (run.status === 0) await checkAuthLimit(gateway)
} finally {
  compose('down', '--rmi', 'local')
}
