import { createHash } from 'node:crypto'
import type { HtmlTagDescriptor, Plugin } from 'vite'

// The page's content security policy: what it may load, run and talk to. Even if a file's name or
// anything else on the page were taken for code, it could not run, and could send nothing away.

/** Every inline script of a page, as the policy names it: by its hash, so no other one can run. */
export function scriptHashes(html: string): string[] {
  return [...html.matchAll(/<script\b([^>]*)>([^]*?)<\/script>/g)]
    .filter(([, attributes]) => !/\ssrc\s*=/.test(attributes))
    .map(([, , code]) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`)
}

/**
 * The page's own files and the file service on this computer, and nothing else. The port of the file
 * service differs at each start, so every port of 127.0.0.1 is allowed; without its secret no answer
 * is given there. In development Vite adds its styles to the page and hears of changes over a socket.
 */
export function policy(development: boolean, hashes: string[] = []): string {
  const rules = {
    'default-src': ["'none'"],
    'script-src': ["'self'", ...hashes],
    'style-src': ["'self'", ...(development ? ["'unsafe-inline'"] : [])],
    'img-src': ["'self'"],
    'font-src': ["'self'"],
    'connect-src': ['http://127.0.0.1:*', ...(development ? ["'self'", 'ws://localhost:5173', 'ws://127.0.0.1:5173'] : [])],
    'base-uri': ["'none'"],
    'form-action': ["'none'"],
  }
  return Object.entries(rules).map(([name, sources]) => `${name} ${sources.join(' ')}`).join('; ')
}

/** Writes the policy into index.html, before anything it is about. */
export function contentPolicy(): Plugin {
  let development = false
  return {
    name: 'content-policy',
    configResolved(config) { development = config.command === 'serve' && !config.isProduction },
    transformIndexHtml: {
      order: 'post',  // after the inline script that the React plugin adds in development
      handler: (html): HtmlTagDescriptor[] => [{
        tag: 'meta', injectTo: 'head-prepend',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: policy(development, scriptHashes(html)) },
      }],
    },
  }
}
