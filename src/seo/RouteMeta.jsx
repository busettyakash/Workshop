import { useEffect } from 'react'
import { useLocation } from 'react-router'
import { PAGE_META, SITE_URL, getPageMeta, normalizePathname } from './pageMeta'

const FALLBACK_META = {
  title: PAGE_META['/'].title,
  description: PAGE_META['/'].description,
}

function setHeadMeta(attribute, key, content) {
  let el = document.head.querySelector(`meta[${attribute}="${key}"]`)
  if (!el) {
    el = document.createElement('meta')
    el.setAttribute(attribute, key)
    document.head.appendChild(el)
  }
  el.setAttribute('content', content)
}

function removeHeadElement(selector) {
  document.head.querySelector(selector)?.remove()
}

function setCanonical(href) {
  let el = document.head.querySelector('link[rel="canonical"]')
  if (!el) {
    el = document.createElement('link')
    el.setAttribute('rel', 'canonical')
    document.head.appendChild(el)
  }
  el.setAttribute('href', href)
}

export default function RouteMeta() {
  const { pathname } = useLocation()

  useEffect(() => {
    const pageMeta = getPageMeta(pathname)
    const meta = pageMeta || FALLBACK_META
    const cleanPath = normalizePathname(pathname)
    const canonical = `${SITE_URL}${cleanPath === '/' ? '/' : cleanPath}`

    let robots = 'noindex, nofollow'
    if (pageMeta) {
      robots = pageMeta.indexable ? 'index, follow' : 'noindex, follow'
    }

    document.title = meta.title
    setHeadMeta('name', 'description', meta.description)
    setHeadMeta('name', 'robots', robots)
    setHeadMeta('property', 'og:title', meta.title)
    setHeadMeta('property', 'og:description', meta.description)
    setHeadMeta('name', 'twitter:title', meta.title)
    setHeadMeta('name', 'twitter:description', meta.description)

    if (pageMeta) {
      setHeadMeta('property', 'og:url', canonical)
      setCanonical(canonical)
    } else {
      removeHeadElement('meta[property="og:url"]')
      removeHeadElement('link[rel="canonical"]')
    }
  }, [pathname])

  return null
}
