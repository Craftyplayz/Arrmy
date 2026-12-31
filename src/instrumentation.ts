// Runs once when the server starts (not during `next build`): the Wiring, the Requests loop, the Doctarr's side and the settings-change log go on in the background.
export async function register() {
  // read directly: Next replaces NEXT_RUNTIME at build time to keep Node code out of the edge bundle
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NEXT_PHASE !== 'phase-production-build') {
    const { startWiring } = await import('./lib/wiring/run.ts')
    startWiring()
    const { startRequests } = await import('./lib/requests/loop.ts')
    startRequests()
    const { startDoctarrSide } = await import('./lib/doctarr/start.ts')
    startDoctarrSide()
    const { startSettingsLog } = await import('./lib/settingslog/index.ts')
    startSettingsLog()
  }
}
