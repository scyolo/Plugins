// ---------------------------------------------------------------------------
// Stylesheet.
//
// Palette: the user-supplied 色彩配置, applied to THIS plugin's surface only —
// it never overrides the host's `--dsw-alias-*` tokens, so the rest of the GUI
// keeps its own theme. Contrast ratios below are the measured ones from that
// palette (WCAG AA for body text):
//
//   强调色 #4f46e5 5.81  成功色 #0d814b 4.55  警告色 #a56006 4.54
//   错误色 #ce3a30 4.54  主按钮字 #ffffff 6.29  主文字 #101828 16.39
//   次文字 #667085 4.59  边框 #e3e7ee 1.24
//
// The variables are declared on `.wbx-page`, which is the element HubPanel
// actually renders, and the dark variant keys off `data-wbx-theme` on that same
// element. A variable declared on a class no component applies would leave every
// `var(--wbx-*)` undefined, so the root selector and the components must agree.
// ---------------------------------------------------------------------------
const CSS = `
.wbx-page,.wbx-root{
  --wbx-accent:#4f46e5;--wbx-accent-2:#6366f1;
  --wbx-ok:#0d814b;--wbx-warn:#a56006;--wbx-bad:#ce3a30;--wbx-idle:#98a2b3;
  --wbx-on-accent:#ffffff;
  /* Filled surfaces (primary buttons, selected segments) always carry white text.
     They get their own fill so white stays legible in both themes instead of
     flipping to a dark label on the lighter dark-theme accent. */
  --wbx-accent-fill:#4f46e5;--wbx-on-fill:#ffffff;
  --wbx-surface-page:#f4f6f9;--wbx-surface-card:#ffffff;--wbx-surface-inset:#f7f9fc;
  --wbx-text:#101828;--wbx-text-2:#667085;
  --wbx-border:#e3e7ee;--wbx-border-strong:#c3ccdb;
}
.wbx-page[data-wbx-theme="dark"],.wbx-root[data-wbx-theme="dark"]{
  --wbx-accent:#8b93f8;--wbx-accent-2:#a5adfb;
  --wbx-ok:#3ddc97;--wbx-warn:#f0b357;--wbx-bad:#f0736a;--wbx-idle:#6b7688;
  --wbx-on-accent:#0d111a;
  --wbx-accent-fill:#4a4fd8;--wbx-on-fill:#ffffff;
  --wbx-surface-page:#0d111a;--wbx-surface-card:#151b26;--wbx-surface-inset:#1b2230;
  --wbx-text:#eef2f8;--wbx-text-2:#98a2b3;
  --wbx-border:#262e3d;--wbx-border-strong:#33405a;
}
.wbx-page *,.wbx-root *{box-sizing:border-box}
/* Form-control reset. :where() keeps this at zero extra specificity so a
   component rule such as .wbx-btn--primary can still set its own colour — a plain
   element-scoped reset selector outranked the single-class button rules and
   silently washed their white labels back to the inherited text colour. */
.wbx-page :where(button,input,select,textarea),
.wbx-root :where(button,input,select,textarea){font-family:inherit;color:inherit}

/* ---- page shell ---- */
.wbx-page{box-sizing:border-box;height:100%;display:flex;flex-direction:column;overflow:hidden;background:var(--wbx-surface-page);color:var(--wbx-text);font-size:13px;line-height:1.55;-webkit-font-smoothing:antialiased;min-width:0}
.wbx-head{flex:0 0 auto;display:flex;align-items:center;gap:10px 24px;flex-wrap:wrap;padding:14px 20px 10px;background:var(--wbx-surface-card)}
.wbx-brand{display:flex;align-items:center;gap:10px}
.wbx-head-mark{flex:0 0 auto;width:34px;height:34px;border-radius:10px;display:flex;align-items:center;justify-content:center;background:color-mix(in srgb,var(--wbx-accent) 10%,var(--wbx-surface-card));border:1px solid color-mix(in srgb,var(--wbx-accent) 28%,var(--wbx-border));color:var(--wbx-accent)}
.wbx-head-title{margin:0;font-size:16px;font-weight:650;letter-spacing:0;color:var(--wbx-text)}
.wbx-picker{position:relative;display:flex;align-items:stretch;gap:4px;min-width:0;max-width:calc(100% - 160px);padding:3px;border:1px solid var(--wbx-border);border-radius:10px;background:var(--wbx-surface-inset)}
.wbx-sources{display:flex;flex-wrap:wrap;align-items:stretch;gap:2px;min-width:0}
.wbx-source,.wbx-more{flex:1 0 auto;min-height:28px;padding:4px 12px;border:0;border-radius:7px;background:transparent;color:var(--wbx-text-2);font-size:12px;line-height:1.4;font-weight:600;white-space:nowrap;cursor:pointer}
.wbx-more{display:flex;align-items:center;justify-content:center;gap:8px;flex:0 0 auto;font-weight:500}
.wbx-more span{width:6px;height:6px;transform:translateY(-2px) rotate(45deg);border:solid currentColor;border-width:0 1.5px 1.5px 0}
.wbx-more[aria-expanded="true"] span{transform:translateY(1px) rotate(225deg)}
.wbx-more:hover,.wbx-more[aria-expanded="true"],.wbx-channel-option:hover{background:var(--wbx-surface-card);color:var(--wbx-accent)}
.wbx-channel-options{position:absolute;top:calc(100% + 6px);left:-1px;z-index:10;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:3px;padding:7px;width:min(426px,calc(100cqw - 208px));max-height:min(60vh,390px);overflow:auto;border-radius:12px;background:var(--wbx-surface-card);border:1px solid var(--wbx-border);box-shadow:0 10px 26px #10182820}
.wbx-channel-option{display:flex;align-items:center;justify-content:space-between;gap:5px;min-height:36px;text-align:left;padding:7px 11px;border:none;border-radius:7px;font-size:12.5px;background:none;cursor:pointer;overflow-wrap:anywhere}
.wbx-channel-option:hover{background:var(--wbx-surface-inset)}
.wbx-picker button:focus-visible{outline:2px solid var(--wbx-accent);outline-offset:-2px}
.wbx-source:hover{color:var(--wbx-text);background:var(--wbx-surface-card)}
.wbx-source[aria-pressed="true"]{background:var(--wbx-accent-fill);color:var(--wbx-on-fill)}
.wbx-head-side{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-left:auto;min-width:0}
.wbx-tabs{flex:0 0 auto;display:flex;gap:2px;padding:0 20px;border-bottom:1px solid var(--wbx-border);background:var(--wbx-surface-card);overflow-x:auto;scrollbar-width:none}
.wbx-tabs::-webkit-scrollbar{display:none}
.wbx-tab{height:36px;padding:0 12px;border:none;background:none;color:var(--wbx-text-2);font:inherit;font-size:12.5px;font-weight:500;cursor:pointer;border-bottom:2px solid transparent;margin-bottom:-1px;white-space:nowrap;display:inline-flex;align-items:center;gap:6px}
.wbx-tab:hover{color:var(--wbx-text)}
.wbx-tab:focus-visible{outline:2px solid var(--wbx-accent);outline-offset:-2px}
.wbx-tab[data-active="true"]{color:var(--wbx-accent);border-bottom-color:var(--wbx-accent);font-weight:600}
.wbx-tab:disabled{opacity:.45;cursor:not-allowed}
.wbx-tab-count{font-size:10.5px;font-variant-numeric:tabular-nums;padding:0 5px;border-radius:999px;background:var(--wbx-surface-inset);color:var(--wbx-text-2)}
.wbx-body{flex:1 1 auto;overflow:auto;min-height:0;padding:14px 20px 26px}
.wbx-page{container-type:inline-size}
@container (max-width: 760px){
  .wbx-head{gap:8px;padding:10px 12px 6px}
  .wbx-head-side{gap:4px}
  .wbx-picker{width:100%;max-width:100%;order:1}
  .wbx-sources{flex:1}
  .wbx-channel-options{width:100%}
  .wbx-source,.wbx-more{padding:5px 8px}
  .wbx-tabs{padding:0 6px}
  .wbx-tab{padding:0 10px}
  .wbx-body{padding:12px}
  .wbx-body .wbx-grid,.wbx-body .wbx-grid-wide{grid-template-columns:minmax(0,1fr)}
}
.wbx-stack{display:flex;flex-direction:column;gap:12px;min-width:0}
.wbx-account-summary{display:flex;flex-direction:column;gap:8px;min-width:0;overflow-wrap:anywhere}
.wbx-account-summary+.wbx-account-summary{padding-top:12px;border-top:1px solid var(--wbx-border)}
.wbx-account-summary-line{overflow-wrap:anywhere;padding:5px 0}
.wbx-account-summary-line+.wbx-account-summary-line{border-top:1px solid var(--wbx-border);padding-top:12px}
.wbx-stats.wbx-trio{grid-template-columns:repeat(3,minmax(0,1fr))}
.wbx-channel-account{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:8px}
.wbx-channel-account>.wbx-row:last-child{grid-column:1/-1}
.wbx-deadlines{display:grid;gap:8px 14px;grid-template-columns:repeat(3,minmax(0,1fr))}
@container (max-width: 780px){
  .wbx-deadlines{grid-template-columns:minmax(0,1fr);gap:2px}
}
@container (max-width: 540px){
  .wbx-picker{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:3px}
  .wbx-sources{display:contents}
  .wbx-source,.wbx-more{white-space:normal;padding:5px 2px;overflow-wrap:anywhere}
  .wbx-picker:has(.wbx-source:nth-child(3):last-child){grid-template-columns:repeat(2,minmax(0,1fr))}
  .wbx-picker:has(.wbx-source:nth-child(4):last-child) .wbx-more{grid-column:span 2}
}
.wbx-page textarea.wbx-input{min-height:54px;padding:7px 9px;resize:vertical}

/* ---- cards ---- */
.wbx-card{border:1px solid var(--wbx-border);border-radius:13px;background:var(--wbx-surface-card);padding:12px 14px;display:flex;flex-direction:column;gap:10px;min-width:0}
.wbx-card-head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;min-width:0}
.wbx-card-title{margin:0;font-size:13px;font-weight:600;color:var(--wbx-text)}
.wbx-card-side{margin-left:auto;display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.wbx-muted{margin:0;font-size:11.5px;color:var(--wbx-text-2);line-height:1.6}
.wbx-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-numeric:tabular-nums}
.wbx-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;min-width:0}
.wbx-row-end{margin-left:auto}
.wbx-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:12px;min-width:0}
.wbx-grid-wide{display:grid;grid-template-columns:repeat(auto-fit,minmax(420px,1fr));gap:12px;min-width:0}

/* ---- stats ---- */
.wbx-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(132px,1fr));gap:9px;min-width:0}
.wbx-stat{position:relative;overflow:hidden;border:1px solid var(--wbx-border);border-radius:11px;background:var(--wbx-surface-inset);padding:8px 11px 8px 13px;min-width:0}
.wbx-stat::before{content:'';position:absolute;left:0;top:0;bottom:0;width:3px;background:var(--wbx-idle);border-radius:0 3px 3px 0}
.wbx-stat[data-tone="ok"]::before{background:var(--wbx-ok)}
.wbx-stat[data-tone="warn"]::before{background:var(--wbx-warn)}
.wbx-stat[data-tone="bad"]::before{background:var(--wbx-bad)}
.wbx-stat[data-tone="idle"]::before{background:var(--wbx-idle)}
.wbx-stat-k{margin:0 0 2px;font-size:11px;color:var(--wbx-text-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wbx-stat-v{font-size:18px;font-weight:700;letter-spacing:-.015em;font-variant-numeric:tabular-nums;line-height:1.15;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--wbx-text)}
.wbx-stat-s{margin:2px 0 0;font-size:10.5px;color:var(--wbx-text-2);font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}

/* ---- controls ---- */
/* Controls carry the inset fill, not the card fill: a white button on a white
   card would be separated only by a 1.24 border and would read as flat. */
.wbx-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:30px;padding:0 11px;border-radius:8px;border:1px solid var(--wbx-border-strong);background:var(--wbx-surface-inset);color:var(--wbx-text);font-size:12.5px;line-height:1;cursor:pointer;white-space:nowrap;transition:background .15s ease,border-color .15s ease,color .15s ease}
.wbx-btn:hover:not(:disabled){background:var(--wbx-surface-card);border-color:var(--wbx-accent)}
.wbx-btn:focus-visible{outline:2px solid var(--wbx-accent);outline-offset:2px}
.wbx-btn:disabled{opacity:.5;cursor:not-allowed}
.wbx-btn--primary{background:var(--wbx-accent-fill);border-color:var(--wbx-accent-fill);color:var(--wbx-on-fill);font-weight:600}
.wbx-btn--primary:hover:not(:disabled){background:color-mix(in srgb,var(--wbx-accent-fill) 88%,var(--wbx-text));border-color:var(--wbx-accent-fill)}
.wbx-btn--danger{color:var(--wbx-bad);border-color:color-mix(in srgb,var(--wbx-bad) 45%,var(--wbx-border))}
.wbx-btn--danger:hover:not(:disabled){background:color-mix(in srgb,var(--wbx-bad) 8%,var(--wbx-surface-card));border-color:var(--wbx-bad)}
.wbx-btn--quiet{background:transparent;border-color:transparent;color:var(--wbx-text-2)}
.wbx-btn--quiet:hover:not(:disabled){background:var(--wbx-surface-inset);color:var(--wbx-text);border-color:var(--wbx-border)}
.wbx-btn--mini{height:25px;padding:0 8px;font-size:11.5px;border-radius:7px}
/* A chosen option reads as selected, not as a disabled primary button: the
   active exit realm used to render as washed-out indigo at 50% opacity. */
.wbx-btn[data-selected="true"]{background:color-mix(in srgb,var(--wbx-accent) 10%,var(--wbx-surface-card));border-color:var(--wbx-accent);color:var(--wbx-accent);font-weight:600;cursor:default}
.wbx-btn[data-selected="true"]:hover:not(:disabled){background:color-mix(in srgb,var(--wbx-accent) 10%,var(--wbx-surface-card));border-color:var(--wbx-accent)}
.wbx-input,.wbx-select{height:30px;padding:0 9px;border-radius:8px;border:1px solid var(--wbx-border-strong);background:var(--wbx-surface-inset);color:var(--wbx-text);font-size:12.5px;min-width:0}
.wbx-input{width:100%}
.wbx-input::placeholder{color:var(--wbx-text-2);opacity:.9}
.wbx-input:focus,.wbx-select:focus{outline:2px solid var(--wbx-accent);outline-offset:1px;border-color:var(--wbx-accent)}
.wbx-field{display:flex;flex-direction:column;gap:4px;min-width:0}
.wbx-field-label{font-size:11.5px;color:var(--wbx-text-2)}
.wbx-field-hint{font-size:10.5px;color:var(--wbx-text-2);line-height:1.45}
.wbx-search{max-width:240px}
.wbx-switch{position:relative;flex:0 0 auto;width:30px;height:17px;border-radius:999px;background:var(--wbx-border-strong);border:1px solid transparent;cursor:pointer;transition:background .16s ease;padding:0}
.wbx-switch::after{content:'';position:absolute;top:2px;left:2px;width:11px;height:11px;border-radius:50%;background:#fff;transition:transform .16s ease}
.wbx-switch[aria-checked="true"]{background:var(--wbx-accent)}
.wbx-switch[aria-checked="true"]::after{transform:translateX(13px)}
.wbx-switch:focus-visible{outline:2px solid var(--wbx-accent);outline-offset:2px}
.wbx-switchline{display:inline-flex;align-items:center;gap:7px;font-size:12.5px;cursor:pointer;user-select:none;color:var(--wbx-text)}

/* ---- pills & chips ---- */
.wbx-pill{display:inline-flex;align-items:center;gap:5px;height:22px;padding:0 8px;border-radius:999px;font-size:11px;font-weight:600;font-variant-numeric:tabular-nums;border:1px solid color-mix(in srgb,var(--wbx-ok) 35%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-ok) 9%,var(--wbx-surface-card));color:var(--wbx-text);white-space:nowrap}
.wbx-pill-dot{width:6px;height:6px;border-radius:50%;background:var(--wbx-ok);flex:0 0 auto}
.wbx-pill[data-tone="warn"]{border-color:color-mix(in srgb,var(--wbx-warn) 35%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-warn) 9%,var(--wbx-surface-card))}
.wbx-pill[data-tone="warn"] .wbx-pill-dot{background:var(--wbx-warn)}
.wbx-pill[data-tone="bad"]{border-color:color-mix(in srgb,var(--wbx-bad) 38%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-bad) 9%,var(--wbx-surface-card))}
.wbx-pill[data-tone="bad"] .wbx-pill-dot{background:var(--wbx-bad)}
.wbx-pill[data-tone="idle"]{border-color:var(--wbx-border);background:var(--wbx-surface-inset)}
.wbx-pill[data-tone="idle"] .wbx-pill-dot{background:var(--wbx-idle)}
/* "In progress" needs its own tone: without it an unmatched data-tone falls through
   to the base rule, which is the green success pill — a running install would read
   as a finished one. */
.wbx-pill[data-tone="accent"]{border-color:color-mix(in srgb,var(--wbx-accent) 38%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-accent) 9%,var(--wbx-surface-card))}
.wbx-pill[data-tone="accent"] .wbx-pill-dot{background:var(--wbx-accent)}
.wbx-chip{display:inline-flex;align-items:center;gap:4px;height:19px;padding:0 6px;border-radius:6px;border:1px solid var(--wbx-border);background:var(--wbx-surface-inset);color:var(--wbx-text-2);font-size:10.5px;font-weight:500;white-space:nowrap;font-variant-numeric:tabular-nums;max-width:100%;overflow:hidden;text-overflow:ellipsis}
.wbx-chip[data-tone="ok"]{border-color:color-mix(in srgb,var(--wbx-ok) 32%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-ok) 8%,var(--wbx-surface-card));color:var(--wbx-ok)}
.wbx-chip[data-tone="warn"]{border-color:color-mix(in srgb,var(--wbx-warn) 32%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-warn) 8%,var(--wbx-surface-card));color:var(--wbx-warn)}
.wbx-chip[data-tone="bad"]{border-color:color-mix(in srgb,var(--wbx-bad) 32%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-bad) 8%,var(--wbx-surface-card));color:var(--wbx-bad)}
.wbx-chip[data-tone="accent"]{border-color:color-mix(in srgb,var(--wbx-accent) 32%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-accent) 8%,var(--wbx-surface-card));color:var(--wbx-accent)}

/* ---- notices ---- */
.wbx-notice{display:flex;gap:8px;align-items:flex-start;padding:8px 11px;border-radius:10px;border:1px solid color-mix(in srgb,var(--wbx-bad) 28%,var(--wbx-border));border-left:3px solid var(--wbx-bad);background:color-mix(in srgb,var(--wbx-bad) 6%,var(--wbx-surface-card));color:var(--wbx-text);font-size:12px;overflow-wrap:anywhere}
.wbx-notice[data-tone="ok"]{border-left-color:var(--wbx-ok);border-color:color-mix(in srgb,var(--wbx-ok) 28%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-ok) 6%,var(--wbx-surface-card))}
.wbx-notice[data-tone="warn"]{border-left-color:var(--wbx-warn);border-color:color-mix(in srgb,var(--wbx-warn) 28%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-warn) 7%,var(--wbx-surface-card))}
.wbx-notice[data-tone="info"]{border-left-color:var(--wbx-accent);border-color:color-mix(in srgb,var(--wbx-accent) 26%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-accent) 5%,var(--wbx-surface-card))}
.wbx-notice-text{flex:1;min-width:0}
.wbx-notice-x{flex:0 0 auto;width:20px;height:20px;border:0;border-radius:6px;background:transparent;color:var(--wbx-text-2);cursor:pointer;line-height:1;font-size:13px}
.wbx-notice-x:hover{background:var(--wbx-surface-inset);color:var(--wbx-text)}

/* ---- empty & loading ---- */
.wbx-empty{display:flex;align-items:center;justify-content:center;padding:20px 12px;border:1px dashed var(--wbx-border-strong);border-radius:11px;color:var(--wbx-text-2);font-size:12px;text-align:center;background:var(--wbx-surface-inset)}
.wbx-skel{height:13px;border-radius:6px;background:linear-gradient(90deg,var(--wbx-surface-inset) 0%,color-mix(in srgb,var(--wbx-accent) 7%,var(--wbx-surface-inset)) 50%,var(--wbx-surface-inset) 100%);background-size:400px 100%;animation:wbx-shimmer 1.4s linear infinite}
@keyframes wbx-shimmer{from{background-position:-200px 0}to{background-position:200px 0}}

/* ---- tables ---- */
.wbx-table-wrap{overflow-x:auto;border:1px solid var(--wbx-border);border-radius:11px;min-width:0;background:var(--wbx-surface-card)}
.wbx-table{width:100%;border-collapse:collapse;font-size:12px;min-width:520px}
.wbx-table th{padding:7px 10px;text-align:left;font-size:11px;font-weight:600;color:var(--wbx-text-2);background:var(--wbx-surface-inset);white-space:nowrap;position:sticky;top:0;z-index:1;border-bottom:1px solid var(--wbx-border)}
.wbx-table td{padding:6px 10px;border-top:1px solid var(--wbx-border);color:var(--wbx-text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:230px}
.wbx-table tbody tr:hover{background:color-mix(in srgb,var(--wbx-accent) 4%,var(--wbx-surface-card))}
/* 模型调用 Key 的表格：密钥列用等宽字体并允许省略，操作列不换行、不撑宽。 */
.wbx-table--keys{min-width:840px}
.wbx-table--keys td:nth-child(3){font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px}
.wbx-table--keys td:last-child{width:1%;white-space:nowrap}
.wbx-table--keys td:last-child .wbx-row{flex-wrap:nowrap}
.wbx-num{text-align:right;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-numeric:tabular-nums}

/* ---- account cards ---- */
.wbx-acct-list{display:flex;flex-direction:column;gap:7px}
.wbx-acct{display:flex;gap:11px;align-items:flex-start;padding:9px 11px;border:1px solid var(--wbx-border);border-radius:11px;background:var(--wbx-surface-card);min-width:0;transition:border-color .15s ease,background .15s ease}
.wbx-acct:hover{border-color:var(--wbx-border-strong);background:color-mix(in srgb,var(--wbx-accent) 3%,var(--wbx-surface-card))}
.wbx-acct[data-off="true"]{opacity:.62}
.wbx-acct-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
.wbx-acct-title{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}
.wbx-acct-name{font-size:12.5px;font-weight:600;overflow-wrap:anywhere;color:var(--wbx-text)}
.wbx-acct-meta{margin:0;font-size:11.5px;color:var(--wbx-text-2);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.wbx-acct-chips{display:flex;gap:5px;flex-wrap:wrap}
.wbx-acct-side{display:flex;flex-direction:column;align-items:flex-end;gap:5px;flex:0 0 auto;max-width:44%}
.wbx-acct-actions{display:flex;gap:5px;flex-wrap:wrap;justify-content:flex-end}

/* ---- charts ---- */
.wbx-chart-wrap{min-width:0}
.wbx-chart{display:block;width:100%;height:auto;overflow:visible}
.wbx-gridline{stroke:var(--wbx-border);stroke-width:1}
.wbx-axis{fill:var(--wbx-text-2);font-size:10px;font-variant-numeric:tabular-nums}
.wbx-area{fill:color-mix(in srgb,var(--wbx-accent) 18%,transparent)}
.wbx-line{fill:none;stroke:var(--wbx-accent);stroke-width:1.8;stroke-linejoin:round;stroke-linecap:round}
.wbx-line--alt{stroke:var(--wbx-accent-2);stroke-dasharray:4 3}
.wbx-bar{fill:var(--wbx-accent)}
.wbx-bar[data-tone="warn"]{fill:var(--wbx-warn)}
.wbx-bar[data-tone="bad"]{fill:var(--wbx-bad)}
.wbx-legend{display:flex;gap:10px;flex-wrap:wrap;font-size:10.5px;color:var(--wbx-text-2)}
.wbx-legend-i{display:inline-flex;align-items:center;gap:4px}
.wbx-swatch{width:9px;height:9px;border-radius:2px;display:inline-block;background:var(--wbx-accent)}
.wbx-swatch--alt{background:var(--wbx-accent-2)}

/* ---- log console ---- */
.wbx-logs{display:flex;flex-direction:column;gap:0;border:1px solid var(--wbx-border);border-radius:11px;overflow:hidden;background:var(--wbx-surface-inset);max-height:min(62vh,660px);overflow-y:auto}
.wbx-log{display:grid;grid-template-columns:118px 52px 88px 1fr;gap:8px;padding:3px 10px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;border-top:1px solid var(--wbx-border);min-width:0}
.wbx-log:first-child{border-top:0}
.wbx-log-time{color:var(--wbx-text-2);font-variant-numeric:tabular-nums}
.wbx-log-level{font-weight:600;font-size:10.5px;color:var(--wbx-text-2)}
.wbx-log-level[data-level="ERROR"]{color:var(--wbx-bad)}
.wbx-log-level[data-level="WARN"]{color:var(--wbx-warn)}
.wbx-log-level[data-level="INFO"]{color:var(--wbx-ok)}
.wbx-log-tag{color:var(--wbx-text-2);overflow:hidden;text-overflow:ellipsis}
.wbx-log-msg{overflow-wrap:anywhere;white-space:pre-wrap;min-width:0;color:var(--wbx-text)}

/* ---- settings blocks ---- */
.wbx-kv{display:flex;gap:9px;align-items:baseline;flex-wrap:wrap;padding:5px 0;border-top:1px solid var(--wbx-border);font-size:12px;min-width:0}
.wbx-kv:first-child{border-top:0}
.wbx-kv-k{flex:0 0 auto;min-width:96px;font-size:11.5px;color:var(--wbx-text-2)}
.wbx-kv-v{flex:1 1 auto;min-width:0;color:var(--wbx-text);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.wbx-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px;min-width:0}
.wbx-form-wide{grid-column:1/-1}

/* ---- sidebar icon ---- */
.wbx-icon{display:inline-flex;align-items:center;justify-content:center;width:100%;height:100%;color:currentColor}

/* ---- 总览：积分快照条 ---- */
/* Balances are a gateway snapshot, so the page states that up front and offers the
   one action that moves them, instead of leaving a stale number unexplained. */
.wbx-overview-bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:9px 13px;border:1px solid var(--wbx-border);border-radius:10px;background:var(--wbx-surface-inset);font-size:11.5px;color:var(--wbx-text-2);min-width:0}
.wbx-overview-bar-text{flex:1 1 320px;min-width:0;line-height:1.55}
.wbx-overview-bar-stamp{flex:0 0 auto;font-variant-numeric:tabular-nums;white-space:nowrap}
.wbx-overview-bar-stamp b{color:var(--wbx-text);font-weight:600}

/* ---- 总览：realm 卡片 ---- */
.wbx-realm-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px;min-width:0}
.wbx-realm-card{display:flex;flex-direction:column;gap:14px;text-align:left;padding:14px 16px;border:1px solid var(--wbx-border);border-radius:13px;background:var(--wbx-surface-card);color:var(--wbx-text);font:inherit;cursor:pointer;min-width:0;transition:border-color .15s ease,box-shadow .15s ease,background .15s ease}
.wbx-realm-card:hover{border-color:var(--wbx-border-strong);box-shadow:0 1px 3px color-mix(in srgb,var(--wbx-text) 7%,transparent)}
.wbx-realm-card:focus-visible{outline:2px solid var(--wbx-accent);outline-offset:2px}
.wbx-realm-card[data-selected="true"]{border-color:var(--wbx-accent);box-shadow:0 0 0 1px var(--wbx-accent) inset}
.wbx-realm-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.wbx-realm-name{display:inline-flex;align-items:center;height:24px;padding:0 10px;border-radius:7px;font-size:12px;font-weight:600;white-space:nowrap;border:1px solid transparent}
.wbx-realm-name[data-realm="intl"]{color:var(--wbx-accent);background:color-mix(in srgb,var(--wbx-accent) 9%,var(--wbx-surface-card));border-color:color-mix(in srgb,var(--wbx-accent) 30%,var(--wbx-border))}
.wbx-realm-name[data-realm="cn"]{color:var(--wbx-warn);background:color-mix(in srgb,var(--wbx-warn) 10%,var(--wbx-surface-card));border-color:color-mix(in srgb,var(--wbx-warn) 32%,var(--wbx-border))}
.wbx-realm-domain{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;color:var(--wbx-text-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.wbx-flag{display:inline-flex;align-items:center;height:20px;padding:0 7px;border-radius:6px;font-size:10.5px;font-weight:500;white-space:nowrap;border:1px solid var(--wbx-border);background:var(--wbx-surface-inset);color:var(--wbx-text-2)}
.wbx-flag[data-tone="ok"]{color:var(--wbx-ok);background:color-mix(in srgb,var(--wbx-ok) 8%,var(--wbx-surface-card));border-color:color-mix(in srgb,var(--wbx-ok) 30%,var(--wbx-border))}
.wbx-flag[data-tone="accent"]{color:var(--wbx-accent);background:color-mix(in srgb,var(--wbx-accent) 8%,var(--wbx-surface-card));border-color:color-mix(in srgb,var(--wbx-accent) 30%,var(--wbx-border))}
.wbx-realm-foot{display:flex;align-items:baseline;gap:6px;flex-wrap:wrap;min-width:0}
.wbx-realm-k{font-size:12px;color:var(--wbx-text-2)}
.wbx-realm-v{font-size:26px;font-weight:700;letter-spacing:-.02em;font-variant-numeric:tabular-nums;color:var(--wbx-ok);line-height:1}
.wbx-realm-of{font-size:12px;color:var(--wbx-text-2);font-variant-numeric:tabular-nums}
.wbx-realm-sep{color:var(--wbx-border-strong)}
.wbx-realm-accts{font-size:12px;color:var(--wbx-text-2);font-variant-numeric:tabular-nums}
.wbx-realm-accts b{color:var(--wbx-text);font-weight:600}
.wbx-realm-card--exit{cursor:default;gap:11px}
.wbx-realm-card--exit:hover{border-color:var(--wbx-border);box-shadow:none}
.wbx-realm-exit-k{font-size:12px;color:var(--wbx-text-2);margin-right:auto}
.wbx-exit-current{display:flex;align-items:center;gap:9px;font-size:22px;font-weight:700;letter-spacing:-.02em;color:var(--wbx-accent);line-height:1.2;overflow-wrap:anywhere}
.wbx-exit-dot{flex:0 0 auto;width:9px;height:9px;border-radius:50%;background:var(--wbx-accent)}
.wbx-exit-dot[data-realm="cn"]{background:var(--wbx-warn)}
.wbx-exit-btn{width:100%;height:34px;font-size:12.5px}

/* ---- 总览：指标行 ---- */
.wbx-metric-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:0;border:1px solid var(--wbx-border);border-radius:13px;background:var(--wbx-surface-card);overflow:hidden}
.wbx-metric-cell{padding:16px 20px;min-width:0;border-left:1px solid var(--wbx-border)}
.wbx-metric-cell:first-child{border-left:0}
.wbx-metric-k{margin:0 0 10px;font-size:12px;color:var(--wbx-text-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wbx-metric-v{font-size:30px;font-weight:700;letter-spacing:-.025em;font-variant-numeric:tabular-nums;line-height:1.1;color:var(--wbx-text);display:flex;align-items:baseline;gap:5px}
.wbx-metric-v[data-tone="ok"]{color:var(--wbx-ok)}
.wbx-metric-v[data-tone="warn"]{color:var(--wbx-warn)}
.wbx-metric-unit{font-size:13px;font-weight:500;color:var(--wbx-text-2);letter-spacing:0}
.wbx-metric-s{margin:6px 0 0;font-size:11.5px;color:var(--wbx-text-2);font-variant-numeric:tabular-nums}

/* ---- 总览：分段控件与筛选条 ---- */
.wbx-segmented{display:inline-flex;padding:2px;gap:2px;border:1px solid var(--wbx-border);border-radius:8px;background:var(--wbx-surface-inset)}
.wbx-seg{min-width:34px;height:24px;padding:0 8px;border:0;border-radius:6px;background:transparent;color:var(--wbx-text-2);font:inherit;font-size:11.5px;font-variant-numeric:tabular-nums;cursor:pointer}
.wbx-seg:hover{color:var(--wbx-text)}
.wbx-seg:focus-visible{outline:2px solid var(--wbx-accent);outline-offset:1px}
.wbx-seg[data-selected="true"]{background:var(--wbx-accent-fill);color:var(--wbx-on-fill);font-weight:600}
.wbx-filter-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 12px;border:1px solid var(--wbx-border);border-radius:11px;background:var(--wbx-surface-inset);min-width:0}
.wbx-filter-search{flex:1 1 220px;max-width:340px}
.wbx-req-total{color:var(--wbx-text);font-variant-numeric:tabular-nums}
.wbx-table--req{min-width:900px}

/* ---- 账号页：子标签 / 版本切换 ---- */
.wbx-subtabs{display:flex;align-items:center;gap:4px;padding-bottom:8px;border-bottom:1px solid var(--wbx-border);overflow-x:auto;scrollbar-width:none;min-width:0}
.wbx-subtabs::-webkit-scrollbar{display:none}
.wbx-subtab{height:28px;padding:0 10px;border:0;border-radius:7px;background:transparent;color:var(--wbx-text-2);font:inherit;font-size:12.5px;cursor:pointer;white-space:nowrap}
.wbx-subtab:hover{background:var(--wbx-surface-inset);color:var(--wbx-text)}
.wbx-subtab:focus-visible{outline:2px solid var(--wbx-accent);outline-offset:1px}
.wbx-subtab[data-active="true"]{background:color-mix(in srgb,var(--wbx-accent) 9%,var(--wbx-surface-card));color:var(--wbx-accent);font-weight:600}
.wbx-realm-switch{display:inline-flex;gap:6px;align-self:flex-start}
.wbx-realm-btn{height:30px;padding:0 14px;border-radius:8px;border:1px solid var(--wbx-border);background:var(--wbx-surface-card);color:var(--wbx-text-2);font:inherit;font-size:12.5px;cursor:pointer;white-space:nowrap}
.wbx-realm-btn:hover{border-color:var(--wbx-border-strong);color:var(--wbx-text)}
.wbx-realm-btn:focus-visible{outline:2px solid var(--wbx-accent);outline-offset:2px}
.wbx-realm-btn[data-selected="true"]{border-color:var(--wbx-warn);color:var(--wbx-warn);background:color-mix(in srgb,var(--wbx-warn) 7%,var(--wbx-surface-card));font-weight:600}

/* ---- 账号页：两行操作栏 ---- */
.wbx-action-rows{display:flex;flex-direction:column;gap:7px;padding:9px 11px;border:1px solid var(--wbx-border);border-radius:11px;background:var(--wbx-surface-inset);min-width:0}
.wbx-action-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}
.wbx-action-sep{width:1px;height:20px;background:var(--wbx-border-strong);margin:0 3px;flex:0 0 auto}
.wbx-group-head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;padding:4px 2px 0;min-width:0}
.wbx-group-title{font-size:14px;font-weight:700;color:var(--wbx-text);display:inline-flex;align-items:baseline;gap:6px;flex-wrap:wrap}
.wbx-group-title .wbx-muted{font-weight:400}

/* ---- 账号页：表格 ----
   Auto layout, not fixed widths: a fixed layout assigned every column a pixel
   width, which left the account column only a few dozen pixels on a normal
   window, so its content wrapped into a tall cramped stack. Letting the browser
   size columns from content keeps each row as compact as the reference page, and
   the account column absorbs whatever space is left. */
.wbx-table--acct{table-layout:auto;min-width:960px}
.wbx-table--acct th,.wbx-table--acct td{padding:7px 9px;vertical-align:middle}
.wbx-table--acct td{white-space:nowrap;overflow:visible;max-width:none}
.wbx-td-check{width:34px;padding-left:11px !important;padding-right:0 !important}
.wbx-td-ver{width:1%;white-space:nowrap}
.wbx-td-account{min-width:230px;max-width:340px}
.wbx-td-state,.wbx-td-chips,.wbx-td-proxy,.wbx-td-weight,.wbx-td-credit,.wbx-td-num{width:1%;white-space:nowrap}
/* The operations column holds five buttons on its first line and the outbound
   identity plus Delete on its second. A percentage width shrank it to the
   narrowest cell, which stacked every button on its own line, so it gets an
   explicit floor wide enough for that first line. */
.wbx-td-ops{width:1%;min-width:304px;white-space:nowrap}
.wbx-acct-tr[data-off="true"]{opacity:.66}
.wbx-acct-tags{display:flex;flex-direction:column;gap:2px;align-items:flex-start}
.wbx-tag{display:inline-flex;align-items:center;height:17px;padding:0 5px;border-radius:4px;font-size:10px;font-weight:500;white-space:nowrap;border:1px solid var(--wbx-border);background:var(--wbx-surface-inset);color:var(--wbx-text-2)}
.wbx-tag[data-realm="cn"]{color:var(--wbx-warn);background:color-mix(in srgb,var(--wbx-warn) 9%,var(--wbx-surface-card));border-color:color-mix(in srgb,var(--wbx-warn) 30%,var(--wbx-border))}
.wbx-tag[data-realm="intl"]{color:var(--wbx-accent);background:color-mix(in srgb,var(--wbx-accent) 9%,var(--wbx-surface-card));border-color:color-mix(in srgb,var(--wbx-accent) 30%,var(--wbx-border))}
.wbx-acct-exp{margin:3px 0 0;font-size:10px;color:var(--wbx-text-2);white-space:nowrap}
.wbx-acct-body{display:flex;flex-direction:column;gap:2px;min-width:0;white-space:normal}
.wbx-acct-name-row{display:flex;align-items:center;gap:6px;flex-wrap:nowrap;min-width:0}
.wbx-chip-soft{display:inline-flex;align-items:center;height:17px;padding:0 5px;border-radius:4px;font-size:10px;background:var(--wbx-surface-inset);border:1px solid var(--wbx-border);color:var(--wbx-text-2);white-space:nowrap;flex:0 0 auto}
.wbx-acct-name{font-size:12.5px;font-weight:600;color:var(--wbx-text);overflow-wrap:anywhere;min-width:0}
.wbx-acct-links{display:flex;gap:3px;align-items:center;flex-wrap:wrap}
.wbx-link-btn{border:1px solid var(--wbx-border);background:transparent;padding:0 5px;height:17px;color:var(--wbx-text-2);font:inherit;font-size:10px;line-height:1;cursor:pointer;border-radius:4px;white-space:nowrap;display:inline-flex;align-items:center}
.wbx-link-btn:hover{color:var(--wbx-accent);border-color:color-mix(in srgb,var(--wbx-accent) 40%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-accent) 6%,transparent)}
.wbx-link-btn:focus-visible{outline:2px solid var(--wbx-accent);outline-offset:1px}
.wbx-acct-note{font-size:10px;color:var(--wbx-text-2);max-width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wbx-acct-meta{margin:0;font-size:10.5px;color:var(--wbx-text-2);font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}
.wbx-acct-err{margin:0;font-size:10.5px;color:var(--wbx-warn);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%;cursor:help}
.wbx-activity{display:inline-flex;align-items:center;height:21px;padding:0 8px;border-radius:5px;font-size:11px;font-weight:600;white-space:nowrap;border:1px solid var(--wbx-border);background:var(--wbx-surface-inset);color:var(--wbx-text-2)}
.wbx-activity[data-tone="ok"]{color:var(--wbx-ok);background:color-mix(in srgb,var(--wbx-ok) 8%,var(--wbx-surface-card));border-color:color-mix(in srgb,var(--wbx-ok) 28%,var(--wbx-border))}
.wbx-activity[data-tone="warn"]{color:var(--wbx-warn);background:color-mix(in srgb,var(--wbx-warn) 8%,var(--wbx-surface-card));border-color:color-mix(in srgb,var(--wbx-warn) 28%,var(--wbx-border))}
.wbx-activity[data-tone="bad"]{color:var(--wbx-bad);background:color-mix(in srgb,var(--wbx-bad) 8%,var(--wbx-surface-card));border-color:color-mix(in srgb,var(--wbx-bad) 28%,var(--wbx-border))}
.wbx-act-chips{display:flex;flex-direction:column;gap:2px;align-items:flex-start}
.wbx-mini-chip{display:inline-flex;align-items:center;height:17px;padding:0 6px;border-radius:4px;font-size:10px;white-space:nowrap;border:1px solid var(--wbx-border);background:var(--wbx-surface-card);color:var(--wbx-text-2)}
.wbx-mini-chip[data-tone="ok"]{color:var(--wbx-ok);border-color:color-mix(in srgb,var(--wbx-ok) 26%,var(--wbx-border))}
.wbx-mini-chip[data-tone="warn"]{color:var(--wbx-warn);border-color:color-mix(in srgb,var(--wbx-warn) 30%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-warn) 7%,var(--wbx-surface-card))}
.wbx-select--mini{height:26px;font-size:11px;padding:0 4px;border-radius:5px;width:auto;max-width:96px}
.wbx-input--mini{height:26px;font-size:11px;padding:0 4px;border-radius:5px;width:auto}
.wbx-weight{width:46px;text-align:center;font-variant-numeric:tabular-nums}
.wbx-credit-cell{display:flex;flex-direction:column;gap:2px;align-items:flex-start}
.wbx-credit-num{font-size:11.5px;font-variant-numeric:tabular-nums;white-space:nowrap}
.wbx-credit-num b{color:var(--wbx-ok);font-weight:600}
.wbx-credit-size{color:var(--wbx-text-2);font-size:10.5px}
.wbx-credit-sub{display:flex;align-items:center;gap:4px;flex-wrap:nowrap}

/* Operation buttons wrap into two rows inside one narrow column, so the row stays
   compact instead of growing a vertical stack of six buttons. */
/* Exactly two lines: five actions on the first, outbound identity + Delete on the
   second. nowrap is the point — wrapping produced one button per line. */
.wbx-acct-ops{display:flex;flex-wrap:nowrap;gap:4px;align-items:center}
.wbx-acct-ops--row2{margin-top:5px}
.wbx-acct-ops--row2 .wbx-muted{flex:0 0 auto;white-space:nowrap}
.wbx-identity{display:inline-flex;align-items:center;height:16px;padding:0 4px;border-radius:3px;font-size:9.5px;font-weight:600;border:1px solid var(--wbx-border);background:var(--wbx-surface-inset);color:var(--wbx-text-2)}
.wbx-identity[data-on="true"]{background:var(--wbx-accent-fill);border-color:var(--wbx-accent-fill);color:var(--wbx-on-fill)}
.wbx-cell-wrap{white-space:normal !important;max-width:420px !important;overflow-wrap:anywhere}

/* ---- 模态框 ---- */
.wbx-modal-backdrop{position:fixed;inset:0;background:color-mix(in srgb,var(--wbx-text) 34%,transparent);display:flex;align-items:center;justify-content:center;padding:24px;z-index:60}
.wbx-modal{width:min(560px,100%);max-height:82vh;overflow:auto;background:var(--wbx-surface-card);border:1px solid var(--wbx-border);border-radius:14px;padding:16px 18px;display:flex;flex-direction:column;gap:12px;box-shadow:0 12px 40px color-mix(in srgb,var(--wbx-text) 22%,transparent)}
.wbx-modal-title{margin:0;font-size:14px;font-weight:600;color:var(--wbx-text)}
.wbx-modal--wide{width:min(760px,100%)}
/* 模型调用 Key 的编辑弹窗：固定头尾、中间滚动的三段式。
   以前整个弹窗只有一个滚动容器：46 个模型 + 6 个账号把「保存」推到一屏之外，
   用户看不到按钮，以为保存不了。头尾固定后，按钮始终留在视口里。 */
.wbx-modal--keys{width:min(820px,100%);max-height:min(88vh,840px);padding:0;gap:0;overflow:hidden}
.wbx-keys-head{flex:0 0 auto;display:flex;align-items:flex-start;gap:10px;padding:14px 20px 11px;border-bottom:1px solid var(--wbx-border)}
.wbx-keys-head-text{flex:1 1 auto;min-width:0}
.wbx-keys-sub{margin:3px 0 0;font-size:11.5px;color:var(--wbx-text-2);line-height:1.55}
.wbx-keys-x{flex:0 0 auto;width:26px;height:26px;border:0;border-radius:7px;background:transparent;color:var(--wbx-text-2);font-size:16px;line-height:1;cursor:pointer}
.wbx-keys-x:hover{background:var(--wbx-surface-inset);color:var(--wbx-text)}
.wbx-keys-body{flex:1 1 auto;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:12px;padding:14px 20px 16px}
.wbx-keys-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px 14px;min-width:0}
.wbx-keys-row--3{grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(150px,auto);align-items:end}
.wbx-keys-toggle{display:flex;flex-direction:column;gap:4px;min-width:0}
.wbx-keys-toggle-body{display:flex;align-items:center;height:30px}
.wbx-keys-section{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;padding-top:2px}
.wbx-keys-section-title{font-size:12px;font-weight:600;color:var(--wbx-text)}
.wbx-keys-foot{flex:0 0 auto;display:flex;flex-direction:column;gap:8px;padding:11px 20px 12px;border-top:1px solid var(--wbx-border);background:var(--wbx-surface-inset)}
.wbx-keys-foot-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.wbx-keys-foot-hint{flex:1 1 220px;min-width:0}
@media (max-width:640px){
  .wbx-keys-row,.wbx-keys-row--3{grid-template-columns:minmax(0,1fr)}
}
/* 白名单选择器：标题 + 已选计数 + 右侧工具，下面一块限高的可滚动清单。 */
.wbx-pick{display:flex;flex-direction:column;gap:6px;min-width:0}
.wbx-pick-head{display:flex;align-items:center;gap:7px;flex-wrap:wrap;min-width:0}
.wbx-pick-title{font-size:12px;font-weight:600;color:var(--wbx-text)}
.wbx-pick-tools{margin-left:auto;display:flex;align-items:center;gap:5px;flex-wrap:wrap;min-width:0}
.wbx-pick-tools .wbx-input{width:190px;height:26px;font-size:11.5px;padding:0 8px}
.wbx-whitelist{max-height:168px;overflow:auto;display:flex;flex-direction:column;gap:8px;padding:8px 10px;border:1px solid var(--wbx-border);border-radius:8px;background:var(--wbx-surface-inset)}
.wbx-whitelist-group{display:flex;flex-direction:column;gap:4px}
.wbx-whitelist-head{display:flex;align-items:center;gap:6px;font-size:11px}
.wbx-whitelist-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(168px,1fr));gap:4px 10px}
.wbx-whitelist-item{display:flex;align-items:center;gap:6px;font-size:11.5px;color:var(--wbx-text);cursor:pointer;user-select:none;min-width:0}
.wbx-whitelist-item span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wbx-textarea{width:100%;height:auto;min-height:130px;padding:9px 10px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;line-height:1.5;resize:vertical;border-radius:8px;border:1px solid var(--wbx-border-strong);background:var(--wbx-surface-inset);color:var(--wbx-text)}

/* ---- 网关模型页：页头 ---- */
.wbx-page-head{display:flex;align-items:flex-start;gap:16px;flex-wrap:wrap;justify-content:space-between;min-width:0}
.wbx-page-head-text{flex:1 1 320px;min-width:0}
.wbx-page-title{margin:0;font-size:20px;font-weight:700;letter-spacing:-.02em;color:var(--wbx-text);line-height:1.25}
.wbx-page-sub{margin:6px 0 0;font-size:12.5px;color:var(--wbx-text-2);line-height:1.6}
.wbx-page-hint{flex:0 0 auto;align-self:center;font-size:12px;color:var(--wbx-text-2);padding:5px 10px;border-radius:7px;border:1px solid var(--wbx-border);background:var(--wbx-surface-inset);white-space:nowrap}

/* ---- 网关模型清单 ---- */
.wbx-catalog-title{display:inline-flex;align-items:baseline;gap:5px;flex-wrap:wrap}
.wbx-catalog-realm{font-weight:600;color:var(--wbx-text)}
.wbx-catalog-count{font-weight:600;color:var(--wbx-text)}
.wbx-catalog-selected{font-weight:600;color:var(--wbx-accent)}
.wbx-catalog-lede{font-weight:400;max-width:56ch;line-height:1.5}
.wbx-filter-bar--plain{border:0;background:transparent;padding:0}
.wbx-catalog-note{margin:0;font-size:12px;color:var(--wbx-text-2);line-height:1.65}
.wbx-catalog-banner{display:flex;align-items:center;gap:8px;padding:9px 13px;border-radius:9px;border:1px solid color-mix(in srgb,var(--wbx-ok) 30%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-ok) 7%,var(--wbx-surface-card));color:var(--wbx-ok);font-size:12px;font-weight:600;min-width:0}
.wbx-catalog-banner-text{overflow-wrap:anywhere;font-weight:600}
.wbx-catalog-wrap{max-height:min(58vh,640px);overflow-y:auto}
.wbx-table--models{min-width:1080px}
.wbx-table--models tbody tr[data-off="true"] td:not(:first-child){opacity:.55}
.wbx-model-id{display:inline-flex;align-items:center;gap:8px;cursor:pointer;min-width:0}
.wbx-model-id input{cursor:pointer;flex:0 0 auto}
.wbx-model-id .wbx-mono{font-size:12px;font-weight:600;color:var(--wbx-text)}
.wbx-badge-soft{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:999px;font-size:11px;font-weight:600;white-space:nowrap;border:1px solid var(--wbx-border);background:var(--wbx-surface-inset);color:var(--wbx-text-2)}
.wbx-badge-soft[data-tone="ok"]{color:var(--wbx-ok);background:color-mix(in srgb,var(--wbx-ok) 10%,var(--wbx-surface-card));border-color:color-mix(in srgb,var(--wbx-ok) 32%,var(--wbx-border))}
.wbx-badge-soft[data-tone="warn"]{color:var(--wbx-warn);background:color-mix(in srgb,var(--wbx-warn) 10%,var(--wbx-surface-card));border-color:color-mix(in srgb,var(--wbx-warn) 32%,var(--wbx-border))}
.wbx-badge-soft[data-tone="accent"]{color:var(--wbx-accent);background:color-mix(in srgb,var(--wbx-accent) 10%,var(--wbx-surface-card));border-color:color-mix(in srgb,var(--wbx-accent) 32%,var(--wbx-border))}
.wbx-badge-soft[data-tone="idle"]{color:var(--wbx-text-2);background:var(--wbx-surface-inset)}
.wbx-cap-row{display:flex;gap:4px;flex-wrap:wrap;align-items:center}
.wbx-think{display:flex;flex-direction:column;gap:3px;min-width:0}
.wbx-think-note{font-size:10.5px;color:var(--wbx-text-2);white-space:nowrap}
.wbx-sample{display:flex;flex-direction:column;gap:3px;align-items:flex-start}
.wbx-sample-chip{display:inline-flex;align-items:center;height:20px;padding:0 8px;border-radius:6px;font-size:11px;font-variant-numeric:tabular-nums;border:1px solid var(--wbx-border);background:var(--wbx-surface-inset);color:var(--wbx-text);white-space:nowrap}
.wbx-exit-current--inline{font-size:13px;font-weight:600}

/* ---- 自动化页 ---- */
.wbx-auto-grid-2{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:11px;min-width:0}
.wbx-auto-grid-3{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:11px;min-width:0}
.wbx-auto-grid-3--tight{grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:9px}
.wbx-auto-grid-5{display:grid;grid-template-columns:repeat(auto-fit,minmax(168px,1fr));gap:11px;min-width:0}
.wbx-auto-tile{border:1px solid var(--wbx-border);border-radius:12px;background:var(--wbx-surface-card);padding:13px 15px;display:flex;flex-direction:column;gap:6px;min-width:0;position:relative;overflow:hidden}
/* A tone-marked tile carries a 3px edge in its state colour, so 猫猫旅行状态 and
   the other status tiles read at a glance instead of only by the number's hue. */
.wbx-auto-tile[data-tone]::before{content:'';position:absolute;left:0;top:0;bottom:0;width:3px;background:var(--wbx-idle);border-radius:0 3px 3px 0}
.wbx-auto-tile[data-tone="ok"]::before{background:var(--wbx-ok)}
.wbx-auto-tile[data-tone="warn"]::before{background:var(--wbx-warn)}
.wbx-auto-tile[data-tone="accent"]::before{background:var(--wbx-accent)}
.wbx-auto-tile[data-tone] { padding-left: 17px }
.wbx-auto-tile-k{margin:0;font-size:11.5px;color:var(--wbx-text-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wbx-auto-tile-v{font-size:22px;font-weight:700;letter-spacing:-.02em;line-height:1.2;color:var(--wbx-text);overflow-wrap:anywhere}
.wbx-auto-tile-v[data-tone="ok"]{color:var(--wbx-ok)}
.wbx-auto-tile-v[data-tone="warn"]{color:var(--wbx-warn)}
.wbx-auto-tile-v[data-tone="accent"]{color:var(--wbx-accent)}
.wbx-auto-tile-s{margin:0;font-size:11px;color:var(--wbx-text-2);line-height:1.5}
.wbx-auto-slotline{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:11px 14px;border:1px solid var(--wbx-border);border-radius:10px;background:var(--wbx-surface-inset);font-size:12px;color:var(--wbx-text-2);min-width:0}
.wbx-auto-slotline b{color:var(--wbx-text);font-variant-numeric:tabular-nums}
.wbx-auto-done{color:var(--wbx-ok);font-weight:600;margin-left:auto;white-space:nowrap}
.wbx-auto-mini{display:flex;flex-direction:column;gap:3px;padding:9px 12px;border:1px solid var(--wbx-border);border-radius:10px;background:var(--wbx-surface-inset);min-width:0}
.wbx-auto-mini-k{font-size:11px;color:var(--wbx-text-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wbx-auto-mini-v{font-size:17px;font-weight:700;font-variant-numeric:tabular-nums;color:var(--wbx-text)}
.wbx-auto-mini-v[data-tone="accent"]{color:var(--wbx-accent)}
.wbx-auto-mini-v[data-tone="warn"]{color:var(--wbx-warn)}
.wbx-table--tasks{min-width:860px}
.wbx-task-name{display:flex;flex-direction:column;gap:2px}
.wbx-task-name b{font-size:12.5px;color:var(--wbx-text);font-weight:600}
.wbx-task-name .wbx-mono{font-size:11px;color:var(--wbx-text-2)}
.wbx-reward{font-size:11.5px;font-weight:600;color:var(--wbx-accent);white-space:nowrap}
.wbx-auto-log-head{display:flex;align-items:center;gap:8px;margin-top:2px}
.wbx-auto-log-title{font-size:12px;font-weight:600;color:var(--wbx-text-2)}
.wbx-auto-log{border:1px solid var(--wbx-border);border-radius:10px;background:var(--wbx-surface-inset);padding:10px 12px;max-height:260px;overflow:auto;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;line-height:1.65;color:var(--wbx-text);white-space:pre-wrap;overflow-wrap:anywhere}
.wbx-auto-log--empty{color:var(--wbx-text-2);font-family:inherit;font-size:12px;white-space:normal}
.wbx-auto-log-line{padding:1px 0}

/* 每日任务 内的「国际版每日签到」子区块 */
.wbx-auto-sub{border:1px solid var(--wbx-border);border-radius:11px;background:var(--wbx-surface-inset);padding:13px 15px;display:flex;flex-direction:column;gap:11px;min-width:0}
.wbx-auto-sub-head{display:flex;align-items:flex-start;gap:12px;flex-wrap:wrap;justify-content:space-between;min-width:0}
.wbx-auto-sub-text{flex:1 1 320px;min-width:0}
.wbx-auto-sub-title{margin:0;font-size:13.5px;font-weight:600;color:var(--wbx-text)}
.wbx-auto-sub-sub{margin:4px 0 0;font-size:11.5px;color:var(--wbx-text-2);line-height:1.55}
.wbx-auto-sub-note{margin:0;font-size:11.5px;color:var(--wbx-text-2);line-height:1.6}
.wbx-auto-check{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:9px 11px;border:1px solid var(--wbx-border);border-radius:9px;background:var(--wbx-surface-card);cursor:pointer;user-select:none}
.wbx-auto-check input{cursor:pointer;flex:0 0 auto;width:15px;height:15px;accent-color:var(--wbx-accent-fill)}
.wbx-auto-check-title{font-size:12.5px;font-weight:600;color:var(--wbx-text)}
.wbx-auto-check-state{font-style:normal;font-size:11.5px;color:var(--wbx-text-2)}
.wbx-auto-check-state[data-on="true"]{color:var(--wbx-ok)}

/* ---- 更新页 ---- */
/* The version card is the one place a "have / want" pair is a sentence, not a
   table row: the two numbers are the whole message, so they get their own
   scale and an arrow between them. */
.wbx-update-pair{display:flex;align-items:center;gap:12px;flex-wrap:wrap;min-width:0;padding:11px 13px;border:1px solid var(--wbx-border);border-radius:11px;background:var(--wbx-surface-inset)}
.wbx-update-version{display:flex;flex-direction:column;gap:2px;min-width:0}
.wbx-update-version-k{font-size:10.5px;color:var(--wbx-text-2);letter-spacing:.02em}
.wbx-update-version-v{font-size:20px;font-weight:700;line-height:1.15;font-variant-numeric:tabular-nums;color:var(--wbx-text);overflow-wrap:anywhere}
.wbx-update-version-v[data-tone="accent"]{color:var(--wbx-accent)}
.wbx-update-version-v[data-tone="warn"]{color:var(--wbx-warn)}
.wbx-update-version-v[data-tone="idle"]{color:var(--wbx-text-2)}
.wbx-update-arrow{font-size:16px;color:var(--wbx-text-2);flex:0 0 auto}
.wbx-update-headline{margin:0;font-size:12px;color:var(--wbx-text-2);line-height:1.6}
/* Release notes are plain text (white-space:pre-wrap): the gateway's changelog
   is markdown and rendering it would need a parser this bundle does not ship. */
.wbx-update-notes{margin:0;padding:10px 12px;border:1px solid var(--wbx-border);border-radius:10px;background:var(--wbx-surface-inset);max-height:260px;overflow:auto;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;line-height:1.7;color:var(--wbx-text);white-space:pre-wrap;overflow-wrap:anywhere}
.wbx-update-link{font-size:12px;color:var(--wbx-accent);text-decoration:none;border-bottom:1px dashed color-mix(in srgb,var(--wbx-accent) 45%,transparent);overflow-wrap:anywhere}
.wbx-update-link:hover{border-bottom-style:solid}
.wbx-update-link:focus-visible{outline:2px solid var(--wbx-accent);outline-offset:2px}
.wbx-update-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:10px;min-width:0}
.wbx-update-row[data-current="true"]{background:color-mix(in srgb,var(--wbx-accent) 7%,var(--wbx-surface-card))}
.wbx-steps{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:5px;font-size:12px;color:var(--wbx-text-2);line-height:1.65}
.wbx-steps b{color:var(--wbx-text);font-weight:600}
.wbx-steps code,.wbx-mono-strong{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;color:var(--wbx-text)}
/* A header chip that is also a jump link: it must look like the chips beside it
   and still read as clickable, so it keeps the chip frame and only gains a
   pointer + hover outline. */
.wbx-chip-btn{cursor:pointer;font:inherit;font-size:11px;line-height:1.5;border:1px solid color-mix(in srgb,var(--wbx-warn) 42%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-warn) 8%,var(--wbx-surface-card));color:var(--wbx-warn);padding:1px 7px;border-radius:999px;white-space:nowrap}
.wbx-chip-btn:hover{background:color-mix(in srgb,var(--wbx-warn) 16%,var(--wbx-surface-card))}
.wbx-chip-btn:focus-visible{outline:2px solid var(--wbx-warn);outline-offset:2px}
/* The single global plugin-update entry in the header. Neutral at rest so it is
   always discoverable, tinted only to report an available update or a failure. */
.wbx-plugin-entry{display:inline-flex;align-items:center;gap:5px;cursor:pointer;font:inherit;font-size:11.5px;line-height:1.5;border:1px solid var(--wbx-border);background:var(--wbx-surface-inset);color:var(--wbx-text-2);padding:2px 9px;border-radius:999px;white-space:nowrap}
.wbx-plugin-entry:hover{background:var(--wbx-surface-card);border-color:var(--wbx-border-strong);color:var(--wbx-text)}
.wbx-plugin-entry:focus-visible{outline:2px solid var(--wbx-accent);outline-offset:2px}
.wbx-plugin-entry[data-state="available"],.wbx-plugin-entry[data-state="active"]{border-color:color-mix(in srgb,var(--wbx-warn) 42%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-warn) 8%,var(--wbx-surface-card));color:var(--wbx-warn);font-weight:600}
.wbx-plugin-entry[data-state="available"]:hover,.wbx-plugin-entry[data-state="active"]:hover{background:color-mix(in srgb,var(--wbx-warn) 16%,var(--wbx-surface-card))}
.wbx-plugin-entry[data-state="current"]{border-color:color-mix(in srgb,var(--wbx-ok) 32%,var(--wbx-border));color:var(--wbx-ok)}
.wbx-plugin-entry[data-state="error"]{border-color:color-mix(in srgb,var(--wbx-bad) 38%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-bad) 7%,var(--wbx-surface-card));color:var(--wbx-bad)}
.wbx-plugin-entry[data-active="true"]{border-color:color-mix(in srgb,var(--wbx-accent) 55%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-accent) 10%,var(--wbx-surface-card));color:var(--wbx-accent)}
.wbx-channel{min-width:0}
.wbx-channel-model{display:flex;flex-direction:column;align-items:flex-start;gap:2px;min-width:0;padding:2px 0;white-space:normal;overflow-wrap:anywhere}
.wbx-channel-compact .wbx-table{min-width:0}
.wbx-channel-compact td:first-child{white-space:normal;overflow-wrap:anywhere}
.wbx-table.wbx-channel-accounts{min-width:920px}
.wbx-channel-accounts td[data-col="账号"]{white-space:normal;overflow-wrap:anywhere}
.wbx-channel-accounts td[data-col="操作"]{min-width:155px;max-width:280px}
@container (max-width: 960px){
  .wbx-table.wbx-channel-accounts,.wbx-channel-accounts tbody{display:block;min-width:0}
  .wbx-channel-accounts thead{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
  .wbx-channel-accounts tbody tr{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;padding:13px}
  .wbx-channel-accounts tr+tr{border-top:1px solid var(--wbx-border)}
  .wbx-channel-accounts td[data-col]{display:flex;flex-direction:column;gap:3px;min-width:0;max-width:none;padding:0;border:0;white-space:normal;overflow-wrap:anywhere}
  .wbx-channel-accounts td::before{content:attr(data-col);color:var(--wbx-text-2);font-size:11px}
  .wbx-channel-accounts td[data-col="账号"]{order:-2;grid-column:span 2;font-size:13px}
  .wbx-channel-accounts td[data-col="状态"]{order:-1}
  .wbx-channel-accounts td[data-col="有效期"]{grid-column:span 2}
  .wbx-channel-accounts td[data-col="操作"]{grid-column:1/-1;flex-direction:row;align-items:center;gap:8px}
}
@container (max-width: 540px){
  .wbx-channel-accounts tbody tr{grid-template-columns:repeat(2,minmax(0,1fr));padding:11px;gap:9px}
  .wbx-channel-accounts td[data-col="账号"]{grid-column:1}
  .wbx-channel-accounts td[data-col="有效期"]{grid-column:span 1}
  .wbx-channel-accounts td[data-col="操作"]{padding-top:9px;border-top:1px solid var(--wbx-border)}
  .wbx-channel-accounts td[data-col="操作"]::before{display:none}
  .wbx-channel-compact .wbx-table :is(th,td){padding:6px 5px}
}
`
