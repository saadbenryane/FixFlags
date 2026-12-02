import { CHECK_REGISTRY, executionCheckModule } from '../check-registry'
import type { ExecutionSpec } from '@/lib/sites/domain/execution-spec'
import { validateTaskGraph, type TaskPlan, type TaskInput, type TaskKind } from './contracts'
import { SEARCH_CHECK_REGISTRY } from '../search/definitions'
import { ACTION_CHECK_DEFINITIONS, CHECK_MODULES } from '../checks/definitions'
import { motionRequested } from '../checks/motion-evidence'
import { monitoringReviewUrls } from '../review-depth'
import { browserDevicesForCheck } from './collection-requirements'
import { corridorEvidenceSource } from '../checks/corridor-contract'
import { usesPublicPreview } from '../checks/preview-contract'
import { DESTINATION_CONTENT_CHECKS } from '../checks/flow-destination-content'
import { isFieldInpCheck } from '../crux'

/** Admission and execution share public behavior policy. Frozen scope retains
 * responsibility even when a queued category has not created task rows yet. */
export function publicPageBehaviors(input: Pick<TaskInput, 'pageUrl' | 'primary'>, spec: ExecutionSpec): NonNullable<ExecutionSpec['monitoringBehaviors']>[number]['behaviors'] {
  const entry = input.primary || (spec.scope === 'SITE' || spec.scope === 'CATEGORY') && Boolean(spec.monitoringEntryPages?.includes(input.pageUrl))
  const retained = new Set((spec.scope === 'SITE' || spec.scope === 'CATEGORY') ? spec.monitoringBehaviors?.find(scope => scope.pageUrl === input.pageUrl)?.behaviors ?? [] : [])
  const modules = new Set(Object.keys(spec.checks).flatMap(id => CHECK_REGISTRY[id]?.module ? [CHECK_REGISTRY[id].module] : []))
  const publicAction = entry || retained.has('flow') || Boolean(spec.category && ['conversion', 'tracking'].includes(spec.category.area)) || spec.scope === 'DIAGNOSTIC' &&
    (modules.has('overlays') || modules.has('network') || spec.verificationScopes?.some(scope => scope.pageUrl === input.pageUrl && scope.phases.includes('public_action')))
  const behaviors: NonNullable<ExecutionSpec['monitoringBehaviors']>[number]['behaviors'] = []
  if (publicAction) behaviors.push('flow')
  if (retained.has('pricing-navigation') || publicAction && (spec.checks['flow-pricing-nav-broken'] || modules.has('overlays') && spec.scope !== 'DIAGNOSTIC' || spec.verificationScopes?.some(scope => scope.pageUrl === input.pageUrl &&
    scope.overlayPhases?.some(phase => phase.startsWith('pricing_navigation'))))) behaviors.push('pricing-navigation')
  if (entry || retained.has('slow-replay') || spec.scope === 'DIAGNOSTIC' && modules.has('slow-replay')) behaviors.push('slow-replay')
  if (entry || retained.has('journeys') || spec.scope === 'DIAGNOSTIC' && (modules.has('overlays') || modules.has('journeys'))) behaviors.push('journeys')
  return behaviors
}

