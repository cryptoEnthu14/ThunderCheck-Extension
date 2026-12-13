/**
 * The in-page badge: a small, branded, dismissible element in the bottom-right
 * corner, rendered inside a CLOSED shadow root so the site's CSS cannot reach
 * it and its CSS cannot reach the site. It never covers the page with an
 * overlay and never looks like a browser or OS warning.
 */

import { formatWait } from '../shared/format';
import { canRescan, el, externalLink, logoMark, resultBody, scoreElement, secondsUntilRescan } from '../shared/render';
import type { ResultSummary } from '../shared/types';
import { BADGE_CSS } from './styles';

export type BadgeView =
  | { kind: 'hidden' }
  | {
      kind: 'result';
      summary: ResultSummary;
      disclaimer: string;
      expanded: boolean;
      rescanning: boolean;
      rescanError: string | null;
    }
  | { kind: 'scan'; scanning: boolean }
  | {
      kind: 'message';
      text: string;
      /** A retry button; disabled until `retryAt` (ms) when set. */
      action: { label: string; retryAt: number | null } | null;
      link: { href: string; text: string } | null;
    };

export interface BadgeActions {
  scan(): void;
  rescan(): void;
  retry(): void;
  dismiss(): void;
  toggle(expanded: boolean): void;
}

const HOST_TAG = 'thundercheck-badge';

const HOST_STYLE: Array<[string, string]> = [
  ['all', 'initial'],
  ['position', 'fixed'],
  ['right', '16px'],
  ['bottom', '16px'],
  ['z-index', '2147483647'],
  ['display', 'block'],
];

export class Badge {
  private host: HTMLElement | null = null;
  private container: HTMLElement | null = null;
  private timers: number[] = [];

  constructor(
    private readonly doc: Document,
    private readonly actions: BadgeActions
  ) {}

  render(view: BadgeView): void {
    this.clearTimers();
    if (view.kind === 'hidden') {
      this.host?.remove();
      return;
    }
    const container = this.ensureHost();
    container.replaceChildren(this.build(view));
    this.schedule(view);
  }

  destroy(): void {
    this.clearTimers();
    this.host?.remove();
    this.host = null;
    this.container = null;
  }

  private ensureHost(): HTMLElement {
    if (!this.host || !this.container) {
      const host = this.doc.createElement(HOST_TAG);
      for (const [name, value] of HOST_STYLE) host.style.setProperty(name, value, 'important');
      const root = host.attachShadow({ mode: 'closed' });
      try {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(BADGE_CSS);
        root.adoptedStyleSheets = [sheet];
      } catch {
        const style = this.doc.createElement('style');
        style.textContent = BADGE_CSS;
        root.appendChild(style);
      }
      const container = el(this.doc, 'div', 'tc-root');
      container.addEventListener('click', (event) => this.onClick(event));
      root.appendChild(container);
      this.host = host;
      this.container = container;
    }
    if (!this.host.isConnected) this.doc.documentElement.appendChild(this.host);
    return this.container;
  }

  private onClick(event: Event): void {
    const target = (event.target as Element | null)?.closest?.('[data-tc-action]');
    if (!target || (target as HTMLButtonElement).disabled) return;
    switch (target.getAttribute('data-tc-action')) {
      case 'expand':
        this.actions.toggle(true);
        break;
      case 'collapse':
        this.actions.toggle(false);
        break;
      case 'dismiss':
        this.actions.dismiss();
        break;
      case 'scan':
        this.actions.scan();
        break;
      case 'rescan':
        this.actions.rescan();
        break;
      case 'retry':
        this.actions.retry();
        break;
    }
  }

  private button(text: string, action: string, variant: 'primary' | 'secondary', label?: string): HTMLButtonElement {
    const button = el(this.doc, 'button', `tc-btn tc-btn-${variant}`, text);
    button.type = 'button';
    button.setAttribute('data-tc-action', action);
    if (label) button.setAttribute('aria-label', label);
    return button;
  }

  private iconButton(symbol: string, action: string, label: string): HTMLButtonElement {
    const button = el(this.doc, 'button', 'tc-icon-btn', symbol);
    button.type = 'button';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.setAttribute('data-tc-action', action);
    return button;
  }

  private dismissButton(): HTMLButtonElement {
    return this.iconButton('×', 'dismiss', 'Hide ThunderCheck on this tab');
  }

