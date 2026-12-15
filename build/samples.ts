import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

// Two fictional handouts for "用示例 PDF 试试". Hand-written PDF 1.4 with the standard
// fonts and no timestamps or compression, so the bytes and the source fingerprint
// stay the same across builds and Node.js versions.

const pageWidth = 595
const pageHeight = 842
const left = 56
const right = 539

type Font = 'F1' | 'F2' | 'F3' | 'F4' | 'F5'
const baseFonts: Record<Font, string> = {
  F1: 'Helvetica', F2: 'Helvetica-Bold', F3: 'Times-Roman', F4: 'Times-Italic', F5: 'Symbol',
}

// AFM advance widths for ASCII 32–126.
const widths: Partial<Record<Font, number[]>> = {
  F1: table(`278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 ${'556 '.repeat(10)}
    278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667
    611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833
    556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584`),
  F2: table(`278 333 474 556 556 889 722 238 333 333 389 584 278 333 278 278 ${'556 '.repeat(10)}
    333 333 584 584 584 611 975 722 722 722 722 667 611 778 722 278 556 722 611 833 722 778 667 778 722 667
    611 722 667 944 667 667 611 333 278 333 584 556 333 556 611 556 611 556 333 611 611 278 278 556 278 889
    611 611 611 611 389 556 333 611 556 778 556 556 500 389 280 389 584`),
  F3: table(`250 333 408 500 500 833 778 180 333 333 500 564 250 333 250 278 ${'500 '.repeat(10)}
    278 278 564 564 564 444 921 722 667 667 722 611 556 722 722 333 389 722 611 889 722 722 556 722 667 556
    611 722 722 944 722 722 611 333 278 333 469 500 333 444 500 444 500 444 333 500 500 278 278 500 278 778
    500 500 500 500 333 389 278 500 500 722 500 500 444 480 200 480 541`),
  F4: table(`250 333 420 500 500 833 778 214 333 333 500 675 250 333 250 278 ${'500 '.repeat(10)}
    333 333 675 675 675 500 920 611 611 667 722 611 611 722 722 333 444 667 556 833 667 722 611 722 611 500
    556 722 611 833 611 556 556 389 278 389 422 500 333 500 500 444 500 444 278 500 500 278 278 444 278 722
    500 500 500 500 389 389 278 500 444 667 444 444 389 400 275 400 541`),
}
const extra: Record<string, { code: string; width: Partial<Record<Font, number>> }> = {
  '•': { code: '\\225', width: { F1: 350, F2: 350, F3: 350, F4: 350 } },
  '’': { code: '\\222', width: { F1: 222, F2: 278, F3: 333, F4: 333 } },
}

function table(text: string) {
  const values = text.trim().split(/\s+/).map(Number)
  if (values.length !== 95) throw new Error('Bad sample font table')
  return values
}

function measure(text: string, font: Font, size: number, spacing = 0) {
  const table = widths[font]
  if (!table) throw new Error(`No metrics for ${font}`)
  let units = 0
  for (const ch of text) units += extra[ch]?.width[font] ?? table[ch.charCodeAt(0) - 32]
  return units * size / 1000 + spacing * [...text].length
}

function literal(text: string) {
  let out = ''
  for (const ch of text) {
    if (ch === '(' || ch === ')' || ch === '\\') out += '\\' + ch
    else if (extra[ch]) out += extra[ch].code
    else if (ch >= ' ' && ch <= '~') out += ch
    else throw new Error(`Unsupported sample character: ${ch}`)
  }
  return `(${out})`
}

const num = (n: number) => String(Math.round(n * 100) / 100)
function rgb(hex: string) {
  return [1, 3, 5].map(i => num(parseInt(hex.slice(i, i + 2), 16) / 255)).join(' ')
}

const ink = '#10304a'
const muted = '#5d6b79'
const faint = '#8a96a3'
const rule = '#dde3e8'

/** Drawing in points with a top-left origin, like the screen. */
class Page {
  readonly ops: string[] = []

  rect(x: number, y: number, w: number, h: number, fill: string) {
    this.ops.push(`${rgb(fill)} rg ${num(x)} ${num(pageHeight - y - h)} ${num(w)} ${num(h)} re f`)
  }

  line(x1: number, y1: number, x2: number, y2: number, color: string, width = 0.8, dash = '') {
    this.ops.push(`${rgb(color)} RG ${num(width)} w [${dash}] 0 d ${num(x1)} ${num(pageHeight - y1)} m ${num(x2)} ${num(pageHeight - y2)} l S`)
  }

