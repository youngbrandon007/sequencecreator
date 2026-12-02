import { splitPeople } from './people'

export type ActRow = {
  title: string
  event: string
  people: string[]
  percentage: string
  line: number
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string }

export type SessionBackup = {
  version: 1
  people: { id: string; name: string }[]
  events: { id: string; name: string }[]
  entries: {
    id: string
    name: string
    event: string
    eventId: string
    people: string[]
    percentage: string
  }[]
  show: { id: string; entryId: string }[]
  livePosition: number
}

function fail<T>(error: string): ParseResult<T> {
  return { ok: false, error }
}

/** RFC-style CSV. A leading Excel BOM is ignored. Blank rows are dropped. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < src.length; i++) {
    const char = src[i]!
    if (quoted) {
      if (char === '"') {
        if (src[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          quoted = false
        }
      } else {
        cell += char
      }
      continue
    }
    if (char === '"') quoted = true
    else if (char === ',') {
      row.push(cell)
      cell = ''
    } else if (char === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else {
      cell += char
    }
  }
  if (cell.length || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((cells) => cells.some((cell) => cell.trim()))
}

function csvCell(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`
  return value
}

export function toCsv(rows: string[][]): string {
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\n')}\n`
}

function linesOf(text: string): { line: number; text: string }[] {
  return text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((text, index) => ({ line: index + 1, text: text.trim() }))
    .filter((row) => row.text)
}

export function parsePeople(text: string, source: 'paste' | 'file'): ParseResult<string[]> {
  if (source === 'file' || looksLikeCsvHeader(text, ['name'])) {
    const rows = parseCsv(text)
    if (!rows.length) return fail('Nothing to import.')
    const start = rows[0]![0]?.trim().toLowerCase() === 'name' ? 1 : 0
    const names: string[] = []
    for (let i = start; i < rows.length; i++) {
      const name = rows[i]![0]?.trim() ?? ''
      if (!name) return fail(`Line ${i + 1} has no name.`)
      names.push(name)
    }
    if (!names.length) return fail('Nothing to import.')
    return { ok: true, value: names }
  }
  const names: string[] = []
  for (const row of linesOf(text)) {
    for (const part of row.text.split(',')) {
      const name = part.trim()
      if (name) names.push(name)
    }
  }
  if (!names.length) return fail('Nothing to import.')
  return { ok: true, value: names }
}

export function parseEvents(text: string, source: 'paste' | 'file'): ParseResult<string[]> {
  if (source === 'file' || looksLikeCsvHeader(text, ['name'])) {
    const rows = parseCsv(text)
    if (!rows.length) return fail('Nothing to import.')
    const start = rows[0]![0]?.trim().toLowerCase() === 'name' ? 1 : 0
    const names: string[] = []
    for (let i = start; i < rows.length; i++) {
      const name = rows[i]![0]?.trim() ?? ''
      if (!name) return fail(`Line ${i + 1} has no name.`)
      names.push(name)
    }
    if (!names.length) return fail('Nothing to import.')
    return { ok: true, value: names }
  }
  const names = linesOf(text).map((row) => row.text)
  if (!names.length) return fail('Nothing to import.')
  return { ok: true, value: names }
}

function looksLikeCsvHeader(text: string, columns: string[]): boolean {
  const first = text.replace(/^\uFEFF/, '').split(/\r?\n/).find((line) => line.trim())
  if (!first) return false
  const cells = first.split(',').map((cell) => cell.trim().toLowerCase().replace(/^"|"$/g, ''))
  return columns.every((column, index) => cells[index] === column)
}

/** `Title | Event — person, person`, or just `Event — person, person`. */
export function parseActLine(raw: string, line: number): ParseResult<ActRow> {
  let rest = raw.trim()
  let title = ''
  const pipe = rest.indexOf(' | ')
  if (pipe !== -1) {
    title = rest.slice(0, pipe).trim()
    rest = rest.slice(pipe + 3).trim()
  }
  const dash = rest.match(/^\s*[—–-]\s/) ?? rest.match(/\s[—–-]\s/)
  let event = rest
  let peopleRaw = ''
  if (dash && dash.index !== undefined) {
    event = rest.slice(0, dash.index).trim()
    peopleRaw = rest.slice(dash.index + dash[0].length).trim()
  }
  if (!event) return fail(`Line ${line} has no event.`)
  return {
    ok: true,
    value: { title, event, people: splitPeople(peopleRaw), percentage: '', line },
  }
}

