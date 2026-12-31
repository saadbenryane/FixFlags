import { inspectStripeSandbox } from '../lib/billing/sandbox-readiness'

inspectStripeSandbox().then(result => {
  console.log(JSON.stringify(result, null, 2))
  if (!result.configurationReady) process.exitCode = 1
}).catch(() => {
  console.error('Sandbox inspection unavailable. Check test credentials and Stripe read access.')
  process.exitCode = 2
})
