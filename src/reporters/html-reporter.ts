import type { ScanResults } from '../scanner/index.js';
import { writeFileSync } from 'fs';

/**
 * Generate a self-contained HTML scan report.
 * Design: forensic evidence dossier — see .impeccable.md
 */
export function generateHtmlReport(results: ScanResults, outputPath: string): void {
  const errorCount = results.summary.bySeverity.error || 0;
  const warningCount = results.summary.bySeverity.warning || 0;
  const infoCount = results.summary.bySeverity.info || 0;
  const categories = Object.keys(results.summary.byCategory).sort();

  const html = `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light dark">
  <title>Scan Report — ${escapeHtml(results.url)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap" rel="stylesheet">
  <style>
    :root {
      /* Neutrals — warm-tinted (alias --gray-* kept for compat) */
      --paper: oklch(0.985 0.008 85);
      --paper-raised: oklch(0.995 0.004 85);
      --ink: oklch(0.22 0.02 55);
      --ink-muted: oklch(0.45 0.015 55);
      --ink-faint: oklch(0.54 0.012 55);
      --rule: oklch(0.88 0.01 85);
      --rule-strong: oklch(0.78 0.015 85);

      --gray-50: var(--paper);
      --gray-100: oklch(0.96 0.008 85);
      --gray-200: var(--rule);
      --gray-300: var(--rule-strong);
      --gray-400: oklch(0.72 0.012 55);
      --gray-500: var(--ink-faint);
      --gray-600: var(--ink-muted);
      --gray-700: oklch(0.38 0.018 55);
      --gray-800: oklch(0.28 0.02 55);
      --gray-900: var(--ink);

      /* Semantic severity */
      --error: oklch(0.52 0.19 25);
      --error-soft: oklch(0.95 0.03 25);
      --error-ink: oklch(0.38 0.14 25);
      --warning: oklch(0.62 0.14 70);
      --warning-soft: oklch(0.96 0.03 85);
      --warning-ink: oklch(0.42 0.1 55);
      --info: oklch(0.52 0.09 240);
      --info-soft: oklch(0.95 0.02 240);
      --info-ink: oklch(0.4 0.08 240);
      --success: oklch(0.52 0.12 155);
      --success-soft: oklch(0.95 0.03 155);

      /* Brand signal — deep teal, not purple */
      --signal: oklch(0.45 0.08 195);
      --signal-soft: oklch(0.94 0.02 195);
      --signal-strong: oklch(0.38 0.09 195);

      --red-50: var(--error-soft);
      --red-500: var(--error);
      --red-600: var(--error);
      --red-900: var(--error-ink);
      --amber-50: var(--warning-soft);
      --amber-500: var(--warning);
      --amber-600: var(--warning);
      --amber-900: var(--warning-ink);
      --blue-50: var(--info-soft);
      --blue-500: var(--info);
      --blue-600: var(--info);
      --green-50: var(--success-soft);
      --green-500: var(--success);
      --green-600: var(--success);

      --space-1: 0.25rem;
      --space-2: 0.5rem;
      --space-3: 0.75rem;
      --space-4: 1rem;
      --space-6: 1.5rem;
      --space-8: 2rem;
      --space-12: 3rem;
      --space-16: 4rem;
      --spacing-1: var(--space-1);
      --spacing-2: var(--space-2);
      --spacing-3: var(--space-3);
      --spacing-4: var(--space-4);
      --spacing-6: var(--space-6);
      --spacing-8: var(--space-8);
      --spacing-12: var(--space-12);
      --spacing-16: var(--space-16);

      --radius-sm: 3px;
      --radius-md: 5px;
      --radius-lg: 8px;
      --radius-xl: 10px;

      --font-sans: "IBM Plex Sans", "Segoe UI", sans-serif;
      --font-mono: "IBM Plex Mono", "SF Mono", "Menlo", monospace;

      --shadow-sm: 0 1px 2px oklch(0.22 0.02 55 / 0.06);
      --shadow-md: 0 4px 12px oklch(0.22 0.02 55 / 0.08);
      --ease-out: cubic-bezier(0.16, 1, 0.3, 1);
      --focus-ring: 0 0 0 2px var(--paper), 0 0 0 4px var(--signal);
    }

    [data-theme="dark"] {
      --paper: oklch(0.18 0.015 240);
      --paper-raised: oklch(0.22 0.015 240);
      --ink: oklch(0.93 0.01 85);
      --ink-muted: oklch(0.72 0.015 85);
      --ink-faint: oklch(0.58 0.012 85);
      --rule: oklch(0.3 0.015 240);
      --rule-strong: oklch(0.38 0.015 240);
      --error-soft: oklch(0.28 0.06 25);
      --warning-soft: oklch(0.28 0.05 70);
      --info-soft: oklch(0.28 0.04 240);
      --success-soft: oklch(0.28 0.04 155);
      --signal-soft: oklch(0.28 0.04 195);
      --shadow-sm: 0 1px 2px oklch(0 0 0 / 0.3);
      --shadow-md: 0 8px 24px oklch(0 0 0 / 0.35);
      --focus-ring: 0 0 0 2px var(--paper), 0 0 0 4px oklch(0.7 0.08 195);
    }

    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

    html { scroll-behavior: smooth; }

    body {
      font-family: var(--font-sans);
      font-size: 14px;
      line-height: 1.55;
      color: var(--ink);
      background:
        radial-gradient(ellipse 80% 50% at 100% -10%, oklch(0.92 0.03 195 / 0.35), transparent 55%),
        radial-gradient(ellipse 60% 40% at 0% 100%, oklch(0.94 0.025 70 / 0.25), transparent 50%),
        var(--paper);
      -webkit-font-smoothing: antialiased;
      min-height: 100vh;
    }

    [data-theme="dark"] body {
      background:
        radial-gradient(ellipse 70% 40% at 100% 0%, oklch(0.28 0.04 195 / 0.4), transparent 50%),
        var(--paper);
    }

    .container {
      max-width: 1180px;
      margin: 0 auto;
      padding: var(--space-8) var(--space-6) var(--space-16);
    }

    /* —— Header —— */
    .masthead {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: var(--space-6);
      padding-bottom: var(--space-6);
      margin-bottom: var(--space-6);
      border-bottom: 1px solid var(--rule);
      flex-wrap: wrap;
    }

    .brand {
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: var(--signal);
      margin-bottom: var(--space-2);
    }

    .masthead h1 {
      font-size: clamp(1.5rem, 2.5vw, 1.85rem);
      font-weight: 600;
      letter-spacing: -0.03em;
      line-height: 1.15;
      color: var(--ink);
      margin-bottom: var(--space-3);
    }

    .url {
      font-family: var(--font-mono);
      font-size: 12px;
      color: var(--ink-muted);
      word-break: break-all;
      margin-bottom: var(--space-1);
    }

    .timestamp {
      font-size: 12px;
      color: var(--ink-faint);
    }

    .masthead-actions {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      flex-shrink: 0;
    }

    /* Theme switch — inspired by uiverse CSS toggles, restrained */
    .theme-switch {
      position: relative;
      width: 2.75rem;
      height: 1.5rem;
      flex-shrink: 0;
    }

    .theme-switch input {
      opacity: 0;
      width: 0;
      height: 0;
      position: absolute;
    }

    .theme-switch .slider {
      position: absolute;
      inset: 0;
      cursor: pointer;
      background: var(--rule-strong);
      border-radius: 999px;
      transition: background 0.25s var(--ease-out);
    }

    .theme-switch .slider::before {
      content: "";
      position: absolute;
      height: 1.1rem;
      width: 1.1rem;
      left: 0.2rem;
      bottom: 0.2rem;
      background: var(--paper-raised);
      border-radius: 50%;
      transition: transform 0.3s var(--ease-out);
      box-shadow: var(--shadow-sm);
    }

    .theme-switch input:checked + .slider {
      background: var(--signal);
    }

    .theme-switch input:checked + .slider::before {
      transform: translateX(1.2rem);
    }

    .theme-switch input:focus-visible + .slider {
      box-shadow: var(--focus-ring);
    }

    .theme-label {
      font-size: 11px;
      font-weight: 500;
      color: var(--ink-faint);
      letter-spacing: 0.04em;
      text-transform: uppercase;
    }

    /* —— Summary strip (one composition, not card grid) —— */
    .summary-strip {
      display: grid;
      grid-template-columns: minmax(140px, 1fr) 2.2fr;
      gap: var(--space-6);
      align-items: stretch;
      margin-bottom: var(--space-8);
      padding: var(--space-5, 1.25rem) 0;
    }

    .summary-hero {
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: var(--space-1);
    }

    .summary-hero .label {
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--ink-faint);
    }

    .summary-hero .value {
      font-size: clamp(2.5rem, 5vw, 3.25rem);
      font-weight: 700;
      letter-spacing: -0.04em;
      line-height: 1;
      color: var(--ink);
    }

    .summary-hero .value.has-issues { color: var(--error); }
    .summary-hero .value.clean { color: var(--success); }

    .summary-hero .meta {
      font-size: 13px;
      color: var(--ink-muted);
      margin-top: var(--space-2);
    }

    .metrics-row {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: var(--space-4);
      border-left: 1px solid var(--rule);
      padding-left: var(--space-6);
    }

    .metric {
      display: flex;
      flex-direction: column;
      gap: var(--space-1);
    }

    .metric-label {
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--ink-faint);
    }

    .metric-value {
      font-size: 1.5rem;
      font-weight: 600;
      letter-spacing: -0.02em;
      color: var(--ink);
      line-height: 1.1;
    }

    .metric.error .metric-value { color: var(--error); }
    .metric.warning .metric-value { color: var(--warning); }
    .metric.info .metric-value { color: var(--info); }

    /* Stacked severity bar */
    .severity-stack {
      margin-top: var(--space-4);
      height: 6px;
      border-radius: 3px;
      overflow: hidden;
      display: flex;
      background: var(--rule);
      grid-column: 1 / -1;
    }

    .severity-stack span {
      height: 100%;
      transition: flex 0.4s var(--ease-out);
    }

    .severity-stack .seg-error { background: var(--error); }
    .severity-stack .seg-warning { background: var(--warning); }
    .severity-stack .seg-info { background: var(--info); }

    /* —— Toolbar / filters —— */
    .toolbar {
      position: sticky;
      top: 0;
      z-index: 20;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-3);
      padding: var(--space-3) var(--space-4);
      margin-bottom: var(--space-6);
      background: color-mix(in oklch, var(--paper-raised) 92%, transparent);
      backdrop-filter: blur(10px);
      border: 1px solid var(--rule);
      border-radius: var(--radius-lg);
      box-shadow: var(--shadow-sm);
    }

    .search-wrap {
      flex: 1 1 200px;
      min-width: 160px;
      position: relative;
    }

    .search-wrap input {
      width: 100%;
      padding: 0.55rem 0.75rem 0.55rem 2rem;
      font: inherit;
      font-size: 13px;
      color: var(--ink);
      background: var(--paper);
      border: 1px solid var(--rule);
      border-radius: var(--radius-md);
      outline: none;
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }

    .search-wrap input:focus {
      border-color: var(--signal);
      box-shadow: var(--focus-ring);
    }

    .search-wrap::before {
      content: "";
      position: absolute;
      left: 0.7rem;
      top: 50%;
      width: 0.65rem;
      height: 0.65rem;
      border: 1.5px solid var(--ink-faint);
      border-radius: 50%;
      transform: translateY(-60%);
      pointer-events: none;
    }

    .search-wrap::after {
      content: "";
      position: absolute;
      left: 1.2rem;
      top: 58%;
      width: 0.35rem;
      height: 1.5px;
      background: var(--ink-faint);
      transform: rotate(45deg);
      pointer-events: none;
    }

    .chip-group {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-2);
      align-items: center;
    }

    .chip {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
      padding: 0.35rem 0.65rem;
      font-size: 12px;
      font-weight: 500;
      color: var(--ink-muted);
      background: transparent;
      border: 1px solid var(--rule);
      border-radius: 999px;
      cursor: pointer;
      transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease, transform 0.15s var(--ease-out);
      user-select: none;
    }

    .chip:hover {
      border-color: var(--rule-strong);
      color: var(--ink);
    }

    .chip:focus-visible {
      outline: none;
      box-shadow: var(--focus-ring);
    }

    .chip[aria-pressed="true"] {
      color: var(--ink);
      border-color: transparent;
      transform: translateY(-1px);
    }

    .chip[data-sev="error"][aria-pressed="true"] {
      background: var(--error-soft);
      color: var(--error-ink);
    }

    .chip[data-sev="warning"][aria-pressed="true"] {
      background: var(--warning-soft);
      color: var(--warning-ink);
    }

    .chip[data-sev="info"][aria-pressed="true"] {
      background: var(--info-soft);
      color: var(--info-ink);
    }

    .chip[data-sev="all"][aria-pressed="true"] {
      background: var(--signal-soft);
      color: var(--signal-strong);
    }

    .chip .count {
      font-variant-numeric: tabular-nums;
      font-size: 11px;
      opacity: 0.75;
    }

    .category-select {
      font: inherit;
      font-size: 12px;
      padding: 0.4rem 0.65rem;
      color: var(--ink);
      background: var(--paper);
      border: 1px solid var(--rule);
      border-radius: var(--radius-md);
      cursor: pointer;
    }

    .category-select:focus-visible {
      outline: none;
      box-shadow: var(--focus-ring);
    }

    .filter-meta {
      font-size: 12px;
      color: var(--ink-faint);
      margin-left: auto;
      font-variant-numeric: tabular-nums;
    }

    /* —— Sections —— */
    .section {
      background: var(--paper-raised);
      border: 1px solid var(--rule);
      border-radius: var(--radius-xl);
      padding: var(--space-6);
      margin-bottom: var(--space-6);
    }

    .section-header {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      margin-bottom: var(--space-5, 1.25rem);
      padding-bottom: var(--space-3);
      border-bottom: 1px solid var(--rule);
    }

    .section-title {
      font-size: 15px;
      font-weight: 600;
      letter-spacing: -0.01em;
    }

    .section-count {
      font-size: 12px;
      color: var(--ink-faint);
      font-weight: 500;
    }

    /* —— Issue table —— */
    .issue-table {
      width: 100%;
      border-collapse: collapse;
    }

    .issue-table thead {
      border-bottom: 1px solid var(--rule);
    }

    .issue-table th {
      text-align: left;
      padding: var(--space-2) var(--space-3);
      font-size: 11px;
      font-weight: 600;
      color: var(--ink-faint);
      text-transform: uppercase;
      letter-spacing: 0.06em;
    }

    .issue-table tbody tr {
      border-bottom: 1px solid color-mix(in oklch, var(--rule) 70%, transparent);
      transition: background-color 0.12s ease, opacity 0.2s ease;
    }

    .issue-table tbody tr:last-child { border-bottom: none; }
    .issue-table tbody tr:hover { background: color-mix(in oklch, var(--signal-soft) 45%, transparent); }
    .issue-table tbody tr.is-hidden { display: none; }
    .issue-table tbody tr.is-selected {
      background: color-mix(in oklch, var(--signal-soft) 70%, transparent);
      outline: 1px solid color-mix(in oklch, var(--signal) 35%, transparent);
      outline-offset: -1px;
    }
    .issue-table tbody tr { cursor: pointer; }

    .row-actions {
      display: inline-flex;
      gap: var(--space-2);
      margin-top: var(--space-2);
      align-items: center;
    }

    .copy-btn {
      font: inherit;
      font-size: 12px;
      font-weight: 500;
      color: var(--ink-muted);
      background: none;
      border: none;
      cursor: pointer;
      text-decoration: underline;
      text-underline-offset: 2px;
      padding: 0;
    }

    .copy-btn:hover { color: var(--signal); }
    .copy-btn:focus-visible { outline: none; box-shadow: var(--focus-ring); border-radius: 2px; }

    .toast {
      position: fixed;
      bottom: 1.25rem;
      right: 1.25rem;
      padding: 0.55rem 0.85rem;
      background: var(--ink);
      color: var(--paper);
      font-size: 12px;
      font-weight: 500;
      border-radius: var(--radius-md);
      box-shadow: var(--shadow-md);
      opacity: 0;
      transform: translateY(8px);
      pointer-events: none;
      transition: opacity 0.2s var(--ease-out), transform 0.2s var(--ease-out);
      z-index: 50;
    }

    .toast.visible {
      opacity: 1;
      transform: translateY(0);
    }

    .issue-table td {
      padding: var(--space-3);
      font-size: 13px;
      vertical-align: top;
    }

    .severity-badge {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
      padding: 0.15rem 0.5rem;
      border-radius: var(--radius-sm);
      font-size: 10px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }

    .severity-badge::before {
      content: "";
      width: 5px;
      height: 5px;
      border-radius: 50%;
      background: currentColor;
    }

    .severity-badge.error {
      background: var(--error-soft);
      color: var(--error-ink);
    }

    .severity-badge.warning {
      background: var(--warning-soft);
      color: var(--warning-ink);
    }

    .severity-badge.info {
      background: var(--info-soft);
      color: var(--info-ink);
    }

    .category-cell {
      font-size: 12px;
      color: var(--ink-muted);
      font-weight: 500;
    }

    .message-cell { color: var(--ink); max-width: 560px; }

    .url-cell {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--ink-faint);
      max-width: 280px;
      word-break: break-all;
    }

    .details-toggle {
      display: inline-block;
      margin-top: var(--space-2);
      padding: 0;
      font: inherit;
      font-size: 12px;
      font-weight: 500;
      color: var(--signal);
      background: none;
      border: none;
      cursor: pointer;
      text-decoration: underline;
      text-underline-offset: 2px;
    }

    .details-toggle:hover { color: var(--signal-strong); }
    .details-toggle:focus-visible { outline: none; box-shadow: var(--focus-ring); border-radius: 2px; }

    .issue-details {
      margin-top: var(--space-2);
      padding: var(--space-3);
      background: var(--paper);
      border: 1px solid var(--rule);
      border-radius: var(--radius-md);
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--ink-muted);
      white-space: pre-wrap;
      word-break: break-word;
      display: none;
      max-height: 0;
      overflow: hidden;
      opacity: 0;
      transition: opacity 0.2s var(--ease-out);
    }

    .issue-details.visible {
      display: block;
      max-height: 480px;
      overflow: auto;
      opacity: 1;
    }

    /* —— Distribution —— */
    .distribution-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: var(--space-3);
      margin-top: var(--space-2);
    }

    .distribution-item {
      display: grid;
      grid-template-columns: minmax(90px, 1fr) 2fr auto;
      align-items: center;
      gap: var(--space-3);
      padding: var(--space-2) 0;
    }

    .distribution-bar {
      height: 5px;
      background: var(--rule);
      border-radius: 3px;
      overflow: hidden;
    }

    .distribution-fill {
      height: 100%;
      background: var(--signal);
      border-radius: 3px;
      transform-origin: left;
      animation: grow-bar 0.6s var(--ease-out) both;
    }

    @keyframes grow-bar {
      from { transform: scaleX(0); }
      to { transform: scaleX(1); }
    }

    .distribution-label {
      font-size: 12px;
      color: var(--ink-muted);
      font-weight: 500;
    }

    .distribution-value {
      font-size: 12px;
      color: var(--ink);
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      min-width: 1.5rem;
      text-align: right;
    }

    /* —— Pages —— */
    .pages-list {
      display: flex;
      flex-direction: column;
    }

    .page-item {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: var(--space-4);
      padding: var(--space-3) 0;
      border-bottom: 1px solid var(--rule);
      transition: background-color 0.12s ease;
    }

    .page-item:last-child { border-bottom: none; }

    .page-url {
      font-family: var(--font-mono);
      font-size: 12px;
      color: var(--ink-muted);
      word-break: break-all;
    }

    .page-meta {
      display: flex;
      gap: var(--space-3);
      align-items: center;
      flex-shrink: 0;
    }

    .page-depth {
      font-size: 11px;
      color: var(--ink-faint);
      font-weight: 500;
    }

    .page-issues {
      font-size: 12px;
      font-weight: 600;
      padding: var(--space-1) var(--space-2);
      border-radius: var(--radius-sm);
    }

    .page-issues.clean { color: var(--success); }
    .page-issues.has-issues {
      color: var(--error-ink);
      background: var(--error-soft);
    }

    /* —— Empty —— */
    .empty-state {
      text-align: left;
      padding: var(--space-12) var(--space-2);
      border-left: 3px solid var(--success);
      padding-left: var(--space-6);
    }

    .empty-state-title {
      font-size: 1.25rem;
      font-weight: 600;
      letter-spacing: -0.02em;
      margin-bottom: var(--space-2);
    }

    .empty-state-message {
      font-size: 14px;
      color: var(--ink-muted);
      max-width: 36ch;
    }

    .empty-filter {
      display: none;
      text-align: center;
      padding: var(--space-8);
      color: var(--ink-muted);
      font-size: 13px;
    }

    .empty-filter.visible { display: block; }

    footer {
      margin-top: var(--space-8);
      padding-top: var(--space-6);
      border-top: 1px solid var(--rule);
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: var(--space-3);
    }

    .footer-text {
      font-size: 12px;
      color: var(--ink-faint);
    }

    .footer-brand {
      font-weight: 600;
      color: var(--ink-muted);
    }

    .kbd-hint {
      font-size: 11px;
      color: var(--ink-faint);
    }

    .kbd-hint kbd {
      font-family: var(--font-mono);
      font-size: 10px;
      padding: 0.1rem 0.35rem;
      border: 1px solid var(--rule);
      border-radius: 3px;
      background: var(--paper-raised);
    }

    @media (max-width: 820px) {
      .summary-strip {
        grid-template-columns: 1fr;
      }
      .metrics-row {
        border-left: none;
        padding-left: 0;
        border-top: 1px solid var(--rule);
        padding-top: var(--space-4);
        grid-template-columns: repeat(2, 1fr);
      }
      .filter-meta { margin-left: 0; width: 100%; }
      .issue-table { display: block; overflow-x: auto; }
    }

    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after {
        animation-duration: 0.01ms !important;
        transition-duration: 0.01ms !important;
      }
      html { scroll-behavior: auto; }
    }
  </style>
</head>
<body>
  <main class="container">
    <header class="masthead">
      <div>
        <div class="brand">Repro-in-a-Box</div>
        <h1>Scan Report</h1>
        <div class="url">${escapeHtml(results.url)}</div>
        <div class="timestamp">Scanned ${escapeHtml(new Date(results.timestamp).toLocaleString('en-US', {
          dateStyle: 'medium',
          timeStyle: 'short'
        }))}</div>
      </div>
      <div class="masthead-actions">
        <span class="theme-label" id="theme-label">Light</span>
        <label class="theme-switch" title="Toggle theme">
          <input type="checkbox" id="theme-toggle" aria-label="Toggle dark mode">
          <span class="slider"></span>
        </label>
      </div>
    </header>

    <div class="summary-strip">
      <div class="summary-hero">
        <div class="label">Total Issues</div>
        <div class="value ${results.summary.totalIssues === 0 ? 'clean' : 'has-issues'}">${results.summary.totalIssues}</div>
        <div class="meta">${results.summary.pagesScanned} page${results.summary.pagesScanned === 1 ? '' : 's'} · ${escapeHtml(results.summary.duration)}</div>
      </div>
      <div class="metrics-row">
        <div class="metric">
          <div class="metric-label">Pages Scanned</div>
          <div class="metric-value">${results.summary.pagesScanned}</div>
        </div>
        <div class="metric error">
          <div class="metric-label">Errors</div>
          <div class="metric-value">${errorCount}</div>
        </div>
        <div class="metric warning">
          <div class="metric-label">Warnings</div>
          <div class="metric-value">${warningCount}</div>
        </div>
        <div class="metric info">
          <div class="metric-label">Info</div>
          <div class="metric-value">${infoCount}</div>
        </div>
      </div>
      ${results.summary.totalIssues > 0 ? `
      <div class="severity-stack" aria-hidden="true">
        <span class="seg-error" style="flex:${errorCount}"></span>
        <span class="seg-warning" style="flex:${warningCount}"></span>
        <span class="seg-info" style="flex:${infoCount}"></span>
      </div>` : ''}
    </div>

    ${results.summary.totalIssues > 0 ? `
    <div class="toolbar" role="search" aria-label="Filter issues">
      <div class="search-wrap">
        <input type="search" id="issue-search" placeholder="Filter by message, category, or URL…" autocomplete="off" spellcheck="false">
      </div>
      <div class="chip-group" role="group" aria-label="Severity">
        <button type="button" class="chip" data-sev="all" aria-pressed="true">All <span class="count">${results.summary.totalIssues}</span></button>
        <button type="button" class="chip" data-sev="error" aria-pressed="false">Error <span class="count">${errorCount}</span></button>
        <button type="button" class="chip" data-sev="warning" aria-pressed="false">Warning <span class="count">${warningCount}</span></button>
        <button type="button" class="chip" data-sev="info" aria-pressed="false">Info <span class="count">${infoCount}</span></button>
      </div>
      <select class="category-select" id="category-filter" aria-label="Category">
        <option value="">All categories</option>
        ${categories.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('')}
      </select>
      <div class="filter-meta"><span id="visible-count">${results.summary.totalIssues}</span> showing</div>
    </div>` : ''}

    ${generateIssuesByCategory(results)}
    ${generateDistributionCharts(results)}
    ${generatePageSummary(results)}

    <footer>
      <div class="footer-text">
        Generated by <span class="footer-brand">Repro-in-a-Box</span>
      </div>
      <div class="kbd-hint"><kbd>/</kbd> search · <kbd>j</kbd>/<kbd>k</kbd> rows · <kbd>c</kbd> copy · <kbd>d</kbd> theme</div>
    </footer>
  </main>
  <div class="toast" id="toast" role="status" aria-live="polite"></div>
  <script>
    (function () {
      var root = document.documentElement;
      var toggle = document.getElementById('theme-toggle');
      var themeLabel = document.getElementById('theme-label');
      var toast = document.getElementById('toast');
      var toastTimer;
      var stored = localStorage.getItem('repro-report-theme');
      if (stored === 'dark') {
        root.setAttribute('data-theme', 'dark');
        if (toggle) toggle.checked = true;
        if (themeLabel) themeLabel.textContent = 'Dark';
      }

      function showToast(msg) {
        if (!toast) return;
        toast.textContent = msg;
        toast.classList.add('visible');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { toast.classList.remove('visible'); }, 1600);
      }

      if (toggle) {
        toggle.addEventListener('change', function () {
          var dark = toggle.checked;
          root.setAttribute('data-theme', dark ? 'dark' : 'light');
          localStorage.setItem('repro-report-theme', dark ? 'dark' : 'light');
          if (themeLabel) themeLabel.textContent = dark ? 'Dark' : 'Light';
        });
      }

      var search = document.getElementById('issue-search');
      var category = document.getElementById('category-filter');
      var chips = document.querySelectorAll('.chip[data-sev]');
      var rows = Array.prototype.slice.call(document.querySelectorAll('tr[data-severity]'));
      var visibleCount = document.getElementById('visible-count');
      var emptyFilter = document.getElementById('empty-filter');
      var activeSeverity = 'all';
      var selectedIndex = -1;

      function visibleRows() {
        return rows.filter(function (row) { return !row.classList.contains('is-hidden'); });
      }

      function clearSelection() {
        rows.forEach(function (row) { row.classList.remove('is-selected'); });
        selectedIndex = -1;
      }

      function selectVisible(index) {
        var list = visibleRows();
        if (!list.length) { clearSelection(); return; }
        if (index < 0) index = list.length - 1;
        if (index >= list.length) index = 0;
        clearSelection();
        selectedIndex = index;
        list[index].classList.add('is-selected');
        list[index].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }

      function copySelected() {
        var list = visibleRows();
        var row = selectedIndex >= 0 ? list[selectedIndex] : list[0];
        if (!row) return;
        var text = row.getAttribute('data-copy') || row.getAttribute('data-search') || '';
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () {
            showToast('Issue copied');
          }).catch(function () {
            showToast('Copy failed');
          });
        } else {
          showToast('Clipboard unavailable');
        }
      }

      function applyFilters() {
        if (!rows.length) return;
        var q = (search && search.value || '').trim().toLowerCase();
        var cat = category && category.value || '';
        var shown = 0;
        rows.forEach(function (row) {
          var sev = row.getAttribute('data-severity') || '';
          var rowCat = row.getAttribute('data-category') || '';
          var text = row.getAttribute('data-search') || '';
          var sevOk = activeSeverity === 'all' || sev === activeSeverity;
          var catOk = !cat || rowCat === cat;
          var qOk = !q || text.indexOf(q) !== -1;
          var ok = sevOk && catOk && qOk;
          row.classList.toggle('is-hidden', !ok);
          if (ok) shown++;
        });
        if (visibleCount) visibleCount.textContent = String(shown);
        if (emptyFilter) emptyFilter.classList.toggle('visible', shown === 0);
        clearSelection();
      }

      chips.forEach(function (chip) {
        chip.addEventListener('click', function () {
          activeSeverity = chip.getAttribute('data-sev') || 'all';
          chips.forEach(function (c) {
            c.setAttribute('aria-pressed', c === chip ? 'true' : 'false');
          });
          applyFilters();
        });
      });

      if (search) search.addEventListener('input', applyFilters);
      if (category) category.addEventListener('change', applyFilters);

      rows.forEach(function (row) {
        row.addEventListener('click', function (e) {
          if (e.target && (e.target.closest('button') || e.target.closest('a'))) return;
          var list = visibleRows();
          var idx = list.indexOf(row);
          if (idx >= 0) selectVisible(idx);
        });
      });

      function typingInField() {
        var el = document.activeElement;
        if (!el) return false;
        var tag = el.tagName;
        return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || el.isContentEditable;
      }

      document.addEventListener('keydown', function (e) {
        if (e.key === '/' && !typingInField()) {
          e.preventDefault();
          if (search) search.focus();
          return;
        }
        if (typingInField()) return;

        if (e.key === 'd' || e.key === 'D') {
          if (toggle) {
            toggle.checked = !toggle.checked;
            toggle.dispatchEvent(new Event('change'));
          }
          return;
        }
        if (e.key === 'j' || e.key === 'J') {
          e.preventDefault();
          selectVisible(selectedIndex < 0 ? 0 : selectedIndex + 1);
          return;
        }
        if (e.key === 'k' || e.key === 'K') {
          e.preventDefault();
          selectVisible(selectedIndex < 0 ? 0 : selectedIndex - 1);
          return;
        }
        if (e.key === 'c' || e.key === 'C') {
          e.preventDefault();
          copySelected();
          return;
        }
        if (e.key === 'Enter' && selectedIndex >= 0) {
          var list = visibleRows();
          var row = list[selectedIndex];
          var btn = row && row.querySelector('.details-toggle');
          if (btn) btn.click();
        }
      });

      document.querySelectorAll('.details-toggle').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var id = btn.getAttribute('data-target');
          var el = id && document.getElementById(id);
          if (!el) return;
          var open = el.classList.toggle('visible');
          btn.setAttribute('aria-expanded', open ? 'true' : 'false');
          btn.textContent = open ? 'Hide details' : 'View details';
        });
      });

      document.querySelectorAll('.copy-btn').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          var row = btn.closest('tr');
          if (!row) return;
          var list = visibleRows();
          var idx = list.indexOf(row);
          if (idx >= 0) selectVisible(idx);
          copySelected();
        });
      });
    })();
  </script>
</body>
</html>`;

  writeFileSync(outputPath, html, 'utf8');
}