function actsFromCsv(
  text: string,
  columns: { title: number; event: number; people: number; percentage: number },
  header: string[],
): ParseResult<ActRow[]> {
  const rows = parseCsv(text)
  if (!rows.length) return fail('Nothing to import.')
  const start = looksLikeCsvHeader(rows[0]!.join(','), header) ? 1 : 0
  if (start === rows.length) return fail('Nothing to import.')
  const acts: ActRow[] = []
  for (let i = start; i < rows.length; i++) {
    const cells = rows[i]!
    const event = cells[columns.event]?.trim() ?? ''
    if (!event) return fail(`Line ${i + 1} has no event.`)
    const percentage = (cells[columns.percentage] ?? '').trim().replace(/%$/, '').trim()
    acts.push({
      title: cells[columns.title]?.trim() ?? '',
      event,
      people: splitPeople(cells[columns.people] ?? ''),
      percentage,
      line: i + 1,
    })
  }
  return { ok: true, value: acts }
}

export function parseEntries(text: string, source: 'paste' | 'file'): ParseResult<ActRow[]> {
  if (looksLikeCsvHeader(text, ['order', 'title', 'event', 'people'])) {
    return fail('This looks like a show file. Use it on the Show page.')
  }
  if (source === 'file' || looksLikeCsvHeader(text, ['title', 'event', 'people'])) {
    return actsFromCsv(
      text,
      { title: 0, event: 1, people: 2, percentage: 3 },
      ['title', 'event', 'people'],
    )
  }
  const acts: ActRow[] = []
  for (const row of linesOf(text)) {
    const parsed = parseActLine(row.text, row.line)
    if (!parsed.ok) return parsed
    acts.push(parsed.value)
  }
  if (!acts.length) return fail('Nothing to import.')
  return { ok: true, value: acts }
}

export function parseShow(text: string, source: 'paste' | 'file'): ParseResult<ActRow[]> {
  if (looksLikeCsvHeader(text, ['title', 'event', 'people']) && !looksLikeCsvHeader(text, ['order', 'title', 'event', 'people'])) {
    return fail('This looks like an entries file. Use it on the Entries page.')
  }
  if (source === 'file' || looksLikeCsvHeader(text, ['order', 'title', 'event', 'people'])) {
    return actsFromCsv(
      text,
      { title: 1, event: 2, people: 3, percentage: -1 },
      ['order', 'title', 'event', 'people'],
    )
  }
  const acts: ActRow[] = []
  for (const row of linesOf(text)) {
    const parsed = parseActLine(row.text, row.line)
    if (!parsed.ok) return parsed
    acts.push(parsed.value)
  }
  if (!acts.length) return fail('Nothing to import.')
  return { ok: true, value: acts }
}

const ACT_RULES = `Rules:
- Reply with only the reformatted text. No title, no bullets, no numbering, and no code fence.
- One act per line.
- Each line is the event, then " — " (space, em dash, space), then the people separated by commas.
- If an act has a title, put the title first, then " | ", then the event and people.
- An act with nobody in it is just the event name.
- Keep names and event names as written.

Examples:
Pairs — Morgan, Casey
Friday finale | Traveler — Alex, Jordan, Taylor
Singles`

export function aiPrompt(kind: 'people' | 'events' | 'entries' | 'show'): string {
  if (kind === 'people') {
    return `Rewrite the names below so they can be pasted into a people list.

Rules:
- Reply with only the names. No title, no bullets, and no code fence.
- One person per line.
- Keep each name as written. Drop blank lines and repeated names.

If nothing is written under Source yet, ask me to paste the names. After I do, reply with only the reformatted list.

Source:
`
  }
  if (kind === 'events') {
    return `Rewrite the names below so they can be pasted into an event list.

Rules:
- Reply with only the event names. No title, no bullets, and no code fence.
- One event per line.
- Keep each name as written, including spaces.

If nothing is written under Source yet, ask me to paste the events. After I do, reply with only the reformatted list.

Source:
`
  }
  const lead =
    kind === 'show'
      ? 'Rewrite the acts below, in the same order, so they can be pasted in as a show lineup.'
      : 'Rewrite the acts below so they can be pasted in as a list of acts.'
  return `${lead}

${ACT_RULES}

If nothing is written under Source yet, ask me to paste the acts. After I do, reply with only the reformatted list.

Source:
`
}

