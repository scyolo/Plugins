window.__ModuleLoader__.load({
  id: 'dsh-codearts-hub',
  factory(require) {
    'use strict';
    const React = require('react');
    const h = React.createElement;
    const useState = React.useState;
    const useEffect = React.useEffect;
    const useCallback = React.useCallback;
    const useRef = React.useRef;
    const API_BASE = '/api/codearts-hub';
    /** Provider route this plugin owns; keep in sync with the Host adapter. */
    const PROVIDER_ID = 'codeart';
    const LOCALE = 'zh-CN';
    /** Codes the host retries on its own; keep in sync with lib/adapter.js classifyFailure. */
    const RETRYABLE_CODES = ['RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT', 'EMPTY_RESPONSE'];
    const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace';
    // ---- safe readers -------------------------------------------------
    function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
    function obj(v) { return isObj(v) ? v : {}; }
    function arr(v) { return Array.isArray(v) ? v : []; }
    function num(v) { const n = Number(v); return isFinite(n) ? n : 0; }
    function str(v) { return v === null || v === undefined ? '' : String(v); }
    function errText(e) {
      if (!e) return '未知错误';
      if (typeof e === 'string') return e;
      const msg = str(e.message);
      if (msg) {
        if (/failed to fetch|networkerror|load failed/i.test(msg)) return '无法连接到本机 DSH 服务（fetch 失败）';
        return msg;
      }
      return '请求失败';
    }
    function cx() {
      let out = '';
      for (let i = 0; i < arguments.length; i += 1) {
        const piece = arguments[i];
        if (piece) out = out ? out + ' ' + piece : piece;
      }
      return out;
    }
    // ---- formatting ----------------------------------------------------
    function fmtInt(v) { return num(v).toLocaleString(LOCALE); }
    function fmtTokens(v) {
      const n = num(v);
      const abs = Math.abs(n);
      if (abs >= 1000000) return (n / 1000000).toLocaleString(LOCALE, { maximumFractionDigits: 1 }) + 'M';
      if (abs >= 10000) return (n / 1000).toLocaleString(LOCALE, { maximumFractionDigits: 1 }) + 'K';
      return n.toLocaleString(LOCALE);
    }
    function fmtRate(v) {
      if (v === null || v === undefined) return '—';
      const n = Number(v);
      if (!isFinite(n)) return '—';
      const pct = Math.max(0, Math.min(1, n)) * 100;
      return pct.toLocaleString(LOCALE, { maximumFractionDigits: 1 }) + '%';
    }
    function fmtWan(v) {
      const n = num(v);
      if (Math.abs(n) >= 10000) return (n / 10000).toLocaleString(LOCALE, { maximumFractionDigits: 1 });
      return n.toLocaleString(LOCALE);
    }
    function fmtCompact(v) {
      const n = num(v);
      const abs = Math.abs(n);
      if (abs >= 1000000) return (n / 1000000).toLocaleString(LOCALE, { maximumFractionDigits: 1 }) + 'M';
      if (abs >= 1000) return (n / 1000).toLocaleString(LOCALE, { maximumFractionDigits: 1 }) + 'K';
      return n.toLocaleString(LOCALE);
    }
    function fmtDateTime(v) {
      const s = str(v);
      if (!s) return '—';
      const d = new Date(s);
      if (isNaN(d.getTime())) return s;
      try {
        return d.toLocaleString(LOCALE, {
          year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
        });
      } catch (e) { return s; }
    }
    function fmtDay(day) {
      const s = str(day);
      if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(5, 10);
      return s || '—';
    }
    function fmtCtx(v) {
      const n = num(v);
      if (!n) return '';
      if (n >= 1000000) return (n / 1000000).toLocaleString(LOCALE, { maximumFractionDigits: 1 }) + 'M 上下文';
      if (n >= 1000) return (n / 1000).toLocaleString(LOCALE, { maximumFractionDigits: 0 }) + 'K 上下文';
      return n.toLocaleString(LOCALE) + ' 上下文';
    }
    function fmtMaxOut(v) {
      const n = num(v);
      if (!n) return '';
      if (n >= 1000) return (n / 1000).toLocaleString(LOCALE, { maximumFractionDigits: 0 }) + 'K 输出';
      return n.toLocaleString(LOCALE) + ' 输出';
    }
    // ---- domain helpers ------------------------------------------------
    function rateTone(rate) {
      if (rate === null || rate === undefined) return '';
      const n = Number(rate);
      if (!isFinite(n)) return '';
      if (n < 0.4) return 'red';
      if (n <= 0.8) return 'gold';
      return 'green';
    }
    function barClass(rate) {
      const tone = rateTone(rate);
      if (tone === 'green') return 'ca-bar-green';
      if (tone === 'gold') return 'ca-bar-gold';
      if (tone === 'red') return 'ca-bar-red';
      return 'ca-bar-stub';
    }
    function hourClass(hourIndex) {
      const hr = num(hourIndex);
      if (hr < 6) return 'ca-hour-night';
      if (hr < 11) return 'ca-hour-early';
      if (hr < 17) return 'ca-hour-mid';
      if (hr < 21) return 'ca-hour-eve';
      return 'ca-hour-night';
    }
    function avgCacheRate(days) {
      let sum = 0;
      let count = 0;
      arr(days).forEach(function (item) {
        const d = obj(item);
        if (num(d.requests) <= 0) return;
        const raw = d.cacheHitRate;
        if (raw === null || raw === undefined) return;
        const n = Number(raw);
        if (!isFinite(n)) return;
        sum += Math.max(0, Math.min(1, n));
        count += 1;
      });
      return count ? sum / count : null;
    }
    function slotTone(slots) {
      const free = num(slots.free);
      if (free >= 2) return 'green';
      if (free === 1) return 'amber';
      return 'red';
    }
    /**
     * Lifecycle helpers.
     *
     * The snapshot ships a fully computed `account.lifecycle` — state, stateLabel, tone and the
     * three separate deadlines (STS credential, refresh chain, plan term). The browser renders
     * that verbatim: re-deriving "is this account usable" here is exactly how v1 ended up
     * telling people an account was dead while its refresh chain still had weeks left.
     */
    const LIFECYCLE_LABELS = {
      disabled: '已停用',
      'needs-login': '需要重新登录',
      'expired-renewable': '凭证已过期 · 可续期',
      'renew-failing': '续期失败 · 将重试',
      'term-expired': '权益已到期',
      renewing: '续期中',
      active: '有效',
    };
    /** lifecycle.tone -> the existing ca-chip--{tone} modifier. `ok`/`muted` reuse success/plain. */
    const LIFECYCLE_TONES = { ok: 'success', muted: '', info: 'info', warn: 'warn', danger: 'danger' };
    const HOUR_MS = 60 * 60 * 1000;
    const DAY_MS = 24 * HOUR_MS;
    function lifecycleOf(account) { return obj(obj(account).lifecycle); }
    function lifecycleState(account) { return str(lifecycleOf(account).state); }
    function lifecycleTone(account) { return str(lifecycleOf(account).tone); }
    function lifecycleLabel(account) {
      return str(lifecycleOf(account).stateLabel) || LIFECYCLE_LABELS[lifecycleState(account)] || '状态未知';
    }
    function chipTone(tone) {
      const key = str(tone);
      return Object.prototype.hasOwnProperty.call(LIFECYCLE_TONES, key) ? LIFECYCLE_TONES[key] : '';
    }
    function stateDotClass(account) {
      const tone = lifecycleTone(account);
      if (tone === 'ok') return 'ca-dot--ok';
      if (tone === 'warn') return 'ca-dot--warn';
      if (tone === 'danger') return 'ca-dot--fail';
      return '';
    }
    /** `next` is used only when the host snapshot has not shipped that field yet. */
    function pickNum(source, key, next) {
      const raw = obj(source)[key];
      if (raw === null || raw === undefined) return num(next);
      const n = Number(raw);
      return isFinite(n) ? n : num(next);
    }
    function countByState(accounts) {
      const out = {};
      arr(accounts).map(obj).forEach(function (account) {
        const state = lifecycleState(account) || 'unknown';
        out[state] = (out[state] || 0) + 1;
      });
      return out;
    }
    /** "01:23" under a day, "2 天 04 小时" above — the credential countdown format. */
    function fmtSpan(ms) {
      const total = Number(ms);
      if (total === null || total === undefined || !isFinite(total)) return '—';
      const left = Math.max(0, Math.round(total / 1000));
      if (left >= 86400) {
        const days = Math.floor(left / 86400);
        const hours = Math.floor((left % 86400) / 3600);
        return fmtInt(days) + ' 天 ' + String(hours).padStart(2, '0') + ' 小时';
      }
      const hh = Math.floor(left / 3600);
      const mm = Math.floor((left % 3600) / 60);
      return String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
    }
    /** The STS credential line: `凭证 01:23 后到期` / `凭证 已过期`. */
    function credentialLine(lifecycle) {
      const credential = obj(obj(lifecycle).credential);
      const expiresAt = credential.expiresAt;
      const msLeft = Number(credential.msLeft);
      if (expiresAt === null || expiresAt === undefined) return { label: '凭证', value: '未提供', level: '' };
      if (credential.expired === true || (isFinite(msLeft) && msLeft <= 0)) return { label: '凭证', value: '已过期', level: 'danger' };
      if (!isFinite(msLeft)) return { label: '凭证', value: '到期时间未知', level: '' };
      return { label: '凭证', value: fmtSpan(msLeft) + ' 后到期', level: credential.expiringSoon === true ? 'warn' : '' };
    }
    /** The refresh chain line: always carries the 估算 marker — the upstream never states it. */
    function chainLine(lifecycle) {
      const chain = obj(obj(lifecycle).refreshChain);
      const raw = chain.msLeft;
      if (raw === null || raw === undefined) return { label: '续期链', value: '未签发（估算）', level: 'warn' };
      const msLeft = Number(raw);
      if (!isFinite(msLeft)) return { label: '续期链', value: '未签发（估算）', level: 'warn' };
      if (msLeft <= 0) return { label: '续期链', value: '已到期（估算）', level: 'danger' };
      const days = Number(chain.daysLeft);
      const value = isFinite(days) && days >= 1
        ? '约 ' + fmtInt(days) + ' 天（估算）'
        : '约 ' + fmtInt(Math.max(1, Math.round(msLeft / HOUR_MS))) + ' 小时（估算）';
      return { label: '续期链', value: value, level: msLeft <= 3 * DAY_MS ? 'warn' : '' };
    }
    /** The plan/term line: hidden entirely when the upstream has never reported a term end. */
    function termLine(lifecycle) {
      const term = obj(obj(lifecycle).term);
      const endsAt = str(term.endsAt);
      if (!endsAt) return null;
      if (term.expired === true) return { label: '权益', value: '已于 ' + fmtDate(endsAt) + ' 到期', level: 'danger' };
      const days = Number(term.daysLeft);
      return {
        label: '权益',
        value: '至 ' + fmtDate(endsAt) + (isFinite(days) ? ' · ' + fmtInt(days) + ' 天' : ''),
        level: isFinite(days) && days <= 7 ? 'warn' : '',
      };
    }
    function deadlineClass(level) {
      return level === 'danger' ? 'ca-deadline--danger' : level === 'warn' ? 'ca-deadline--warn' : '';
    }
    function deadlineNode(item, key) {
      if (!item) return null;
      return h('span', { className: cx('ca-deadline', deadlineClass(item.level)), key: key },
        item.label + ' ',
        h('span', { className: 'ca-deadline-v' }, item.value));
    }
    function accountTitle(account, key) {
      return str(account.label) || str(account.userName) || key || '未命名账号';
    }
    function fmtClock(v) {
      const s = str(v);
      if (!s) return '';
      const d = new Date(s);
      if (isNaN(d.getTime())) return s;
      try {
        return d.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', hour12: false });
      } catch (e) { return s; }
    }
    function localDateTimeToIso(value) {
      const s = str(value);
      if (!s) return '';
      const d = new Date(s);
      if (isNaN(d.getTime())) return '';
      try { return d.toISOString(); } catch (e) { return ''; }
    }
    function fmtAmount(v) { return num(v).toLocaleString(LOCALE, { maximumFractionDigits: 2 }); }
    function fmtDate(v) {
      const d = new Date(str(v));
      if (isNaN(d.getTime())) return str(v) || '—';
      try { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); } catch (e) { return str(v); }
    }
    function claimResultText(r) {
      const st = str(r.state);
      if (st === 'claimed') return '已领取 ' + fmtAmount(r.amount) + ' 积分';
      if (st === 'already') return '今天已经签到过';
      if (st === 'failed' || st === 'unavailable') return str(r.message) || (st === 'unavailable' ? '当前不可签到' : '签到失败');
      return str(r.message) || '签到状态未知';
    }
    // ---- theme derivation: which data-ink ramp to use -------------------
    function parseColor(raw) {
      const s = str(raw).trim().toLowerCase();
      if (!s) return null;
      let m = /^#([0-9a-f]{8})$/.exec(s);
      if (m) return parseColor('#' + m[1].slice(0, 6));
      m = /^#([0-9a-f]{4})$/.exec(s);
      if (m) return parseColor('#' + m[1][0] + m[1][0] + m[1][1] + m[1][1] + m[1][2] + m[1][2]);
      m = /^#([0-9a-f]{3})$/.exec(s);
      if (m) return [parseInt(m[1][0] + m[1][0], 16), parseInt(m[1][1] + m[1][1], 16), parseInt(m[1][2] + m[1][2], 16)];
      m = /^#([0-9a-f]{6})$/.exec(s);
      if (m) return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)];
      m = /^rgba?\(\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)/.exec(s);
      if (m) {
        const rgb = [Number(m[1]), Number(m[2]), Number(m[3])];
        if (!isFinite(rgb[0]) || !isFinite(rgb[1]) || !isFinite(rgb[2])) return null;
        return rgb;
      }
      return null;
    }
    function channelLuminance(c) {
      const v = Math.max(0, Math.min(255, Number(c) || 0)) / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    }
    function relativeLuminance(rgb) {
      return 0.2126 * channelLuminance(rgb[0]) + 0.7152 * channelLuminance(rgb[1]) + 0.0722 * channelLuminance(rgb[2]);
    }
    function detectTheme() {
      try {
        if (typeof window === 'undefined' || typeof document === 'undefined') return 'light';
        const root = document.documentElement;
        if (!root || typeof window.getComputedStyle !== 'function') return 'light';
        const computed = window.getComputedStyle(root);
        if (!computed) return 'light';
        const rgb = parseColor(computed.getPropertyValue('--dsw-alias-bg-base'));
        if (!rgb) return 'light';
        return relativeLuminance(rgb) < 0.4 ? 'dark' : 'light';
      } catch (e) {
        return 'light';
      }
    }
    // ---- HTTP ----------------------------------------------------------
    async function request(path, options) {
      const init = options ? Object.assign({}, options) : {};
      const headers = { Accept: 'application/json' };
      if (init.body !== undefined) {
        headers['Content-Type'] = 'application/json';
        if (typeof init.body !== 'string') init.body = JSON.stringify(init.body);
      }
      init.headers = headers;
      let res;
      try {
        res = await fetch(API_BASE + path, init);
      } catch (e) {
        throw new Error('无法连接到本机 DSH 服务（fetch 失败）');
      }
      let data = null;
      try { data = await res.json(); } catch (e) { data = null; }
      if (!data || typeof data !== 'object') {
        throw new Error('响应不是 JSON（HTTP ' + (res && res.status ? res.status : '—') + '）');
      }
      if (data.ok === false) {
        throw new Error(str(data.error) || ('请求失败（HTTP ' + (res && res.status ? res.status : '—') + '）'));
      }
      if (res && res.ok === false) throw new Error('HTTP ' + res.status);
      return data;
    }
    // ---- CSS: one string, rendered by a single <style> in the tree -----
    /**
     * Rules for the two composer cells.
     *
     * They are kept separate and rendered by each cell itself: the settings card's stylesheet
     * only exists while the settings page is open, so a chat-time cell that relied on it would
     * fall back to the browser's defaults (large black text). Both cells mount this same block,
     * and it is also concatenated into the card stylesheet so the two can never drift.
     */
    const COMPOSER_CSS = '.ca-dock-wrap{display:inline-flex;min-width:0;flex:0 0 auto}'
      + '.ca-toolcredit,.ca-dock{display:inline-flex;align-items:center;box-sizing:border-box;max-width:100%;padding:1px 8px;border:none;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary));font-size:calc(var(--dsh-content-font-size-secondary,13px) - 1px);line-height:calc(20px + var(--dsh-content-font-delta-secondary,0px));font-variant-numeric:tabular-nums;white-space:nowrap;flex:0 0 auto;min-width:max-content}'
      + '.ca-sep{color:var(--dsw-alias-separator-primary,currentColor);margin:0 6px}';
    const CSS = `
.ca-root{--ca-terracotta:#c2410c;--ca-rose:#b5473b;--ca-gold:#c9871f;--ca-amber:#e0a33a;--ca-green:#4f7d43;--ca-peach:#f3d9cb;--ca-apricot:#e8b49c;--ca-chart-red:#c25f3d;--ca-hour-night:#6f6a62;--ca-hour-early:#a9741f;--ca-hour-mid:#d97706;--ca-hour-eve:#b5473b;display:flex;flex-direction:column;gap:14px;min-width:0;color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.55;-webkit-font-smoothing:antialiased}.ca-root[data-ca-theme="dark"]{--ca-terracotta:#e88a68;--ca-rose:#cf6f5c;--ca-gold:#d9b25f;--ca-amber:#f0b95e;--ca-green:#8fae78;--ca-peach:#7a4a36;--ca-apricot:#8a5a42;--ca-chart-red:#f0967a;--ca-hour-night:#b0aba1;--ca-hour-early:#f0b95e;--ca-hour-mid:#f0a45e;--ca-hour-eve:#d97b72}.ca-root *{box-sizing:border-box}.ca-root button,.ca-root input,.ca-root select{font-family:inherit;color:inherit}

.ca-panel{display:flex;flex-direction:column;gap:12px;min-width:0}
.ca-notice{display:flex;gap:8px;align-items:flex-start;padding:8px 12px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1);border-left:3px solid var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--ca-rose) 8%,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-primary);font-size:12px;overflow-wrap:anywhere}.ca-notice--success{border-left-color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--ca-green) 8%,var(--dsw-alias-bg-layer-1))}.ca-notice--info{border-left-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}.ca-notice--warn{border-left-color:var(--dsw-alias-state-warn-primary);background:color-mix(in srgb,var(--ca-gold) 10%,var(--dsw-alias-bg-layer-1))}
.ca-notice-text{min-width:0;flex:1}.ca-notice-close{flex:0 0 auto;width:22px;height:22px;display:inline-flex;align-items:center;justify-content:center;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:1;cursor:pointer}.ca-notice-close:hover{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}.ca-notice-close:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.ca-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:32px;padding:0 12px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:12.5px;line-height:1;cursor:pointer;white-space:nowrap;transition:background .15s ease,border-color .15s ease,color .15s ease}.ca-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l2)}.ca-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}.ca-btn:disabled{opacity:.5;cursor:not-allowed}.ca-btn--primary{background:linear-gradient(135deg,#c2410c 0%,#b5473b 100%);border-color:#c2410c;color:#fff;font-weight:600}.ca-btn--primary:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;box-shadow:0 0 0 4px color-mix(in srgb,#c2410c 25%,transparent)}
.ca-btn--primary:hover:not(:disabled){filter:brightness(1.06);border-color:#c2410c}.ca-btn--danger{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 45%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--ca-rose) 6%,var(--dsw-alias-bg-layer-1))}.ca-btn--danger:hover:not(:disabled){background:color-mix(in srgb,var(--ca-rose) 14%,var(--dsw-alias-bg-layer-1));border-color:var(--dsw-alias-state-error-primary)}.ca-btn--quiet{background:transparent;border-color:transparent;color:var(--dsw-alias-label-secondary)}
.ca-btn--quiet:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l1)}.ca-btn--mini{height:26px;padding:0 9px;font-size:11.5px;border-radius:7px}.ca-card{border:1px solid var(--dsw-alias-border-l1);border-radius:14px;background:color-mix(in srgb,var(--ca-terracotta) 5%,var(--dsw-alias-bg-layer-1));padding:12px 14px;display:flex;flex-direction:column;gap:10px;min-width:0}.ca-card-head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;min-width:0}
.ca-card-title{margin:0;font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}.ca-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;min-width:0}.ca-row-end{margin-left:auto}.ca-muted{margin:0;font-size:11.5px;color:var(--dsw-alias-label-secondary);line-height:1.6}.ca-empty{display:flex;align-items:center;justify-content:center;padding:22px 12px;border:1px dashed var(--dsw-alias-border-l1);border-radius:12px;color:var(--dsw-alias-label-secondary);font-size:12px;text-align:center}
.ca-login-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.ca-login-msg{font-size:12px;color:var(--dsw-alias-label-secondary)}.ca-login-msg--done{color:var(--dsw-alias-state-success-primary)}.ca-login-msg--warn{color:var(--dsw-alias-state-warn-primary)}.ca-login-msg--failed,.ca-login-msg--expired{color:var(--dsw-alias-state-error-primary)}.ca-accounts{display:flex;flex-direction:column;gap:8px}
.ca-account{display:flex;gap:12px;align-items:flex-start;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);transition:border-color .15s ease,background .15s ease;min-width:0}.ca-account:hover{border-color:var(--dsw-alias-border-l2);background:color-mix(in srgb,var(--ca-terracotta) 4%,var(--dsw-alias-bg-layer-1))}.ca-account-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}.ca-account-title{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}
.ca-account-name{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ca-account-meta{margin:0;font-size:12px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.ca-account-side{display:flex;flex-direction:column;align-items:flex-end;gap:6px;flex:0 0 auto}
.ca-account-actions{display:flex;gap:6px;align-items:center;flex-wrap:wrap;justify-content:flex-end}.ca-confirm{display:flex;gap:6px;align-items:center}.ca-pill{display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 9px;border-radius:999px;font-size:11.5px;font-weight:600;font-variant-numeric:tabular-nums;border:1px solid color-mix(in srgb,var(--ca-green) 42%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--ca-green) 15%,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-primary);white-space:nowrap}.ca-pill-dot{width:7px;height:7px;border-radius:50%;background:var(--ca-green);flex:0 0 auto}.ca-pill-label{font-size:10.5px;font-weight:500;color:var(--dsw-alias-label-secondary)}
.ca-pill--amber{border-color:color-mix(in srgb,var(--ca-gold) 45%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--ca-gold) 16%,var(--dsw-alias-bg-layer-1))}.ca-pill--amber .ca-pill-dot{background:var(--ca-gold)}.ca-pill--red{border-color:color-mix(in srgb,var(--ca-terracotta) 48%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--ca-terracotta) 16%,var(--dsw-alias-bg-layer-1))}.ca-pill--red .ca-pill-dot{background:var(--ca-terracotta)}
.ca-chip{display:inline-flex;align-items:center;gap:4px;height:20px;padding:0 7px;border-radius:6px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:10.5px;font-weight:500;white-space:nowrap;font-variant-numeric:tabular-nums;max-width:100%;overflow:hidden;text-overflow:ellipsis}.ca-chip--warn{border-color:color-mix(in srgb,var(--ca-gold) 45%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--ca-gold) 14%,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-primary)}.ca-chip--danger{border-color:color-mix(in srgb,var(--ca-rose) 45%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--ca-rose) 12%,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-primary)}.ca-chip--success{border-color:color-mix(in srgb,var(--ca-green) 45%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--ca-green) 12%,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-primary)}
.ca-chip--info{border-color:color-mix(in srgb,var(--ca-apricot) 60%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--ca-peach) 16%,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-primary)}.ca-adv{border:1px dashed var(--dsw-alias-border-l1);border-radius:12px;padding:4px 10px}.ca-adv--open{padding-bottom:12px;background:color-mix(in srgb,var(--ca-terracotta) 3%,var(--dsw-alias-bg-layer-1));border-style:solid}.ca-adv-toggle{display:flex;align-items:center;gap:6px;height:30px;padding:0 2px;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font-size:12.5px;cursor:pointer;border-radius:6px}
.ca-adv-toggle:hover{color:var(--dsw-alias-label-primary)}.ca-adv-toggle:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}.ca-adv-caret{display:inline-block;width:10px;font-size:9px;color:var(--dsw-alias-label-secondary)}.ca-adv-body{display:flex;flex-direction:column;gap:10px;margin-top:8px}.ca-field{display:flex;flex-direction:column;gap:4px;min-width:0}.ca-field-label{font-size:12px;color:var(--dsw-alias-label-secondary)}
.ca-input{height:32px;width:100%;padding:0 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:12.5px;transition:border-color .15s ease,box-shadow .15s ease;min-width:0}.ca-input::placeholder{color:var(--dsw-alias-label-secondary);opacity:.85}.ca-input:hover{border-color:var(--dsw-alias-border-l2)}.ca-input:focus{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;border-color:var(--dsw-alias-border-l2)}.ca-search{max-width:260px}.ca-models{display:flex;flex-direction:column;gap:6px}
.ca-model-row{display:flex;gap:10px;align-items:flex-start;width:100%;text-align:left;padding:8px 10px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:13px;cursor:pointer;transition:border-color .14s ease,background .14s ease}.ca-model-row:hover{border-color:var(--dsw-alias-border-l2);background:color-mix(in srgb,var(--ca-terracotta) 4%,var(--dsw-alias-bg-layer-1))}.ca-model-row:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}.ca-model-row--off{background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-secondary)}
.ca-switch{position:relative;flex:0 0 auto;width:32px;height:18px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);transition:background .16s ease,border-color .16s ease;margin-top:2px}.ca-switch::after{content:'';position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:var(--dsw-alias-label-secondary);transition:transform .16s ease,background .16s ease}.ca-model-row[aria-checked="true"] .ca-switch{background:color-mix(in srgb,var(--ca-terracotta) 58%,var(--dsw-alias-bg-layer-2));border-color:color-mix(in srgb,var(--ca-terracotta) 68%,var(--dsw-alias-border-l1))}.ca-model-row[aria-checked="true"] .ca-switch::after{transform:translateX(16px);background:var(--dsw-alias-bg-base)}
.ca-model-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}.ca-model-top{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;min-width:0}.ca-model-name{font-size:12.5px;font-weight:600;color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ca-model-id{font-family:${MONO};font-size:11px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}
.ca-model-chips{display:flex;gap:5px;flex-wrap:wrap}.ca-model-desc{margin:0;font-size:11.5px;color:var(--dsw-alias-label-secondary);line-height:1.45;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}.ca-chart-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:12px;min-width:0}.ca-chart-card{border:1px solid var(--dsw-alias-border-l1);border-radius:14px;padding:10px 12px 8px;background:color-mix(in srgb,var(--ca-terracotta) 5%,var(--dsw-alias-bg-layer-1));display:flex;flex-direction:column;gap:6px;min-width:0}
.ca-chart-head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;min-width:0}.ca-chart-title{margin:0;font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}.ca-chart-big{margin-left:auto;font-size:22px;font-weight:700;letter-spacing:-.02em;font-variant-numeric:tabular-nums;line-height:1.1;color:var(--dsw-alias-label-primary)}.ca-tone-dot{width:8px;height:8px;border-radius:50%;display:inline-block;margin-bottom:2px;flex:0 0 auto}
.ca-tone-dot--green{background:var(--ca-green)}.ca-tone-dot--gold{background:var(--ca-gold)}.ca-tone-dot--red{background:var(--ca-chart-red)}.ca-chart-wrap{min-width:0}.ca-chart-svg{display:block;width:100%;height:auto}.ca-chart{overflow:visible}.ca-grid{stroke:var(--dsw-alias-border-l1);stroke-width:1;opacity:.7}.ca-baseline{stroke:var(--dsw-alias-border-l2);stroke-width:1}.ca-axis-label{fill:var(--dsw-alias-label-secondary);font-size:10.5px;font-variant-numeric:tabular-nums}
.ca-x-label{fill:var(--dsw-alias-label-secondary);font-size:10.5px;font-variant-numeric:tabular-nums}.ca-bar-red{fill:var(--ca-chart-red)}.ca-bar-gold{fill:var(--ca-gold)}.ca-bar-green{fill:var(--ca-green)}.ca-bar-stub{fill:var(--dsw-alias-border-l2)}.ca-hour-night{fill:var(--ca-hour-night)}.ca-hour-early{fill:var(--ca-hour-early)}.ca-hour-mid{fill:var(--ca-hour-mid)}.ca-hour-eve{fill:var(--ca-hour-eve)}.ca-chart-cap{margin:2px 0 0;font-size:11px;color:var(--dsw-alias-label-secondary);line-height:1.5}
.ca-legend{display:flex;gap:10px;flex-wrap:wrap;align-items:center;font-size:10.5px;color:var(--dsw-alias-label-secondary)}.ca-legend-item{display:inline-flex;align-items:center;gap:4px}.ca-swatch{width:9px;height:9px;border-radius:2px;display:inline-block}.ca-swatch-red{background:var(--ca-chart-red)}.ca-swatch-gold{background:var(--ca-gold)}.ca-swatch-green{background:var(--ca-green)}.ca-chart-empty{display:flex;align-items:center;justify-content:center;min-height:120px;border:1px dashed var(--dsw-alias-border-l1);border-radius:10px;color:var(--dsw-alias-label-secondary);font-size:12px;text-align:center;padding:12px}
.ca-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;min-width:0}.ca-stat{position:relative;overflow:hidden;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:color-mix(in srgb,var(--ca-terracotta) 4%,var(--dsw-alias-bg-layer-1));padding:9px 12px 9px 14px;min-width:0}.ca-stat::before{content:'';position:absolute;left:0;top:0;bottom:0;width:3px;background:var(--ca-terracotta);border-radius:0 3px 3px 0}.ca-stat--gold::before{background:var(--ca-gold)}.ca-stat--green::before{background:var(--ca-green)}.ca-stat--rose::before{background:var(--ca-rose)}.ca-stat--terracotta::before{background:var(--ca-terracotta)}
.ca-stat-k{margin:0 0 3px;font-size:11.5px;color:var(--dsw-alias-label-secondary)}.ca-stat-v{font-size:19px;font-weight:700;letter-spacing:-.015em;font-variant-numeric:tabular-nums;line-height:1.15;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--dsw-alias-label-primary)}.ca-stat-s{margin:2px 0 0;font-size:11px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}.ca-lifetime{margin:0;font-size:11.5px;color:var(--dsw-alias-label-secondary)}
.ca-tables{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px;min-width:0}.ca-table-card{border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);display:flex;flex-direction:column;min-width:0;overflow:hidden}.ca-table-card-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;padding:7px 11px;font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary);border-bottom:1px solid var(--dsw-alias-border-l1);background:color-mix(in srgb,var(--ca-terracotta) 4%,var(--dsw-alias-bg-layer-1))}.ca-table-hint{font-size:10.5px;font-weight:400;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.ca-table-wrap{overflow-x:auto;min-width:0}.ca-table{width:100%;border-collapse:collapse;font-size:12px;min-width:300px}.ca-table th{padding:6px 10px;text-align:left;font-size:11px;font-weight:600;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);white-space:nowrap}.ca-table td{padding:5px 10px;border-top:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:180px}.ca-num{text-align:right;font-family:${MONO};font-variant-numeric:tabular-nums}
.ca-foot{margin:0;font-size:11.5px;color:var(--dsw-alias-label-secondary);line-height:1.6}.ca-link{color:var(--dsw-alias-brand-primary);text-decoration:none;border-bottom:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 40%,transparent)}.ca-link:hover{text-decoration:underline}.ca-link:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}.ca-doctor{display:flex;flex-direction:column;gap:6px}
.ca-check{display:flex;gap:9px;align-items:flex-start;padding:7px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);min-width:0}.ca-dot{width:8px;height:8px;border-radius:50%;margin-top:6px;flex:0 0 auto;background:var(--dsw-alias-state-idle-primary)}.ca-dot--ok{background:var(--ca-green)}.ca-dot--warn{background:var(--ca-gold)}.ca-dot--fail{background:var(--ca-rose)}.ca-check-body{flex:1;min-width:0}.ca-check-name{font-size:12.5px;font-weight:600;color:var(--dsw-alias-label-primary)}
.ca-check-detail{margin:1px 0 0;font-size:11.5px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;line-height:1.5}.ca-code{display:block;margin:0;padding:10px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-family:${MONO};font-size:11.5px;white-space:pre-wrap;overflow-wrap:anywhere;max-height:220px;overflow:auto}.ca-select{height:32px;max-width:100%;padding:0 8px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:12.5px}.ca-select:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.ca-paths{display:flex;flex-direction:column;gap:4px}.ca-path-row{display:flex;gap:6px;align-items:baseline;flex-wrap:wrap;font-size:11.5px;color:var(--dsw-alias-label-secondary)}.ca-path{font-family:${MONO};font-size:11px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}.ca-skel-wrap{display:flex;flex-direction:column;gap:10px}.ca-skel{border-radius:12px;border:1px solid var(--dsw-alias-border-l1);background:linear-gradient(90deg,color-mix(in srgb,var(--ca-terracotta) 4%,var(--dsw-alias-bg-layer-1)) 0%,color-mix(in srgb,var(--ca-terracotta) 13%,var(--dsw-alias-bg-layer-1)) 50%,color-mix(in srgb,var(--ca-terracotta) 4%,var(--dsw-alias-bg-layer-1)) 100%);background-size:420px 100%;animation:ca-shimmer 1.5s linear infinite}
@keyframes ca-shimmer{from{background-position:-220px 0}to{background-position:240px 0}}.ca-login-block{display:flex;flex-direction:column;gap:6px;min-width:0}.ca-login-link-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:12px}.ca-login-next{margin:2px 0 0;font-size:11.5px;color:var(--dsw-alias-label-secondary);background:color-mix(in srgb,var(--ca-green) 9%,var(--dsw-alias-bg-layer-1));border-left:2px solid var(--ca-green);padding:5px 9px;border-radius:0 6px 6px 0}.ca-drop-hint{margin:0;font-size:11.5px;color:var(--dsw-alias-state-warn-primary);background:color-mix(in srgb,var(--ca-gold) 10%,var(--dsw-alias-bg-layer-1));border-radius:6px;padding:4px 8px}
.ca-adv-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px}.ca-pill--cooling{border-color:color-mix(in srgb,var(--ca-gold) 55%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--ca-gold) 18%,var(--dsw-alias-bg-layer-1))}.ca-pill--cooling .ca-pill-dot{background:var(--ca-gold)}.ca-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.ca-model-credit{flex:0 0 auto;align-self:flex-start;min-width:44px;text-align:right;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;margin-top:2px}.ca-chip--credits{border-color:color-mix(in srgb,var(--ca-terracotta) 45%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--ca-terracotta) 12%,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-primary)}.ca-chip--credits .ca-mono{font-size:10.5px}
.ca-credit{display:flex;flex-direction:column;gap:3px;margin-top:4px;padding:6px 8px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1);background:color-mix(in srgb,var(--ca-terracotta) 4%,var(--dsw-alias-bg-layer-1));min-width:0}.ca-credit-line{margin:0;font-size:11.5px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.ca-credit-strong{font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary)}
.ca-credit-expire{color:var(--dsw-alias-state-warn-primary)}.ca-warn-line{margin:0;font-size:11px;color:var(--dsw-alias-state-warn-primary);overflow-wrap:anywhere}.ca-bar{height:6px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);overflow:hidden;margin:2px 0}.ca-bar-fill{height:100%;border-radius:999px;background:linear-gradient(90deg,#c2410c,#e0a33a)}
.ca-checkin{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;color:var(--dsw-alias-label-secondary);margin-top:1px}.ca-checkin .ca-dot{margin-top:0}.ca-summary{display:flex;align-items:center;gap:18px;flex-wrap:wrap;padding:8px 14px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:color-mix(in srgb,var(--ca-terracotta) 8%,var(--dsw-alias-bg-layer-1));min-width:0}
.ca-summary-item{display:flex;flex-direction:column;gap:1px;min-width:0}.ca-summary-label{font-size:10.5px;color:var(--dsw-alias-label-secondary);white-space:nowrap}.ca-summary-big{font-size:20px;font-weight:700;letter-spacing:-.02em;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary);line-height:1.15}
.ca-summary-mid{font-size:12px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.ca-keeper-state{display:flex;align-items:center;gap:7px;font-size:12.5px;font-weight:600;color:var(--dsw-alias-label-primary)}.ca-keeper-state .ca-dot{margin-top:0}
.ca-keeper-pass{margin:0;font-size:11.5px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.ca-keeper-foot{margin:2px 0 0;font-size:11px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.ca-account--off{opacity:.78;border-style:dashed}.ca-account--editing{flex-wrap:wrap}
.ca-account-note{margin:2px 0 0;padding:2px 7px;border-radius:5px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:11.5px;line-height:1.55;max-width:100%;overflow-wrap:anywhere;display:inline-block}
.ca-account-form{flex:1 0 100%;display:flex;flex-direction:column;gap:9px;border-top:1px dashed var(--dsw-alias-border-l1);padding-top:10px;margin-top:2px;min-width:0}
.ca-account-form-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px;min-width:0}
.ca-filter-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;min-width:0}.ca-filter-bar .ca-search{flex:1 1 220px;max-width:none}
.ca-page{box-sizing:border-box;height:100%;display:flex;flex-direction:column;gap:0;overflow:hidden;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.55;-webkit-font-smoothing:antialiased;min-width:0}
.ca-page-head{flex:0 0 auto;display:flex;align-items:flex-start;gap:14px;flex-wrap:wrap;padding:16px 22px 13px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.ca-page-head-main{flex:1 1 320px;min-width:0;display:flex;align-items:flex-start;gap:11px}
.ca-page-mark{flex:0 0 auto;width:34px;height:34px;border-radius:10px;display:flex;align-items:center;justify-content:center;background:color-mix(in srgb,var(--ca-terracotta) 13%,var(--dsw-alias-bg-layer-2));border:1px solid color-mix(in srgb,var(--ca-terracotta) 30%,var(--dsw-alias-border-l1));color:var(--ca-terracotta)}
.ca-page-title{margin:0;font-size:17px;font-weight:650;letter-spacing:-.01em;line-height:1.3}
.ca-page-sub{margin:3px 0 0;font-size:12.5px;line-height:1.6;color:var(--dsw-alias-label-secondary);max-width:80ch}
.ca-page-meta{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end}
.ca-page-tabs{flex:0 0 auto;display:flex;gap:2px;padding:0 22px;border-bottom:1px solid var(--dsw-alias-border-l1);overflow-x:auto;scrollbar-width:none}
.ca-page-tab{height:36px;padding:0 13px;border:none;background:none;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12.5px;font-weight:500;cursor:pointer;border-bottom:2px solid transparent;margin-bottom:-1px;white-space:nowrap}
.ca-page-tab:hover{color:var(--dsw-alias-label-primary)}.ca-page-tab:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.ca-page-tab[data-active="true"]{color:var(--dsw-alias-label-primary);border-bottom-color:var(--ca-terracotta)}
.ca-page-body{flex:1 1 auto;min-height:0;overflow:auto;padding:16px 22px 40px}
/* Embedded variant (设置 → CodeArts): same shell, capped height, own frame. */
.ca-page--embedded{height:auto;max-height:min(72vh,880px);border:1px solid var(--dsw-alias-border-l1);border-radius:14px;background:color-mix(in srgb,var(--ca-terracotta) 3%,var(--dsw-alias-bg-base))}
.ca-page--embedded .ca-page-head{padding:12px 16px 10px}
.ca-page--embedded .ca-page-sub{font-size:12px}
.ca-page--embedded .ca-page-tabs{padding:0 16px}
.ca-page--embedded .ca-page-body{padding:13px 16px 26px}
.ca-page-body .ca-panel{gap:12px}
.ca-overview-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px;min-width:0}
.ca-overview-card{border:1px solid var(--dsw-alias-border-l1);border-radius:13px;background:color-mix(in srgb,var(--ca-terracotta) 4%,var(--dsw-alias-bg-layer-1));padding:12px 14px;display:flex;flex-direction:column;gap:9px;min-width:0}
.ca-overview-card h3{margin:0;font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}.ca-overview-card--wide{grid-column:1/-1;flex-direction:row;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}.ca-overview-card--wide .ca-quick-text{flex:1 1 280px;min-width:0}.ca-overview-card--wide .ca-muted{max-width:70ch}
.ca-update-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;min-width:0}
.ca-update-version{font-size:26px;font-weight:700;letter-spacing:-.02em;line-height:1.1;font-variant-numeric:tabular-nums}
.ca-update-arrow{color:var(--dsw-alias-label-secondary);font-size:15px}
.ca-update-notes{margin:0;padding:9px 11px;border-radius:9px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);font-size:12px;line-height:1.65;white-space:pre-wrap;overflow-wrap:anywhere;max-height:260px;overflow:auto}
.ca-update-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px;min-width:0}
.ca-update-hint{margin:0;font-size:11.5px;line-height:1.6;color:var(--dsw-alias-label-secondary)}
.ca-switchline{display:inline-flex;align-items:center;gap:8px;font-size:12.5px;color:var(--dsw-alias-label-primary);cursor:pointer;user-select:none}
.ca-switchline input{width:15px;height:15px;accent-color:var(--ca-terracotta)}
.ca-list{display:flex;flex-direction:column;gap:2px;min-width:0}
.ca-health-row{display:flex;align-items:center;gap:8px;padding:5px 0;border-top:1px solid var(--dsw-alias-border-l1);font-size:12px;min-width:0}
.ca-health-row:first-child{border-top:none}
.ca-health-row .ca-dot{margin-top:0}
.ca-health-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:550}
.ca-kv{display:flex;gap:10px;align-items:baseline;flex-wrap:wrap;min-width:0;padding:4px 0;border-top:1px solid var(--dsw-alias-border-l1);font-size:12px}
.ca-kv:first-of-type{border-top:none;padding-top:0}
.ca-kvKey{flex:0 0 auto;min-width:82px;font-size:11.5px;color:var(--dsw-alias-label-secondary)}
.ca-kvVal{flex:1 1 auto;min-width:0;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.ca-steps{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:5px;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary)}
.ca-steps li{overflow-wrap:anywhere}
.ca-steps li::marker{color:var(--ca-terracotta)}
.ca-deadlines{display:flex;flex-wrap:wrap;gap:4px 14px;margin:3px 0 0;min-width:0}
.ca-deadline{display:inline-flex;align-items:baseline;gap:0;font-size:11.5px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}
.ca-deadline-v{color:var(--dsw-alias-label-primary);font-weight:600}
.ca-deadline--warn .ca-deadline-v{color:var(--dsw-alias-state-warn-primary)}
.ca-deadline--danger .ca-deadline-v{color:var(--dsw-alias-state-error-primary)}
.ca-account-flag{display:inline-flex;align-items:center;gap:6px;height:24px;font-size:11.5px;color:var(--dsw-alias-label-secondary);cursor:pointer;user-select:none}
.ca-account-flag input{width:14px;height:14px;margin:0;accent-color:var(--ca-terracotta)}
.ca-account-flag:hover{color:var(--dsw-alias-label-primary)}
.ca-dist{display:flex;flex-direction:column;gap:7px;min-width:0}
.ca-dist-row{display:grid;grid-template-columns:88px minmax(40px,1fr) 30px;gap:8px;align-items:center;font-size:11.5px;color:var(--dsw-alias-label-secondary);min-width:0}
.ca-dist-track{height:7px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);overflow:hidden;min-width:0}
.ca-dist-fill{display:block;height:100%;border-radius:999px;background:var(--ca-terracotta)}
.ca-dist-fill--ok{background:var(--ca-green)}.ca-dist-fill--info{background:var(--ca-apricot)}.ca-dist-fill--warn{background:var(--ca-gold)}.ca-dist-fill--danger{background:var(--ca-rose)}.ca-dist-fill--muted{background:var(--dsw-alias-border-l2)}
.ca-dist-num{text-align:right;font-weight:600;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}
.ca-table--auto td{white-space:normal;overflow:visible;text-overflow:clip;max-width:240px;vertical-align:top}
.ca-table--auto th{vertical-align:top}
.ca-auto-job{display:block;font-weight:600;color:var(--dsw-alias-label-primary);white-space:normal}
.ca-auto-job-desc{margin:1px 0 0;font-size:10.5px;font-weight:400;line-height:1.45;color:var(--dsw-alias-label-secondary);white-space:normal}
.ca-cell-bad{color:var(--dsw-alias-state-error-primary);font-weight:600}
.ca-cell-dim{color:var(--dsw-alias-label-secondary)}
.ca-rail{display:block}
@media (max-width:560px){.ca-account{flex-wrap:wrap}.ca-account-side{flex-direction:row;align-items:center;width:100%;justify-content:space-between}.ca-stats{grid-template-columns:repeat(2,minmax(0,1fr))}.ca-chart-big{font-size:20px}.ca-page-head{padding:14px 16px 11px}.ca-page-tabs{padding:0 12px}.ca-page-body{padding:12px 14px 32px}}
`;
    // The composer rules live in the card stylesheet too, so a mounted card and a mounted cell
    // cannot disagree about how these classes look.
    const CSS_WITH_COMPOSER = CSS + COMPOSER_CSS;
    // ---- small components (hook-free) ----------------------------------
    function Btn(props) {
      const p = props || {};
      return h('button', {
        type: 'button',
        className: cx('ca-btn', p.variant ? 'ca-btn--' + p.variant : '', p.size === 'mini' ? 'ca-btn--mini' : '', p.className || ''),
        onClick: typeof p.onClick === 'function' ? p.onClick : undefined,
        disabled: !!p.disabled,
        title: p.title || undefined,
        'aria-label': p.ariaLabel || undefined,
        'aria-pressed': p.pressed === undefined ? undefined : !!p.pressed,
        'aria-expanded': p.expanded === undefined ? undefined : !!p.expanded,
      }, p.children);
    }
    function Notice(props) {
      const p = props || {};
      if (!p.text) return null;
      return h('div', {
        className: cx('ca-notice', p.tone && p.tone !== 'error' ? 'ca-notice--' + p.tone : ''),
        role: p.tone === 'error' ? 'alert' : 'status',
        'aria-live': 'polite',
      },
        h('span', { className: 'ca-notice-text' }, p.text),
        typeof p.onDismiss === 'function'
          ? h('button', {
            type: 'button',
            className: 'ca-notice-close',
            'aria-label': '关闭提示',
            onClick: p.onDismiss,
          }, '×')
          : null);
    }
    function Chip(props) {
      const p = props || {};
      return h('span', { className: cx('ca-chip', p.tone ? 'ca-chip--' + p.tone : '') }, p.children);
    }
    function Skeleton() {
      return h('div', { className: 'ca-skel-wrap', 'aria-hidden': 'true' },
        h('div', { className: 'ca-skel', style: { height: '52px' } }),
        h('div', { className: 'ca-skel', style: { height: '132px' } }),
        h('div', { className: 'ca-skel', style: { height: '92px' } }));
    }
    function EmptyLine(props) {
      return h('div', { className: 'ca-empty' }, (props && props.text) || '暂无数据');
    }
    function StatTile(props) {
      const p = props || {};
      const tone = str(p.tone);
      return h('div', { className: cx('ca-stat', tone ? 'ca-stat--' + tone : '') },
        h('p', { className: 'ca-stat-k' }, p.label || ''),
        h('div', { className: 'ca-stat-v' }, p.value === undefined || p.value === null ? '—' : p.value),
        p.sub ? h('p', { className: 'ca-stat-s' }, p.sub) : null);
    }
    function ChartCard(props) {
      const p = props || {};
      const tone = str(p.tone);
      return h('div', { className: 'ca-chart-card' },
        h('div', { className: 'ca-chart-head' },
          h('h2', { className: 'ca-chart-title' }, p.title),
          h('span', { className: 'ca-chart-big' }, p.value === undefined || p.value === null ? '—' : p.value),
          tone ? h('span', { className: cx('ca-tone-dot', 'ca-tone-dot--' + tone), 'aria-hidden': 'true' }) : null),
        p.children,
        p.caption ? h('p', { className: 'ca-chart-cap' }, p.caption) : null);
    }
    // ---- width measurement (responsive charts) -------------------------
    function useWidth(ref) {
      const [width, setWidth] = useState(0);
      useEffect(function () {
        const el = ref && ref.current;
        if (!el || typeof el.getBoundingClientRect !== 'function') return undefined;
        let raf = 0;
        const measure = function () {
          try { setWidth(Math.round(el.getBoundingClientRect().width)); } catch (e) { /* ignore */ }
        };
        measure();
        if (typeof ResizeObserver === 'function') {
          const ro = new ResizeObserver(function () {
            if (raf) cancelAnimationFrame(raf);
            raf = requestAnimationFrame(measure);
          });
          ro.observe(el);
          return function () { ro.disconnect(); if (raf) cancelAnimationFrame(raf); };
        }
        window.addEventListener('resize', measure);
        return function () { window.removeEventListener('resize', measure); };
      }, [ref]);
      return width;
    }
    // ---- chart A: 7-day cache hit rate ---------------------------------
    function CacheHitChart(props) {
      const p = props || {};
      const days = arr(p.days).map(obj).slice(0, 7);
      const wrapRef = useRef(null);
      const measured = useWidth(wrapRef);
      const W = Math.max(260, measured || 340);
      const H = 168, padL = 36, padR = 10, padT = 12, padB = 26;
      const iw = W - padL - padR;
      const ih = H - padT - padB;
      const baseY = padT + ih;
      const n = days.length;
      const wrap = function (children) { return h('div', { ref: wrapRef, className: 'ca-chart-wrap' }, children); };
      const hasData = days.some(function (d) { return num(d.requests) > 0; });
      if (!n || !hasData) return wrap(h('div', { className: 'ca-chart-empty' }, '近 7 天还没有经本插件发出的请求'));
      const slot = iw / n;
      const bw = Math.min(22, Math.max(6, slot * 0.46));
      const nodes = [];
      for (let g = 1; g <= 4; g += 1) {
        const y = baseY - (ih * g) / 4;
        nodes.push(h('line', { key: 'grid' + g, className: 'ca-grid', x1: padL, y1: y, x2: padL + iw, y2: y }));
        nodes.push(h('text', { key: 'ylab' + g, className: 'ca-axis-label', x: padL - 6, y: y + 3.5, textAnchor: 'end' }, (g * 25) + '%'));
      }
      nodes.push(h('line', { key: 'base', className: 'ca-baseline', x1: padL, y1: baseY, x2: padL + iw, y2: baseY }));
      nodes.push(h('text', { key: 'ylab0', className: 'ca-axis-label', x: padL - 6, y: baseY + 3.5, textAnchor: 'end' }, '0%'));
      days.forEach(function (d, i) {
        const x = padL + slot * i + (slot - bw) / 2;
        const requests = num(d.requests);
        const raw = d.cacheHitRate;
        const hasRate = raw !== null && raw !== undefined && isFinite(Number(raw));
        if (!hasRate || requests <= 0) {
          nodes.push(h('rect', { key: 'stub' + i, className: 'ca-bar-stub', x: x, y: baseY - 2, width: bw, height: 2, rx: 1 }));
        } else {
          const rate = Math.max(0, Math.min(1, Number(raw)));
          const bh = Math.max(4, rate * ih);
          nodes.push(h('rect', { key: 'bar' + i, className: barClass(rate), x: x, y: baseY - bh, width: bw, height: bh, rx: 3 }));
        }
        if (W < 430 ? i % 2 === 0 : true) {
          const lx = Math.min(Math.max(x + bw / 2, padL + 14), W - padR - 14);
          nodes.push(h('text', { key: 'xlab' + i, className: 'ca-x-label', x: lx, y: baseY + 15, textAnchor: 'middle' }, fmtDay(d.day)));
        }
      });
      return wrap(h('svg', {
        className: 'ca-chart ca-chart-svg',
        viewBox: '0 0 ' + W + ' ' + H,
        width: '100%',
        height: H,
        preserveAspectRatio: 'xMidYMid meet',
        role: 'img',
        'aria-label': '近 7 天缓存命中率柱状图',
      }, nodes));
    }
    // ---- chart B: today's hourly tokens --------------------------------
    function HourlyChart(props) {
      const p = props || {};
      const hourly = arr(p.hourly).map(obj).slice(0, 24);
      const wrapRef = useRef(null);
      const measured = useWidth(wrapRef);
      const W = Math.max(260, measured || 340);
      const H = 168, padL = 44, padR = 10, padT = 12, padB = 26;
      const iw = W - padL - padR;
      const ih = H - padT - padB;
      const baseY = padT + ih;
      const n = hourly.length;
      const wrap = function (children) { return h('div', { ref: wrapRef, className: 'ca-chart-wrap' }, children); };
      const values = hourly.map(function (hr) { return num(hr.inputTokens) + num(hr.outputTokens); });
      const hasData = values.some(function (v) { return v > 0; });
      if (!n || !hasData) return wrap(h('div', { className: 'ca-chart-empty' }, '今天还没有经本插件发出的 token'));
      let maxV = 0;
      values.forEach(function (v) { if (v > maxV) maxV = v; });
      if (maxV <= 0) maxV = 1;
      const slot = iw / n;
      const bw = Math.min(10, Math.max(2, slot * 0.62));
      const nodes = [];
      for (let g = 1; g <= 4; g += 1) {
        const y = baseY - (ih * g) / 4;
        nodes.push(h('line', { key: 'grid' + g, className: 'ca-grid', x1: padL, y1: y, x2: padL + iw, y2: y }));
        nodes.push(h('text', { key: 'ylab' + g, className: 'ca-axis-label', x: padL - 6, y: y + 3.5, textAnchor: 'end' }, fmtTokens(Math.round((maxV * g) / 4))));
      }
      nodes.push(h('line', { key: 'base', className: 'ca-baseline', x1: padL, y1: baseY, x2: padL + iw, y2: baseY }));
      nodes.push(h('text', { key: 'ylab0', className: 'ca-axis-label', x: padL - 6, y: baseY + 3.5, textAnchor: 'end' }, '0'));
      const labelEvery = W < 340 ? 6 : 3;
      hourly.forEach(function (hr, i) {
        const v = values[i];
        const x = padL + slot * i + (slot - bw) / 2;
        const bh = v > 0 ? Math.max(3, (v / maxV) * ih) : 2;
        const hourText = str(hr.hour);
        const hourNum = /^\d+$/.test(hourText) ? Number(hourText) : i;
        nodes.push(h('rect', {
          key: 'bar' + i,
          className: v > 0 ? hourClass(hourNum) : 'ca-bar-stub',
          x: x,
          y: v > 0 ? baseY - bh : baseY - 2,
          width: bw,
          height: bh,
          rx: 2,
        }));
        if (i % labelEvery === 0) {
          nodes.push(h('text', { key: 'xlab' + i, className: 'ca-x-label', x: x + bw / 2, y: baseY + 15, textAnchor: 'middle' }, hourText || String(i).padStart(2, '0')));
        }
      });
      return wrap(h('svg', {
        className: 'ca-chart ca-chart-svg',
        viewBox: '0 0 ' + W + ' ' + H,
        width: '100%',
        height: H,
        preserveAspectRatio: 'xMidYMid meet',
        role: 'img',
        'aria-label': '今天按小时 token 柱状图',
      }, nodes));
    }
    // ---- tab: 账号 ------------------------------------------------------
    /** Split the comma/space separated deny list the editor shows into model ids. */
    function splitModels(text) {
      return str(text).split(/[\s,，;；]+/).map(function (item) { return item.trim(); }).filter(function (item) { return !!item; });
    }
    function accountDraft(account) {
      return {
        label: str(account.label),
        group: str(account.group),
        note: str(account.note),
        weight: String(num(account.weight) || 1),
        tasksEnabled: account.tasksEnabled !== false,
        disabledModels: arr(account.disabledModels).map(str).join(', '),
      };
    }
    /**
     * One account row.
     *
     * The row is a summary; the editor expands beneath it so a long note or a model deny list
     * never pushes the slot pill off the row. Every action reports through the parent's
     * `busy` key, so two buttons on one account can never both claim to be running.
     */
    function AccountItem(props) {
      const p = props || {};
      const account = obj(p.account);
      const key = str(p.accountKey);
      const lifecycle = lifecycleOf(account);
      const slots = isObj(account.slots) ? account.slots : null;
      const disabled = account.enabled === false;
      const autoRenew = account.autoRenew !== false && obj(lifecycle.renew).autoRenew !== false;
      const cooling = !!(slots && str(slots.coolingUntil));
      const tone = cooling ? 'cooling' : (slots ? slotTone(slots) : '');
      const coolingClock = cooling ? fmtClock(slots.coolingUntil) : '';
      const pillLabel = slots
        ? '会话槽位：占用 ' + fmtInt(slots.held) + '，上限 ' + fmtInt(slots.limit) + '，空闲 ' + fmtInt(slots.free)
          + (coolingClock ? '，冷却至 ' + coolingClock : '')
        : '会话槽位未知';
      const credit = isObj(account.credits) ? account.credits : {};
      const hasCreditEntry = isObj(account.credits);
      const c = isObj(credit.credits) ? credit.credits : null;
      const cTotal = c && isObj(c.total) ? c.total : null;
      const tokens = isObj(credit.tokens) ? credit.tokens : null;
      const welfare = isObj(credit.welfare) ? credit.welfare : null;
      // The three deadlines come straight from `lifecycle` and stay on three separate lines:
      // they answer three different questions (can a request run now / when must I log in again /
      // when does the plan end), so collapsing them into one "expiry" would be wrong.
      const credential = credentialLine(lifecycle);
      const chain = chainLine(lifecycle);
      const term = termLine(lifecycle);
      const renewState = obj(lifecycle.renew);
      const renewBits = [];
      if (num(renewState.attempts) > 0) renewBits.push('连续续期失败 ' + fmtInt(renewState.attempts) + ' 次');
      if (str(renewState.nextAt)) renewBits.push('下次重试 ' + fmtClock(renewState.nextAt));
      if (str(renewState.lastAt)) renewBits.push('最近续期 ' + fmtDateTime(renewState.lastAt) + (str(renewState.lastBy) === 'keeper' ? '（保活）' : ''));
      const renewText = renewBits.join(' · ');
      const renewError = str(renewState.lastError);
      const busy = str(p.busy);
      const creditNodes = [];
      if (c) {
        const totalV = cTotal ? num(cTotal.total) : 0; const used = cTotal ? num(cTotal.used) : 0;
        const pct = totalV > 0 ? Math.max(0, Math.min(100, (used / totalV) * 100)) : 0;
        creditNodes.push(h('p', { className: 'ca-credit-line', key: 'bal' }, h('span', { className: 'ca-credit-strong' }, '积分余额 ' + fmtAmount(cTotal ? cTotal.remain : 0) + ' / ' + fmtAmount(totalV))));
        creditNodes.push(h('div', { className: 'ca-bar', key: 'bar' }, h('div', { className: 'ca-bar-fill', style: { width: pct.toFixed(1) + '%' } })));
        creditNodes.push(h('p', { className: 'ca-credit-line', key: 'plan' }, '套餐：' + (str(c.planName) || '未知套餐') + (str(c.periodEnd) ? ' · 有效期至 ' + fmtDate(c.periodEnd) : '')));
        if (cTotal && num(cTotal.expiring) > 0) creditNodes.push(h('p', { className: 'ca-credit-line ca-credit-expire', key: 'exp' }, '即将过期 ' + fmtAmount(cTotal.expiring)));
      }
      if (tokens) {
        creditNodes.push(h('p', { className: 'ca-credit-line', key: 'tok' }, '今日 token ' + fmtCompact(tokens.dailyUsed) + ' / ' + fmtCompact(tokens.dailyLimit) + ' · 本月 ' + fmtCompact(tokens.monthlyUsed) + ' / ' + fmtCompact(tokens.monthlyLimit)));
      }
      if (str(credit.error)) creditNodes.push(h('p', { className: 'ca-warn-line', key: 'err' }, str(credit.error)));
      // State is never computed here: the chip prints lifecycle.stateLabel with lifecycle.tone.
      const metaChips = [];
      metaChips.push(h(Chip, { key: 'lifecycle', tone: chipTone(lifecycleTone(account)) }, lifecycleLabel(account)));
      if (!autoRenew) metaChips.push(h(Chip, { key: 'noauto', tone: 'info' }, '自动续期已关闭'));
      if (str(account.group)) metaChips.push(h(Chip, { key: 'group' }, '分组 · ' + str(account.group)));
      if (num(account.weight) > 1) metaChips.push(h(Chip, { key: 'weight' }, '权重 ×' + fmtInt(account.weight)));
      if (account.tasksEnabled === false) metaChips.push(h(Chip, { key: 'notasks', tone: 'info' }, '不参与签到'));
      if (!disabled) {
        metaChips.push(obj(p.keeper).alive === true
          ? h(Chip, { key: 'keep', tone: 'success' }, '保活中')
          : obj(p.keeper).enabled && obj(p.keeper).alive !== true
            ? h(Chip, { key: 'keepoff', tone: 'warn' }, '保活未运行')
            : null);
      }
      const actionBusy = function (name) { return busy === name; };
      return h('div', { className: cx('ca-account', disabled ? 'ca-account--off' : '', p.editing ? 'ca-account--editing' : '') },
        h('div', { className: 'ca-account-main' },
          h('div', { className: 'ca-account-title' },
            h('span', { className: 'ca-account-name' }, accountTitle(account, key)),
            ...metaChips.filter(Boolean)),
          h('p', { className: 'ca-account-meta' }, (str(account.userName) || '—') + ' · ' + (str(account.userId) || '—')),
          str(account.note) ? h('p', { className: 'ca-account-note' }, str(account.note)) : null,
          h('div', { className: 'ca-deadlines' },
            deadlineNode(credential, 'credential'),
            deadlineNode(chain, 'chain'),
            deadlineNode(term, 'term')),
          renewText ? h('p', { className: 'ca-account-meta' }, renewText) : null,
          renewError ? h('p', { className: 'ca-warn-line' }, '最近续期失败：' + renewError) : null,
          creditNodes.length ? h('div', { className: 'ca-credit' }, creditNodes) : null,
          welfare ? h('div', { className: 'ca-checkin' },
            h('i', { className: cx('ca-dot', welfare.claimedToday ? 'ca-dot--ok' : welfare.claimable ? 'ca-dot--warn' : ''), 'aria-hidden': 'true' }),
            welfare.claimedToday ? '今日已签到' : welfare.claimable ? '今日可签到 · +' + fmtAmount(welfare.amount) + ' 积分' : '签到状态未知')
            : hasCreditEntry ? h('div', { className: 'ca-checkin' }, h('i', { className: 'ca-dot', 'aria-hidden': 'true' }), '签到状态未知') : null,
          str(p.claimMessage) ? h('p', { className: 'ca-credit-line' }, str(p.claimMessage)) : null),
        h('div', { className: 'ca-account-side' },
          slots
            ? h('span', {
              className: cx('ca-pill', tone === 'amber' ? 'ca-pill--amber' : tone === 'red' ? 'ca-pill--red' : tone === 'cooling' ? 'ca-pill--cooling' : ''),
              role: 'img',
              'aria-label': pillLabel,
            },
              h('i', { className: 'ca-pill-dot', 'aria-hidden': 'true' }),
              h('span', null, disabled ? '已停用' : '空闲 ' + fmtInt(slots.free) + '/' + fmtInt(slots.limit)),
              !disabled && num(slots.held) > 0 ? h('span', { className: 'ca-pill-label' }, ' · 占用 ' + fmtInt(slots.held)) : null)
            : h('span', { className: 'ca-pill-label' }, '槽位未知'),
          coolingClock ? h(Chip, { tone: 'warn' }, '冷却至 ' + coolingClock) : null,
          h('label', {
            className: 'ca-account-flag',
            title: '自动续期：保活进程每 20 分钟为该账号续一次凭证；关掉后只在你手动点「续期」时刷新',
          },
            h('input', {
              type: 'checkbox', checked: autoRenew, disabled: !!busy || !!p.flagBusy,
              onChange: function (ev) { if (p.onAutoRenew) p.onAutoRenew(key, !!(ev && ev.target && ev.target.checked)); },
            }),
            h('span', null, '自动续期')),
          h('div', { className: 'ca-account-actions' },
            h(Btn, { size: 'mini', onClick: function () { if (p.onStartEdit) p.onStartEdit(key); } }, p.editing ? '收起' : '编辑'),
            h(Btn, {
              size: 'mini',
              disabled: !!busy,
              onClick: function () { if (p.onToggle) p.onToggle(key, !disabled); },
            }, actionBusy('toggle') ? '处理中…' : (disabled ? '启用' : '停用')),
            h(Btn, { size: 'mini', disabled: !!busy, onClick: function () { if (p.onTest) p.onTest(key); } }, actionBusy('test') ? '测试中…' : '测试'),
            h(Btn, {
              size: 'mini',
              disabled: !!busy || lifecycle.canRenew === false,
              title: lifecycle.canRenew === false ? '续期链已失效：需要「重新登录」才能恢复' : '立即用 refresh token 换一张新凭证',
              onClick: function () { if (p.onRenew) p.onRenew(key); },
            }, actionBusy('renew') ? '续期中…' : '续期'),
            h(Btn, {
              size: 'mini',
              disabled: !!busy,
              title: '打开华为云授权页，登录这个账号',
              onClick: function () { if (p.onRelogin) p.onRelogin(key); },
            }, '重新登录'),
            h(Btn, {
              size: 'mini',
              disabled: !!p.claiming || !!busy || !(welfare && welfare.claimable),
              title: welfare && welfare.claimable ? '为该账号领取今日签到积分'
                : welfare && welfare.claimedToday ? '今天已经签到过' : '当前不可签到（未取到签到状态或该账号不参与任务）',
              onClick: function () { if (p.onClaim) p.onClaim(key); },
            }, p.claiming ? '签到中…' : '签到'),
            p.confirming
              ? h('span', { className: 'ca-confirm' },
                h(Btn, { variant: 'danger', size: 'mini', disabled: !!p.removing || !!busy, onClick: function () { if (p.onRemove) p.onRemove(key); } }, p.removing ? '删除中…' : '确认删除'),
                h(Btn, { size: 'mini', onClick: function () { if (p.onCancel) p.onCancel(); } }, '取消'))
              : h(Btn, { variant: 'danger', size: 'mini', disabled: !!p.removing || !!busy, onClick: function () { if (p.onAskRemove) p.onAskRemove(key); } }, '删除'))),
        p.editing
          ? h('div', { className: 'ca-account-form' },
            h('div', { className: 'ca-account-form-grid' },
              h('label', { className: 'ca-field' },
                h('span', { className: 'ca-field-label' }, '显示名称'),
                h('input', {
                  type: 'text', className: 'ca-input', value: str(obj(p.draft).label), maxLength: 80,
                  placeholder: '例如：主账号 / 小号 A',
                  onChange: function (ev) { if (p.onDraft) p.onDraft('label', str(ev && ev.target && ev.target.value)); },
                })),
              h('label', { className: 'ca-field' },
                h('span', { className: 'ca-field-label' }, '分组'),
                h('input', {
                  type: 'text', className: 'ca-input', value: str(obj(p.draft).group), maxLength: 64,
                  placeholder: '例如：自用 / 批量',
                  onChange: function (ev) { if (p.onDraft) p.onDraft('group', str(ev && ev.target && ev.target.value)); },
                })),
              h('label', { className: 'ca-field' },
                h('span', { className: 'ca-field-label' }, '调度权重（1–100）'),
                h('input', {
                  type: 'number', className: 'ca-input', min: 1, max: 100, step: 1, value: str(obj(p.draft).weight),
                  onChange: function (ev) { if (p.onDraft) p.onDraft('weight', str(ev && ev.target && ev.target.value)); },
                })),
              h('label', { className: 'ca-field' },
                h('span', { className: 'ca-field-label' }, '备注'),
                h('input', {
                  type: 'text', className: 'ca-input', value: str(obj(p.draft).note), maxLength: 200,
                  placeholder: '仅展示，不影响调度',
                  onChange: function (ev) { if (p.onDraft) p.onDraft('note', str(ev && ev.target && ev.target.value)); },
                }))),
            h('label', { className: 'ca-field' },
              h('span', { className: 'ca-field-label' }, '该账号禁用的模型（逗号或空格分隔，留空表示不禁用）'),
              h('input', {
                type: 'text', className: 'ca-input', value: str(obj(p.draft).disabledModels),
                placeholder: '例如：glm-5.2, qwen3-coder',
                onChange: function (ev) { if (p.onDraft) p.onDraft('disabledModels', str(ev && ev.target && ev.target.value)); },
              })),
            h('label', { className: 'ca-switchline' },
              h('input', {
                type: 'checkbox', checked: obj(p.draft).tasksEnabled !== false,
                onChange: function (ev) { if (p.onDraft) p.onDraft('tasksEnabled', !!(ev && ev.target && ev.target.checked)); },
              }),
              h('span', null, '参与每日签到等任务（与是否接流量无关）')),
            h('div', { className: 'ca-row' },
              h(Btn, { variant: 'primary', size: 'mini', disabled: !!busy, onClick: function () { if (p.onSaveEdit) p.onSaveEdit(key); } }, actionBusy('save') ? '保存中…' : '保存'),
              h(Btn, { size: 'mini', onClick: function () { if (p.onCancelEdit) p.onCancelEdit(); } }, '取消'),
              h('span', { className: 'ca-muted' }, '权重越高，空闲时越容易被选中；停用只影响接流量，不影响任务开关。')))
          : null);
    }

    function AccountsTab(props) {
      const p = props || {};
      const status = obj(p.status);
      const accounts = arr(status.accounts).map(obj);
      const summary = obj(status.summary);
      const login = obj(p.login);
      const phase = str(login.phase) || 'idle';
      const pending = phase === 'opening' || phase === 'pending';
      const notify = p.notify || function () {};
      const reload = p.reload || function () {};
      const [confirmKey, setConfirmKey] = useState(''); const [removing, setRemoving] = useState('');
      const [token, setToken] = useState(''); const [accessKeyId, setAccessKeyId] = useState('');
      const [secretAccessKey, setSecretAccessKey] = useState(''); const [expiration, setExpiration] = useState('');
      const [tokenBusy, setTokenBusy] = useState(false); const [advOpen, setAdvOpen] = useState(false);
      const [confirmLogout, setConfirmLogout] = useState(false); const [logoutBusy, setLogoutBusy] = useState(false);
      const [claiming, setClaiming] = useState(''); const [claimMessages, setClaimMessages] = useState({});
      const [search, setSearch] = useState(''); const [statusFilter, setStatusFilter] = useState('all');
      const [groupFilter, setGroupFilter] = useState('all');
      const [editingKey, setEditingKey] = useState(''); const [draft, setDraft] = useState({});
      const [busyKey, setBusyKey] = useState(''); const [autoBusy, setAutoBusy] = useState('');
      const [refreshingCredits, setRefreshingCredits] = useState(false);
      const claim = obj(status.claim);
      const byState = countByState(accounts);
      const hasAccounts = accounts.length > 0;
      // These are the rows that need a human: the lifecycle said so, the browser does not guess.
      const needsLoginRows = accounts.filter(function (a) { return lifecycleState(a) === 'needs-login'; });
      const groups = [];
      accounts.forEach(function (a) { const g = str(a.group); if (g && groups.indexOf(g) < 0) groups.push(g); });
      const needle = search.trim().toLowerCase();
      const visible = accounts.filter(function (a) {
        if (statusFilter !== 'all' && lifecycleState(a) !== statusFilter) return false;
        if (groupFilter !== 'all' && str(a.group) !== groupFilter) return false;
        if (!needle) return true;
        return [a.label, a.userName, a.userId, a.group, a.note].map(str).join(' ').toLowerCase().indexOf(needle) >= 0;
      });
      const remove = async function (key) {
        if (!key || removing) return;
        setRemoving(key);
        setConfirmKey('');
        try {
          await request('/accounts?id=' + encodeURIComponent(key), { method: 'DELETE' });
          const remaining = accounts.filter(function (a) { return str(a.key) !== key; }).length;
          if (remaining === 0) {
            notify('warn', '最后一个账号已删除：在重新添加账号之前，对话中的模型请求会失败。');
          } else {
            notify('success', '账号已删除');
          }
          if (editingKey === key) setEditingKey('');
          reload(true);
        } catch (e) {
          notify('error', '删除失败：' + errText(e));
        } finally {
          setRemoving('');
        }
      };
      const act = async function (action, key) {
        if (busyKey) return;
        setBusyKey(action + ':' + key);
        try {
          const data = await request('/accounts/action', { method: 'POST', body: { action: action, keys: key ? [key] : [] } });
          const results = arr(data.results).map(obj);
          const failed = results.filter(function (r) { return r.ok === false; });
          if (action === 'test') {
            const okRows = results.filter(function (r) { return r.ok !== false; });
            notify(failed.length ? 'warn' : 'success', failed.length
              ? '测试完成：' + okRows.length + ' 个正常，' + failed.length + ' 个失败（' + str(failed[0].error) + '）'
              : '测试通过：' + okRows.length + ' 个账号都能取到积分');
          } else if (action === 'renew') {
            // A keeper performs the renewal when it owns the chain, so name the writer: it is the
            // difference between "the button worked" and "something else did it while I waited".
            const done = results.filter(function (r) { return r.ok !== false; })[0] || {};
            notify(failed.length ? 'warn' : 'success', failed.length
              ? '续期失败：' + (str(failed[0].error) || '未知原因')
              : (str(done.by) === 'keeper'
                ? '已由保活进程续期：凭证有效期已顺延'
                : '已续期：凭证有效期已顺延'));
          } else {
            notify('success', action === 'enable' ? '已启用账号' : '已停用账号');
          }
          reload(true);
        } catch (e) {
          notify('error', '操作失败：' + errText(e));
        } finally {
          setBusyKey('');
        }
      };
      const toggleAutoRenew = async function (key, enabled) {
        if (busyKey || autoBusy) return;
        setAutoBusy(key);
        try {
          await request('/accounts/action', {
            method: 'POST',
            body: { action: 'set-auto-renew', keys: [key], enabled: !!enabled },
          });
          notify('success', enabled
            ? '已开启自动续期：保活进程会继续为它续期'
            : '已关闭自动续期：之后只有手动点「续期」才会刷新该账号');
          reload(true);
        } catch (e) {
          notify('error', '设置自动续期失败：' + errText(e));
        } finally {
          setAutoBusy('');
        }
      };
      const startEdit = function (key) {
        // The same button collapses an open editor; without this the label said "收起" but the
        // panel stayed open.
        if (editingKey === key) { setEditingKey(''); return; }
        const account = accounts.filter(function (a) { return str(a.key) === key; })[0];
        if (!account) return;
        setEditingKey(key);
        setDraft(accountDraft(account));
      };
      const saveEdit = async function (key) {
        if (busyKey) return;
        setBusyKey('save:' + key);
        try {
          await request('/accounts?id=' + encodeURIComponent(key), {
            method: 'PATCH',
            body: {
              label: str(draft.label),
              group: str(draft.group),
              note: str(draft.note),
              weight: Number(draft.weight) || 1,
              tasksEnabled: draft.tasksEnabled !== false,
              disabledModels: splitModels(draft.disabledModels),
            },
          });
          notify('success', '账号设置已保存');
          setEditingKey('');
          reload(true);
        } catch (e) {
          notify('error', '保存失败：' + errText(e));
        } finally {
          setBusyKey('');
        }
      };
      const refreshCredits = async function () {
        if (refreshingCredits) return;
        setRefreshingCredits(true);
        try {
          await request('/credits', { method: 'POST' });
          notify('success', '积分已刷新');
          reload(true);
        } catch (e) {
          notify('error', '刷新积分失败：' + errText(e));
        } finally {
          setRefreshingCredits(false);
        }
      };
      const submitToken = async function () {
        if (tokenBusy) return;
        const tokenValue = token.trim();
        const ak = accessKeyId.trim();
        const sk = secretAccessKey.trim();
        const expires = localDateTimeToIso(expiration);
        if (!tokenValue || !ak || !sk) {
          notify('warn', '需要同时填写 security_token、Access Key ID 和 Secret Access Key（有效期可选）。');
          return;
        }
        if (expiration && !expires) {
          notify('warn', '有效期无法识别，请留空或选择一个合法时间。');
          return;
        }
        setTokenBusy(true);
        try {
          const body = { token: tokenValue, accessKeyId: ak, secretAccessKey: sk };
          if (expires) body.expiration = expires;
          await request('/token', { method: 'POST', body: body });
          setToken('');
          setAccessKeyId('');
          setSecretAccessKey('');
          setExpiration('');
          notify('success', '凭证已保存');
          reload(true);
        } catch (e) {
          notify('error', '保存凭证失败：' + errText(e));
        } finally {
          setTokenBusy(false);
        }
      };
      const doLogout = async function () {
        if (logoutBusy) return;
        setLogoutBusy(true); setConfirmLogout(false);
        try {
          await request('/logout', { method: 'DELETE' });
          notify('success', '已清除本插件保存的全部账号凭证');
          reload(true);
        } catch (e) {
          notify('error', '退出登录失败：' + errText(e));
        } finally {
          setLogoutBusy(false);
        }
      };
      const doClaim = async function (keys) {
        if (claiming) return;
        setClaiming(keys && keys.length ? keys[0] : 'all');
        try {
          const data = await request('/claim', { method: 'POST', body: keys && keys.length ? { keys: keys } : {} });
          const results = arr(data.results).map(obj);
          const messages = {};
          results.forEach(function (r) { messages[str(r.key) || 'all'] = claimResultText(r); });
          setClaimMessages(messages);
          const claimed = num(data.claimed) || results.filter(function (r) { return str(r.state) === 'claimed'; }).length;
          notify('success', claimed > 0 ? '已领取 ' + fmtAmount(data.amount) + ' 积分' : '签到完成');
          reload(true);
        } catch (e) {
          notify('error', '签到失败：' + errText(e));
        } finally {
          setClaiming('');
        }
      };
      // ---- login ------------------------------------------------------
      // A relogin that lands on the wrong account is NOT over: the host keeps the attempt open and
      // hands back a logout-first URL, so the card must offer it rather than spin or declare done.
      const switchUrl = str(login.switchUrl);
      const mustSwitch = login.mismatch === true && !!switchUrl;
      const loginTone = mustSwitch
        ? 'warn'
        : phase === 'done'
          ? (login.mismatch ? 'warn' : 'done')
          : (phase === 'failed' || phase === 'expired') ? 'failed' : '';
      // While a switch is pending, the useful link is the logout-first one, not the plain page.
      const loginUrl = switchUrl || str(login.url);
      const popupBlocked = !!login.popupBlocked;
      const loginMode = str(login.mode) || 'current';
      const switching = loginMode === 'add';
      const reloginMode = loginMode === 'relogin';
      const targetKey = str(login.targetKey);
      const targetRow = targetKey ? accounts.filter(function (a) { return str(a.key) === targetKey; })[0] : null;
      const targetLabel = targetKey ? accountTitle(targetRow || {}, targetKey) : '';
      const created = login.created === true;
      const refreshed = login.refreshed === true;
      const mismatch = login.mismatch === true;
      const authorizeUrl = str(login.authorizeUrl);
      let loginMsg = '';
      if (phase === 'opening') {
        loginMsg = switching ? '正在退出浏览器里当前的华为云账号…'
          : reloginMode ? '正在打开「' + targetLabel + '」的重新登录页…' : '正在打开华为云授权页…';
      } else if (phase === 'pending' && mustSwitch) {
        loginMsg = str(login.message)
          || ('浏览器当前登录的不是「' + (targetLabel || targetKey) + '」：点下面的按钮先退出当前账号，再登录它。');
      } else if (phase === 'pending') {
        loginMsg = switching ? '请在新开的页面里用另一个华为云账号登录…'
          : reloginMode ? '请在打开的页面里登录「' + targetLabel + '」这个账号…' : '等待浏览器完成授权…';
      } else if (phase === 'done') {
        loginMsg = str(login.message) || (mismatch
          ? '登录完成，但浏览器登录的是另一个账号：目标账号没有被覆盖。'
          : reloginMode ? '账号已重新登录，保活已恢复。'
            : created ? '已新增账号。' : refreshed ? '账号已在列表中，凭证已刷新。' : '授权完成。');
      } else if (phase === 'failed') {
        loginMsg = '授权失败：' + (str(login.message) || '未知原因');
      } else if (phase === 'expired') {
        loginMsg = str(login.message) || '授权会话已过期，请重新发起登录';
      }
      const startLogin = typeof p.startLogin === 'function' ? p.startLogin : null;
      const doRelogin = function (key) {
        if (typeof p.startRelogin !== 'function') {
          notify('error', '当前宿主版本不支持「重新登录」：请重启 DSH 后再试。');
          return;
        }
        try {
          const task = p.startRelogin(key);
          if (task && typeof task.catch === 'function') {
            task.catch(function (e) { notify('error', '重新登录失败：' + errText(e)); });
          }
        } catch (e) {
          notify('error', '重新登录失败：' + errText(e));
        }
      };
      const writeLink = function (target) {
        const done = function () { notify('info', '授权链接已复制：粘到无痕窗口打开，登录那个账号即可'); };
        const failed = function () { notify('error', '复制失败，请手动复制授权页链接'); };
        try {
          if (navigator && navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(target).then(done, failed);
            return;
          }
        } catch (e) { /* fall through */ }
        notify('info', '请手动复制授权页链接，在无痕窗口里打开');
      };
      const copyAuthorizeUrl = function () {
        // While an attempt is pending its listener is alive, so its authorize URL is usable as is.
        const live = pending ? (authorizeUrl || loginUrl) : '';
        if (live) { writeLink(live); return; }
        if (typeof p.requestAuthorizeLink !== 'function') {
          if (loginUrl) writeLink(loginUrl);
          return;
        }
        notify('info', '正在准备一条新的授权链接…');
        p.requestAuthorizeLink(hasAccounts ? 'add' : 'current').then(function (info) {
          writeLink(str(info && info.url));
        }, function (e) {
          notify('error', '获取授权链接失败：' + errText(e));
        });
      };
      const tile = function (label, value) {
        return h('div', { className: 'ca-summary-item' },
          h('span', { className: 'ca-summary-label' }, label),
          h('span', { className: 'ca-summary-big' }, value));
      };
      const autoRenewOff = pickNum(summary, 'autoRenewOff', accounts.filter(function (a) { return a.autoRenew === false; }).length);
      return h('div', { className: 'ca-panel' },
        h('div', { className: 'ca-login-block' },
          h('div', { className: 'ca-login-row' },
            // One browser session can only be signed in as one Huawei Cloud account, so "add" and
            // "sign in" are two different buttons: the first clears that session on purpose.
            h(Btn, {
              variant: 'primary',
              disabled: pending,
              onClick: function () { if (startLogin) startLogin(hasAccounts ? 'add' : 'current'); },
            }, pending
              ? (switching ? '添加中…' : reloginMode ? '等待重新登录…' : '等待授权…')
              : (hasAccounts ? '添加账号' : '使用华为云账号登录')),
            hasAccounts ? h(Btn, {
              size: 'mini',
              disabled: pending,
              title: '直接打开授权页，浏览器里已经登录的账号会被沿用',
              onClick: function () { if (startLogin) startLogin('current'); },
            }, '用当前浏览器账号登录') : null,
            pending ? h(Btn, { size: 'mini', onClick: function () { if (p.cancelLogin) p.cancelLogin(); } }, '取消') : null,
            loginMsg ? h('span', { className: cx('ca-login-msg', loginTone ? 'ca-login-msg--' + loginTone : ''), 'aria-live': 'polite' }, loginMsg)
              : h('span', { className: 'ca-muted' }, hasAccounts
                ? '「添加账号」会先退出浏览器里的华为云登录状态，再用另一个账号登录；已有账号不受影响。'
                : '登录会在浏览器中打开华为云授权页，完成后自动带回账号。')),
          switching || (hasAccounts && phase === 'idle')
            ? h('p', { className: 'ca-login-next' }, '华为云一个浏览器会话同时只能登录一个账号：所以「添加账号」先访问 auth.huaweicloud.com/authui/logout 清掉会话，再回到授权页。')
            : null,
          reloginMode && targetKey
            ? h('p', { className: 'ca-login-next' }, '正在为账号「' + targetLabel + '」恢复续期链：请在打开的授权页里登录同一个华为云账号，完成后保活会自动恢复。')
            : null,
          (loginUrl || hasAccounts) ? h('div', { className: 'ca-login-link-row' },
            h('span', { className: 'ca-muted' }, loginUrl
              ? (pending ? '没有自动打开？' : '授权页链接：')
              : '换账号的备用方式：'),
            loginUrl ? h('a', { className: 'ca-link', href: loginUrl, target: '_blank', rel: 'noreferrer' }, mustSwitch ? '改用目标账号登录' : switching ? '打开（先退出当前账号）' : reloginMode ? '打开重新登录页' : '打开华为云授权页') : null,
            h(Btn, { size: 'mini', onClick: copyAuthorizeUrl, title: '复制一条纯授权页链接，可粘到无痕窗口里登录另一个账号' }, '复制链接'),
            switching ? h('span', { className: 'ca-muted' }, '复制的链接不含登出步骤，适合在无痕窗口里登录另一个账号。') : null) : null,
          pending && popupBlocked ? h('p', { className: 'ca-drop-hint' }, '浏览器拦截了弹窗，请点上面的链接') : null,
          mustSwitch
            ? h('p', { className: 'ca-drop-hint' }, '华为云一个浏览器会话同时只能登录一个账号：这个浏览器当前登录的不是「' + (targetLabel || targetKey) + '」，所以授权页直接沿用了已登录的那个账号。「' + (targetLabel || targetKey) + '」的凭证没有被改动——点上面的「改用目标账号登录」会先退出当前账号，再让你登录它。')
            : null,
          phase === 'done' && mismatch && !mustSwitch
            ? h('p', { className: 'ca-drop-hint' }, '浏览器登录的是另一个账号，目标账号「' + (targetLabel || targetKey) + '」没有被覆盖（也不会有多余账号被写入）。自动切换已经用过一次；请手动退出华为云登录，或在无痕窗口里打开该行的「重新登录」链接。')
            : null,
          phase === 'done' && !mismatch && refreshed && switching
            ? h('p', { className: 'ca-drop-hint' }, '浏览器沿用了原来的华为云登录状态，所以还是同一个账号。再点一次「添加账号」，并在登录页选择「使用其他账号登录」；或者点「复制链接」取一条新链接，在无痕窗口里打开后登录另一个账号。')
            : null,
          phase === 'done' && !mismatch
            ? h('p', { className: 'ca-login-next' }, '已就绪：在对话的模型选择器里选择 CodeArts 与其模型')
            : null),
        h('div', { className: 'ca-summary' },
          tile('账号', fmtInt(pickNum(summary, 'accounts', accounts.length))),
          tile('有效', fmtInt(pickNum(summary, 'active', byState.active))),
          tile('续期中', fmtInt(pickNum(summary, 'renewing', byState.renewing))),
          tile('可续期', fmtInt(pickNum(summary, 'expiredRenewable', byState['expired-renewable']))),
          tile('需要重新登录', fmtInt(pickNum(summary, 'needsLogin', byState['needs-login']))),
          tile('权益到期', fmtInt(pickNum(summary, 'termExpired', byState['term-expired']))),
          tile('空闲槽位', fmtInt(num(summary.freeSlots)) + '/' + fmtInt(num(summary.totalSlots))),
          h('div', { className: 'ca-row ca-row-end' },
            autoRenewOff > 0 ? h(Chip, { tone: 'warn' }, '自动续期已关 ' + fmtInt(autoRenewOff)) : null,
            h(Btn, { size: 'mini', disabled: refreshingCredits, onClick: refreshCredits }, refreshingCredits ? '刷新中…' : '刷新积分'),
            h(Btn, { size: 'mini', disabled: !!claiming || !accounts.length, onClick: function () { doClaim(null); } }, claiming === 'all' ? '签到中…' : '全部签到'),
            claim.autoClaim ? h(Chip, { tone: 'success' }, '自动签到已开启') : null)),
        needsLoginRows.length
          ? h(Notice, {
            tone: 'warn',
            text: needsLoginRows.length + ' 个账号的续期链已失效（'
              + needsLoginRows.slice(0, 3).map(function (a) { return accountTitle(a, str(a.key)); }).join('、')
              + (needsLoginRows.length > 3 ? ' 等' : '')
              + '）：点该行右侧的「重新登录」，在打开的授权页登录同一个华为云账号，保活会自动恢复；其他账号不受影响。',
          })
          : null,
        accounts.length ? h('div', { className: 'ca-filter-bar' },
          h('input', {
            type: 'search', className: 'ca-input ca-search', placeholder: '搜索名称 / 用户 / 分组 / 备注',
            value: search, 'aria-label': '搜索账号',
            onChange: function (ev) { setSearch(str(ev && ev.target && ev.target.value)); },
          }),
          h('select', {
            className: 'ca-select', value: statusFilter, 'aria-label': '按生命周期筛选',
            onChange: function (ev) { setStatusFilter(str(ev && ev.target && ev.target.value) || 'all'); },
          },
            h('option', { value: 'all' }, '全部状态'),
            h('option', { value: 'active' }, '有效'),
            h('option', { value: 'renewing' }, '续期中'),
            h('option', { value: 'needs-login' }, '需要重新登录'),
            h('option', { value: 'disabled' }, '已停用'),
            h('option', { value: 'term-expired' }, '权益到期')),
          h('select', { className: 'ca-select', value: groupFilter, 'aria-label': '按分组筛选', onChange: function (ev) { setGroupFilter(str(ev && ev.target && ev.target.value) || 'all'); } },
            h('option', { value: 'all' }, '全部分组'),
            groups.map(function (g) { return h('option', { key: g, value: g }, g); })),
          h('span', { className: 'ca-muted' }, '显示 ' + fmtInt(visible.length) + ' / ' + fmtInt(accounts.length)))
          : null,
        accounts.length
          ? (visible.length
            ? h('div', { className: 'ca-accounts' },
              visible.map(function (account, i) {
                const key = str(account.key) || ('account-' + i);
                return h(AccountItem, {
                  key: key, account: account, accountKey: key,
                  confirming: confirmKey === key, removing: removing === key,
                  claimMessage: claimMessages[key], claiming: claiming === key, keeper: obj(status.keeper),
                  editing: editingKey === key, draft: editingKey === key ? draft : {},
                  busy: busyKey && busyKey.indexOf(':' + key) > 0 ? busyKey.split(':')[0] : '',
                  flagBusy: autoBusy === key,
                  onStartEdit: startEdit,
                  onCancelEdit: function () { setEditingKey(''); },
                  onDraft: function (field, value) { setDraft(function (prev) { const next = Object.assign({}, prev); next[field] = value; return next; }); },
                  onSaveEdit: saveEdit,
                  onToggle: function (k) { act(account.enabled === false ? 'enable' : 'disable', k); },
                  onTest: function (k) { act('test', k); },
                  onRenew: function (k) { act('renew', k); },
                  onRelogin: doRelogin,
                  onAutoRenew: toggleAutoRenew,
                  onClaim: function (k) { doClaim([k]); },
                  onAskRemove: function (k) { setConfirmKey(k); },
                  onCancel: function () { setConfirmKey(''); },
                  onRemove: remove,
                });
              }))
            : h(EmptyLine, { text: '没有符合筛选条件的账号：把上面的状态筛选改回「全部状态」即可看到其余账号。' }))
          : h(EmptyLine, { text: '还没有账号：点上方「使用华为云账号登录」，在打开的华为云授权页里登录一个华为云账号，授权完成后会自动带回这里。' }),
        h('div', { className: cx('ca-adv', advOpen ? 'ca-adv--open' : '') },
          h('button', {
            type: 'button',
            className: 'ca-adv-toggle',
            'aria-expanded': advOpen,
            onClick: function () { setAdvOpen(!advOpen); },
          },
            h('span', { className: 'ca-adv-caret', 'aria-hidden': 'true' }, advOpen ? '▾' : '▸'),
            '高级'),
          advOpen
            ? h('div', { className: 'ca-adv-body' },
              h('label', { className: 'ca-field' },
                h('span', { className: 'ca-field-label' }, '安全令牌（security_token）'),
                h('input', { type: 'password', className: 'ca-input', placeholder: '粘贴 security_token', value: token, autoComplete: 'off', spellCheck: false, onChange: function (ev) { setToken(str(ev && ev.target && ev.target.value)); } })),
              h('div', { className: 'ca-adv-grid' },
                h('label', { className: 'ca-field' },
                  h('span', { className: 'ca-field-label' }, 'Access Key ID'),
                  h('input', { type: 'text', className: 'ca-input', placeholder: '临时 AK', value: accessKeyId, autoComplete: 'off', spellCheck: false, onChange: function (ev) { setAccessKeyId(str(ev && ev.target && ev.target.value)); } })),
                h('label', { className: 'ca-field' },
                  h('span', { className: 'ca-field-label' }, 'Secret Access Key'),
                  h('input', { type: 'password', className: 'ca-input', placeholder: '临时 SK', value: secretAccessKey, autoComplete: 'off', spellCheck: false, onChange: function (ev) { setSecretAccessKey(str(ev && ev.target && ev.target.value)); } })),
                h('label', { className: 'ca-field' },
                  h('span', { className: 'ca-field-label' }, '有效期（可选）'),
                  h('input', { type: 'datetime-local', className: 'ca-input', value: expiration, onChange: function (ev) { setExpiration(str(ev && ev.target && ev.target.value)); } }))),
              h('p', { className: 'ca-muted' }, 'CodeArts 需要 security_token 加临时 AK/SK（三项同时提供）；有效期可留空，填写后会转成 ISO 时间。粘贴的凭证没有 refresh token，过期后需要重新登录。'),
              h('div', { className: 'ca-row' },
                h(Btn, { disabled: tokenBusy, onClick: submitToken }, tokenBusy ? '保存中…' : '保存凭证'),
                confirmLogout
                  ? h('span', { className: 'ca-confirm' },
                    h(Btn, { variant: 'danger', disabled: logoutBusy, onClick: doLogout }, logoutBusy ? '处理中…' : '确认退出'),
                    h(Btn, { size: 'mini', onClick: function () { setConfirmLogout(false); } }, '取消'))
                  : h(Btn, { variant: 'danger', disabled: logoutBusy, onClick: function () { setConfirmLogout(true); } }, '退出登录（清除本插件凭证）')),
              confirmLogout
                ? h('p', { className: 'ca-notice ca-notice--warn' },
                  h('span', { className: 'ca-notice-text' }, '这会删除本插件保存的全部账号凭证（不影响华为云账号本身）'))
                : null)
            : null));
    }
    // ---- tab: 模型 ------------------------------------------------------
    function ModelsTab(props) {
      const p = props || {};
      const status = obj(p.status);
      const models = arr(status.models).map(obj);
      const enabled = arr(status.enabledModels).map(str);
      const catalog = obj(status.catalog);
      const catalogErrors = arr(catalog.errors).map(obj);
      const allIds = models.map(function (m) { return str(m.id); }).filter(function (id) { return !!id; });
      const [query, setQuery] = useState('');
      const [saving, setSaving] = useState(false);
      const [discovering, setDiscovering] = useState(false);
      const [showErrors, setShowErrors] = useState(false);
      const notify = p.notify || function () {};
      const reload = p.reload || function () {};
      const patchEnabled = p.patchEnabled || function () {};
      const isOn = function (id) { return enabled.length === 0 ? true : enabled.indexOf(id) !== -1; };
      const selectedCount = enabled.length === 0
        ? models.length
        : models.filter(function (m) { return enabled.indexOf(str(m.id)) !== -1; }).length;
      const queryText = query.trim().toLowerCase();
      const visible = queryText
        ? models.filter(function (m) {
          return str(m.id).toLowerCase().indexOf(queryText) !== -1 || str(m.name).toLowerCase().indexOf(queryText) !== -1;
        })
        : models;
      const commit = async function (next, prev) {
        if (saving) return;
        setSaving(true);
        patchEnabled(next);
        try {
          await request('/enabled-models', { method: 'POST', body: { enabledModels: next } });
          reload(true);
        } catch (e) {
          patchEnabled(prev);
          notify('error', '保存选择失败：' + errText(e));
        } finally {
          setSaving(false);
        }
      };
      const toggle = function (id) {
        if (saving) return;
        const prev = enabled.slice();
        const effective = prev.length === 0 ? allIds.slice() : prev.slice();
        const has = effective.indexOf(id) !== -1;
        let next;
        if (has) {
          next = effective.filter(function (x) { return x !== id; });
          if (next.length === 0) notify('info', '选择已清空，等于全部模型都提供；已在用被取消模型的会话不受影响。');
        } else {
          next = effective.concat([id]);
        }
        commit(next, prev);
      };
      const selectAll = function () {
        if (saving || allIds.length === 0) return;
        commit(allIds.slice(), enabled.slice());
      };
      const clearAll = function () {
        if (saving) return;
        commit([], enabled.slice());
        notify('info', '已清除选择：空选择等于全部模型都提供。');
      };
      const rediscover = async function () {
        if (discovering) return;
        setDiscovering(true);
        try {
          await request('/refresh-models', { method: 'POST' });
          notify('success', '已重新发现模型目录');
          reload(true);
        } catch (e) {
          notify('error', '重新发现失败：' + errText(e));
        } finally {
          setDiscovering(false);
        }
      };
      return h('div', { className: 'ca-panel' },
        h('div', { className: 'ca-card' },
          h('div', { className: 'ca-card-head' },
            h('h2', { className: 'ca-card-title' }, '模型推荐'),
            h('span', { className: 'ca-chip' }, enabled.length === 0 ? '全部（默认）' : '已选 ' + fmtInt(selectedCount) + ' / 共 ' + fmtInt(models.length)),
            h('div', { className: 'ca-row ca-row-end' },
              h(Btn, {
                size: 'mini',
                disabled: saving || allIds.length === 0,
                pressed: enabled.length > 0 && models.length > 0 && selectedCount === models.length,
                onClick: selectAll,
              }, '全选'),
              h(Btn, { size: 'mini', disabled: saving, onClick: clearAll }, '清除选择'),
              h(Btn, { size: 'mini', disabled: saving || discovering, onClick: rediscover }, discovering ? '重新发现中…' : '重新发现'))),
          h('p', { className: 'ca-muted' }, '空选择 = 全部模型都提供；取消勾选只是不再推荐，已在用它的会话继续可用。显式勾选后，以后新发现的模型默认不勾选。'),
          h('p', { className: 'ca-muted' }, '倍率是这次请求按套餐积分折算的倍数，越大越贵；福利模型不消耗积分。'),
          h('div', { className: 'ca-row' },
            h('span', { className: 'ca-muted' }, catalog.updatedAt ? '目录更新于 ' + fmtDateTime(catalog.updatedAt) : '目录尚未成功更新过'),
            catalog.usedFallback
              ? h(Chip, { tone: 'warn' }, str(catalog.source) === 'cache' ? '使用缓存目录' : '使用内置目录')
              : null,
            catalogErrors.length
              ? h('button', {
                type: 'button',
                className: 'ca-btn ca-btn--mini ca-btn--quiet',
                'aria-expanded': showErrors,
                onClick: function () { setShowErrors(!showErrors); },
              }, '目录警告 ' + fmtInt(catalogErrors.length))
              : null),
          showErrors && catalogErrors.length
            ? h('div', { className: 'ca-panel' },
              catalogErrors.map(function (item, i) {
                return h('p', { className: 'ca-muted', key: 'cat-err-' + i }, '· ' + (str(item.name) || '错误') + '：' + (str(item.message) || '—'));
              }))
            : null),
        h('div', { className: 'ca-row' },
          h('input', {
            type: 'search',
            className: 'ca-input ca-search',
            placeholder: '搜索模型 id 或名称',
            value: query,
            'aria-label': '搜索模型',
            onChange: function (ev) { setQuery(str(ev && ev.target && ev.target.value)); },
          })),
        visible.length
          ? h('div', { className: 'ca-models' },
            visible.map(function (model, i) {
              const id = str(model.id) || ('model-' + i);
              const on = isOn(id);
              const ctx = fmtCtx(model.contextWindow);
              const out = fmtMaxOut(model.maxTokens);
              const descText = str(model.desc);
              const creditsText = str(model.credits);
              const descId = 'ca-model-desc-' + i;
              return h('button', {
                key: id,
                type: 'button',
                role: 'switch',
                'aria-checked': on,
                'aria-label': str(model.name) || id,
                'aria-describedby': descId,
                className: cx('ca-model-row', on ? '' : 'ca-model-row--off'),
                disabled: saving,
                onClick: function () { toggle(id); },
              },
                h('span', { className: 'ca-switch', 'aria-hidden': 'true' }),
                h('span', { className: 'ca-model-body' },
                  h('span', { className: 'ca-model-top' },
                    h('span', { className: 'ca-model-name' }, str(model.name) || id),
                    h('span', { className: 'ca-model-id' }, id),
                    model.benefit
                      ? h(Chip, { tone: 'warn' }, '限时福利 · 不耗积分')
                      : creditsText
                        ? h('span', { className: 'ca-chip ca-chip--credits' }, '倍率 ', h('span', { className: 'ca-mono' }, creditsText))
                        : null,
                    model.supportsImages ? h(Chip, null, '视觉') : null),
                  h('span', { className: 'ca-model-chips' },
                    ctx ? h(Chip, { key: 'ctx' }, ctx) : null,
                    out ? h(Chip, { key: 'out' }, out) : null,
                    str(model.category) ? h(Chip, { key: 'cat' }, str(model.category)) : null),
                  h('span', { className: 'ca-model-desc', id: descId }, descText)),
                h('span', { className: 'ca-model-credit' }, creditsText));
            }))
          : h(EmptyLine, { text: queryText ? '没有匹配的模型' : '还没有模型目录。点击「重新发现」从上游拉取。' }));
    }
    // ---- tab: 用量 ------------------------------------------------------
    function UsageTable(props) {
      const p = props || {};
      const all = arr(p.rows).map(obj);
      const rows = all.slice(0, 6);
      const nameKey = str(p.nameKey);
      const labelMap = obj(p.labelMap);
      return h('div', { className: 'ca-table-card' },
        h('div', { className: 'ca-table-card-head' },
          h('span', null, str(p.title)),
          all.length > 6 ? h('span', { className: 'ca-table-hint' }, '仅显示前 6 项') : null),
        rows.length
          ? h('div', { className: 'ca-table-wrap' },
            h('table', { className: 'ca-table' },
              h('thead', null,
                h('tr', null,
                  h('th', null, str(p.nameLabel) || '名称'),
                  h('th', { className: 'ca-num' }, '请求'),
                  h('th', { className: 'ca-num' }, '输入'),
                  h('th', { className: 'ca-num' }, '输出'),
                  h('th', { className: 'ca-num' }, '命中'))),
              h('tbody', null,
                rows.map(function (row, i) {
                  const input = num(row.inputTokens);
                  const hit = input > 0 ? num(row.cachedTokens) / input : null;
                  const raw = str(row[nameKey]);
                  const shown = str(labelMap[raw]) || raw || '—';
                  return h('tr', { key: 'row-' + i },
                    h('td', { title: shown }, shown),
                    h('td', { className: 'ca-num' }, fmtInt(row.requests)),
                    h('td', { className: 'ca-num' }, fmtTokens(input)),
                    h('td', { className: 'ca-num' }, fmtTokens(row.outputTokens)),
                    h('td', { className: 'ca-num' }, fmtRate(hit)));
                }))))
          : h('div', { className: 'ca-empty' }, str(p.emptyText) || '还没有数据'));
    }
    function UsageTab(props) {
      const p = props || {};
      const status = obj(p.status);
      const usage = obj(status.usage);
      const today = obj(usage.today);
      const total = obj(usage.total);
      const daySeries = arr(usage.daySeries);
      const hourly = arr(usage.hourly);
      const byModel = arr(usage.byModel);
      const byAccount = arr(usage.byAccount);
      const links = obj(status.links);
      const avgRate = avgCacheRate(daySeries);
      const todayTokens = num(today.inputTokens) + num(today.outputTokens);
      const totalTokens = num(total.inputTokens) + num(total.outputTokens);
      const official = str(links.officialUsage) || 'https://codearts.huaweicloud.com/portal/settings/personal-usage';
      const totalTokensText = totalTokens >= 10000
        ? fmtWan(totalTokens) + ' 万 token'
        : fmtInt(totalTokens) + ' token';
      const accountLabelMap = {};
      arr(status.accounts).map(obj).forEach(function (a) {
        const key = str(a.key);
        if (key) accountLabelMap[key] = str(a.label) || str(a.userName) || key;
      });
      const cacheToneRaw = rateTone(today.cacheHitRate);
      const cacheTone = cacheToneRaw === 'green' ? 'green' : cacheToneRaw === 'gold' ? 'gold' : 'rose';
      // `/status` reports the upstream credits per account; older snapshots also carried a flat
      // top-level `credits` array, so both shapes are accepted.
      const creditsList = arr(status.credits).length
        ? arr(status.credits).map(obj)
        : arr(status.accounts).map(obj).map(function (a) { return obj(a.credits); }).filter(function (c) { return Object.keys(c).length > 0; });
      const summaryCredit = creditsList.length ? creditsList[0] : null;
      const summaryPlan = summaryCredit ? obj(summaryCredit.credits) : null;
      const summaryTotal = summaryPlan && isObj(summaryPlan.total) ? summaryPlan.total : null;
      const summaryWelfare = summaryCredit ? obj(summaryCredit.welfare) : null;
      const window30 = obj(usage.window30);
      const window30Tokens = num(window30.inputTokens) + num(window30.outputTokens);
      const window30Text = window30Tokens >= 10000 ? fmtWan(window30Tokens) + ' 万 token' : fmtInt(window30Tokens) + ' token';
      const retentionDays = num(usage.retentionDays);
      return h('div', { className: 'ca-panel' },
        summaryCredit
          ? h('div', { className: 'ca-summary' },
            h('div', { className: 'ca-summary-item' }, h('span', { className: 'ca-summary-label' }, '积分余额'),
              h('span', { className: 'ca-summary-big' }, summaryTotal ? fmtAmount(summaryTotal.remain) : '—')),
            h('div', { className: 'ca-summary-item' }, h('span', { className: 'ca-summary-label' }, '套餐'),
              h('span', { className: 'ca-summary-mid' },
                (summaryPlan && str(summaryPlan.planName) ? str(summaryPlan.planName) : '未知套餐')
                  + (summaryPlan && str(summaryPlan.periodEnd) ? ' · ' + fmtDate(summaryPlan.periodEnd) + ' 到期' : ''))),
            h('div', { className: 'ca-summary-item' }, h('span', { className: 'ca-summary-label' }, '今日签到'),
              h('span', { className: 'ca-summary-mid' },
                summaryWelfare && summaryWelfare.claimedToday ? '已签到' : summaryWelfare && summaryWelfare.claimable ? '可签到' : '未知')))
          : null,
        h('div', { className: 'ca-chart-grid' },
          h(ChartCard, { title: '近 7 天缓存命中率', value: fmtRate(avgRate), tone: rateTone(avgRate), caption: '掉了就说明系统提示词前缀变了或上下文变长' },
            h(CacheHitChart, { key: 'hit', days: daySeries }),
            h('div', { className: 'ca-legend', key: 'legend' },
              h('span', { className: 'ca-legend-item' }, h('i', { className: 'ca-swatch ca-swatch-red', 'aria-hidden': 'true' }), '低 <40%'),
              h('span', { className: 'ca-legend-item' }, h('i', { className: 'ca-swatch ca-swatch-gold', 'aria-hidden': 'true' }), '中 40–80%'),
              h('span', { className: 'ca-legend-item' }, h('i', { className: 'ca-swatch ca-swatch-green', 'aria-hidden': 'true' }), '高 >80%'))),
          h(ChartCard, { title: '今天按小时 token', value: fmtTokens(todayTokens), caption: '按小时统计今天经本插件发出的输入 + 输出 token' },
            h(HourlyChart, { key: 'hourly', hourly: hourly }))),
        h('div', { className: 'ca-stats' },
          h(StatTile, { label: '今日请求', value: fmtInt(today.requests), tone: 'terracotta', sub: '经本插件发出' }),
          h(StatTile, { label: '今日输入', value: fmtTokens(today.inputTokens), tone: 'gold', sub: '缓存 ' + fmtTokens(today.cachedTokens) + ' token' }),
          h(StatTile, { label: '今日输出', value: fmtTokens(today.outputTokens), tone: 'green', sub: '输入 + 输出 ' + fmtTokens(todayTokens) + ' token' }),
          h(StatTile, { label: '今日缓存命中', value: fmtRate(today.cacheHitRate), tone: cacheTone, sub: '命中率越高越省 token' })),
        h('p', { className: 'ca-lifetime' },
          '累计 ' + fmtInt(total.requests) + ' 次请求 · ' + totalTokensText + ' · 活跃 ' + fmtInt(total.activeDays) + ' 天'),
        h('p', { className: 'ca-lifetime' },
          '近 30 天：' + fmtInt(window30.requests) + ' 次请求 · ' + window30Text + ' · 缓存命中 ' + fmtRate(window30.cacheHitRate)),
        h('div', { className: 'ca-tables' },
          h(UsageTable, { title: '累计 · 按模型（只含调用过的）', nameLabel: '模型', nameKey: 'model', rows: byModel, emptyText: '还没有经本插件发出的请求 —— 只有真正调用过的模型会出现在这里' }),
          h(UsageTable, { title: '累计 · 按账号', nameLabel: '账号', nameKey: 'account', rows: byAccount, labelMap: accountLabelMap, emptyText: '还没有经本插件发出的请求 —— 只有真正调用过的模型会出现在这里' })),
        h('p', { className: 'ca-foot' },
          '本页只统计经由本插件发出的请求，因为 CodeArts 没有额度查询 API；账号本身的配额请以 ',
          h('a', { className: 'ca-link', href: official, target: '_blank', rel: 'noreferrer' }, '华为云官方用量页'),
          ' 为准。用量账本保留最近 ' + fmtInt(retentionDays || 60) + ' 天，更早的按天记录会被自动清理。'));
    }
    // ---- tab: 诊断 ------------------------------------------------------
    function DiagnosticsTab(props) {
      const p = props || {};
      const status = obj(p.status);
      const models = arr(status.models).map(obj);
      const dirs = obj(status.dirs);
      const [doctor, setDoctor] = useState(null);
      const [doctorErr, setDoctorErr] = useState('');
      const [doctorBusy, setDoctorBusy] = useState(false);
      const [model, setModel] = useState('');
      const [testing, setTesting] = useState(false);
      const [testResult, setTestResult] = useState(null);
      const [keeperBusy, setKeeperBusy] = useState(''); const [confirmStop, setConfirmStop] = useState(false);
      const aliveRef = useRef(true);
      const runDoctor = useCallback(async function () {
        if (!aliveRef.current) return;
        setDoctorBusy(true);
        setDoctorErr('');
        try {
          const data = await request('/doctor');
          if (aliveRef.current) setDoctor(data);
        } catch (e) {
          if (aliveRef.current) setDoctorErr(errText(e));
        } finally {
          if (aliveRef.current) setDoctorBusy(false);
        }
      }, []);
      useEffect(function () {
        aliveRef.current = true;
        runDoctor();
        return function () { aliveRef.current = false; };
      }, [runDoctor]);
      useEffect(function () {
        if (model) return;
        const first = models.length ? str(models[0].id) : '';
        if (first) setModel(first);
      }, [models, model]);
      const runTest = async function () {
        const id = model || (models.length ? str(models[0].id) : '');
        if (!id || testing) return;
        setTesting(true);
        setTestResult(null);
        try {
          const data = await request('/test-model', { method: 'POST', body: { model: id } });
          setTestResult({ ok: true, text: str(data.text) || '(空响应)', finish: str(data.finish), model: id });
        } catch (e) {
          setTestResult({ ok: false, text: errText(e), finish: '', model: id });
        } finally {
          setTesting(false);
        }
      };
      const checks = doctor ? arr(doctor.checks).map(obj) : [];
      const doctorPaths = doctor ? obj(doctor.paths) : null;
      const accountsPath = str(dirs.accounts) || (doctorPaths ? str(doctorPaths.accounts) : '');
      const usagePath = str(dirs.usage) || (doctorPaths ? str(doctorPaths.usage) : '');
      const keeper = obj(status.keeper);
      const keeperAlive = keeper.alive === true;
      const keeperEnabled = keeper.enabled === true;
      const lastPass = isObj(keeper.lastPass) ? keeper.lastPass : null;
      const needsLogin = arr(lastPass && lastPass.needsLogin).map(str).filter(Boolean);
      // v2 keeper reports `retrying: [{ label, attempts, nextAt, error }]`; older builds wrote a
      // flat `failures` list of strings, so both shapes are rendered.
      const retrying = arr(lastPass && lastPass.retrying).map(obj).filter(function (item) { return !!str(item.error) || !!str(item.label); });
      const failures = arr(lastPass && lastPass.failures).map(str).filter(Boolean);
      // Request failures keep the upstream reason the harness's banner does not show.
      const requestFailures = arr(status.failures).map(obj).filter(function (item) { return !!str(item.message); });
      const keeperDot = keeperAlive ? 'ca-dot--ok' : keeperEnabled ? 'ca-dot--warn' : '';
      const keeperState = keeperAlive
        ? '运行中 · pid ' + String(keeper.pid)
        : keeperEnabled ? '未运行（' + (str(keeper.reason) || '心跳未知') + '）' : '未开启';
      const doKeeper = async function (action) {
        if (keeperBusy) return;
        setKeeperBusy(action); setConfirmStop(false);
        try {
          await request('/keeper', { method: 'POST', body: { action: action } });
          if (p.notify) p.notify('success', action === 'start' ? '保活已开启' : '保活已结束');
          if (p.reload) p.reload(true);
        } catch (e) {
          if (p.notify) p.notify('error', (action === 'start' ? '开启保活失败：' : '结束保活失败：') + errText(e));
        } finally {
          setKeeperBusy('');
        }
      };
      return h('div', { className: 'ca-panel' },
        h('div', { className: 'ca-card' },
          h('div', { className: 'ca-card-head' },
            h('h2', { className: 'ca-card-title' }, '环境检查'),
            h('div', { className: 'ca-row ca-row-end' },
              h(Btn, { size: 'mini', disabled: doctorBusy, onClick: runDoctor }, doctorBusy ? '检查中…' : '重新检查'))),
          doctorErr ? h(Notice, { tone: 'error', text: '检查失败：' + doctorErr, onDismiss: function () { setDoctorErr(''); } }) : null,
          checks.length
            ? h('div', { className: 'ca-doctor' },
              checks.map(function (check, i) {
                const st = str(check.status);
                const dotClass = st === 'ok' ? 'ca-dot--ok' : st === 'warn' ? 'ca-dot--warn' : st === 'fail' ? 'ca-dot--fail' : '';
                return h('div', { className: 'ca-check', key: 'check-' + i },
                  h('span', { className: cx('ca-dot', dotClass), 'aria-hidden': 'true' }),
                  h('div', { className: 'ca-check-body' },
                    h('div', { className: 'ca-check-name' }, str(check.name) || '检查项'),
                    h('p', { className: 'ca-check-detail' }, str(check.detail) || '—')));
              }))
            : (doctorBusy ? h('p', { className: 'ca-muted' }, '正在检查…') : h(EmptyLine, { text: '没有返回检查项' }))),
        h('div', { className: 'ca-card' },
          h('div', { className: 'ca-card-head' }, h('h2', { className: 'ca-card-title' }, '最近请求失败')),
          requestFailures.length === 0
            ? h('p', { className: 'ca-muted' }, '本次运行还没有失败的请求。这里会留住最近 8 次失败的真实原因（错误码 / HTTP 状态 / 上游原文），用来解释对话里那条「本轮运行失败」。')
            : h('div', { className: 'ca-doctor' },
              requestFailures.map(function (item, i) {
                const code = str(item.code) || 'UNKNOWN';
                const statusText = item.status === null || item.status === undefined ? '' : ' · HTTP ' + fmtInt(item.status);
                const tail = (str(item.model) || '未知模型') + statusText + (str(item.at) ? ' · ' + fmtClock(item.at) : '');
                const retryable = RETRYABLE_CODES.indexOf(code) >= 0;
                return h('div', { className: 'ca-check', key: 'failure-' + i },
                  h('span', { className: cx('ca-dot', retryable ? 'ca-dot--warn' : 'ca-dot--fail'), 'aria-hidden': 'true' }),
                  h('div', { className: 'ca-check-body' },
                    h('div', { className: 'ca-check-name' }, code + (retryable ? '（宿主会自动重试）' : '') + ' · ' + tail),
                    h('p', { className: 'ca-check-detail' }, str(item.message) || '—')));
              }))),
        h('div', { className: 'ca-card' },
          h('div', { className: 'ca-card-head' }, h('h2', { className: 'ca-card-title' }, '凭证保活（免重复登录）')),
          h('div', { className: 'ca-keeper-state' },
            h('span', { className: cx('ca-dot', keeperDot), 'aria-hidden': 'true' }), keeperState),
          h('p', { className: 'ca-muted' }, '上游的 access token 只有 2 小时，且无法延长；但 refresh token 有 30 天并且每次续期都会轮换。保活进程每 20 分钟续一次，DSH 关着也照续，所以正常使用下不需要再登录。'),
          h('p', { className: 'ca-muted' }, keeperAlive
            ? (keeper.canRenewOnRequest === false
              ? '「续期」按钮由插件自己执行（这个保活进程还不支持按需续期，重启 DSH 后会自动换成新版本）。'
              : '「续期」按钮会把这次续期交给保活进程执行：它唤醒后立刻续一轮，插件再采纳它写下的新凭证。')
            : '「续期」按钮由插件在本进程里执行；保活开着时同一张一次性令牌由保活进程独享。'),
          keeperAlive
            ? (confirmStop
              ? h('span', { className: 'ca-confirm' },
                h(Btn, { variant: 'danger', disabled: !!keeperBusy, onClick: function () { doKeeper('stop'); } }, keeperBusy === 'stop' ? '处理中…' : '确认结束'),
                h(Btn, { size: 'mini', disabled: !!keeperBusy, onClick: function () { setConfirmStop(false); } }, '取消'))
              : h(Btn, { variant: 'quiet', size: 'mini', disabled: !!keeperBusy, onClick: function () { setConfirmStop(true); } }, '结束保活'))
            : h(Btn, { variant: 'primary', size: 'mini', disabled: !!keeperBusy, onClick: function () { doKeeper('start'); } }, keeperBusy === 'start' ? '处理中…' : '开启保活'),
          confirmStop
            ? h('p', { className: 'ca-notice ca-notice--warn' }, h('span', { className: 'ca-notice-text' }, '结束保活后 refresh token 不再自动续期，过期后可能需要重新登录。'))
            : null,
          lastPass
            ? h('div', { className: 'ca-panel' },
              h('p', { className: 'ca-keeper-pass' }, '最近一次：' + (str(lastPass.at) ? fmtClock(lastPass.at) : '—') + ' · 检查 ' + fmtInt(lastPass.checked) + ' · 续期 ' + fmtInt(lastPass.renewed === undefined ? lastPass.refreshed : lastPass.renewed) + ' · 跳过 ' + fmtInt(lastPass.skipped)),
              needsLogin.length ? h('p', { className: 'ca-warn-line' }, '需要重新登录：' + needsLogin.join('、')) : null,
              retrying.length
                ? h('div', { className: 'ca-panel' }, retrying.slice(0, 4).map(function (item, i) {
                  return h('p', { className: 'ca-warn-line', key: 'retry-' + i },
                    '· ' + (str(item.label) || '账号') + '：连续失败 ' + fmtInt(item.attempts) + ' 次'
                      + (str(item.nextAt) ? ' · 下次重试 ' + fmtClock(item.nextAt) : '')
                      + (str(item.error) ? ' · ' + str(item.error) : ''));
                }))
                : null,
              failures.length
                ? h('pre', { className: 'ca-code' }, failures.slice(0, 2).join('\n') + (failures.length > 2 ? '\n… 另有 ' + fmtInt(failures.length - 2) + ' 项' : ''))
                : null,
              str(lastPass.note) ? h('p', { className: 'ca-muted' }, '备注：' + str(lastPass.note)) : null,
              str(lastPass.error) ? h('p', { className: 'ca-warn-line' }, str(lastPass.error)) : null)
            : null,
          h('p', { className: 'ca-keeper-foot' }, '日志：', h('span', { className: 'ca-path' }, str(keeper.logPath) || '未提供'))),
        h('div', { className: 'ca-card' },
          h('div', { className: 'ca-card-head' }, h('h2', { className: 'ca-card-title' }, '测试当前模型')),
          h('p', { className: 'ca-muted' }, '会使用所选模型发出一次极小请求，用于确认凭证与网络是否可用。'),
          h('div', { className: 'ca-row' },
            h('label', { className: 'ca-field' },
              h('span', { className: 'ca-field-label' }, '模型'),
              h('select', {
                className: 'ca-select',
                value: model,
                'aria-label': '选择要测试的模型',
                onChange: function (ev) { setModel(str(ev && ev.target && ev.target.value)); },
              },
                models.length
                  ? models.map(function (m, i) {
                    const id = str(m.id) || ('model-' + i);
                    return h('option', { key: id, value: id }, (str(m.name) || id) + ' · ' + id);
                  })
                  : h('option', { value: '' }, '暂无模型'))),
            h(Btn, { variant: 'primary', disabled: testing || !models.length, onClick: runTest }, testing ? '测试中…' : '测试')),
          testResult
            ? h('div', { className: 'ca-panel' },
              h('div', { className: 'ca-row' },
                h(Chip, { tone: testResult.ok ? 'success' : 'danger' }, testResult.ok ? '成功' : '失败'),
                h('span', { className: 'ca-muted' }, testResult.model),
                testResult.finish ? h('span', { className: 'ca-muted' }, 'finish: ' + testResult.finish) : null),
              h('pre', { className: 'ca-code' }, testResult.text))
            : null),
        h('div', { className: 'ca-card' },
          h('h2', { className: 'ca-card-title' }, '本机文件'),
          h('p', { className: 'ca-muted' }, '排查问题时可打开或备份这些文件（仅本机路径，不会上传）。'),
          h('div', { className: 'ca-paths' },
            h('div', { className: 'ca-path-row' },
              h('span', null, '账号文件：'),
              h('span', { className: 'ca-path' }, accountsPath || '未提供')),
            h('div', { className: 'ca-path-row' },
              h('span', null, '用量文件：'),
              h('span', { className: 'ca-path' }, usagePath || '未提供')))));
    }
    // ---- rail mark ------------------------------------------------------
    /**
     * The left-rail glyph.
     *
     * Two interlocking chevrons (the account rotation the plugin performs) around a small
     * diamond (the hub's central panel). Stroke-only, `currentColor`, so it inherits the
     * rail's active/inactive tone in both themes.
     */
    function CodeArtMark(props) {
      const p = props || {};
      const size = num(p.size) > 0 ? num(p.size) : 20;
      const active = p.active === true;
      return h('svg', {
        className: 'ca-rail',
        viewBox: '0 0 24 24', width: size, height: size, fill: 'none',
        stroke: 'currentColor', strokeWidth: active ? 1.9 : 1.6,
        strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true, style: { opacity: active ? 1 : 0.78 },
      },
        h('path', { d: 'M4.4 8.2 8.2 4.4l3.8 3.8' }),
        h('path', { d: 'M19.6 15.8 15.8 19.6l-3.8-3.8' }),
        h('path', { d: 'M15.8 4.4h3.8v3.8' }),
        h('path', { d: 'M8.2 19.6H4.4v-3.8' }),
        h('path', { d: 'M12 8.6 15.4 12 12 15.4 8.6 12z' }),
      );
    }

    // ---- login flow shared by the settings card and the hub page --------
    /**
     * The Huawei Cloud SSO logout endpoint, first half of the "add another account" flow.
     *
     * The host builds this URL too (`switchAccountUrl` in lib/upstream.js) and normally already
     * returns it. This copy only covers a host that is still serving the previous build — a plain
     * plugin update replaces client.js immediately while the Node side needs a reload — so the
     * button works either way. Keep the two in step.
     */
    const AUTH_LOGOUT_URL = 'https://auth.huaweicloud.com/authui/logout?service=';

    function switchAccountUrlFor(authorizeUrl) {
      const base = str(authorizeUrl);
      if (!base) return '';
      return AUTH_LOGOUT_URL + encodeURIComponent(base);
    }

    /**
     * One sign-in attempt — shared by every entry point (settings card, hub page, and the
     * per-account 「重新登录」 button).
     *
     * `startLogin(mode, key)` drives `POST /login` with `mode: 'add' | 'current' | 'relogin'`;
     * `startRelogin(key)` drives `POST /accounts/action { action: 'relogin' }` and then runs the
     * exact same open-and-poll path, so a targeted repair and a fresh sign-in cannot drift apart.
     * The caller supplies `load` (snapshot refresh) and `notify`; every timer is owned by the
     * hook and cleared on unmount, so switching tabs or closing the page cannot leave a poll
     * running in the background.
     *
     * `mode` is carried through every phase so the card can say which of the three things is
     * happening, and `targetKey` lets a relogin say which account it is repairing.
     */
    function useLoginFlow(load, notify) {
      const [login, setLogin] = useState({
        phase: 'idle', message: '', url: '', popupBlocked: false, mode: 'current', targetKey: '',
        account: '', created: false, refreshed: false, mismatch: false, authorizeUrl: '', switchUrl: '',
      });
      const aliveRef = useRef(true); const pollRef = useRef(null); const cancelRef = useRef(false);
      const loginTimeoutRef = useRef(null); const loginGenRef = useRef(0);
      const stopPoll = useCallback(function () {
        cancelRef.current = true;
        if (pollRef.current) { clearTimeout(pollRef.current); pollRef.current = null; }
        if (loginTimeoutRef.current) { clearTimeout(loginTimeoutRef.current); loginTimeoutRef.current = null; }
      }, []);
      const pollLogin = useCallback(function (stateToken, authUrl, blocked, mode, plainAuthorizeUrl, targetKey) {
        stopPoll();
        cancelRef.current = false;
        const urlValue = str(authUrl); const wasBlocked = !!blocked;
        const modeValue = mode === 'add' ? 'add' : mode === 'relogin' ? 'relogin' : 'current';
        const target = str(targetKey);
        const plainUrl = str(plainAuthorizeUrl) || urlValue;
        const snapshot = function (phase, message, extra) {
          return Object.assign({
            phase: phase, message: message, url: urlValue, popupBlocked: false, mode: modeValue,
            targetKey: target, account: '', created: false, refreshed: false, mismatch: false,
            authorizeUrl: plainUrl, switchUrl: '',
          }, extra || {});
        };
        if (!stateToken) {
          // A host that cannot mint a poll state still handed over a usable link: stay pending and
          // let the page's 刷新 button be the way back.
          setLogin(snapshot('pending', '请在打开的授权页里完成登录，然后回到本页点「刷新」。', { popupBlocked: wasBlocked }));
          return;
        }
        loginTimeoutRef.current = setTimeout(function () {
          loginTimeoutRef.current = null;
          if (!aliveRef.current) return;
          stopPoll();
          setLogin(snapshot('expired', '授权超时，请重新点击登录'));
        }, 10 * 60 * 1000);
        const tick = async function () {
          if (cancelRef.current || !aliveRef.current) return;
          try {
            const data = await request('/login/status?state=' + encodeURIComponent(stateToken));
            if (cancelRef.current || !aliveRef.current) return;
            const st = str(data.status) || 'pending';
            const reportedMode = str(data.mode);
            const modeNow = reportedMode === 'add' || reportedMode === 'relogin' ? reportedMode : modeValue;
            const targetNow = str(data.targetKey) || target;
            const switchUrl = str(data.switchUrl);
            if (st === 'pending') {
              // A relogin that came back as the wrong account leaves the attempt OPEN and hands
              // back a logout-first URL. Keep polling (the second callback lands on this same
              // state) but stop pretending nothing happened: show the warning and the way out.
              if (data.mismatch === true && switchUrl) {
                setLogin(snapshot('pending', str(data.message), {
                  mode: modeNow, targetKey: targetNow, mismatch: true, switchUrl: switchUrl, url: switchUrl,
                }));
              }
              pollRef.current = setTimeout(tick, 1500); return;
            }
            if (loginTimeoutRef.current) { clearTimeout(loginTimeoutRef.current); loginTimeoutRef.current = null; }
            // The host words the outcome (created / refreshed / promoted / mismatch); the client
            // only has to show it and, when it is silent, fall back to the contract's wording.
            const created = data.created === true;
            const refreshed = data.refreshed === true;
            const mismatch = data.mismatch === true;
            const account = str(obj(data.account).label) || str(data.account);
            const reported = str(data.mode);
            const statusMode = reported === 'add' || reported === 'relogin' ? reported : modeValue;
            const statusTarget = str(data.targetKey) || target;
            const extra = {
              mode: statusMode, targetKey: statusTarget, account: account,
              created: created, refreshed: refreshed, mismatch: mismatch, switchUrl: switchUrl,
            };
            if (st === 'done') {
              const doneMessage = str(data.message) || (mismatch
                ? '登录完成，但浏览器登录的是另一个账号：目标账号没有被覆盖。'
                : statusMode === 'relogin' ? '账号已重新登录，保活已恢复。'
                  : created ? '已新增账号。' : refreshed ? '账号已在列表中，凭证已刷新。' : '授权完成。');
              setLogin(snapshot('done', doneMessage, extra));
              notify(mismatch ? 'warn' : (created || statusMode === 'relogin') ? 'success' : 'info', doneMessage);
            } else if (st === 'expired') {
              setLogin(snapshot('expired', str(data.message) || '授权会话已过期，请重新发起登录', extra));
            } else {
              setLogin(snapshot('failed', str(data.message) || '授权失败', extra));
            }
            load(true);
          } catch (e) {
            if (cancelRef.current || !aliveRef.current) return;
            setLogin(snapshot('failed', errText(e), { popupBlocked: wasBlocked }));
          }
        };
        pollRef.current = setTimeout(tick, 1500);
      }, [load, notify, stopPoll]);
      /**
       * Open the URL the host returned and start polling it. `first` mints the attempt, so both
       * `/login` and `/accounts/action { relogin }` funnel through this one path.
       */
      const runAttempt = useCallback(async function (first, modeValue, targetKey) {
        stopPoll();
        loginGenRef.current += 1;
        const gen = loginGenRef.current;
        const target = str(targetKey);
        const opening = modeValue === 'add' ? '正在退出浏览器里当前的华为云账号…'
          : modeValue === 'relogin' ? '正在打开该账号的重新登录页…' : '正在打开华为云授权页…';
        setLogin({
          phase: 'opening', message: opening, url: '', popupBlocked: false, mode: modeValue,
          targetKey: target, account: '', created: false, refreshed: false, mismatch: false, authorizeUrl: '',
        });
        let data;
        try {
          data = await first();
        } catch (e) {
          if (aliveRef.current && loginGenRef.current === gen) {
            setLogin({
              phase: 'failed', message: errText(e), url: '', popupBlocked: false, mode: modeValue,
              targetKey: target, account: '', created: false, refreshed: false, mismatch: false, authorizeUrl: '',
            });
          }
          return;
        }
        if (!aliveRef.current || loginGenRef.current !== gen) return;
        const authorizeUrl = str(data.authorizeUrl) || str(data.url);
        // The host echoes `switchAccount` when it built the logout URL itself; when it did not
        // (older host build) the wrap happens here so 「添加账号」 never silently reuses the account.
        const openUrl = modeValue === 'add' && data.switchAccount !== true
          ? switchAccountUrlFor(str(data.url))
          : str(data.url);
        const stateToken = str(data.state);
        const resolvedTarget = str(data.targetKey) || target;
        let blocked = false;
        if (openUrl) { try { blocked = !window.open(openUrl, '_blank', 'noopener'); } catch (e) { blocked = true; } }
        if (!aliveRef.current || loginGenRef.current !== gen) return;
        const pendingText = modeValue === 'add' ? '请在新开的页面里用另一个华为云账号登录…'
          : modeValue === 'relogin' ? '请在打开的页面里登录同一个账号…' : '等待浏览器完成授权…';
        setLogin({
          phase: 'pending', message: pendingText, url: openUrl, popupBlocked: blocked, mode: modeValue,
          targetKey: resolvedTarget, account: '', created: false, refreshed: false, mismatch: false,
          authorizeUrl: authorizeUrl,
        });
        pollLogin(stateToken, openUrl, blocked, modeValue, authorizeUrl, resolvedTarget);
      }, [pollLogin, stopPoll]);
      const startLogin = useCallback(function (mode, key) {
        const modeValue = mode === 'add' ? 'add' : mode === 'relogin' ? 'relogin' : 'current';
        const target = str(key);
        return runAttempt(function () {
          const body = { mode: modeValue };
          if (target) body.key = target;
          return request('/login', { method: 'POST', body: body });
        }, modeValue, target);
      }, [runAttempt]);
      /**
       * Targeted repair: `/accounts/action { action: 'relogin' }` answers `{ ok, url, state }`,
       * which is exactly the shape the open-and-poll path already understands.
       */
      const startRelogin = useCallback(function (key) {
        const target = str(key);
        return runAttempt(async function () {
          const data = await request('/accounts/action', { method: 'POST', body: { action: 'relogin', keys: [target] } });
          const row = arr(data.results).map(obj)[0] || {};
          if (row.ok === false) throw new Error(str(row.error) || '宿主拒绝重新登录');
          const url = str(row.url) || str(data.url);
          if (!url) throw new Error(str(row.error) || '宿主没有返回重新登录链接');
          return { state: str(row.state) || str(data.state), url: url, authorizeUrl: url, targetKey: target };
        }, 'relogin', target);
      }, [runAttempt]);
      const cancelLogin = useCallback(function () {
        loginGenRef.current += 1;
        stopPoll();
        setLogin({
          phase: 'idle', message: '', url: '', popupBlocked: false, mode: 'current', targetKey: '',
          account: '', created: false, refreshed: false, mismatch: false, authorizeUrl: '',
        });
        notify('info', '已取消本次登录，轮询已停止。');
      }, [notify, stopPoll]);
      /**
       * A plain authorize URL whose loopback listener is guaranteed to be alive.
       *
       * Returned links are the *authorize* page, not the logout step, so they can be pasted into an
       * incognito window (no Huawei Cloud session there, hence a genuinely different account). The
       * listener only lives while an attempt is pending, so this always mints a fresh attempt
       * instead of handing out one whose port has already been closed.
       */
      const requestAuthorizeLink = useCallback(async function (mode) {
        const modeValue = mode === 'add' ? 'add' : mode === 'relogin' ? 'relogin' : 'current';
        const data = await request('/login', { method: 'POST', body: { mode: modeValue } });
        const plain = str(data.authorizeUrl) || str(data.url);
        if (!plain) throw new Error('宿主没有返回授权链接');
        return { url: plain, state: str(data.state) };
      }, []);
      useEffect(function () {
        aliveRef.current = true;
        return function () { aliveRef.current = false; stopPoll(); };
      }, [stopPoll]);
      return {
        login: login,
        startLogin: startLogin,
        startRelogin: startRelogin,
        cancelLogin: cancelLogin,
        requestAuthorizeLink: requestAuthorizeLink,
      };
    }
    // ---- tab: 总览 ------------------------------------------------------
    function OverviewTab(props) {
      const p = props || {};
      const status = obj(p.status);
      const summary = obj(status.summary);
      const usage = obj(status.usage);
      const today = obj(usage.today);
      const update = obj(status.update);
      const catalog = obj(status.catalog);
      const accounts = arr(status.accounts).map(obj);
      const models = arr(status.models).map(obj);
      const keeper = obj(status.keeper);
      const lastPass = isObj(keeper.lastPass) ? keeper.lastPass : null;
      const jobs = arr(obj(status.automation).jobs).map(obj);
      const creditTotal = totalCredits(status);
      const byState = countByState(accounts);
      const updateState = updateBadge(update);
      // Green means "checked and fine". With no update source configured nothing was checked, so a
      // green accent next to 「未配置更新源」 would read as a false all-clear.
      const updateTone = updateState.tone === 'success' ? 'green' : updateState.tone === 'warn' ? 'gold' : 'terracotta';
      const onTab = typeof p.onTab === 'function' ? p.onTab : function () {};
      const notify = p.notify || function () {};
      const reload = p.reload || function () {};
      const [busy, setBusy] = useState('');
      const run = async function (name, path, okText) {
        if (busy) return;
        setBusy(name);
        try {
          await request(path, { method: 'POST' });
          notify('success', okText);
          reload(true);
        } catch (e) {
          notify('error', name + '失败：' + errText(e));
        } finally {
          setBusy('');
        }
      };
      // ---- lifecycle distribution (counts come from summary.*, never re-derived here) ----
      const DIST = [
        { state: 'active', summaryKey: 'active', tone: 'ok' },
        { state: 'renewing', summaryKey: 'renewing', tone: 'info' },
        { state: 'expired-renewable', summaryKey: 'expiredRenewable', tone: 'warn' },
        { state: 'renew-failing', summaryKey: 'renewFailing', tone: 'warn' },
        { state: 'needs-login', summaryKey: 'needsLogin', tone: 'danger' },
        { state: 'term-expired', summaryKey: 'termExpired', tone: 'warn' },
        { state: 'disabled', summaryKey: 'disabled', tone: 'muted' },
      ];
      const distRows = DIST.map(function (item) {
        return {
          state: item.state, tone: item.tone, label: LIFECYCLE_LABELS[item.state],
          count: pickNum(summary, item.summaryKey, byState[item.state]),
        };
      });
      let distMax = 0;
      distRows.forEach(function (row) { if (row.count > distMax) distMax = row.count; });
      if (distMax <= 0) distMax = 1;
      const autoRenewOff = pickNum(summary, 'autoRenewOff', accounts.filter(function (a) { return a.autoRenew === false; }).length);
      // ---- the two "how long have we got" numbers, taken from the enabled accounts ----
      let minCredential = null;
      let minChain = null;
      accounts.forEach(function (account) {
        if (account.enabled === false) return;
        const lifecycle = lifecycleOf(account);
        const credential = obj(lifecycle.credential);
        if (credential.expiresAt !== null && credential.expiresAt !== undefined) {
          const ms = Number(credential.msLeft);
          if (isFinite(ms) && (minCredential === null || ms < minCredential)) minCredential = ms;
        }
        const chain = obj(lifecycle.refreshChain);
        if (chain.msLeft !== null && chain.msLeft !== undefined) {
          const ms = Number(chain.msLeft);
          if (isFinite(ms) && (minChain === null || ms < minChain)) minChain = ms;
        }
      });
      const chainMinText = minChain === null ? '—'
        : minChain <= 0 ? '已到期（估算）'
          : minChain >= DAY_MS ? '约 ' + fmtInt(Math.ceil(minChain / DAY_MS)) + ' 天（估算）'
            : '约 ' + fmtInt(Math.max(1, Math.round(minChain / HOUR_MS))) + ' 小时（估算）';
      const keeperText = keeper.alive === true
        ? '运行中 · pid ' + str(keeper.pid)
        : keeper.enabled === true ? '未运行（' + (str(keeper.reason) || '心跳未知') + '）' : '未开启';
      const keeperDot = keeper.alive === true ? 'ca-dot--ok' : keeper.enabled === true ? 'ca-dot--warn' : '';
      const lastPassText = lastPass
        ? '最近一轮 ' + (str(lastPass.at) ? fmtClock(lastPass.at) : '—') + ' · 检查 ' + fmtInt(lastPass.checked)
          + ' · 续期 ' + fmtInt(lastPass.renewed === undefined ? lastPass.refreshed : lastPass.renewed)
          + ' · 跳过 ' + fmtInt(lastPass.skipped)
        : '';
      const claim = obj(status.claim);
      const claimText = '最近签到：' + (str(claim.at) ? fmtDateTime(claim.at) : '还没有签到记录')
        + (claim.autoClaim ? ' · 自动签到每天 1 次' : ' · 自动签到已关闭');
      // ---- next automation run ----
      const nextJob = jobs
        .filter(function (job) { return !!str(job.nextRunAt); })
        .map(function (job) { return { job: job, at: new Date(str(job.nextRunAt)).getTime() }; })
        .filter(function (item) { return isFinite(item.at); })
        .sort(function (a, b) { return a.at - b.at; })[0] || null;
      // ---- worst-first account list ----
      const RANK = { 'needs-login': 0, 'renew-failing': 1, 'expired-renewable': 2, 'term-expired': 3, renewing: 4, active: 5, disabled: 6 };
      const healthy = accounts.slice().sort(function (a, b) {
        const ra = RANK[lifecycleState(a)] === undefined ? 9 : RANK[lifecycleState(a)];
        const rb = RANK[lifecycleState(b)] === undefined ? 9 : RANK[lifecycleState(b)];
        return ra - rb;
      }).slice(0, 5);
      return h('div', { className: 'ca-panel' },
        h('div', { className: 'ca-stats' },
          h(StatTile, {
            label: '账号',
            value: fmtInt(pickNum(summary, 'accounts', accounts.length)),
            sub: '启用 ' + fmtInt(pickNum(summary, 'enabled', accounts.filter(function (a) { return a.enabled !== false; }).length))
              + ' · 停用 ' + fmtInt(pickNum(summary, 'disabled', byState.disabled)),
            tone: 'terracotta',
          }),
          h(StatTile, {
            label: '有效',
            value: fmtInt(pickNum(summary, 'active', byState.active)),
            sub: '凭证可用、套餐在期',
            tone: 'green',
          }),
          h(StatTile, {
            label: '续期中',
            value: fmtInt(pickNum(summary, 'renewing', byState.renewing)),
            sub: '凭证 30 分钟内到期',
            tone: 'gold',
          }),
          h(StatTile, {
            label: '需要重新登录',
            value: fmtInt(pickNum(summary, 'needsLogin', byState['needs-login'])),
            sub: '只能人工登录一次',
            tone: 'rose',
          }),
          h(StatTile, {
            label: '权益到期',
            value: fmtInt(pickNum(summary, 'termExpired', byState['term-expired'])),
            sub: '套餐已到期',
            tone: 'gold',
          }),
          h(StatTile, { label: '空闲会话槽位', value: fmtInt(num(summary.freeSlots)) + ' / ' + fmtInt(num(summary.totalSlots)), sub: '每账号 3 个并发', tone: 'green' }),
          h(StatTile, { label: '今日请求', value: fmtInt(today.requests), sub: '今日 token ' + fmtCompact(num(today.inputTokens) + num(today.outputTokens)), tone: 'gold' }),
          h(StatTile, { label: '积分合计', value: creditTotal === null ? '—' : fmtAmount(creditTotal), sub: creditTotal === null ? '账号积分尚未取到' : '所有账号余额', tone: 'rose' })),
        h('div', { className: 'ca-overview-grid' },
          h('div', { className: 'ca-overview-card' },
            h('h3', null, '账号生命周期'),
            h('div', { className: 'ca-dist' },
              distRows.map(function (row) {
                return h('div', { className: 'ca-dist-row', key: row.state },
                  h('span', null, row.label),
                  h('span', { className: 'ca-dist-track' },
                    h('span', {
                      className: cx('ca-dist-fill', 'ca-dist-fill--' + row.tone),
                      style: { width: Math.round((row.count / distMax) * 100) + '%' },
                    })),
                  h('span', { className: 'ca-dist-num' }, fmtInt(row.count)));
              })),
            autoRenewOff > 0
              ? h('p', { className: 'ca-muted' }, '其中 ' + fmtInt(autoRenewOff) + ' 个账号关闭了自动续期：它们只在你手动点「续期」时刷新。')
              : h('p', { className: 'ca-muted' }, '所有启用中的账号都参与自动续期。'),
            h('div', { className: 'ca-row' },
              h(Btn, { size: 'mini', onClick: function () { onTab('accounts'); } }, '管理账号'))),
          h('div', { className: 'ca-overview-card' },
            h('h3', null, '使用期限与保活'),
            h('div', { className: 'ca-deadlines' },
              h('span', { className: 'ca-deadline' }, '凭证最短剩余 ',
                h('span', { className: 'ca-deadline-v' }, minCredential === null ? '—' : (minCredential <= 0 ? '已过期' : fmtSpan(minCredential)))),
              h('span', { className: 'ca-deadline' }, '续期链最短剩余 ',
                h('span', { className: 'ca-deadline-v' }, chainMinText))),
            h('p', { className: 'ca-muted' }, '凭证约 2 小时一张，由保活进程每 20 分钟续一次；续期链约 30 天且每次续期都会轮换，只是估算 —— 它到期后只能重新登录。'),
            h('div', { className: 'ca-keeper-state' },
              h('span', { className: cx('ca-dot', keeperDot), 'aria-hidden': 'true' }), '保活：' + keeperText),
            lastPassText ? h('p', { className: 'ca-keeper-pass' }, lastPassText) : null,
            h('p', { className: 'ca-keeper-pass' }, claimText),
            nextJob
              ? h('p', { className: 'ca-keeper-pass' }, '下次自动化：' + (str(nextJob.job.label) || str(nextJob.job.id)) + ' · ' + fmtDateTime(nextJob.job.nextRunAt))
              : h('p', { className: 'ca-keeper-pass' }, '没有安排中的自动化作业。'),
            h('div', { className: 'ca-row' },
              h(Btn, { size: 'mini', onClick: function () { onTab('automation'); } }, '打开自动化'),
              h(Btn, { size: 'mini', onClick: function () { onTab('diagnostics'); } }, '保活与诊断'))),
          h('div', { className: 'ca-overview-card' },
            h('h3', null, '账号健康'),
            healthy.length
              ? h('div', { className: 'ca-list' }, healthy.map(function (a) {
                const key = str(a.key);
                const slots = obj(a.slots);
                return h('div', { className: 'ca-health-row', key: key },
                  h('span', { className: cx('ca-dot', stateDotClass(a)), 'aria-hidden': 'true' }),
                  h('span', { className: 'ca-health-name' }, accountTitle(a, key)),
                  h(Chip, { tone: chipTone(lifecycleTone(a)) }, lifecycleLabel(a)),
                  h('span', { className: 'ca-muted' }, a.enabled === false ? '已停用' : '空闲 ' + fmtInt(slots.free) + '/' + fmtInt(slots.limit)));
              }))
              : h('p', { className: 'ca-muted' }, '还没有账号：在「账号」页用华为云账号登录。'),
            h('div', { className: 'ca-row' },
              h(Btn, { size: 'mini', onClick: function () { onTab('accounts'); } }, '管理账号'),
              h(Btn, { size: 'mini', onClick: function () { onTab('models'); } }, '模型与推荐'))),
          h('div', { className: 'ca-overview-card' },
            h('h3', null, '模型目录'),
            h('p', { className: 'ca-muted' }, catalog.updatedAt
              ? '更新于 ' + fmtDateTime(catalog.updatedAt) + ' · ' + fmtInt(models.length) + ' 个模型'
                + (catalog.usedFallback ? (str(catalog.source) === 'cache' ? '（缓存目录，将自动刷新）' : '（内置清单）') : '')
              : '尚未成功发现模型，当前使用内置种子清单。'),
            arr(catalog.errors).length
              ? h('p', { className: 'ca-warn-line' }, '发现告警：' + arr(catalog.errors).map(function (e) { return str(obj(e).name) + ': ' + str(obj(e).message); }).join(' · '))
              : null,
            h('div', { className: 'ca-row' },
              h(Btn, { size: 'mini', disabled: busy === 'models', onClick: function () { run('models', '/refresh-models', '模型目录已刷新'); } }, busy === 'models' ? '刷新中…' : '刷新模型目录'),
              h(Btn, { size: 'mini', disabled: busy === 'claim', onClick: function () { run('claim', '/claim', '签到完成'); } }, busy === 'claim' ? '签到中…' : '全部签到'))),
          h('div', { className: 'ca-overview-card' },
            h('h3', null, '更新状态'),
            h('div', { className: 'ca-update-row' },
              h('span', { className: 'ca-update-version' }, str(update.currentVersion) || '—'),
              update.latestVersion ? h('span', { className: 'ca-update-arrow' }, '→') : null,
              update.latestVersion ? h('span', { className: 'ca-update-version' }, str(update.latestVersion)) : null,
              h(Chip, { tone: updateState.tone }, updateState.text)),
            h('p', { className: 'ca-muted' }, update.lastAttempt
              ? '上次检查：' + fmtDateTime(update.lastAttempt) + (update.lastError ? ' · 失败：' + str(update.lastError) : '')
              : '尚未检查过。更新检查默认关闭后台轮询，可在「更新」页手动检查或开启每日检查。'),
            h('div', { className: 'ca-row' },
              h(Btn, { size: 'mini', onClick: function () { onTab('update'); } }, '打开更新页'),
              h(Btn, {
                size: 'mini', disabled: busy === 'check',
                onClick: async function () {
                  if (busy) return;
                  setBusy('check');
                  try {
                    const data = await request('/update/check', { method: 'POST' });
                    const next = obj(data.update);
                    notify(next.updateAvailable ? 'success' : 'info', next.updateAvailable ? '发现新版本 ' + str(next.latestVersion) : (next.source && next.source.configured ? '已是最新版本' : '尚未配置更新源'));
                    reload(true);
                  } catch (e) {
                    notify('error', '检查更新失败：' + errText(e));
                  } finally {
                    setBusy('');
                  }
                },
              }, busy === 'check' ? '检查中…' : '立即检查'))),
          h('div', { className: 'ca-overview-card ca-overview-card--wide' },
            h('div', { className: 'ca-quick-text' },
              h('h3', null, '快速入口'),
              h('p', { className: 'ca-muted' }, '左侧栏「CodeArts 中枢」与 设置 → CodeArts 中枢 使用同一份状态：这里做的改动，对话中的模型选择与轮转立即按新规则执行。')),
            h('div', { className: 'ca-row ca-row-end' },
              h(Btn, { size: 'mini', onClick: function () { onTab('usage'); } }, '查看用量'),
              h(Btn, { size: 'mini', onClick: function () { onTab('diagnostics'); } }, '运行诊断'),
              h(Btn, { size: 'mini', onClick: function () { onTab('about'); } }, '关于本插件')))));
    }
    // ---- tab: 更新 ------------------------------------------------------
    function updateBadge(update) {
      const u = obj(update);
      if (u.checking) return { tone: 'info', text: '检查中' };
      if (!obj(u.source).configured) return { tone: 'info', text: '未配置更新源' };
      if (str(u.lastError)) return { tone: 'warn', text: '检查失败' };
      if (u.updateAvailable) return { tone: 'warn', text: '有新版本 ' + str(u.latestVersion) };
      if (str(u.latestVersion)) return { tone: 'success', text: '已是最新版本' };
      return { tone: 'info', text: '尚未检查' };
    }
    function UpdatesTab(props) {
      const p = props || {};
      const status = obj(p.status);
      const [local, setLocal] = useState(obj(status.update));
      const [type, setType] = useState(str(obj(obj(status.update).source).type) || 'none');
      const [value, setValue] = useState(str(obj(obj(status.update).source).value));
      const [background, setBackground] = useState(obj(status.update).background === true);
      const [busy, setBusy] = useState('');
      const notify = p.notify || function () {};
      const reload = p.reload || function () {};
      // The snapshot polls every 20 s, so a new `status.update` object arrives even when nothing
      // changed. Re-seeding the form on identity alone would wipe whatever the user is typing;
      // this signature changes only when a check result or a saved preference actually changed.
      const updateSig = [
        str(obj(status.update).lastAttempt),
        str(obj(status.update).latestVersion),
        str(obj(status.update).lastError),
        str(obj(status.update).background),
        str(obj(obj(status.update).source).type),
        str(obj(obj(status.update).source).value),
      ].join('|');
      useEffect(function () {
        const next = obj(status.update);
        setLocal(next);
        setType(str(obj(next.source).type) || 'none');
        setValue(str(obj(next.source).value));
        setBackground(next.background === true);
      }, [updateSig]);
      const update = Object.keys(local).length ? local : obj(status.update);
      const badge = updateBadge(update);
      const source = obj(update.source);
      const save = async function () {
        if (busy) return;
        setBusy('save');
        try {
          const data = await request('/update/preferences', { method: 'POST', body: { background: background, source: { type: type, value: value } } });
          setLocal(obj(data.update));
          notify('success', '更新设置已保存');
          reload(true);
        } catch (e) {
          notify('error', '保存失败：' + errText(e));
        } finally {
          setBusy('');
        }
      };
      const check = async function () {
        if (busy) return;
        setBusy('check');
        try {
          const data = await request('/update/check', { method: 'POST' });
          const next = obj(data.update);
          setLocal(next);
          if (!obj(next.source).configured) notify('warn', '还没有配置更新源：先在下面选择一种来源并保存。');
          else if (next.lastError) notify('warn', '检查失败：' + str(next.lastError));
          else notify(next.updateAvailable ? 'success' : 'info', next.updateAvailable ? '发现新版本 ' + str(next.latestVersion) : '已是最新版本');
          reload(true);
        } catch (e) {
          notify('error', '检查更新失败：' + errText(e));
        } finally {
          setBusy('');
        }
      };
      const sourceHint = type === 'github' ? 'owner/repo，例如 acme/dsh-codearts-hub'
        : type === 'npm' ? '包名，例如 dsh-codearts-hub 或 @acme/dsh-codearts-hub'
          : type === 'manifest' ? 'https://…/update.json（返回 { version, notes, url }）'
            : type === 'file' ? '本机清单文件路径，例如 D:\\builds\\dsh-codearts-hub\\update.json'
              : '选择一种来源后填写地址';
      const statusText = badge.text;
      return h('div', { className: 'ca-panel' },
        h('div', { className: 'ca-card' },
          h('div', { className: 'ca-card-head' },
            h('h3', { className: 'ca-card-title' }, '版本与更新'),
            h(Chip, { tone: badge.tone }, statusText),
            h('span', { className: 'ca-muted ca-row-end' }, '插件版本 ' + (str(update.currentVersion) || '—'))),
          h('div', { className: 'ca-update-row' },
            h('span', { className: 'ca-update-version' }, str(update.currentVersion) || '—'),
            update.latestVersion ? h('span', { className: 'ca-update-arrow' }, '→') : null,
            update.latestVersion ? h('span', { className: 'ca-update-version' }, str(update.latestVersion)) : null,
            update.updateAvailable ? h(Chip, { tone: 'warn' }, '可更新') : null),
          h('div', { className: 'ca-update-grid' },
            h('div', { className: 'ca-summary-item' }, h('span', { className: 'ca-summary-label' }, '更新源'), h('span', { className: 'ca-summary-mid' }, source.configured ? str(source.label) : '未配置')),
            h('div', { className: 'ca-summary-item' }, h('span', { className: 'ca-summary-label' }, '上次检查'), h('span', { className: 'ca-summary-mid' }, update.lastAttempt ? fmtDateTime(update.lastAttempt) : '—')),
            h('div', { className: 'ca-summary-item' }, h('span', { className: 'ca-summary-label' }, '上次成功'), h('span', { className: 'ca-summary-mid' }, update.lastSuccess ? fmtDateTime(update.lastSuccess) : '—')),
            h('div', { className: 'ca-summary-item' }, h('span', { className: 'ca-summary-label' }, '自动检查'), h('span', { className: 'ca-summary-mid' }, update.background ? '每日一次' + (update.nextDueAt ? ' · 下次 ' + fmtDateTime(update.nextDueAt) : '') : '关闭'))),
          str(update.lastError) ? h(Notice, { tone: 'warn', text: '上次检查失败：' + str(update.lastError) }) : null,
          update.releaseUrl ? h('div', { className: 'ca-row' },
            h('a', { className: 'ca-link', href: str(update.releaseUrl), target: '_blank', rel: 'noreferrer' }, '打开发布页'),
            update.publishedAt ? h('span', { className: 'ca-muted' }, '发布于 ' + fmtDateTime(update.publishedAt)) : null) : null,
          str(update.notes) ? h('pre', { className: 'ca-update-notes' }, str(update.notes)) : null,
          h('div', { className: 'ca-row' },
            h(Btn, { variant: 'primary', size: 'mini', disabled: busy === 'check', onClick: check }, busy === 'check' ? '检查中…' : '立即检查'),
            h('span', { className: 'ca-muted' }, '手动检查不受每日节流限制；失败不会影响对话与账号。'))),
        h('div', { className: 'ca-card' },
          h('div', { className: 'ca-card-head' }, h('h3', { className: 'ca-card-title' }, '更新源')),
          h('p', { className: 'ca-muted' }, '插件只做“发现”，不会下载或覆盖自身文件。选择一种来源后保存，再点“立即检查”。'),
          h('div', { className: 'ca-update-grid' },
            h('label', { className: 'ca-field' },
              h('span', { className: 'ca-field-label' }, '来源类型'),
              h('select', { className: 'ca-select', value: type, onChange: function (ev) { setType(str(ev && ev.target && ev.target.value) || 'none'); } },
                h('option', { value: 'none' }, '不检查'),
                h('option', { value: 'github' }, 'GitHub 仓库'),
                h('option', { value: 'manifest' }, 'JSON 清单 URL'),
                h('option', { value: 'npm' }, 'npm 包'),
                h('option', { value: 'file' }, '本地清单文件'))),
            h('label', { className: 'ca-field' },
              h('span', { className: 'ca-field-label' }, '地址'),
              h('input', {
                type: 'text', className: 'ca-input', value: value, placeholder: sourceHint,
                disabled: type === 'none',
                onChange: function (ev) { setValue(str(ev && ev.target && ev.target.value)); },
              }))),
          h('p', { className: 'ca-update-hint' }, sourceHint),
          source.invalid ? h(Notice, { tone: 'warn', text: '更新源地址格式不正确：请按上面的示例填写后重新保存。' }) : null,
          h('label', { className: 'ca-switchline' },
            h('input', { type: 'checkbox', checked: background, onChange: function (ev) { setBackground(!!(ev && ev.target && ev.target.checked)); } }),
            h('span', null, '开启每日自动检查（默认关闭；开启后启动补查一次，之后每 24 小时一次）')),
          h('div', { className: 'ca-row' },
            h(Btn, { variant: 'primary', size: 'mini', disabled: busy === 'save', onClick: save }, busy === 'save' ? '保存中…' : '保存更新源'),
            h(Btn, { size: 'mini', disabled: busy === 'check', onClick: check }, busy === 'check' ? '检查中…' : '立即检查'),
            h('span', { className: 'ca-muted' }, '检查策略：' + fmtInt(num(obj(update.policy).intervalHours) || 24) + ' 小时节流 · 启动预算 ' + fmtInt(num(obj(update.policy).startupBudget) || 6) + ' 次/小时 · 超时 ' + fmtInt(num(obj(update.policy).timeoutSeconds) || 10) + ' 秒'))),
        h('div', { className: 'ca-card' },
          h('div', { className: 'ca-card-head' }, h('h3', { className: 'ca-card-title' }, '如何更新')),
          h('ol', { className: 'ca-steps' },
            h('li', null, '打开 DSH 的「插件」页，找到 dsh-codearts-hub。'),
            h('li', null, '本地目录安装：替换目录内容后重启 DSH；市场安装：在插件详情里点更新。'),
            h('li', null, '重启后回到本页，确认「当前版本」已经变化。')),
          h('p', { className: 'ca-muted' }, str(obj(update.install).reason) || 'DSH 插件由 Plugin Manager 安装与替换；本插件只做发现，不下载、不覆盖自身文件。')));
    }

    // ---- tab: 自动化 ----------------------------------------------------
    function AutomationTab(props) {
      const p = props || {};
      const status = obj(p.status);
      const automation = obj(status.automation);
      const jobs = arr(automation.jobs).map(obj);
      const [busy, setBusy] = useState('');
      const notify = p.notify || function () {};
      const reload = p.reload || function () {};
      const run = async function (id) {
        if (busy) return;
        setBusy('run:' + id);
        try {
          const data = await request('/automation/run', { method: 'POST', body: { id: id } });
          const job = arr(obj(data.automation).jobs).map(obj).filter(function (item) { return str(item.id) === id; })[0];
          notify(data.ok === false ? 'warn' : 'success', str(data.message) || (job ? str(job.lastMessage) : '任务已执行'));
          reload(true);
        } catch (e) {
          notify('error', '执行失败：' + errText(e));
        } finally {
          setBusy('');
        }
      };
      const toggle = async function (id, enabled) {
        if (busy) return;
        setBusy('toggle:' + id);
        try {
          await request('/automation/toggle', { method: 'POST', body: { id: id, enabled: enabled } });
          notify('success', enabled ? '已开启' : '已关闭');
          reload(true);
        } catch (e) {
          notify('error', '切换失败：' + errText(e));
        } finally {
          setBusy('');
        }
      };
      const enabledCount = jobs.filter(function (job) { return job.enabled !== false; }).length;
      const runningCount = jobs.filter(function (job) { return job.running === true; }).length;
      const failingCount = jobs.filter(function (job) { return num(job.consecutiveFailures) > 0; }).length;
      const nextJob = jobs
        .filter(function (job) { return !!str(job.nextRunAt); })
        .map(function (job) { return { job: job, at: new Date(str(job.nextRunAt)).getTime() }; })
        .filter(function (item) { return isFinite(item.at); })
        .sort(function (a, b) { return a.at - b.at; })[0] || null;
      const durationText = function (ms) {
        const n = Number(ms);
        if (!isFinite(n) || n <= 0) return '';
        if (n < 1000) return fmtInt(n) + ' ms';
        if (n < 60000) return (n / 1000).toLocaleString(LOCALE, { maximumFractionDigits: 1 }) + ' s';
        return fmtInt(Math.round(n / 60000)) + ' 分钟';
      };
      return h('div', { className: 'ca-panel' },
        h('div', { className: 'ca-stats' },
          h(StatTile, { label: '自动化作业', value: fmtInt(jobs.length), sub: '宿主内置，不可增删', tone: 'terracotta' }),
          h(StatTile, { label: '已开启', value: fmtInt(enabledCount), sub: '包括固定开启的作业', tone: 'green' }),
          h(StatTile, { label: '执行中', value: fmtInt(runningCount), sub: '同一时间只跑一个实例', tone: 'gold' }),
          h(StatTile, { label: '连续失败', value: fmtInt(failingCount), sub: '连续失败次数大于 0 的作业', tone: 'rose' }),
          h(StatTile, {
            label: '下次执行',
            value: nextJob ? fmtClock(nextJob.job.nextRunAt) : '—',
            sub: nextJob ? (str(nextJob.job.label) || str(nextJob.job.id)) + ' · ' + fmtDateTime(nextJob.job.nextRunAt) : '没有安排中的作业',
            tone: 'terracotta',
          })),
        h('div', { className: 'ca-table-card' },
          h('div', { className: 'ca-table-card-head' },
            h('span', null, '自动化作业'),
            h('span', { className: 'ca-table-hint' }, '下次执行来自宿主的真实调度')),
          h('div', { className: 'ca-table-wrap' },
            h('table', { className: 'ca-table ca-table--auto' },
              h('thead', null,
                h('tr', null,
                  h('th', null, '作业'),
                  h('th', null, '状态'),
                  h('th', null, '周期'),
                  h('th', null, '上次执行'),
                  h('th', null, '上次结果'),
                  h('th', null, '下次执行'),
                  h('th', { className: 'ca-num' }, '连续失败'),
                  h('th', null, '开关'),
                  h('th', null, '立即执行'))),
              h('tbody', null,
                jobs.map(function (job) {
                  const id = str(job.id);
                  const enabled = job.enabled !== false;
                  const running = job.running === true;
                  const failures = num(job.consecutiveFailures);
                  const spent = durationText(job.lastDurationMs);
                  return h('tr', { key: id },
                    h('td', null,
                      h('span', { className: 'ca-auto-job' }, str(job.label) || id),
                      str(job.description) ? h('p', { className: 'ca-auto-job-desc' }, str(job.description)) : null,
                      h('p', { className: 'ca-auto-job-desc ca-mono' }, id)),
                    h('td', null,
                      running ? h(Chip, { tone: 'warn' }, '执行中')
                        : enabled ? h(Chip, { tone: 'success' }, '已开启')
                          : h(Chip, { tone: 'info' }, '已关闭')),
                    h('td', null, h('span', { className: 'ca-cell-dim' }, str(job.schedule) || '—')),
                    h('td', null,
                      h('span', { className: 'ca-cell-dim' }, str(job.lastRunAt) ? fmtDateTime(job.lastRunAt) : '还未执行'),
                      spent ? h('p', { className: 'ca-auto-job-desc' }, '耗时 ' + spent) : null),
                    h('td', null, str(job.lastError)
                      ? h('span', { className: 'ca-cell-bad' }, str(job.lastError))
                      : h('span', null, str(job.lastMessage) || '—')),
                    h('td', null, h('span', { className: 'ca-cell-dim' }, str(job.nextRunAt) ? fmtDateTime(job.nextRunAt) : '—')),
                    h('td', { className: 'ca-num' }, failures > 0
                      ? h('span', { className: 'ca-cell-bad' }, fmtInt(failures))
                      : h('span', { className: 'ca-cell-dim' }, '0')),
                    h('td', null, job.toggle
                      ? h('label', { className: 'ca-switchline' },
                        h('input', {
                          type: 'checkbox', checked: enabled, disabled: !!busy,
                          onChange: function (ev) { toggle(id, !!(ev && ev.target && ev.target.checked)); },
                        }),
                        h('span', null, enabled ? '开' : '关'))
                      : h('span', { className: 'ca-cell-dim' }, '固定')),
                    h('td', null,
                      h(Btn, { size: 'mini', disabled: !!busy, onClick: function () { run(id); } }, busy === 'run:' + id ? '执行中…' : '立即执行')));
                }))))),
        h('p', { className: 'ca-foot' },
          '「凭证续期保活」在保活进程运行时由进程内排队，避免两边抢同一个一次性 refresh token；模型目录间隔由配置项决定（当前 '
            + fmtInt(num(automation.discoveryIntervalHours) || 1) + ' 小时）。'));
    }
    // ---- hub page -------------------------------------------------------
    const HUB_TABS = [
      { id: 'overview', label: '总览' },
      { id: 'accounts', label: '账号' },
      { id: 'models', label: '模型' },
      { id: 'usage', label: '用量' },
      { id: 'automation', label: '自动化' },
      { id: 'update', label: '更新' },
      { id: 'diagnostics', label: '诊断' },
      { id: 'about', label: '关于' },
    ];
    function AboutTab(props) {
      const status = obj(props.status);
      const plugin = obj(status.plugin);
      const dirs = obj(status.dirs);
      return h('div', { className: 'ca-panel' },
        h('div', { className: 'ca-card' },
          h('div', { className: 'ca-card-head' }, h('h3', { className: 'ca-card-title' }, 'CodeArts 中枢'), h(Chip, { tone: 'info' }, 'v' + (str(plugin.version) || '—'))),
          h('p', { className: 'ca-muted' }, '华为云 CodeArts 的账号池与运行中枢：浏览器 OAuth 登录、多账号轮转、凭证续期保活、模型目录发现、本机用量、自动化作业与更新检查。左侧栏入口与 设置 → CodeArts 中枢 共用同一份状态。'),
          h('div', { className: 'ca-kv' },
            h('span', { className: 'ca-kvKey' }, 'Provider'),
            h('span', { className: 'ca-kvVal' }, str(obj(status.provider).id) || 'codeart')),
          h('div', { className: 'ca-kv' },
            h('span', { className: 'ca-kvKey' }, '插件 ID'),
            h('span', { className: 'ca-kvVal' }, str(plugin.id) || 'dsh-codearts-hub')),
          h('div', { className: 'ca-kv' },
            h('span', { className: 'ca-kvKey' }, 'API 前缀'),
            h('span', { className: 'ca-kvVal ca-path' }, API_BASE)),
          h('div', { className: 'ca-kv' },
            h('span', { className: 'ca-kvKey' }, '账号文件'),
            h('span', { className: 'ca-kvVal ca-path' }, str(dirs.accounts) || '—')),
          h('div', { className: 'ca-kv' },
            h('span', { className: 'ca-kvKey' }, '用量账本'),
            h('span', { className: 'ca-kvVal ca-path' }, str(dirs.usage) || '—')),
          h('div', { className: 'ca-kv' },
            h('span', { className: 'ca-kvKey' }, '更新记账'),
            h('span', { className: 'ca-kvVal ca-path' }, str(dirs.updateState) || '—'))),
        h('div', { className: 'ca-card' },
          h('div', { className: 'ca-card-head' }, h('h3', { className: 'ca-card-title' }, '命令行')),
          h('pre', { className: 'ca-code' }, 'dsh-codearts-hub status\n  dsh-codearts-hub models\n  dsh-codearts-hub usage\n  dsh-codearts-hub identity\n  dsh-codearts-hub renew\n  dsh-codearts-hub doctor\n  dsh-codearts-hub logout\n  dsh-codearts-hub checkin'),
          h('p', { className: 'ca-muted' }, '命令行走同一份账号与用量文件；GUI 打开时不要同时执行会改写账号的命令（logout / identity --fix）。')),
        h('div', { className: 'ca-card' },
          h('div', { className: 'ca-card-head' }, h('h3', { className: 'ca-card-title' }, '边界与安全')),
          h('p', { className: 'ca-muted' }, '凭证只保存在本机 DSH 主目录（0600），不会上传；更新检查只读取公开的发布信息，失败不影响对话。账号池只调度“启用”的账号，停用账号仍可单独参与签到。')));
    }

    /**
     * The console: one page shell (mark · title · meta chips · tab bar · scrolling body).
     *
     * Both entry points render this, so they cannot drift apart visually:
     *   - left-rail 「CodeArts 中枢」: `Hub` bare, landing on 总览, no close button;
     *   - 设置 → CodeArts 中枢: `Hub` with `embedded` + `close`, landing on 账号, capped height and
     *     its own border so it reads as a card inside the settings panel.
     */
    function Hub(props) {
      const p = props || {};
      const embedded = p.embedded === true;
      const close = typeof p.close === 'function' ? p.close : null;
      const title = str(p.title) || 'CodeArts 中枢';
      const subtitle = str(p.subtitle) || 'CodeArts 账号池、模型、用量与自动化：和 设置 → CodeArts 中枢 共用同一份状态';
      const [status, setStatus] = useState(null);
      const [loadErr, setLoadErr] = useState('');
      const [notice, setNotice] = useState(null);
      const [tab, setTab] = useState(str(p.initialTab) || 'overview');
      const aliveRef = useRef(true);
      const noticeTimerRef = useRef(null);
      const load = useCallback(async function (silent) {
        try {
          const data = await request('/status');
          if (!aliveRef.current) return;
          setStatus(data);
          setLoadErr('');
        } catch (e) {
          if (!aliveRef.current) return;
          if (!silent) setLoadErr(errText(e));
        }
      }, []);
      const notify = useCallback(function (tone, text) {
        if (!text) { setNotice(null); return; }
        setNotice({ tone: tone || 'info', text: text });
      }, []);
      const loginFlow = useLoginFlow(load, notify);
      const patchEnabled = useCallback(function (list) {
        setStatus(function (prev) {
          if (!prev || typeof prev !== 'object') return prev;
          const next = Object.assign({}, prev);
          next.enabledModels = list;
          return next;
        });
      }, []);
      useEffect(function () {
        aliveRef.current = true;
        load(false);
        const tick = function () { if (typeof document !== 'undefined' && document.visibilityState === 'visible') load(true); };
        const timer = setInterval(tick, 20000);
        document.addEventListener('visibilitychange', tick);
        return function () {
          aliveRef.current = false;
          clearInterval(timer);
          document.removeEventListener('visibilitychange', tick);
        };
      }, [load]);
      useEffect(function () {
        if (noticeTimerRef.current) { clearTimeout(noticeTimerRef.current); noticeTimerRef.current = null; }
        if (!notice || !notice.text) return undefined;
        if (notice.tone !== 'success' && notice.tone !== 'info') return undefined;
        noticeTimerRef.current = setTimeout(function () { noticeTimerRef.current = null; setNotice(null); }, 6000);
        return function () { if (noticeTimerRef.current) { clearTimeout(noticeTimerRef.current); noticeTimerRef.current = null; } };
      }, [notice]);
      const theme = detectTheme();
      const update = obj(status && status.update);
      const badge = updateBadge(update);
      const summary = obj(status && status.summary);
      const parts = [];
      parts.push(h('div', { className: 'ca-page-head' },
        h('div', { className: 'ca-page-head-main' },
          h('span', { className: 'ca-page-mark' }, h(CodeArtMark, { size: 21, active: true })),
          h('div', null,
            h('h1', { className: 'ca-page-title' }, title),
            h('p', { className: 'ca-page-sub' }, subtitle))),
        h('div', { className: 'ca-page-meta' },
          h(Chip, { tone: summary.accounts ? 'success' : 'warn' }, '账号 ' + fmtInt(num(summary.enabled) || 0) + '/' + fmtInt(num(summary.accounts) || 0)),
          h(Chip, null, '空闲槽位 ' + fmtInt(num(summary.freeSlots)) + '/' + fmtInt(num(summary.totalSlots))),
          // Informational update states ("未配置更新源" / "尚未检查") are already spelled out on the
          // 总览 and 更新 pages; repeating them as a third pill here only adds noise.
          badge.tone === 'info' ? null : h(Chip, { tone: badge.tone }, badge.text),
          h(Btn, { size: 'mini', disabled: false, onClick: function () { load(false).then(function () { notify('info', '已刷新'); }); } }, '刷新'),
          close ? h(Btn, { size: 'mini', variant: 'quiet', ariaLabel: '关闭设置', onClick: function () { try { close(); } catch (e) { /* ignore */ } } }, '关闭') : null)));
      if (notice && notice.text) parts.push(h('div', { style: { padding: '10px 22px 0' } }, h(Notice, { tone: notice.tone, text: notice.text, onDismiss: function () { setNotice(null); } })));
      if (loadErr) parts.push(h('div', { style: { padding: '10px 22px 0' } }, h(Notice, { tone: 'error', text: '读取状态失败：' + loadErr, onDismiss: function () { setLoadErr(''); } })));
      parts.push(h('div', { className: 'ca-page-tabs', role: 'tablist', 'aria-label': 'CodeArts 中枢' },
        HUB_TABS.map(function (item) {
          return h('button', {
            key: item.id, type: 'button', role: 'tab', 'aria-selected': tab === item.id,
            className: 'ca-page-tab', 'data-active': tab === item.id ? 'true' : 'false',
            onClick: function () { setTab(item.id); },
          }, item.label);
        })));
      let body;
      if (!status) body = h(Skeleton);
      else if (tab === 'accounts') body = h(AccountsTab, { status: status, login: loginFlow.login, startLogin: loginFlow.startLogin, startRelogin: loginFlow.startRelogin, cancelLogin: loginFlow.cancelLogin, requestAuthorizeLink: loginFlow.requestAuthorizeLink, reload: load, notify: notify });
      else if (tab === 'models') body = h(ModelsTab, { status: status, reload: load, notify: notify, patchEnabled: patchEnabled });
      else if (tab === 'usage') body = h(UsageTab, { status: status, notify: notify });
      else if (tab === 'automation') body = h(AutomationTab, { status: status, reload: load, notify: notify });
      else if (tab === 'update') body = h(UpdatesTab, { status: status, reload: load, notify: notify });
      else if (tab === 'diagnostics') body = h(DiagnosticsTab, { status: status, notify: notify, reload: load });
      else if (tab === 'about') body = h(AboutTab, { status: status });
      else body = h(OverviewTab, { status: status, reload: load, notify: notify, onTab: setTab });
      parts.push(h('div', { className: 'ca-page-body' }, body));
      return h('div', { className: cx('ca-page', 'ca-root', embedded ? 'ca-page--embedded' : ''), 'data-ca-theme': theme }, h('style', null, CSS_WITH_COMPOSER), ...parts);
    }

    // ---- main page card -------------------------------------------------
    /**
     * 设置 → CodeArts 中枢. Not a second implementation: the same console, embedded.
     *
     * It lands on 账号 because that is what people open the settings card to do, keeps a 关闭
     * button, and drops the hub's "和 设置 → CodeArts 中枢 共用同一份状态" line — inside the
     * settings panel that sentence would be talking to itself.
     */
    function Card(props) {
      const p = obj(props);
      const close = typeof p.close === 'function' ? p.close : null;
      return h(Hub, {
        embedded: true,
        close: close,
        initialTab: 'accounts',
        title: 'CodeArts 中枢',
        subtitle: 'CodeArts 账号池 · 模型通道 · 凭证续期与自动化',
      });
    }
    // ---- docked mini-bar (conversation composer) ------------------------
    /**
     * Which provider/model the session is currently on.
     * The slot hands every entry a `useProjection` hook; `modelSelection` carries
     * `{ next, lastUsed }` with `{ provider, model }`, so the dock can stay silent for every
     * provider that is not ours. Returns null when the projection is unavailable (older host,
     * non-session surface) and null when nothing is selected yet.
     */
    function readSelection(useProjection) {
      if (typeof useProjection !== 'function') return null;
      try {
        const value = useProjection('modelSelection');
        if (!isObj(value)) return null;
        const current = isObj(value.next) ? value.next : (isObj(value.lastUsed) ? value.lastUsed : null);
        if (!current || !str(current.provider)) return null;
        return { provider: str(current.provider), model: str(current.model) };
      } catch (e) {
        return null;
      }
    }
    /**
     * One `/status` snapshot shared by both composer entries.
     *
     * The credits line and the model line live in two different slots but need the same data.
     * Ref-counted subscribers mean exactly one 30 s poll runs while either is mounted, and no
     * poll runs at all while the session is on another provider.
     */
    const composerStatus = { value: null, subscribers: new Set(), timer: null, inflight: null };
    function refreshComposerStatus() {
      if (composerStatus.inflight) return composerStatus.inflight;
      composerStatus.inflight = request('/status').then(function (data) {
        composerStatus.value = data;
        composerStatus.inflight = null;
        composerStatus.subscribers.forEach(function (fn) { try { fn(data); } catch (e) { /* ignore */ } });
        return data;
      }).catch(function () {
        composerStatus.inflight = null;
        return null;
      });
      return composerStatus.inflight;
    }
    function useComposerStatus(active) {
      const [value, setValue] = useState(composerStatus.value);
      useEffect(function () {
        if (!active) return function () {};
        composerStatus.subscribers.add(setValue);
        refreshComposerStatus();
        if (composerStatus.timer === null) {
          composerStatus.timer = setInterval(function () {
            if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
            refreshComposerStatus();
          }, 30000);
        }
        return function () {
          composerStatus.subscribers.delete(setValue);
          if (composerStatus.subscribers.size === 0 && composerStatus.timer !== null) {
            clearInterval(composerStatus.timer);
            composerStatus.timer = null;
          }
        };
      }, [active]);
      return value;
    }
    /** Summed credit balance across every signed-in account, or null when unknown. */
    function totalCredits(status) {
      let total = null;
      const rows = arr(status && status.credits).length
        ? arr(status && status.credits).map(obj)
        : arr(status && status.accounts).map(obj).map(function (a) { return obj(a.credits); });
      for (const entry of rows) {
        const plan = obj(entry.credits);
        if (!isObj(plan.total)) continue;
        const remain = num(plan.total.remain);
        if (!Number.isFinite(remain)) continue;
        total = (total === null ? 0 : total) + remain;
      }
      return total;
    }
    /**
     * The credits cell in the composer's tool row — the seat immediately right of the
     * permission control, which is where the previous CodeArts plugin put it.
     *
     * It carries the number only ("积分 {remain}"): the model, the ratio and the provider name
     * belong on the line below the composer, not inside the tool row.
     */
    function CreditBar(props) {
      const p = obj(props);
      const selection = readSelection(p.useProjection);
      const active = !!selection && selection.provider === PROVIDER_ID;
      const status = useComposerStatus(active);
      if (!active) return null;
      const total = totalCredits(status);
      if (total === null) return null;
      return h(React.Fragment, null,
        h('style', null, COMPOSER_CSS),
        h('span', {
          className: 'ca-toolcredit',
          title: '所有账号积分合计（' + arr(status && status.accounts).length + ' 个账号）',
        }, '积分 ' + fmtAmount(total)));
    }
    /**
     * The line below the composer card.
     *
     * Same content as the previous plugin minus the provider tag, as requested: the model being
     * used and its credit multiplier, separated by the host's own " · " segment style.
     */
    function Dock(props) {
      const p = obj(props);
      const selection = readSelection(p.useProjection);
      const active = !!selection && selection.provider === PROVIDER_ID;
      const status = useComposerStatus(active);
      if (!active) return null;
      const modelId = selection.model;
      const modelEntry = modelId ? poolModel(status, modelId) : null;
      const modelName = modelEntry ? (str(modelEntry.name) || modelId) : modelId;
      const ratio = modelEntry ? str(modelEntry.credits) : '';
      const parts = [];
      if (modelName) parts.push('Model ' + modelName);
      if (ratio) parts.push(ratio);
      if (parts.length === 0) return null;
      // Two readings joined by the host's own separator glyph, which is how the neighbouring
      // composer pills ("13 轮 523 步 · 200 tok/s") compose their segments.
      const children = [h('span', { key: 'model' }, parts[0])];
      if (parts.length > 1) {
        children.push(h('span', { key: 'sep', className: 'ca-sep', 'aria-hidden': true }, '·'));
        children.push(h('span', { key: 'ratio' }, parts[1]));
      }
      return h(React.Fragment, null,
        h('style', null, COMPOSER_CSS),
        h('div', { className: 'ca-dock-wrap' },
          h('span', { className: 'ca-dock', title: '当前 CodeArts 模型与积分倍率' }, ...children)));
    }
    /** Look up one model row from a status snapshot. */
    function poolModel(status, modelId) {
      const wanted = String(modelId).toLowerCase();
      const rows = arr(status && status.models).map(obj);
      for (const row of rows) if (str(row.id).toLowerCase() === wanted) return row;
      return null;
    }
    // ---- plugin registration -------------------------------------------
    return {
      name: 'dsh-codearts-hub',
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('settings.section', () => ctx.slots.register({ name: 'settings.section', id: 'codeart', order: 35, label: 'CodeArts 中枢' }, Card));
        // The left rail: one icon, whose id also addresses the central panel below.
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
          { name: 'sidebar.panellist', id: 'dsh-codearts-hub', order: 26, label: 'CodeArts 中枢' },
          function (props) { return h(CodeArtMark, props); },
        ));
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'dsh-codearts-hub' }, Hub));
        // Credits sit in the tool row (right of the permission control); the model line sits
        // below the composer. Two cells, mirroring the layout the previous plugin used.
        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({ name: 'conversation.input.left', id: 'codeart-credits-bar', order: 20 }, CreditBar));
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({ name: 'conversation.composer.dock', id: 'codeart-dock', order: 20 }, Dock));
      },
    };
  },
});
