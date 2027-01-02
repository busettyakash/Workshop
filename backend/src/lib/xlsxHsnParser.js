import zlib from 'node:zlib'

function normalizeCode(raw, { isNumeric = false } = {}) {
  const str = String(raw ?? '').trim()
  if (!str) return null
  let code
  if (isNumeric) {
    const num = Number(str)
    if (!Number.isFinite(num) || !Number.isInteger(num) || num <= 0) return null
    code = String(num)
  } else {
    code = str.replace(/\D/g, '')
    if (code !== str) return null
  }
  if (code.length === 3 || code.length === 5 || code.length === 7) code = `0${code}`
  return /^\d{4}(\d{2}(\d{2})?)?$/.test(code) ? code : null
}

function decodeXmlEntities(str) {
  return String(str || '').replace(
    /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g,
    (match, entity) => {
      if (entity === 'amp') return '&'
      if (entity === 'lt') return '<'
      if (entity === 'gt') return '>'
      if (entity === 'quot') return '"'
      if (entity === 'apos') return "'"
      if (entity.startsWith('#x')) {
        const cp = Number.parseInt(entity.slice(2), 16)
        return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match
      }
      if (entity.startsWith('#')) {
        const cp = Number.parseInt(entity.slice(1), 10)
        return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match
      }
      return match
    }
  )
}

const MAX_ENTRY_INFLATED_BYTES = 64 * 1024 * 1024
const MAX_TOTAL_INFLATED_BYTES = 128 * 1024 * 1024
const MAX_ZIP_ENTRIES = 100
const MAX_PARSED_ROWS = 100_000

function readZipEntries(buf) {
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('Invalid .xlsx file')
  const cdOffset = buf.readUInt32LE(eocd + 16)
  const cdCount = buf.readUInt16LE(eocd + 10)
  if (cdCount > MAX_ZIP_ENTRIES) {
    throw new Error(`Workbook contains too many ZIP entries (${cdCount} > ${MAX_ZIP_ENTRIES})`)
  }
  const entries = new Map()
  let p = cdOffset
  for (let i = 0; i < cdCount; i += 1) {
    const method = buf.readUInt16LE(p + 10)
    const compSize = buf.readUInt32LE(p + 20)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const cmtLen = buf.readUInt16LE(p + 32)
    const localOffset = buf.readUInt32LE(p + 42)
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8')
    entries.set(name, { method, compSize, localOffset })
    p += 46 + nameLen + extraLen + cmtLen
  }
  let totalInflatedBytes = 0
  const readEntry = (name) => {
    const e = entries.get(name)
    if (!e) return null
    const lNameLen = buf.readUInt16LE(e.localOffset + 26)
    const lExtraLen = buf.readUInt16LE(e.localOffset + 28)
    const dataStart = e.localOffset + 30 + lNameLen + lExtraLen
    const slice = buf.subarray(dataStart, dataStart + e.compSize)
    let out
    if (e.method === 0) {
      if (slice.length > MAX_ENTRY_INFLATED_BYTES) {
        throw new Error('Workbook entry exceeds maximum allowed size')
      }
      out = slice
    } else if (e.method === 8) {
      out = zlib.inflateRawSync(slice, { maxOutputLength: MAX_ENTRY_INFLATED_BYTES })
    } else {
      throw new Error(`Unsupported ZIP method ${e.method}`)
    }
    totalInflatedBytes += out.length
    if (totalInflatedBytes > MAX_TOTAL_INFLATED_BYTES) {
      throw new Error('Expanded workbook exceeds maximum allowed size')
    }
    return out
  }
  return { names: Array.from(entries.keys()), readEntry }
}

function colRefToIndex(ref) {
  const letters = String(ref || '').replace(/[^A-Z]/gi, '').toUpperCase()
  let idx = 0
  for (let i = 0; i < letters.length; i += 1) idx = idx * 26 + ((letters.codePointAt(i) || 64) - 64)
  return Math.max(0, idx - 1)
}

function parseSharedStrings(xml) {
  if (!xml) return []
  const strings = []
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g
  let m
  while ((m = siRe.exec(xml)) !== null) {
    const parts = []
    const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g
    let tm
    while ((tm = tRe.exec(m[1])) !== null) parts.push(decodeXmlEntities(tm[1]))
    strings.push(parts.join(''))
  }
  return strings
}

