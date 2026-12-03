import { splitPeople } from './people'

export type ActRow = {
  event: string
  people: string[]
  percentage: string
  line: number
  /** Show lineup only: runs at the same time as the previous line. */
  withPrevious?: boolean
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string }

export type SessionBackup = {
  version: 1
  people: { id: string; name: string }[]
  events: { id: string; name: string }[]
  entries: {
    id: string
    event: string
    eventId: string
    people: string[]
    percentage: string
  }[]
  show: { id: string; entryId: string; withPrevious?: boolean }[]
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

/**
 * `Event — person, person`, optional leading `＆ ` / `& ` / `+ ` for same-time
 * as the previous show line, or legacy `Title | Event — people` (title ignored).
 */
export function parseActLine(raw: string, line: number): ParseResult<ActRow> {
  let rest = raw.trim()
  let withPrevious = false
  const concurrent = rest.match(/^[＆&+]\s+/)
  if (concurrent) {
    withPrevious = true
    rest = rest.slice(concurrent[0].length).trim()
  }
  const pipe = rest.indexOf(' | ')
  if (pipe !== -1) {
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
    value: {
      event,
      people: splitPeople(peopleRaw),
      percentage: '',
      line,
      ...(withPrevious ? { withPrevious: true } : {}),
    },
  }
}

function togetherFlag(raw: string): boolean {
  return /^(1|true|yes|y)$/i.test(raw.trim())
}

function actsFromCsv(
  text: string,
  columns: {
    event: number
    people: number
    percentage: number
    together?: number
  },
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
    const percentage =
      columns.percentage >= 0
        ? (cells[columns.percentage] ?? '').trim().replace(/%$/, '').trim()
        : ''
    const withPrevious =
      columns.together != null &&
      togetherFlag(cells[columns.together] ?? '')
    acts.push({
      event,
      people: splitPeople(cells[columns.people] ?? ''),
      percentage,
      line: i + 1,
      ...(withPrevious ? { withPrevious: true } : {}),
    })
  }
  return { ok: true, value: acts }
}

function isShowCsv(text: string): boolean {
  return (
    looksLikeCsvHeader(text, ['order', 'event', 'people']) ||
    looksLikeCsvHeader(text, ['order', 'event', 'people', 'together']) ||
    looksLikeCsvHeader(text, ['order', 'title', 'event', 'people'])
  )
}

function isEntriesCsv(text: string): boolean {
  return (
    looksLikeCsvHeader(text, ['event', 'people']) ||
    looksLikeCsvHeader(text, ['title', 'event', 'people'])
  )
}