export function pageTaskPlan(input: TaskInput, spec: ExecutionSpec): TaskPlan[] {
  const prefix = 'p' + input.position, scope = 'page:' + input.pageUrl
  const make = (kind: TaskKind, dependencies: string[] = [], module?: string): TaskPlan => ({
    key: prefix + ':' + (module ?? kind), kind, scope, input: { ...input, ...(module ? { module } : {}) }, dependencies,
  })
  const independentProfiles = spec.browserCollection === 'per-profile-v1'
  const diagnosticCheck = spec.scope === 'DIAGNOSTIC' && spec.verificationTarget?.kind === 'DIAGNOSTIC'
    ? spec.verificationTarget.checkId.split('::page:')[0] : undefined
  const browserChecks = diagnosticCheck && spec.checks[diagnosticCheck]
    ? { [diagnosticCheck]: spec.checks[diagnosticCheck] } : spec.checks
  const moduleForCheck = ([id, version]: [string, number]) => executionCheckModule(id, version)
  const admittedChecks = Object.entries(spec.checks)
  const modules = new Set(admittedChecks.map(moduleForCheck))
  const browserModules = new Set(Object.entries(browserChecks).map(moduleForCheck).filter((module): module is string => module !== undefined))
  const mobile = independentProfiles && (motionRequested(spec) || [...browserModules].some(module => browserDevicesForCheck(module, browserChecks).includes('mobile')))
  // Linked public pages already have an HTTP observation. Entry, protected and
  // field-dependent measurements retain independent provider collection.
  const linkedPublicPage = spec.scope === 'SITE' && !input.primary && (!spec.scanAccess || spec.scanAccess.kind === 'public')
  const labPrerequisites = linkedPublicPage ? [prefix + ':http'] : []
  const mobileHasFieldCheck = admittedChecks.some(([id]) => isFieldInpCheck(id))
  const directField = spec.fieldCollection === 'crux-v1'
  const plans = [make('http'), { ...make('browser'), input: { ...input, ...(independentProfiles ? { device: 'desktop' as const } : {}) } },
    ...(mobile ? [{ ...make('browser', [], 'browser-mobile'), input: { ...input, device: 'mobile' as const } }] : []), make('captures'),
    { ...make('pagespeed', labPrerequisites, 'pagespeed-desktop'), input: { ...input, device: 'desktop' as const } },
    { ...make('pagespeed', mobileHasFieldCheck && !directField ? [] : labPrerequisites, 'pagespeed-mobile'), input: { ...input, device: 'mobile' as const } }]
  if (directField && mobileHasFieldCheck) plans.push(make('crux'))
  if (motionRequested(spec)) plans.push(make('motion', [prefix + (independentProfiles ? ':browser-mobile' : ':browser')]))
  if (modules.has('overlays')) plans.push({ ...make('overlays'), input: { ...input, device: 'desktop' } },
    { ...make('overlays', [], 'overlays-mobile'), input: { ...input, device: 'mobile' } })
  if (modules.has('keyboard')) plans.push(make('keyboard', linkedPublicPage ? [prefix + ':browser'] : [], 'keyboard-evidence'))
  if (spec.engagementCollection === 'split-v1' && modules.has('network')) plans.push(make('check', [prefix + ':browser'], 'network'))
  if (modules.has('mobile-navigation')) plans.push(make('flow', [], 'mobile-navigation'))
  for (const [module, definition] of Object.entries(CHECK_MODULES)) {
    if (module === 'automatic-accounts' || module === 'search' || ACTION_CHECK_DEFINITIONS[module] || !modules.has(module)) continue
    const inputKind = definition.input === 'keyboard' ? 'keyboard-evidence' : definition.input === 'headers' || definition.input === 'http' ||
      module === 'og-image' && usesPublicPreview(browserChecks) ? 'http'
      : definition.input === 'performance' ? 'pagespeed-desktop' : definition.input === 'mobile' ? 'pagespeed-mobile' : 'browser'
    const dependencies = inputKind === 'browser' && independentProfiles
      ? browserDevicesForCheck(module, browserChecks).map(device => prefix + (device === 'mobile' ? ':browser-mobile' : ':browser'))
      : [prefix + ':' + inputKind]
    if (module !== 'performance' || admittedChecks.some(check => moduleForCheck(check) === 'performance' && !isFieldInpCheck(check[0]))) {
      plans.push(make('check', [...dependencies, ...(module === 'interaction' && motionRequested(spec) ? [prefix + ':motion'] : [])], module))
    }
    if (module === 'performance' && admittedChecks.some(([id]) => isFieldInpCheck(id))) {
      plans.push({ ...make('check', [prefix + (directField ? ':crux' : ':pagespeed-mobile')], 'inp-mobile'), input: { ...input, module, device: 'mobile' } })
    }
  }
  if (modules.has('form-validation') || modules.has('overlays') && spec.verificationScopes?.some(scope => scope.pageUrl === input.pageUrl &&
    scope.overlayPhases?.some(phase => phase.startsWith('form_validation')))) plans.push(make('flow', [], 'form-validation'))
  for (const [evaluator, dependencies] of Object.entries({
    presentation: [prefix + ':http', prefix + ':browser'],
    indexing: [prefix + ':http', prefix + ':browser', 'resources'],
    crawl: [prefix + ':http', 'robots'],
    canonical: [prefix + ':http', prefix + ':browser'],
    discovery: [prefix + ':http', prefix + ':browser', 'resources'],
    'structured-data': [prefix + ':http', prefix + ':browser'],
  })) plans.push(make('search', dependencies, 'search-' + evaluator))
  plans.push({ ...make('search', plans.filter(task => task.kind === 'search').map(task => task.key)),
    input: { ...input, module: 'summary' } })
  plans.push(make('google', [prefix + ':search-indexing'], 'google-index'))
  plans.push(make('google', [], 'google-performance'))
  const behaviors = new Set(publicPageBehaviors(input, spec))
  const engagementRepair = spec.engagementCollection === 'split-v1' && diagnosticCheck && CHECK_REGISTRY[diagnosticCheck]?.module === 'network'
  // The destination replay owns its original control, browser visit and content
  // observations. A separate page capture supplies no repair evidence for it.
  const destinationRepair = diagnosticCheck && DESTINATION_CONTENT_CHECKS.includes(diagnosticCheck)
  if (behaviors.has('flow')) plans.push(make('flow', engagementRepair || destinationRepair ? [] : [prefix + ':browser']))
  if (behaviors.has('pricing-navigation')) plans.push(make('flow', [], 'pricing-navigation'))
  if (behaviors.has('slow-replay')) plans.push(make('slow-replay'))
  if (behaviors.has('journeys')) plans.push(make('journeys', [prefix + ':browser']))
  if (input.primary) {
    for (const outcome of spec.outcomes) for (const binding of outcome.bindings.filter(item => item.required)) {
      plans.push({ kind: 'bindings', key: 'binding:' + outcome.id + ':' + binding.key, scope: 'outcome:' + outcome.id,
        input: { ...input, outcomeId: outcome.id, bindingKey: binding.key, module: binding.mechanism,
          ...(binding.fixture ? { fixtureId: binding.fixture.id } : {}) }, dependencies: [] })
    }
  }
  // Analysis explanation reads recorded observations; it never supplies assertion success.
  plans.push(make('judge', plans.filter(task => !['google', 'bindings', 'journeys'].includes(task.kind)).map(task => task.key)))
  if (spec.scope !== 'SITE' && spec.scope !== 'CATEGORY') return plans
  return retainActionContexts(plans, spec)
}

