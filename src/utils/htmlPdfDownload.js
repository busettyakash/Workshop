// Build an A4 portrait PDF from a full HTML document in the browser.
// Phones do not respect the print page size. Their print dialog can put a
// phone-width page on a landscape sheet. This renders the same HTML at A4
// width and downloads a ready PDF file instead.

const PAGE_WIDTH_MM = 210
const PAGE_HEIGHT_MM = 297
const PDF_MARGIN_MM = 6
const CSS_PX_PER_MM = 96 / 25.4
// Width of the content area on an A4 page with 6 mm side margins, in CSS px.
const CONTENT_WIDTH_PX = Math.round((PAGE_WIDTH_MM - PDF_MARGIN_MM * 2) * CSS_PX_PER_MM)
const JPEG_QUALITY = 0.92
// Content that is only slightly taller than one page is shrunk to fit one page.
const ONE_PAGE_HEIGHT_LIMIT = 1.08

/**
 * True on phones and small tablets where the print popup uses the mobile layout.
 */
export function isMobileDownloadDevice() {
  if (typeof window === 'undefined') return false
  const narrow = window.matchMedia('(max-width: 860px)').matches
  const mobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '')
  return narrow || mobileUa
}

/**
 * Render a complete HTML document to an A4 portrait PDF Blob.
 */
export async function renderHtmlToA4PdfBlob(html, { fast = false } = {}) {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import('html2canvas'),
    import('jspdf'),
  ])

  const iframe = document.createElement('iframe')
  iframe.setAttribute('aria-hidden', 'true')
  iframe.style.cssText = `position:fixed;left:-10000px;top:0;width:${CONTENT_WIDTH_PX}px;height:1200px;border:0;opacity:0;pointer-events:none;background:#ffffff;`
  document.body.appendChild(iframe)

  try {
    await new Promise((resolve) => {
      iframe.addEventListener('load', resolve, { once: true })
      iframe.srcdoc = html
    })

    const doc = iframe.contentDocument
    if (!doc?.body) return null

    // A phone-width viewport meta must not shrink the layout inside the A4 frame.
    const viewportMeta = doc.querySelector('meta[name="viewport"]')
    if (viewportMeta) viewportMeta.setAttribute('content', `width=${CONTENT_WIDTH_PX}`)

    // The PDF adds its own page margins, so drop the on-screen page card
    // and keep only the A4 content width.
    const fitStyle = doc.createElement('style')
    fitStyle.textContent = `
      html, body {
        width: ${CONTENT_WIDTH_PX}px !important;
        height: auto !important;
        max-width: none !important;
        margin: 0 !important;
        padding: 0 !important;
        background: #ffffff !important;
      }
      .bill-preview-page {
        border: 0 !important;
        border-radius: 0 !important;
        max-width: none !important;
        margin: 0 !important;
      }
    `
    doc.head?.appendChild(fitStyle)

    await doc.fonts?.ready?.catch(() => {})

    const target = doc.body

    // Hide broken or empty images so no broken icon appears in the PDF.
    doc.querySelectorAll('img').forEach((img) => {
      const src = (img.getAttribute('src') || '').trim()
      if (!src || !img.complete || img.naturalWidth === 0) {
        img.style.display = 'none'
      }
    })

    // Measure the body only. The html element always fills the iframe, so using
    // its scrollHeight would include empty space below the content.
    const contentHeight = Math.max(target.scrollHeight, target.offsetHeight, 1)
    iframe.style.height = `${contentHeight}px`

    const renderOpts = {
      scale: fast ? 1.5 : 2,
      useCORS: true,
      backgroundColor: '#ffffff',
      windowWidth: CONTENT_WIDTH_PX,
      windowHeight: contentHeight,
    }
    let canvas = null
    if (!fast) {
      // foreignObjectRendering keeps text spacing exact, but not every browser supports it.
      try {
        canvas = await html2canvas(target, { ...renderOpts, foreignObjectRendering: true })
      } catch {
        canvas = null
      }
    }
    if (!canvas?.width || !canvas?.height) {
      canvas = await html2canvas(target, renderOpts)
    }
    if (!canvas?.width || !canvas?.height) return null

    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
    const usableWidthMm = PAGE_WIDTH_MM - PDF_MARGIN_MM * 2
    const usableHeightMm = PAGE_HEIGHT_MM - PDF_MARGIN_MM * 2
    const fullHeightMm = (canvas.height * usableWidthMm) / canvas.width
    const fitsOnePage = fullHeightMm <= usableHeightMm * ONE_PAGE_HEIGHT_LIMIT

    // Shrink a little if needed so a nearly full invoice stays on one page.
    const imageWidthMm = fitsOnePage && fullHeightMm > usableHeightMm
      ? (usableWidthMm * usableHeightMm) / fullHeightMm
      : usableWidthMm
    const imageHeightMm = (canvas.height * imageWidthMm) / canvas.width
    const imageX = PDF_MARGIN_MM + (usableWidthMm - imageWidthMm) / 2
    const imageData = canvas.toDataURL('image/jpeg', JPEG_QUALITY)

    if (fitsOnePage) {
      pdf.addImage(imageData, 'JPEG', imageX, PDF_MARGIN_MM, imageWidthMm, imageHeightMm, undefined, 'FAST')
    } else {
      for (let yOffset = 0; yOffset < imageHeightMm - 0.5; yOffset += usableHeightMm) {
        if (yOffset > 0) pdf.addPage()
        pdf.addImage(imageData, 'JPEG', imageX, PDF_MARGIN_MM - yOffset, imageWidthMm, imageHeightMm, undefined, 'FAST')
      }
    }

    return pdf.output('blob')
  } finally {
    iframe.remove()
  }
}

/**
 * Trigger a browser file download for a Blob.
 */
export function downloadPdfBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.rel = 'noopener'
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