  private busy(button: HTMLButtonElement, text: string): HTMLButtonElement {
    button.disabled = true;
    button.replaceChildren(el(this.doc, 'span', 'tc-spinner'), this.doc.createTextNode(text));
    return button;
  }

  private build(view: Exclude<BadgeView, { kind: 'hidden' }>): HTMLElement {
    const doc = this.doc;
    if (view.kind === 'result' && view.expanded) return this.card(view);

    const pill = el(doc, 'div', 'tc-pill');
    if (view.kind === 'result') {
      const main = el(doc, 'button', 'tc-pill-main');
      main.type = 'button';
      main.setAttribute('data-tc-action', 'expand');
      main.setAttribute('aria-expanded', 'false');
      main.setAttribute(
        'aria-label',
        `ThunderCheck: Safety Score ${view.summary.safetyScore} out of 100, ${view.summary.verdictLabel}. Show details`
      );
      main.append(
        logoMark(doc, 18),
        el(doc, 'span', 'tc-brand', 'ThunderCheck'),
        scoreElement(doc, view.summary.safetyScore),
        el(doc, 'span', 'tc-pill-label', view.summary.verdictLabel)
      );
      pill.append(main, this.dismissButton());
      return pill;
    }

    pill.appendChild(logoMark(doc, 18));
    if (view.kind === 'scan') {
      const scan = this.button('Scan with ThunderCheck', 'scan', 'secondary');
      pill.appendChild(view.scanning ? this.busy(scan, 'Scanning…') : scan);
    } else {
      pill.appendChild(el(doc, 'span', 'tc-pill-text', view.text));
      if (view.action) pill.appendChild(this.retryButton(view.action));
      if (view.link) pill.appendChild(externalLink(doc, view.link.href, view.link.text, 'tc-link'));
    }
    pill.appendChild(this.dismissButton());
    return pill;
  }

  private retryButton(action: { label: string; retryAt: number | null }): HTMLButtonElement {
    const button = this.button(action.label, 'retry', 'secondary');
    const wait = action.retryAt === null ? 0 : Math.ceil((action.retryAt - Date.now()) / 1000);
    if (wait > 0) {
      button.disabled = true;
      button.textContent = `Try again in ${formatWait(wait)}`;
    }
    return button;
  }

  private card(view: Extract<BadgeView, { kind: 'result' }>): HTMLElement {
    const doc = this.doc;
    const card = el(doc, 'div', 'tc-card');
    card.setAttribute('role', 'region');
    card.setAttribute('aria-label', 'ThunderCheck result');

    const head = el(doc, 'div', 'tc-card-head');
    head.append(logoMark(doc, 20), el(doc, 'span', 'tc-brand', 'ThunderCheck'), el(doc, 'span', 'tc-spacer'));
    const collapse = this.iconButton('–', 'collapse', 'Collapse');
    collapse.setAttribute('aria-expanded', 'true');
    head.append(collapse, this.dismissButton());
    card.appendChild(head);

    card.appendChild(resultBody(doc, view.summary, view.disclaimer));

    const actions = el(doc, 'div', 'tc-actions');
    if (view.summary.reportUrl) actions.appendChild(externalLink(doc, view.summary.reportUrl, 'Full report ↗', 'tc-link'));
    if (view.rescanning) actions.appendChild(this.busy(this.button('Rescan', 'rescan', 'secondary'), 'Scanning…'));
    else if (canRescan(view.summary, Date.now())) actions.appendChild(this.button('Rescan', 'rescan', 'secondary'));
    if (actions.childElementCount > 0) card.appendChild(actions);
    if (view.rescanError) card.appendChild(el(doc, 'div', 'tc-error', view.rescanError));
    return card;
  }

  /** Re-render when "Rescan" becomes available or a retry wait ends. */
  private schedule(view: Exclude<BadgeView, { kind: 'hidden' }>): void {
    const later = (ms: number) => {
      this.timers.push(window.setTimeout(() => this.render(view), Math.max(250, ms)));
    };
    if (view.kind === 'result' && view.expanded && !view.rescanning) {
      const wait = secondsUntilRescan(view.summary, Date.now());
      if (wait > 0) later((wait + 1) * 1000);
    }
    if (view.kind === 'message' && view.action?.retryAt && view.action.retryAt > Date.now()) {
      later(1000);
    }
  }

  private clearTimers(): void {
    for (const timer of this.timers) window.clearTimeout(timer);
    this.timers = [];
  }
}