export function parseEntries(text: string, source: 'paste' | 'file'): ParseResult<ActRow[]> {
  if (isShowCsv(text)) {
    return fail('This looks like a show file. Use it on the Show page.')
  }
  if (source === 'file' || isEntriesCsv(text)) {
    if (looksLikeCsvHeader(text, ['title', 'event', 'people'])) {
      return actsFromCsv(
        text,
        { event: 1, people: 2, percentage: 3 },
        ['title', 'event', 'people'],
      )
    }
    return actsFromCsv(
      text,
      { event: 0, people: 1, percentage: 2 },
      ['event', 'people'],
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
  if (isEntriesCsv(text) && !isShowCsv(text)) {
    return fail('This looks like an entries file. Use it on the Entries page.')
  }
  if (source === 'file' || isShowCsv(text)) {
    if (looksLikeCsvHeader(text, ['order', 'title', 'event', 'people'])) {
      return actsFromCsv(
        text,
        { event: 2, people: 3, percentage: -1 },
        ['order', 'title', 'event', 'people'],
      )
    }
    if (looksLikeCsvHeader(text, ['order', 'event', 'people', 'together'])) {
      return actsFromCsv(
        text,
        { event: 1, people: 2, percentage: -1, together: 3 },
        ['order', 'event', 'people', 'together'],
      )
    }
    return actsFromCsv(
      text,
      { event: 1, people: 2, percentage: -1 },
      ['order', 'event', 'people'],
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

const CAST_SIZE_RULES = `Common event names and typical cast sizes (split into separate acts when the source lists more than one cast):
- Singles: 1 person per act. "Singles: Alex + Jordan" → two Singles lines.
- Pairs: 2 people per act. "2 pairs" or "Pairs: Alex + Jordan    Taylor + Morgan" → two Pairs lines (never one line with 4 people).
- Double Dutch 3 / DD3: 3 people per act.
- Double Dutch 4 / DD4: 4 people per act.
- Group Routine, Big Double Dutch, Traveler, Long Rope: keep everyone listed on that one act.
- If the source only names an act with no cast, output just the event name.
- Prefer these common event names when the source is clear; otherwise keep the event name as written.`

const ACT_FORMAT_RULES = `Format:
- Reply with only the reformatted text. No title, no bullets, no numbering, and no code fence.
- One act per line (one cast / one piece).
- Each line is the event, then " — " (space, em dash, space), then the people separated by commas.
- An act with nobody listed is just the event name.
- Keep people names as written.
- Never merge two separate casts onto one line just because they share an event type.`

const CONCURRENCY_RULES = `Same-time acts (show order only):
- When the source shows two (or more) casts happening together — e.g. "Pairs: Alex + Jordan     Taylor Morgan", or two acts joined with "+" on one cue — output each cast on its own line.
- Prefix every line after the first in that simultaneous group with "＆ " (fullwidth ampersand, then a space) so they share one show number.
- Do NOT use "＆ " merely because two acts are the same event type back-to-back; only when they are meant to run at the same time.
- Ordinary consecutive acts (different cues) get no "＆ " prefix.`

const ACT_EXAMPLES_ENTRIES = `Examples:
Singles — Alex
Pairs — Jordan, Taylor
Pairs — Morgan, Casey
Double Dutch 3 — Riley, Sam, Quinn
Double Dutch 4 — Alex, Jordan, Taylor, Morgan
Group Routine — Alex, Jordan, Taylor, Morgan, Casey, Riley, Sam, Quinn
Big Double Dutch — Casey, Riley, Sam, Quinn
Traveler — Alex, Jordan, Taylor, Morgan, Casey, Riley, Sam, Quinn
Long Rope — Alex, Jordan, Taylor, Morgan`

const ACT_EXAMPLES_SHOW = `Examples:
Singles — Alex
Pairs — Jordan, Taylor
＆ Pairs — Morgan, Casey
Double Dutch 3 — Riley, Sam, Quinn
＆ Double Dutch 3 — Alex, Jordan, Taylor
Singles — Morgan
＆ Singles — Casey
Double Dutch 4 — Riley, Sam, Quinn, Alex
Group Routine — Alex, Jordan, Taylor, Morgan, Casey, Riley, Sam, Quinn
Traveler — Alex, Jordan, Taylor, Morgan, Casey, Riley, Sam, Quinn
Long Rope — Jordan, Taylor, Morgan, Casey`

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
- Prefer common event names when clear: Singles, Pairs, Double Dutch 3, Double Dutch 4, Group Routine, Big Double Dutch, Traveler, Long Rope.

If nothing is written under Source yet, ask me to paste the events. After I do, reply with only the reformatted list.

Source:
`
  }
  if (kind === 'entries') {
    return `Rewrite the acts below so they can be pasted in as a list of acts (the catalog — not the show order).

${ACT_FORMAT_RULES}

${CAST_SIZE_RULES}

${ACT_EXAMPLES_ENTRIES}

If nothing is written under Source yet, ask me to paste the acts. After I do, reply with only the reformatted list.

Source:
`
  }
  return `Rewrite the acts below, in the same order, so they can be pasted in as a show lineup.

${ACT_FORMAT_RULES}

${CAST_SIZE_RULES}

${CONCURRENCY_RULES}

${ACT_EXAMPLES_SHOW}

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

export function actText(
  act: Pick<ActRow, 'event' | 'people'> & { withPrevious?: boolean },
): string {
  const body = act.people.length
    ? `${act.event} — ${act.people.join(', ')}`
    : act.event
  return act.withPrevious ? `＆ ${body}` : body
}

export function entriesCsv(acts: ActRow[]): string {
  return toCsv([
    ['event', 'people', 'percentage'],
    ...acts.map((act) => [act.event, act.people.join('; '), act.percentage]),
  ])
}

export function showCsv(acts: ActRow[]): string {
  let beat = 0
  return toCsv([
    ['order', 'event', 'people', 'together'],
    ...acts.map((act) => {
      if (!act.withPrevious) beat++
      return [
        String(beat),
        act.event,
        act.people.join('; '),
        act.withPrevious ? '1' : '',
      ]
    }),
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
    show.push({
      id: typeof row.id === 'string' && row.id ? row.id : '',
      entryId: row.entryId,
      withPrevious: row.withPrevious === true,
    })
  }

  const livePosition = typeof record.livePosition === 'number' && Number.isFinite(record.livePosition)
    ? Math.max(0, Math.floor(record.livePosition))
    : 0

  return { ok: true, value: { version: 1, people, events, entries, show, livePosition } }
}
