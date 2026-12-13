/**
 * DOM building shared by the in-page badge and the popup. Every string from
 * the server is set with `textContent`; nothing is ever parsed as HTML.
 *
 * The launch link is deliberately NOT built here: it belongs to the popup
 * only and must never be injected into a third-party page.
 */

import {
  SCORE_COLORS,
  collapseNote,
  dataGapLabel,
  formatScanTime,
  orderedRisks,
  resultAgeSeconds,
  scoreBand,
  tokenTitle,
} from './format';
import type { ResultSummary } from './types';

export function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** The ThunderCheck shield mark (same paths as ThunderLaunch's logo-icon.svg). */
export function logoMark(doc: Document, size: number): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '96 46 314 404');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const paths: Array<[string, Record<string, string>]> = [
    [
      'M252.9,56.4l146.5,84.5v131.8c0,65.9-59.6,122.1-146.5,166c-86.9-43.9-146.5-100.1-146.5-166V140.9L252.9,56.4z',
      { fill: 'none', stroke: '#ffffff', 'stroke-width': '20', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
    ],
    ['M184.5,151.3H318l-13,32.9h-49.1l-25.3,78.4h-40.7l26.9-78.4H173L184.5,151.3z', { fill: '#a1f3be' }],
    ['M271.4,201.5h37.8l-16,54.5H343L242.9,389.5L269,306h-32.2L271.4,201.5z', { fill: '#a1f3be' }],
  ];
  for (const [d, attributes] of paths) {
    const path = doc.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    for (const [name, value] of Object.entries(attributes)) path.setAttribute(name, value);
    svg.appendChild(path);
  }
  return svg;
}

/** "78" in its band colour, followed by "/100". */
export function scoreElement(doc: Document, score: number, className = 'tc-score'): HTMLElement {
  const wrap = el(doc, 'span', className);
  const value = el(doc, 'span', 'tc-score-value', String(score));
  value.style.color = SCORE_COLORS[scoreBand(score)];
  wrap.append(value, el(doc, 'span', 'tc-score-max', '/100'));
  return wrap;
}

/**
 * Seconds until "Rescan" may be offered for this result (0 = now). The server
 * serves its stored scan until that scan passes its freshness limit
 * (`maxAgeSeconds`), so asking earlier would only return the same result.
 */
export function secondsUntilRescan(summary: ResultSummary, nowMs: number): number {
  return Math.max(0, summary.maxAgeSeconds - resultAgeSeconds(summary, nowMs));
}

/** Whether "Rescan" may be offered for this result now. */
export function canRescan(summary: ResultSummary, nowMs: number): boolean {
  return secondsUntilRescan(summary, nowMs) === 0;
}

/**
 * The body of a result: token, score, result label, top risks, what could not
 * be checked, scan time and disclaimer. Actions and links are added by the caller.
 */
export function resultBody(doc: Document, summary: ResultSummary, disclaimer: string): HTMLElement {
  const body = el(doc, 'div', 'tc-result');

  body.appendChild(el(doc, 'div', 'tc-token', tokenTitle(summary)));

  const line = el(doc, 'div', 'tc-verdict-line');
  const scoreBlock = el(doc, 'div', 'tc-score-block');
  scoreBlock.append(scoreElement(doc, summary.safetyScore, 'tc-score tc-score-large'), el(doc, 'div', 'tc-label', 'Safety Score'));
  const verdict = el(doc, 'div', 'tc-verdict');
  verdict.appendChild(el(doc, 'div', 'tc-verdict-label', summary.verdictLabel));
  const note = collapseNote(summary);
  if (note) verdict.appendChild(el(doc, 'div', 'tc-collapse-note', note));
  line.append(scoreBlock, verdict);
  body.appendChild(line);

  const risks = orderedRisks(summary.topRisks);
  const risksSection = el(doc, 'div', 'tc-section');
  risksSection.appendChild(el(doc, 'div', 'tc-label', summary.riskCount > 0 ? `Risks (${summary.riskCount})` : 'Risks'));
  if (risks.length === 0) {
    risksSection.appendChild(el(doc, 'div', 'tc-muted', 'No risks flagged'));
  } else {
    const list = el(doc, 'ul', 'tc-risks');
    for (const risk of risks) {
      // A warning's dot is coloured by its severity (as the site's Risks panel); a failure is always red.
      const item = el(doc, 'li', `tc-risk tc-risk-${risk.status}${risk.severity ? ` tc-sev-${risk.severity}` : ''}`);
      item.append(el(doc, 'span', 'tc-risk-dot'), el(doc, 'span', 'tc-risk-name', risk.check));
      item.appendChild(el(doc, 'span', 'tc-risk-status', risk.status === 'fail' ? 'Failed' : 'Warning'));
      list.appendChild(item);
    }
    risksSection.appendChild(list);
    const more = summary.riskCount - risks.length;
    if (more > 0) risksSection.appendChild(el(doc, 'div', 'tc-muted', `+${more} more in the full report`));
  }
  body.appendChild(risksSection);

  if (summary.dataGaps.length > 0) {
    body.appendChild(el(doc, 'div', 'tc-gaps', `Could not check: ${summary.dataGaps.map(dataGapLabel).join(', ')}`));
  }

  const scanned = formatScanTime(summary.scannedAt);
  body.appendChild(el(doc, 'div', 'tc-meta', scanned ? `Scanned ${scanned}` : 'Scan time unknown'));
  body.appendChild(el(doc, 'div', 'tc-disclaimer', disclaimer));
  return body;
}

/** A link that opens in a new tab without giving the new page a handle on this one. */
export function externalLink(doc: Document, href: string, text: string, className: string): HTMLAnchorElement {
  const link = el(doc, 'a', className, text);
  link.href = href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}