function generateIssuesByCategory(results: ScanResults): string {
  if (results.summary.totalIssues === 0) {
    return `
      <div class="section">
        <div class="empty-state">
          <div class="empty-state-title">No Issues Found</div>
          <div class="empty-state-message">All analyzed pages passed without any detected issues.</div>
        </div>
      </div>
    `;
  }

  interface IssueWithPage {
    category: string;
    severity: string;
    message: string;
    details?: unknown;
    pageUrl: string;
  }

  const issuesByCategory: Record<string, IssueWithPage[]> = {};

  for (const page of results.pages) {
    for (const detectorResult of page.detectorResults) {
      for (const issue of detectorResult.issues) {
        if (!issuesByCategory[issue.category]) {
          issuesByCategory[issue.category] = [];
        }
        issuesByCategory[issue.category].push({ ...issue, pageUrl: page.url });
      }
    }
  }

  let html = '<div class="section">';
  html += '<div class="section-header">';
  html += '<div class="section-title">Issues</div>';
  html += `<div class="section-count">${results.summary.totalIssues} total</div>`;
  html += '</div>';

  html += '<table class="issue-table">';
  html += '<thead><tr>';
  html += '<th width="100">Severity</th>';
  html += '<th width="140">Category</th>';
  html += '<th>Message</th>';
  html += '<th width="240">URL</th>';
  html += '</tr></thead>';
  html += '<tbody>';

  let issueId = 0;
  for (const [, issues] of Object.entries(issuesByCategory)) {
    for (const issue of issues.slice(0, 100)) {
      const id = `issue-${issueId++}`;
      const searchBlob = escapeHtml(
        [issue.severity, issue.category, issue.message, issue.pageUrl].join(' ').toLowerCase()
      );
      const copyText = escapeHtml(
        `[${issue.severity}] ${issue.category}: ${issue.message}\n${issue.pageUrl}`
      );
      html += `<tr data-severity="${escapeHtml(issue.severity)}" data-category="${escapeHtml(issue.category)}" data-search="${searchBlob}" data-copy="${copyText}" tabindex="0">`;
      html += `<td><span class="severity-badge ${escapeHtml(issue.severity)}">${escapeHtml(issue.severity)}</span></td>`;
      html += `<td class="category-cell">${escapeHtml(issue.category)}</td>`;
      html += `<td class="message-cell">
        ${escapeHtml(issue.message)}
        <div class="row-actions">
          ${issue.details ? `<button type="button" class="details-toggle" data-target="${id}" aria-expanded="false">View details</button>` : ''}
          <button type="button" class="copy-btn">Copy</button>
        </div>
        ${issue.details ? `<div id="${id}" class="issue-details" role="region">${escapeHtml(JSON.stringify(issue.details, null, 2))}</div>` : ''}
      </td>`;
      html += `<td class="url-cell">${escapeHtml(issue.pageUrl)}</td>`;
      html += '</tr>';
    }
  }

  html += '</tbody></table>';
  html += '<div class="empty-filter" id="empty-filter">No issues match the current filters.</div>';

  const remainingIssues = results.summary.totalIssues - 100;
  if (remainingIssues > 0) {
    html += `<div style="text-align:center;padding:var(--space-4);color:var(--ink-faint);font-size:13px;">`;
    html += `${remainingIssues} more issue${remainingIssues !== 1 ? 's' : ''} not shown`;
    html += '</div>';
  }

  html += '</div>';
  return html;
}

