import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { PAGE_META, SITE_URL } from '../src/seo/pageMeta.js'

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)))
const distDir = path.join(root, 'dist')

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function setMetaAttr(html, attribute, key, content) {
  const pattern = new RegExp(`<meta\\s+${attribute}="${key}"[\\s\\S]*?>`, 'i')
  const tag = `<meta ${attribute}="${key}" content="${escapeHtml(content)}" />`
  if (pattern.test(html)) return html.replace(pattern, tag)
  return html.replace('</head>', `  ${tag}\n</head>`)
}

function applyMeta(html, route, meta) {
  let out = html
  const canonical = `${SITE_URL}${route === '/' ? '/' : route}`

  out = out.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(meta.title)}</title>`)
  out = out.replace(
    /<meta\s+name="description"[\s\S]*?>/i,
    `<meta name="description" content="${escapeHtml(meta.description)}" />`
  )
  out = out.replace(/\s*<meta\s+name="robots"[\s\S]*?>/gi, '')
  out = out.replace(
    /(<meta\s+name="description"[\s\S]*?>)/i,
    `$1\n  <meta name="robots" content="${meta.indexable ? 'index, follow' : 'noindex, follow'}" />`
  )
  out = out.replace(/\s*<link\s+rel="canonical"[\s\S]*?>/gi, '')
  out = out.replace(
    /(<meta\s+name="robots"[\s\S]*?>)/i,
    `$1\n  <link rel="canonical" href="${escapeHtml(canonical)}" />`
  )

  out = setMetaAttr(out, 'property', 'og:title', meta.title)
  out = setMetaAttr(out, 'property', 'og:description', meta.description)
  out = setMetaAttr(out, 'property', 'og:url', canonical)
  out = setMetaAttr(out, 'name', 'twitter:title', meta.title)
  out = setMetaAttr(out, 'name', 'twitter:description', meta.description)

  if (route !== '/') {
    out = out.replace(/\s*<script\s+type="application\/ld\+json"[\s\S]*?<\/script>/gi, '')
  }

  return out
}

function createStorageShim() {
  const store = new Map()
  return {
    getItem: (key) => (store.has(String(key)) ? store.get(String(key)) : null),
    setItem: (key, value) => { store.set(String(key), String(value)) },
    removeItem: (key) => { store.delete(String(key)) },
    clear: () => { store.clear() },
    key: (index) => Array.from(store.keys())[index] ?? null,
    get length() { return store.size },
  }
}

function installWindowShim(route) {
  const previous = globalThis.window
  const href = `${SITE_URL}${route === '/' ? '/' : route}`
  globalThis.window = {
    location: { pathname: route, search: '', hash: '', origin: SITE_URL, href },
    innerWidth: 1440,
    innerHeight: 900,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
    scrollTo() {},
    open() { return null },
  }
  return () => {
    if (typeof previous === 'undefined') {
      delete globalThis.window
    } else {
      globalThis.window = previous
    }
  }
}

async function buildLandingHeadInjections() {
  const assetsDir = path.join(distDir, 'assets')
  const files = await fs.readdir(assetsDir)
  const landingCss = files.filter((file) => /^Landing-.*\.css$/i.test(file))
  const ordered = []

  for (const file of landingCss) {
    const content = await fs.readFile(path.join(assetsDir, file), 'utf8')
    const isHeroOverride = content.includes('.ws-clay-hero')
    ordered.push({ content, isHeroOverride })
  }

  // Ensure base Landing.css loads before HeroShowcase.css overrides.
  ordered.sort((a, b) => Number(a.isHeroOverride) - Number(b.isHeroOverride))
  const inlineStyles = ordered
    .map(({ content }) => `  <style>${content}</style>`)
    .join('\n')
  const heroPreload = '  <link rel="preload" as="image" href="/hero-banner.webp" type="image/webp" fetchpriority="high" />'
  return [heroPreload, inlineStyles].filter(Boolean).join('\n')
}

async function main() {
  const baseHtml = await fs.readFile(path.join(distDir, 'index.html'), 'utf8')
  const landingHeadInjections = await buildLandingHeadInjections()

  // Some page code reads browser storage during render. Give the build process
  // empty storage so pre-rendering can render those pages without a browser.
  for (const key of ['sessionStorage', 'localStorage']) {
    try {
      if (typeof globalThis[key] === 'undefined') globalThis[key] = createStorageShim()
    } catch {
      // Ignore read-only globals in the build runtime.
    }
  }

  const vite = await createServer({
    root,
    appType: 'custom',
    logLevel: 'error',
    server: { middlewareMode: true },
  })

  try {
    const { renderPage } = await vite.ssrLoadModule('/src/entry-server.jsx')

    for (const [route, meta] of Object.entries(PAGE_META)) {
      const restoreWindow = route === '/billing/new' ? installWindowShim(route) : null
      let rendered = ''
      try {
        rendered = renderPage(route)
      } finally {
        restoreWindow?.()
      }
      if (!rendered) throw new Error(`No HTML body rendered for ${route}`)

      let html = applyMeta(baseHtml, route, meta)
        .replace('<div id="root"></div>', `<div id="root">${rendered}</div>`)
      if (route === '/' && landingHeadInjections) {
        html = html.replace('</head>', `${landingHeadInjections}\n</head>`)
      }
      await fs.writeFile(path.join(distDir, meta.file), html, 'utf8')
      console.log(`[prerender] ${route} -> dist/${meta.file}`)
    }
  } finally {
    await vite.close()
  }
}

await main()
