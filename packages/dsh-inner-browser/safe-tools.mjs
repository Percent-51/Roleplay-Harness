/**
 * Safety filter over the vendored upstream tool surface.
 *
 * The upstream package (MIT, regrevia/dsh-inner-browser-use) exposes more
 * actions than this project permits. This product variant keeps only the
 * allowed agent-facing browser tools and rejects forbidden arguments before
 * the upstream implementation runs.
 */
import { sidecarTools as rawSidecarTools, keyEvent, sessionScope, workScope } from './tools.js?v=1'
import { assertAllowedUrl, assertFlashDisabled, assertHeadless } from './browser-policy.mjs'

/** Tools removed because they save screenshots, read cookies/clipboard, import
 *  other browser profiles, perform arbitrary page evaluation, download media,
 *  call a model, or use the Flash/desktop window path. */
const FORBIDDEN_TOOLS = new Set([
  'browser_shot',
  'browser_login',
  'browser_eval',
  'browser_cookie',
  'browser_clipboard',
  'browser_upload',
  'browser_grab',
  'browser_pdf',
  'browser_media',
  'browser_downloads',
  'browser_ask',
  'browser_review',
  'browser_review_verdict',
  'browser_prepare',
  'browser_mode',
  'browser_resume',
])

/** Arguments that would re-enable a forbidden capability or navigate off-policy. */
function assertAllowedArguments(value, key = '') {
  if (Array.isArray(value)) {
    for (const item of value) assertAllowedArguments(item, key)
    return
  }
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'string' && ['url', 'href', 'address', 'open', 'nav'].includes(key)) {
      assertAllowedUrl(value)
    }
    return
  }
  if (value.flash === true) throw new Error(assertFlashDisabled(true))
  if (value.headless === false) throw new Error(assertHeadless(false))
  if (typeof value.eval === 'string' || typeof value.script === 'string') throw new Error('arbitrary page evaluation is not available in this build')
  if (value.import === true || value.export === true) throw new Error('browser sign-in import/export is not available in this build')
  for (const [childKey, child] of Object.entries(value)) assertAllowedArguments(child, childKey)
}

/**
 * Return the allowed tool definitions, each with a guarded execute.
 * @param {...any} args - arguments forwarded to the upstream sidecarTools.
 * @returns {any[]} filtered definitions.
 */
export function sidecarTools(...args) {
  return rawSidecarTools(...args)
    .filter((definition) => FORBIDDEN_TOOLS.has(definition.name) === false)
    .map((definition) => {
      const run = definition.execute
      return {
        ...definition,
        execute: async (call, exec) => {
          assertAllowedArguments(call)
          return run(call, exec)
        },
      }
    })
}

export { keyEvent, sessionScope, workScope }
