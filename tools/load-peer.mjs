export async function withLoadPeer(compose, docker, name, workload) {
  const id = compose('run', '--no-deps', '-d', '--name', name, '-e', 'DEMO_SCHEDULE_ENABLED=false', 'backend')
  if (!/^[0-9a-f]{64}$/.test(id)) throw Error('Compose did not return a full peer container ID')
  try {
    await workload(id)
  } finally {
    docker(['rm', '-f', id])
  }
}