function generateDistributionCharts(results: ScanResults): string {
  if (results.summary.totalIssues === 0) {
    return '';
  }

  let html = '<div class="section">';
  html += '<div class="section-header">';
  html += '<div class="section-title">Distribution</div>';
  html += '</div>';

  html += '<div class="distribution-grid">';
  for (const [category, count] of Object.entries(results.summary.byCategory)) {
    const percentage = (count / results.summary.totalIssues) * 100;
    html += '<div class="distribution-item">';
    html += `<div class="distribution-label">${escapeHtml(category)}</div>`;
    html += '<div class="distribution-bar">';
    html += `<div class="distribution-fill" style="width:${percentage}%"></div>`;
    html += '</div>';
    html += `<div class="distribution-value">${count}</div>`;
    html += '</div>';
  }
  html += '</div>';

  html += '</div>';
  return html;
}

function generatePageSummary(results: ScanResults): string {
  let html = '<div class="section">';
  html += '<div class="section-header">';
  html += '<div class="section-title">Pages</div>';
  html += `<div class="section-count">${results.summary.pagesScanned} scanned</div>`;
  html += '</div>';

  html += '<div class="pages-list">';

  for (const page of results.pages) {
    const issueCount = page.summary.totalIssues;

    html += '<div class="page-item">';
    html += `<div class="page-url">${escapeHtml(page.url)}</div>`;
    html += '<div class="page-meta">';
    html += `<div class="page-depth">Depth ${page.depth}</div>`;
    html += `<div class="page-issues ${issueCount === 0 ? 'clean' : 'has-issues'}">`;
    html += issueCount === 0 ? 'Clean' : `${issueCount} issue${issueCount !== 1 ? 's' : ''}`;
    html += '</div>';
    html += '</div>';
    html += '</div>';
  }

  html += '</div></div>';
  return html;
}

function escapeHtml(text: string): string {
  const map: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;'
  };
  return text.replace(/[&<>"']/g, m => map[m]);
}
