import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export function fixtureUrl(project) {
  if (!/^seatsync-test-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(project)) {
    throw Error('Expected a UUID-scoped SeatSync fixture project')
  }
  const address = execFileSync('docker', ['compose', '-p', project, '-f', 'compose.yaml', '-f', 'compose.test.yaml',
    'port', 'frontend', '80'], { cwd: fileURLToPath(new URL('../', import.meta.url)), encoding: 'utf8' }).trim()
  if (!/^127\.0\.0\.1:\d+$/.test(address)) throw Error('Expected an isolated loopback port')
  return 'http://' + address
}