/**
 * Parse official GST portal HSN_SAC.xlsx Buffer into { code, description, category } entries.
 * sheet1 (HSN_MSTR) -> category 'goods', sheet2 (SAC_MSTR) -> category 'services' (auto-detected by header).
 */
export function parseOfficialHsnXlsxBuffer(buf) {
  const zip = readZipEntries(buf)
  const ssBuf = zip.readEntry('xl/sharedStrings.xml')
  const sharedStrings = parseSharedStrings(ssBuf ? ssBuf.toString('utf8') : '')
  const sheetNames = zip.names.filter(n => /^xl\/worksheets\/sheet\d+\.xml$/i.test(n)).sort((a, b) => a.localeCompare(b))
  const byCode = new Map()

  for (const sheetName of sheetNames) {
    const xml = zip.readEntry(sheetName)?.toString('utf8') || ''
    const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g
    let rm
    let codeIdx = -1
    let descIdx = -1
    let category = sheetName.includes('sheet2') ? 'services' : 'goods'
    let isFirstRow = true

    let rowCount = 0
    while ((rm = rowRe.exec(xml)) !== null) {
      rowCount += 1
      if (rowCount > MAX_PARSED_ROWS) {
        throw new Error(`Workbook exceeds maximum allowed row count (${MAX_PARSED_ROWS})`)
      }
      const cols = []
      const colIsNumeric = []
      const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g
      let cm
      while ((cm = cellRe.exec(rm[1])) !== null) {
        const attrs = cm[1]
        const body = cm[2]
        const refMatch = /\br="([A-Z]+\d+)"/i.exec(attrs)
        const typeMatch = /\bt="([^"]+)"/i.exec(attrs)
        const idx = refMatch ? colRefToIndex(refMatch[1]) : cols.length
        if (!Number.isInteger(idx) || idx < 0 || idx >= 16384) {
          throw new Error('Worksheet cell column reference exceeds Excel maximum (16,384 columns)')
        }
        if (body === undefined) {
          cols[idx] = ''
          colIsNumeric[idx] = false
          continue
        }
        const type = typeMatch ? typeMatch[1] : ''
        let val = ''
        if (type === 'inlineStr') {
          const tParts = []
          const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g
          let tm
          while ((tm = tRe.exec(body)) !== null) tParts.push(decodeXmlEntities(tm[1]))
          val = tParts.join('')
        } else {
          const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/i.exec(body)
          const rawVal = vMatch ? decodeXmlEntities(vMatch[1]) : ''
          val = type === 's' ? (sharedStrings[Number(rawVal)] ?? '') : rawVal
        }
        cols[idx] = String(val).trim()
        colIsNumeric[idx] = type === '' || type === 'n'
      }
      if (cols.length === 0) continue
      if (isFirstRow) {
        isFirstRow = false
        const lower = Array.from({ length: cols.length }, (_, i) => String(cols[i] || '').toLowerCase())
        codeIdx = lower.findIndex(h => h === 'code' || h.includes('hsn_cd') || h.includes('sac_cd') || h === 'hsn' || h === 'sac')
        descIdx = lower.findIndex(h => h.includes('desc') || h === 'name')
        if (codeIdx >= 0 && lower[codeIdx].includes('sac')) category = 'services'
        if (codeIdx >= 0 && descIdx >= 0) continue
        codeIdx = 0
        descIdx = 1
      }
      const code = normalizeCode(cols[codeIdx], { isNumeric: Boolean(colIsNumeric[codeIdx]) })
      const description = String(cols[descIdx] || '').trim()
      if (code && description) {
        byCode.set(code, { code, description, category })
      }
    }
  }
  return Array.from(byCode.values())
}

/**
 * Same parser, plus docProps/core.xml metadata (createdAt, modifiedAt).
 */
export function parseOfficialHsnXlsxWithMeta(buf) {
  const zip = readZipEntries(buf)
  const coreXml = zip.readEntry('docProps/core.xml')?.toString('utf8') || ''
  const createdMatch = /<dcterms:created\b[^>]*>([^<]+)<\/dcterms:created>/i.exec(coreXml)
  const modifiedMatch = /<dcterms:modified\b[^>]*>([^<]+)<\/dcterms:modified>/i.exec(coreXml)
  const rows = parseOfficialHsnXlsxBuffer(buf)
  return {
    rows,
    meta: {
      fileCreatedAt: createdMatch ? createdMatch[1].trim() : null,
      fileModifiedAt: modifiedMatch ? modifiedMatch[1].trim() : null,
    },
  }
}
