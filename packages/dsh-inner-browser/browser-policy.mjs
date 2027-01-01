/**
 * Shared security policy for the DSH inner browser.
 *
 * Module import is side-effect free: no directory or origin is read until a
 * policy is configured (or an existing env-based caller asks for a value).
 * `apply(ctx, config)` configures this module before registering routes or
 * starting a browser; every entry that starts a capability still validates an
 * explicit absolute state root, profile/download below it, and an explicit
 * origin allowlist.
 */
import { isAbsolute, relative, resolve } from 'node:path'

const ENV_DIRS = {
  stateDir: 'DSH_INNER_BROWSER_STATE_DIR',
  profileDir: 'DSH_INNER_BROWSER_PROFILE_DIR',
  downloadDir: 'DSH_INNER_BROWSER_DOWNLOAD_DIR',
}

/** @param {string} name - field label. @param {string} value - path. @returns {string} absolute path. */
function absoluteDir(name, value) {
  if (typeof value !== 'string' || value.trim() === '' || !isAbsolute(value)) {
    throw new Error(`${name} must be an explicit absolute directory`)
  }
  return resolve(value)
}

/** @param {unknown} value - origin list. @returns {string[]} origins. */
function normalizeOrigins(value) {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : []
  const origins = []
  for (const item of list) {
    const text = String(item ?? '').trim()
    if (text === '') continue
    let url
    try {
      url = new URL(text)
    } catch {
      throw new Error('allowedOrigins contains an invalid URL')
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('allowedOrigins must use http(s)')
    if (url.username !== '' || url.password !== '') throw new Error('allowedOrigins must not contain credentials')
    if (!origins.includes(url.origin)) origins.push(url.origin)
  }
  if (origins.length === 0) throw new Error('allowedOrigins requires at least one explicit origin')
  return origins
}

/** @param {unknown} value - config or undefined. @returns {{stateDir:string,profileDir:string,downloadDir:string,allowedOrigins:string[]}} */
function normalizeConfig(value) {
  const input = value !== null && typeof value === 'object' ? value : {}
  const stateDir = absoluteDir('stateDir', input.stateDir)
  const profileDir = absoluteDir('profileDir', input.profileDir)
  const downloadDir = absoluteDir('downloadDir', input.downloadDir)
  const profileRel = relative(stateDir, profileDir)
  if (profileRel === '' || profileRel.startsWith('..') || isAbsolute(profileRel)) throw new Error('profileDir must be below stateDir')
  const downloadRel = relative(stateDir, downloadDir)
  if (downloadRel === '' || downloadRel.startsWith('..') || isAbsolute(downloadRel)) throw new Error('downloadDir must be below stateDir')
  return {
    stateDir,
    profileDir,
    downloadDir,
    allowedOrigins: normalizeOrigins(input.allowedOrigins),
  }
}

/**
 * Create an isolated policy instance; does not mutate the active module policy.
 * @param {any} value - config.
 * @returns {any} immutable policy with validators.
 */
export function createPolicy(value) {
  const config = normalizeConfig(value)
  const policy = {
    ...config,
    requiredDir(name) {
      if (name === ENV_DIRS.stateDir) return config.stateDir
      if (name === ENV_DIRS.profileDir) return config.profileDir
      if (name === ENV_DIRS.downloadDir) return config.downloadDir
      throw new Error(`${name} is not a browser directory`)
    },
    assertInside(rootName, child) {
      const root = policy.requiredDir(rootName)
      const rel = relative(root, resolve(child))
      if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
        throw new Error(`${rootName} child is outside the configured root`)
      }
      return resolve(child)
    },
    assertAllowedUrl(input) {
      if (typeof input !== 'string' || input.trim() === '') throw new Error('navigation requires an explicit URL')
      let url
      try {
        url = new URL(input.trim())
      } catch {
        throw new Error('navigation URL is invalid')
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('navigation scheme is not allowed')
      if (url.username !== '' || url.password !== '') throw new Error('credential-bearing URL is not allowed')
      if (!config.allowedOrigins.includes(url.origin)) throw new Error('navigation origin is not allowed')
      return url.href
    },
  }
  return Object.freeze(policy)
}

/** @type {any} */
let active = null

/** Configure the module policy from apply(ctx, config). Invalid config throws before registration. */
export function configure(value) {
  active = createPolicy(value)
  return active
}

/** @returns {boolean} whether an explicit policy was configured. */
export function isConfigured() {
  return active !== null
}

/** @returns {any} the active policy, or an env-backed compatibility policy. */
function current() {
  if (active !== null) return active
  const env = {}
  for (const [key, name] of Object.entries(ENV_DIRS)) env[key] = process.env[name]
  env.allowedOrigins = process.env.DSH_INNER_BROWSER_ALLOWED_ORIGINS ?? 'http://127.0.0.1:3191'
  return createPolicy(env)
}

/** @param {string} name - env name. @returns {string} absolute configured dir. */
export function requiredDir(name) {
  return current().requiredDir(name)
}

/** Assert a child directory stays under the configured state root. */
export function assertInside(rootName, child) {
  return current().assertInside(rootName, child)
}

/** Validate one URL against the explicit origin allowlist. @returns {string} normalized href. */
export function assertAllowedUrl(value) {
  return current().assertAllowedUrl(value)
}

/** Decide one Document request before the network is used. */
export function decideDocumentRequest(value) {
  try {
    return { action: 'continue', url: assertAllowedUrl(value) }
  } catch (error) {
    return { action: 'fail', url: String(value ?? ''), reason: String(error?.message ?? error) }
  }
}

/** Decide a REST /sidecar/open body before any sidecar call. */
export function decideRestOpen(body) {
  const value = body !== null && typeof body === 'object' ? body : {}
  if (value.headless !== undefined && value.headless !== true) {
    return { action: 'fail', reason: 'windowed browser mode is not allowed' }
  }
  const address = String(value.url ?? '')
  if (address === '') return { action: 'continue', url: '' }
  try {
    return { action: 'continue', url: assertAllowedUrl(address) }
  } catch (error) {
    return { action: 'fail', reason: String(error?.message ?? error) }
  }
}

/** This build is always headless; any attempt to request windowed mode is refused. */
export function assertHeadless(value) {
  if (value !== undefined && value !== true) throw new Error('windowed browser mode is not allowed')
  return true
}

/** This build never starts Flash, regardless of env or saved state. */
export function assertFlashDisabled(value) {
  if (value === true) throw new Error('flash mode is not allowed')
  return false
}