export function peopleCsv(names: string[]): string {
  return toCsv([['name'], ...names.map((name) => [name])])
}

export function eventsCsv(names: string[]): string {
  return toCsv([['name'], ...names.map((name) => [name])])
}

export function actText(act: Pick<ActRow, 'title' | 'event' | 'people'>): string {
  const body = act.people.length ? `${act.event} — ${act.people.join(', ')}` : act.event
  return act.title.trim() ? `${act.title.trim()} | ${body}` : body
}

export function entriesCsv(acts: ActRow[]): string {
  return toCsv([
    ['title', 'event', 'people', 'percentage'],
    ...acts.map((act) => [act.title, act.event, act.people.join('; '), act.percentage]),
  ])
}

export function showCsv(acts: ActRow[]): string {
  return toCsv([
    ['order', 'title', 'event', 'people'],
    ...acts.map((act, index) => [String(index + 1), act.title, act.event, act.people.join('; ')]),
  ])
}

function stringList(value: unknown, label: string): ParseResult<string[]> {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    return fail(`The backup's ${label} list is unreadable.`)
  }
  return { ok: true, value }
}

export function parseBackup(text: string): ParseResult<SessionBackup> {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return fail('This is not a backup file.')
  }
  if (!data || typeof data !== 'object') return fail('This is not a backup file.')
  const record = data as Record<string, unknown>
  if (record.version !== 1) return fail('This backup is from a newer version of the app.')
  if (!Array.isArray(record.people) || !Array.isArray(record.events) || !Array.isArray(record.entries) || !Array.isArray(record.show)) {
    return fail('This backup is missing part of the session.')
  }

  const people: SessionBackup['people'] = []
  for (const item of record.people) {
    if (!item || typeof item !== 'object') return fail('This backup has a broken person.')
    const row = item as Record<string, unknown>
    if (typeof row.name !== 'string' || !row.name.trim()) return fail('This backup has a person with no name.')
    people.push({ id: typeof row.id === 'string' && row.id ? row.id : '', name: row.name })
  }

  const events: SessionBackup['events'] = []
  for (const item of record.events) {
    if (!item || typeof item !== 'object') return fail('This backup has a broken event.')
    const row = item as Record<string, unknown>
    if (typeof row.name !== 'string' || !row.name.trim()) return fail('This backup has an event with no name.')
    events.push({ id: typeof row.id === 'string' && row.id ? row.id : '', name: row.name })
  }

  const entryIds = new Set<string>()
  const entries: SessionBackup['entries'] = []
  for (const item of record.entries) {
    if (!item || typeof item !== 'object') return fail('This backup has a broken act.')
    const row = item as Record<string, unknown>
    const peopleList = stringList(row.people, 'act people')
    if (!peopleList.ok) return peopleList
    const id = typeof row.id === 'string' && row.id ? row.id : ''
    if (id && entryIds.has(id)) return fail('This backup repeats an act id.')
    if (id) entryIds.add(id)
    entries.push({
      id,
      name: typeof row.name === 'string' ? row.name : '',
      event: typeof row.event === 'string' ? row.event : '',
      eventId: typeof row.eventId === 'string' ? row.eventId : '',
      people: peopleList.value,
      percentage: typeof row.percentage === 'string' ? row.percentage : '',
    })
  }

  const show: SessionBackup['show'] = []
  for (const item of record.show) {
    if (!item || typeof item !== 'object') return fail('This backup has a broken show slot.')
    const row = item as Record<string, unknown>
    if (typeof row.entryId !== 'string' || !entryIds.has(row.entryId)) {
      return fail('This backup has a show slot pointing at a missing act.')
    }
    show.push({ id: typeof row.id === 'string' && row.id ? row.id : '', entryId: row.entryId })
  }

  const livePosition = typeof record.livePosition === 'number' && Number.isFinite(record.livePosition)
    ? Math.max(0, Math.floor(record.livePosition))
    : 0

  return { ok: true, value: { version: 1, people, events, entries, show, livePosition } }
}