  polyline(points: [number, number][], color: string, width: number) {
    const [first, ...rest] = points
    this.ops.push(`${rgb(color)} RG ${num(width)} w [] 0 d 1 j 1 J ${num(first[0])} ${num(pageHeight - first[1])} m ` +
      rest.map(([x, y]) => `${num(x)} ${num(pageHeight - y)} l`).join(' ') + ' S')
  }

  area(points: [number, number][], baseline: number, fill: string) {
    const [first] = points
    const last = points[points.length - 1]
    this.ops.push(`${rgb(fill)} rg ${num(first[0])} ${num(pageHeight - baseline)} m ` +
      points.map(([x, y]) => `${num(x)} ${num(pageHeight - y)} l`).join(' ') +
      ` ${num(last[0])} ${num(pageHeight - baseline)} l h f`)
  }

  polygon(points: [number, number][], fill: string) {
    this.ops.push(`${rgb(fill)} rg ` + points.map(([x, y], i) => `${num(x)} ${num(pageHeight - y)} ${i ? 'l' : 'm'}`).join(' ') + ' h f')
  }

  circle(cx: number, cy: number, r: number, fill: string) {
    const k = r * 0.5523
    const y = pageHeight - cy
    this.ops.push(`${rgb(fill)} rg ${num(cx + r)} ${num(y)} m ` +
      `${num(cx + r)} ${num(y + k)} ${num(cx + k)} ${num(y + r)} ${num(cx)} ${num(y + r)} c ` +
      `${num(cx - k)} ${num(y + r)} ${num(cx - r)} ${num(y + k)} ${num(cx - r)} ${num(y)} c ` +
      `${num(cx - r)} ${num(y - k)} ${num(cx - k)} ${num(y - r)} ${num(cx)} ${num(y - r)} c ` +
      `${num(cx + k)} ${num(y - r)} ${num(cx + r)} ${num(y - k)} ${num(cx + r)} ${num(y)} c f`)
  }

  /** Mixed fonts on one baseline. `x` is the left edge unless `align` says otherwise. */
  run(x: number, y: number, parts: [string, Font][], size: number, color: string,
    { align = 'left', spacing = 0, max = right - x }: { align?: 'left' | 'right' | 'center'; spacing?: number; max?: number } = {}) {
    let width = 0
    for (const [text, font] of parts) width += font === 'F5' ? 549 * size / 1000 : measure(text, font, size, spacing)
    if (align === 'left' && width > max + 0.5) throw new Error(`Sample text overflows: ${parts.map(p => p[0]).join('')}`)
    const start = align === 'right' ? x - width : align === 'center' ? x - width / 2 : x
    const shown = parts.map(([text, font]) => `/${font} ${num(size)} Tf ${literal(text)} Tj`).join(' ')
    this.ops.push(`BT ${rgb(color)} rg ${num(spacing)} Tc 1 0 0 1 ${num(start)} ${num(pageHeight - y)} Tm ${shown} ET`)
  }

  text(x: number, y: number, text: string, font: Font, size: number, color: string,
    options?: { align?: 'left' | 'right' | 'center'; spacing?: number; max?: number }) {
    this.run(x, y, [[text, font]], size, color, options)
  }

  /** Wraps to the column width and returns the baseline after the last line. */
  paragraph(y: number, text: string, { size = 10.5, leading = 15.5, color = muted, x = left, width = right - left }:
    { size?: number; leading?: number; color?: string; x?: number; width?: number } = {}) {
    let line = ''
    for (const word of text.split(' ')) {
      const next = line ? `${line} ${word}` : word
      if (line && measure(next, 'F1', size) > width) {
        this.text(x, y, line, 'F1', size, color)
        y += leading
        line = word
      } else line = next
    }
    if (line) this.text(x, y, line, 'F1', size, color)
    return y + leading
  }

  header(title: string, tag: string, color: string) {
    this.text(left, 58, title, 'F2', 9, color, { spacing: 0.5 })
    this.text(right, 58, tag, 'F1', 8.5, muted, { align: 'right', spacing: 1 })
    this.line(left, 70, right, 70, rule)
  }

  footer(note: string) {
    this.line(left, 782, right, 782, rule)
    this.text(left, 802, note, 'F4', 10.5, muted)
    this.text(right, 802, 'SAMPLE DATA', 'F1', 8, muted, { align: 'right', spacing: 1 })
    this.text(left, 820, 'Sample handout made for Tidesnip. Places and readings are fictional.', 'F1', 7.5, faint)
  }
}

interface Chart {
  x0: number; x1: number; top: number; bottom: number
  hours: number; step: number; max: number
  height(hour: number): number
  color: string; fill: string
  markers: { hour: number; label: string }[]
}

