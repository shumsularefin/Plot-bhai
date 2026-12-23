/*
 * The sample report: what the XRD, FTIR, UV-Vis, thermal, particle size and SAED tools found for
 * one sample, put together in one document with a single methods section. Nothing is calculated
 * here; each part carries the result lines and the methods paragraph that its own tool wrote.
 */

import { SOFTWARE } from '../software';

export interface ReportTable {
  header: string[];
  rows: string[][];
}

export interface ReportSection {
  title: string;
  lines: string[];
  /** Shown under the lines. */
  table?: ReportTable;
}

/** One technique's contribution to the report. */
export interface ReportPart {
  /** Name of the technique, for example "XRD". */
  tool: string;
  /** The data sets the results come from, by name. */
  data: string[];
  /** True when any of the data is generated example data, not a measurement. */
  example: boolean;
  /** Results in sections, as the tool's own record lists them. */
  results: ReportSection[];
  /** What the saved analysis does not hold, and how to get it, in plain sentences. */
  missing?: string[];
  /** A figure drawn from the saved results, as a standalone SVG document. */
  figure?: { svg: string; caption: string };
  /** The tool's methods paragraph, written from the settings used; empty when there is none yet. */
  methods: string;
}

/** The methods paragraphs of every part, one paragraph per technique, in the order given. */
export function combinedMethods(parts: readonly ReportPart[]): string {
  return parts
    .map((p) => p.methods.trim())
    .filter((text) => text !== '')
    .join('\n\n');
}

/** Names the parts that used generated example data; null when none did. */
export function exampleWarning(parts: readonly ReportPart[]): string | null {
  const names = parts.filter((p) => p.example).map((p) => p.tool);
  return names.length > 0
    ? `${names.join(', ')} used generated example data, not measurements. Do not report those results.`
    : null;
}

const ESTIMATES =
  'Every value below is an estimate from a model; the method and its settings are in the methods section. All processing ran in the browser; nothing was uploaded.';

const bullet = (text: string) => `- ${text.replace(/\n+/g, ' ')}`;

const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\n+/g, ' ');
const row = (cells: readonly string[]) => `| ${cells.map(cell).join(' | ')} |`;

function sectionMarkdown(section: ReportSection): string[] {
  const { title, lines, table } = section;
  return [
    `### ${title}`,
    '',
    ...(lines.length > 0 ? [...lines.map(bullet), ''] : []),
    ...(table
      ? [row(table.header), row(table.header.map(() => '---')), ...table.rows.map(row), '']
      : []),
  ];
}

/** The report as Markdown. `created` is an ISO date-time. */
export function sampleReportMarkdown(
  sample: string,
  parts: readonly ReportPart[],
  created: string,
  checks: readonly ReportSection[] = [],
): string {
  const lines = [
    `# Sample report: ${sample.trim() || 'unnamed sample'}`,
    '',
    `Created ${created} with ${SOFTWARE}.`,
    `Techniques: ${parts.map((p) => p.tool).join(', ') || 'none'}.`,
    ESTIMATES,
    '',
  ];
  const warning = exampleWarning(parts);
  if (warning) lines.push(`Warning: ${warning}`, '');
  for (const part of parts) {
    lines.push(`## ${part.tool}`, '', `Data: ${part.data.join('; ') || 'none'}.`, '');
    for (const section of part.results) lines.push(...sectionMarkdown(section));
    if (part.missing?.length) lines.push('### Missing', '', ...part.missing.map(bullet), '');
    else if (part.results.length === 0) lines.push('No results yet.', '');
    if (part.figure)
      lines.push(`Figure (drawn in the printable HTML report): ${part.figure.caption}`, '');
  }
  if (checks.length > 0)
    lines.push('## Checks between techniques', '', ...checks.flatMap(sectionMarkdown));
  lines.push('## Methods', '', combinedMethods(parts), '');
  return `${lines.join('\n')}\n`;
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const listHtml = (lines: readonly string[]) =>
  lines.length > 0 ? `<ul>${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>` : '';

function sectionHtml({ title, lines, table }: ReportSection): string {
  const cells = (tag: 'td' | 'th', values: readonly string[]) =>
    `<tr>${values.map((v) => `<${tag}>${escapeHtml(v)}</${tag}>`).join('')}</tr>`;
  return `<h3>${escapeHtml(title)}</h3>${listHtml(lines)}${
    table
      ? `<table><thead>${cells('th', table.header)}</thead><tbody>${table.rows.map((r) => cells('td', r)).join('')}</tbody></table>`
      : ''
  }`;
}

const HTML_STYLE =
  'body{font-family:system-ui,sans-serif;max-width:760px;margin:2rem auto;padding:0 1rem;color:#111;line-height:1.6}h1,h2{margin-top:1.6rem}h2,h3{break-after:avoid}ul{padding-left:1.25rem}li{margin:.25rem 0}.warning{border:1px solid #111;padding:.5rem .75rem}table{border-collapse:collapse;font-size:.9rem}th,td{border:1px solid #999;padding:.2rem .5rem;text-align:left}tr,figure{break-inside:avoid}figure{margin:1rem 0}figure svg{max-width:100%;height:auto}figcaption{font-size:.9rem}';

/**
 * The report as one HTML page without scripts or outside files, laid out for printing (from the
 * browser's print window it can also be saved as PDF). `created` is an ISO date-time.
 */
export function sampleReportHtml(
  sample: string,
  parts: readonly ReportPart[],
  created: string,
  checks: readonly ReportSection[] = [],
): string {
  const title = escapeHtml(`Sample report: ${sample.trim() || 'unnamed sample'}`);
  const warning = exampleWarning(parts);
  const sections = parts.map((p) => {
    const rest = p.missing?.length
      ? `<h3>Missing</h3>${listHtml(p.missing)}`
      : p.results.length === 0
        ? '<p>No results yet.</p>'
        : '';
    const figure = p.figure
      ? `<figure>${p.figure.svg.replace(/^<\?xml[^>]*\?>\s*/, '')}<figcaption>${escapeHtml(p.figure.caption)}</figcaption></figure>`
      : '';
    return `<section><h2>${escapeHtml(p.tool)}</h2><p>Data: ${escapeHtml(p.data.join('; ') || 'none')}.</p>${p.results.map(sectionHtml).join('')}${rest}${figure}</section>`;
  });
  if (checks.length > 0)
    sections.push(
      `<section><h2>Checks between techniques</h2>${checks.map(sectionHtml).join('')}</section>`,
    );
  const methods = combinedMethods(parts)
    .split('\n\n')
    .map((text) => `<p>${escapeHtml(text)}</p>`)
    .join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"/><title>${title}</title><style>${HTML_STYLE}</style></head><body><h1>${title}</h1><p>Created ${escapeHtml(created)} with ${escapeHtml(SOFTWARE)}. Techniques: ${escapeHtml(parts.map((p) => p.tool).join(', ') || 'none')}. ${ESTIMATES}</p>${warning ? `<p class="warning"><strong>Warning:</strong> ${escapeHtml(warning)}</p>` : ''}${sections.join('')}<section><h2>Methods</h2>${methods}</section></body></html>`;
}