/** One durable behavior task retains its complete original control cohort.
 * Each control receives its own bounded delivery and immutable observation. */
function retainActionContexts(plans: TaskPlan[], spec: ExecutionSpec): TaskPlan[] {
  const diagnostic = spec.scope === 'DIAGNOSTIC'
  return plans.map(task => {
    if (task.kind !== 'flow' || task.input.module && !['form-validation', 'pricing-navigation'].includes(task.input.module)) return task
    const scopes = diagnostic ? spec.verificationScopes : spec.monitoringBehaviors
    const contexts = [...new Set(scopes?.find(scope => scope.pageUrl === task.input.pageUrl)?.actionContexts ?? [])].filter(context =>
      context.startsWith(task.input.module === 'form-validation' ? 'form:' : task.input.module === 'pricing-navigation' ? 'flow:pricing:' : 'flow:control:'))
    return contexts.length < (diagnostic ? 2 : 1) ? task : { ...task, input: { ...task.input, verificationContexts: contexts } }
  })
}

export function initialTaskPlan(spec: ExecutionSpec): TaskPlan[] {
  const input: TaskInput = { pageUrl: spec.targetUrl, position: 0, primary: true, role: 'primary' }
  const accounts: TaskPlan[] = spec.accountChecks ? [{ kind: 'automatic-accounts', key: 'automatic-accounts', scope: 'accounts', input, dependencies: [] }] : []
  if (spec.scope === 'ACCOUNT_CHECKS') return [...accounts, { kind: 'finalize', key: 'finalize', scope: 'accounts', input, dependencies: ['automatic-accounts'] }]
  if (spec.scope === 'FIXTURE_SETUP') {
    if (!spec.fixtureSetup) throw new Error('Signup setup is missing its fixture')
    return [
      { kind: 'fixture-setup', key: 'fixture-setup', scope: 'fixture:' + spec.fixtureSetup.id,
        input: { ...input, fixtureId: spec.fixtureSetup.id }, dependencies: [] },
      { kind: 'finalize', key: 'finalize', scope: 'fixture-setup', input, dependencies: ['fixture-setup'] },
    ]
  }
  if (spec.scope === 'OUTCOMES') {
    const bindings: TaskPlan[] = spec.outcomes.flatMap(outcome => outcome.bindings.filter(binding => binding.required).map(binding => ({
      kind: 'bindings', key: 'binding:' + outcome.id + ':' + binding.key, scope: 'outcome:' + outcome.id,
      input: { ...input, outcomeId: outcome.id, bindingKey: binding.key, module: binding.mechanism,
        ...(binding.fixture ? { fixtureId: binding.fixture.id } : {}) }, dependencies: [],
    })))
    const plans: TaskPlan[] = [...bindings, { kind: 'finalize', key: 'finalize', scope: 'outcomes', input,
      dependencies: bindings.map(binding => binding.key) }]
    validateTaskGraph(plans)
    return plans
  }
  if (spec.scope === 'CATEGORY' && spec.category) {
    const area = spec.category.area
    const pages = spec.category.pages.flatMap((pageUrl, position) => pageTaskPlan({ ...input, pageUrl, position,
      primary: position === 0, role: position === 0 ? 'primary' : 'linked' }, spec))
    const available = new Map([...siteResourcePlans(input), ...accounts, ...pages].map(task => [task.key, task]))
    const selected = new Set<string>()
    const include = (key: string) => {
      if (selected.has(key)) return
      const task = available.get(key)
      if (!task) throw new Error('Category dependency is unavailable: ' + key)
      selected.add(key); task.dependencies.forEach(include)
    }
    // Select observations first. Their dependency closure owns collection;
    // unused captures cannot add work or an unrelated coverage failure.
    for (const task of pages) if (task.kind === 'check' ||
      area === 'search' && ['search', 'google'].includes(task.kind) ||
      area === 'performance' && task.kind === 'slow-replay' ||
      (area === 'conversion' || area === 'tracking') && task.kind === 'flow' ||
      area === 'conversion' && ['bindings', 'journeys', 'overlays'].includes(task.kind)) include(task.key)
    for (const task of accounts) include(task.key)
    const crossPage = area === 'search' || Object.keys(spec.checks).some(id => CHECK_REGISTRY[id]?.module === 'corridor')
    const publicPreviews = corridorEvidenceSource(spec.checks) === 'http'
    const previewCollector = (task: TaskPlan) => publicPreviews ? task.kind === 'http' : task.kind === 'browser' && task.input.device !== 'mobile'
    if (crossPage) for (const task of pages.filter(previewCollector)) include(task.key)
    const plans = [...selected].map(key => available.get(key)!)
    if (area === 'search' && spec.checks['broken-internal-links'])
      plans.push({ kind: 'discovery', key: 'discovery', scope: 'category:search', input,
        dependencies: plans.filter(task => task.kind === 'http' || task.kind === 'browser').map(task => task.key) })
    if (crossPage)
      plans.push({ kind: 'cross-page', key: 'cross-page', scope: 'category:' + area, input,
        dependencies: plans.filter(task => previewCollector(task) ||
          area === 'search' && task.kind === 'search' && task.input.module === 'summary').map(task => task.key) })
    plans.push({ kind: 'finalize', key: 'finalize', scope: 'category:' + area, input, dependencies: plans.map(task => task.key) })
    validateTaskGraph(plans)
    return plans
  }
  if (spec.scope === 'DIAGNOSTIC' && spec.accountChecks && spec.verificationTarget?.kind === 'DIAGNOSTIC' && spec.verificationTarget.checkId.startsWith('account-'))
    return [...accounts, { kind: 'finalize', key: 'finalize', scope: 'diagnostic', input, dependencies: ['automatic-accounts'] }]
  if (spec.scope === 'DIAGNOSTIC' && spec.verificationTarget?.kind === 'DIAGNOSTIC') {
    const checkId = spec.verificationTarget.checkId.split('::page:')[0]
    const search = SEARCH_CHECK_REGISTRY[checkId as keyof typeof SEARCH_CHECK_REGISTRY]
    const checkModule = executionCheckModule(checkId, spec.checks[checkId])
    const scopes = spec.verificationScopes ?? []
    const extraPages = scopes.filter(scope => scope.pageUrl !== input.pageUrl)
    const pages = [ ...pageTaskPlan(input, spec), ...extraPages.flatMap((scope, index) =>
      pageTaskPlan({ ...input, pageUrl: scope.pageUrl, position: index + 1, primary: false, role: 'linked' }, spec)) ]
    if (checkModule === 'corridor') {
      const collectors = pages.filter(task => task.kind === (corridorEvidenceSource(spec.checks) === 'http' ? 'http' : 'browser'))
      const plans: TaskPlan[] = [...collectors,
        { kind: 'cross-page', key: 'cross-page', scope: 'diagnostic', input, dependencies: collectors.map(task => task.key) },
        { kind: 'finalize', key: 'finalize', scope: 'diagnostic', input, dependencies: [...collectors.map(task => task.key), 'cross-page'] }]
      validateTaskGraph(plans)
      return plans
    }
    const resources = siteResourcePlans(input)
    const available = new Map([...resources, ...pages].map(task => [task.key, task]))
    const target = checkModule === 'network' ? 'p0:flow' : checkId === 'flow-pricing-nav-broken' ? 'p0:pricing-navigation' : isFieldInpCheck(checkId) ? 'p0:inp-mobile'
      : search ? search.responsibility === 'google' ? checkId === 'low-ctr' ? 'p0:google-performance' : 'p0:google-index'
      : search.evaluator === 'cross-page' ? null : 'p0:search-' + search.evaluator : checkModule && available.has('p0:' + checkModule) ? 'p0:' + checkModule : null
    // Unknown historical targets remain an explicit limitation, not a made-up
    // successful execution or a broad scan substituted for the named verifier.
    if (!target) throw new Error('Diagnostic verifier is not registered: ' + checkId)
    const selected = new Set<string>()
    const include = (key: string) => {
      if (selected.has(key)) return
      const task = available.get(key)
      if (!task) throw new Error('Diagnostic dependency is unavailable: ' + key)
      selected.add(key); task.dependencies.forEach(include)
    }
    const splitEngagement = checkModule === 'network' && spec.engagementCollection === 'split-v1'
    if (splitEngagement) {
      for (const [index, pageUrl] of [input.pageUrl, ...extraPages.map(scope => scope.pageUrl)].entries()) {
        const phases = scopes.find(scope => scope.pageUrl === pageUrl)?.phases
        if (!phases?.length || phases.includes('page_load')) include('p' + index + ':network')
        if (!phases?.length || phases.includes('public_action')) include('p' + index + ':flow')
      }
    } else if (checkModule === 'overlays') {
      for (const [index, pageUrl] of [input.pageUrl, ...extraPages.map(scope => scope.pageUrl)].entries()) {
        const prefix = 'p' + index, phases = scopes.find(scope => scope.pageUrl === pageUrl)?.overlayPhases
        if (!phases?.length || phases.includes('page_load')) { include(prefix + ':overlays'); include(prefix + ':overlays-mobile') }
        if (phases?.some(phase => phase.startsWith('primary_action') || phase.startsWith('flow_form_validation'))) include(prefix + ':flow')
        if (phases?.some(phase => phase.startsWith('pricing_navigation'))) include(prefix + ':pricing-navigation')
        if (phases?.some(phase => phase.startsWith('form_validation'))) include(prefix + ':form-validation')
        if (phases?.some(phase => phase.startsWith('journey_'))) include(prefix + ':journeys')
      }
    } else include(target)
    if (scopes.length && checkModule !== 'overlays' && !splitEngagement) {
      if (checkId !== 'flow-pricing-nav-broken' && scopes.find(scope => scope.pageUrl === input.pageUrl)?.phases.includes('public_action')) include('p0:flow')
      for (const [index, scope] of extraPages.entries()) {
        include(target.replace(/^p0:/, 'p' + (index + 1) + ':'))
        if (checkId !== 'flow-pricing-nav-broken' && scope.phases.includes('public_action')) include('p' + (index + 1) + ':flow')
      }
    }
    const plans = retainActionContexts([...selected].map(key => available.get(key)!), spec)
    plans.push({ kind: 'finalize', key: 'finalize', scope: 'diagnostic', input, dependencies: plans.map(task => task.key) })
    validateTaskGraph(plans)
    return plans
  }
  const retained = (spec.reviewDepth ?? 1) >= 2 ? monitoringReviewUrls(input.pageUrl, spec.monitoringPages ?? []) : [input.pageUrl]
  const pages = retained.flatMap((pageUrl, position) => pageTaskPlan({ ...input, pageUrl, position,
    primary: position === 0, role: position === 0 ? 'primary' : 'linked' }, spec))
  const plans: TaskPlan[] = [
    ...siteResourcePlans(input),
    ...accounts,
    ...pages,
    { kind: 'discovery', key: 'discovery', scope: 'site', input, dependencies: ['p0:browser', 'p0:http'] },
    { kind: 'cross-page', key: 'cross-page', scope: 'site', input, dependencies: ['discovery', ...pages.filter(task => task.kind === 'search' && task.input.module === 'summary').map(task => task.key)] },
    { kind: 'finalize', key: 'finalize', scope: 'site', input, dependencies: ['resources', 'discovery', 'cross-page', ...pages.map(task => task.key), ...accounts.map(task => task.key)] },
  ]
  validateTaskGraph(plans)
  return plans
}

function siteResourcePlans(input: TaskInput): TaskPlan[] {
  const scope = 'origin:' + new URL(input.pageUrl).origin
  return [
    { kind: 'search-resources', key: 'robots', scope, input: { ...input, module: 'robots' }, dependencies: [] },
    { kind: 'search-resources', key: 'resources', scope, input, dependencies: ['robots'] },
  ]
}
