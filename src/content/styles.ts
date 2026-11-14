/** Styles of the in-page badge. They live inside its closed shadow root only. */

export const BADGE_CSS = `
:host { all: initial; }
.tc-root, .tc-root * { box-sizing: border-box; }
.tc-root ::selection { background: #4ade80; color: #000000; }
.tc-root {
  font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  font-size: 13px;
  line-height: 1.4;
  color: #ffffff;
  -webkit-font-smoothing: antialiased;
}
.tc-pill, .tc-card {
  background: #020617;
  border: 1px solid #374151;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
}
.tc-pill {
  display: flex;
  align-items: center;
  gap: 6px;
  max-width: min(400px, calc(100vw - 32px));
  min-height: 36px;
  padding: 4px 4px 4px 10px;
  border-radius: 999px;
}
.tc-pill-main {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 2px 4px 2px 0;
  background: transparent;
  border: 0;
  color: #ffffff;
  font: inherit;
  cursor: pointer;
  text-align: left;
}
.tc-brand { font-weight: 700; color: #ffffff; white-space: nowrap; }
.tc-pill-label {
  color: #d1d5db;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
.tc-pill-text { color: #d1d5db; padding: 4px 2px; min-width: 0; }
.tc-score { font-weight: 700; white-space: nowrap; }
.tc-score-max { color: #9ca3af; font-weight: 400; }
.tc-score-large .tc-score-value { font-size: 24px; line-height: 1; }
.tc-card {
  width: min(320px, calc(100vw - 32px));
  max-height: calc(100vh - 32px);
  overflow-y: auto;
  border-radius: 12px;
  padding: 12px;
}
.tc-card-head { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
.tc-spacer { flex: 1; }
.tc-token { font-weight: 700; color: #ffffff; margin-bottom: 8px; overflow-wrap: anywhere; }
.tc-verdict-line { display: flex; align-items: center; gap: 14px; margin-bottom: 10px; }
.tc-score-block { display: flex; flex-direction: column; gap: 2px; }
.tc-verdict-label { font-size: 15px; font-weight: 700; color: #ffffff; }
.tc-collapse-note { color: #d1d5db; font-weight: 600; }
.tc-label { color: #9ca3af; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; }
.tc-section { margin-bottom: 8px; }
.tc-risks { list-style: none; margin: 4px 0 0; padding: 0; }
.tc-risk { display: flex; align-items: center; gap: 8px; padding: 2px 0; color: #d1d5db; }
.tc-risk-dot { width: 8px; height: 8px; border-radius: 999px; flex: none; }
.tc-risk-fail .tc-risk-dot { background: #f87171; }
.tc-risk-warn .tc-risk-dot { background: #fde047; }
.tc-risk-name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.tc-risk-status { color: #9ca3af; font-size: 11px; }
.tc-muted { color: #9ca3af; }
.tc-gaps { color: #d1d5db; margin-bottom: 8px; }
.tc-meta { color: #9ca3af; font-size: 12px; }
.tc-disclaimer { color: #9ca3af; font-size: 12px; margin-top: 2px; }
.tc-actions { display: flex; align-items: center; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
.tc-error { color: #d1d5db; margin-top: 8px; }
.tc-link { color: #4ade80; text-decoration: none; font-weight: 600; white-space: nowrap; }
.tc-link:hover { text-decoration: underline; }
.tc-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 0;
  border-radius: 999px;
  padding: 6px 12px;
  font: inherit;
  cursor: pointer;
  white-space: nowrap;
}
.tc-btn-primary { background: #86efac; color: #000000; font-weight: 700; }
.tc-btn-primary:hover { background: #4ade80; }
.tc-btn-secondary { background: #1f2937; color: #ffffff; font-weight: 600; }
.tc-btn-secondary:hover { background: #374151; }
.tc-btn:disabled { cursor: default; opacity: 0.7; }
.tc-btn:disabled:hover { background: #1f2937; }
.tc-icon-btn {
  flex: none;
  width: 28px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: #9ca3af;
  font: inherit;
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}
.tc-icon-btn:hover { background: #1f2937; color: #ffffff; }
.tc-root button:focus-visible, .tc-root a:focus-visible { outline: 2px solid #4ade80; outline-offset: 2px; }
.tc-spinner {
  width: 12px;
  height: 12px;
  border: 2px solid #9ca3af;
  border-top-color: transparent;
  border-radius: 999px;
  animation: tc-spin 0.8s linear infinite;
}
@keyframes tc-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .tc-spinner { animation: none; } }
`;