function chart(page: Page, c: Chart) {
  const x = (hour: number) => c.x0 + (c.x1 - c.x0) * hour / c.hours
  const y = (metres: number) => c.bottom - (c.bottom - c.top) * metres / c.max
  page.text(left, c.top - 16, 'Height (m)', 'F2', 9, ink)
  for (let m = 0; m <= c.max; m++) {
    page.line(c.x0, y(m), c.x1, y(m), m ? '#e7ecf0' : '#c3ccd5', m ? 0.6 : 0.9)
    page.text(c.x0 - 10, y(m) + 3, String(m), 'F1', 8.5, muted, { align: 'right' })
  }
  for (let hour = 0; hour <= c.hours; hour += c.step) {
    page.text(x(hour), c.bottom + 15, `${String(hour).padStart(2, '0')}:00`, 'F1', 8.5, muted, { align: 'center' })
  }
  const points: [number, number][] = []
  for (let i = 0; i <= c.hours * 4; i++) points.push([x(i / 4), y(c.height(i / 4))])
  page.area(points, c.bottom, c.fill)
  page.polyline(points, c.color, 2.2)
  for (const marker of c.markers) {
    const px = x(marker.hour)
    const py = y(c.height(marker.hour))
    page.circle(px, py, 3.6, '#a8461f')
    page.text(px, py - 9, marker.label, 'F2', 10, '#a8461f', { align: 'center' })
  }
}

function tideGuide() {
  const blue = '#1565b5'
  const one = new Page()
  one.header('COASTAL SCIENCE   /   TIDE GUIDE', 'HANDOUT A   •   01', blue)
  one.text(left, 118, 'Why the sea rises and falls', 'F3', 34, ink)
  one.text(left, 146, 'A short guide to reading tide curves for coastal field work.', 'F1', 12.5, muted)
  let y = one.paragraph(184, 'The Moon and the Sun pull on the oceans. As the Earth turns, most coasts pass ' +
    'through two bulges of deeper water each day, so the water level climbs to a high tide and falls back ' +
    'to a low tide roughly every six hours.')
  y = one.paragraph(y + 6, 'The highest point of each cycle is called high water and the lowest point low water. ' +
    'Their heights change from day to day. Around new and full moon the cycle is larger; around the quarter ' +
    'moons it is smaller.')
  chart(one, {
    x0: 84, x1: right, top: y + 34, bottom: y + 170, hours: 24, step: 6, max: 5,
    height: hour => 2.6 + 1.7 * Math.cos(2 * Math.PI * (hour - 3) / 12.42),
    color: blue, fill: '#e2effb',
    markers: [{ hour: 3, label: 'High water' }, { hour: 9.21, label: 'Low water' }],
  })
  y += 214
  one.text(left, y, 'Figure 1. Most coasts see two high waters and two low waters each day.', 'F4', 10.5, muted)
  one.text(left, y + 40, 'Reading a tide curve', 'F2', 13, ink)
  one.paragraph(y + 62, 'Time runs along the bottom and the water height runs up the side. Find a turning ' +
    'point on the curve, then read across to the height scale and down to the clock. Always note the time ' +
    'and the height together, because you will compare them on the next page.')
  one.footer('Heights are measured from the same local reference level.')

  const two = new Page()
  two.header('COASTAL SCIENCE   /   TIDE GUIDE', 'HANDOUT A   •   02', blue)
  two.rect(left, 96, right - left, 140, '#edf5fc')
  two.rect(left, 96, 4, 140, blue)
  two.text(80, 130, '01   /   TIDAL RANGE', 'F2', 10, blue, { spacing: 0.5 })
  two.run(80, 182, [['Tidal range = high tide ', 'F3'], ['-', 'F5'], [' low tide', 'F3']], 30, ink)
  two.text(80, 214, 'Subtract the lower height from the higher one. Keep the units in metres.', 'F1', 11.5, muted)
  two.text(left, 284, 'Worked example', 'F2', 13, ink)
  y = two.paragraph(306, 'At Harbour Point the morning high tide reached 5.1 m and the afternoon low tide ' +
    'fell to 0.9 m. The tidal range is the difference between them: 5.1 m minus 0.9 m, or 4.2 m.')
  // Figure 2: one pole, two water lines and the range between them.
  const high = y + 44
  const low = y + 144
  two.rect(150, high - 24, 10, 150, '#c9d6e2')
  for (let mark = high - 20; mark < low + 20; mark += 10) two.line(160, mark, 166, mark, '#8aa1b6', 0.8)
  two.line(110, high, 420, high, blue, 1.4, '5 3')
  two.line(110, low, 420, low, '#6ea6dc', 1.4, '5 3')
  two.text(428, high + 4, 'high tide', 'F1', 10.5, ink)
  two.text(428, low + 4, 'low tide', 'F1', 10.5, ink)
  two.line(330, high + 6, 330, low - 6, ink, 1.2)
  two.polygon([[330, high], [325, high + 9], [335, high + 9]], ink)
  two.polygon([[330, low], [325, low - 9], [335, low - 9]], ink)
  two.text(340, (high + low) / 2 + 4, 'tidal range', 'F2', 11, ink)
  y = low + 44
  two.text(left, y, 'Figure 2. The range is the vertical distance between the two water lines.', 'F4', 10.5, muted)
  two.text(left, y + 44, 'Common mistakes', 'F2', 13, ink)
  for (const [i, item] of [
    'Mixing a high tide from one day with a low tide from another.',
    'Reading the clock instead of the height scale.',
    'Dropping the units. The answer is a height, so write it in metres.',
  ].entries()) {
    two.text(left + 4, y + 68 + i * 20, '•', 'F1', 10.5, muted)
    two.text(left + 18, y + 68 + i * 20, item, 'F1', 10.5, muted)
  }
  two.footer('Heights are measured from the same local reference level.')
  return pdfFile('Tide Guide', [one, two])
}

function northCove() {
  const teal = '#0b6e6e'
  const page = new Page()
  page.header('COASTAL SCIENCE   /   OBSERVATIONS', 'FIELD STUDIES   •   01', teal)
  page.text(left, 118, 'A morning at North Cove', 'F3', 34, ink)
  page.text(left, 146, 'How much did the water level drop between 06:00 and noon?', 'F1', 12.5, muted)
  chart(page, {
    x0: 84, x1: right, top: 200, bottom: 356, hours: 18, step: 3, max: 5,
    height: hour => 3 + 1.8 * Math.cos(2 * Math.PI * (hour - 6) / 12),
    color: teal, fill: '#dff1ef',
    markers: [{ hour: 6, label: 'High tide' }, { hour: 12, label: 'Low tide' }],
  })
  page.rect(left, 410, right - left, 104, '#eef6f5')
  page.rect(left, 410, 4, 104, teal)
  page.text(78, 438, '02   /   NORTH COVE   •   WATER LEVEL', 'F2', 9.5, teal, { spacing: 0.5 })
  page.text(78, 482, '06:00', 'F1', 12, muted)
  page.text(118, 482, 'High tide', 'F1', 12, muted)
  page.text(212, 484, '4.8 m', 'F3', 24, ink)
  page.line(298, 456, 298, 498, '#b9d3cf', 1)
  page.text(318, 482, '12:00', 'F1', 12, muted)
  page.text(358, 482, 'Low tide', 'F1', 12, muted)
  page.text(446, 484, '1.2 m', 'F3', 24, ink)
  page.text(left, 562, 'Field notes', 'F2', 13, ink)
  const y = page.paragraph(584, 'Readings were taken from the tide pole at the end of the North Cove jetty, ' +
    'every half hour from dawn until early afternoon. The wind was light and the swell was low, so the ' +
    'water surface was steady enough to read to the nearest 0.1 m.')
  page.paragraph(y + 6, 'The two readings in the box are the turning points of the morning: the highest water ' +
    'at 06:00 and the lowest water at 12:00. Use them with the formula from the tide guide to find the range.')
  page.footer('All heights use the same local reference level.')
  return pdfFile('North Cove', [page])
}

function pdfFile(title: string, pages: Page[]) {
  const fonts = Object.keys(baseFonts) as Font[]
  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + fonts.length + i * 2} 0 R`).join(' ')}] >>`,
    `<< /Title ${literal(title)} /Author (Aswaveby) /Subject (Fictional sample handout for Tidesnip) >>`,
    ...fonts.map(font => `<< /Type /Font /Subtype /Type1 /BaseFont /${baseFonts[font]}` +
      (font === 'F5' ? '' : ' /Encoding /WinAnsiEncoding') + ' >>'),
  ]
  const resources = `<< /Font << ${fonts.map((font, i) => `/${font} ${4 + i} 0 R`).join(' ')} >> >>`
  pages.forEach((page, i) => {
    const content = page.ops.join('\n')
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources ${resources} /Contents ${5 + fonts.length + i * 2} 0 R >>`)
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`)
  })
  let out = '%PDF-1.4\n%âãÏÓ\n'
  const offsets = objects.map((body, i) => {
    const offset = out.length
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
    return offset
  })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('') +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

/** Served at /samples/… in development, preview and the published site. */
export async function writeSamples(publicDir: string): Promise<void> {
  const folder = join(publicDir, 'samples')
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'tide-guide.pdf'), tideGuide())
  await writeFile(join(folder, 'north-cove.pdf'), northCove())
}
