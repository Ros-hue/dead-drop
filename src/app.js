import './style.css';
import { getAllRecords, getRecord, putRecord } from './db.js';
import {
  uid, hashObject, createOrLoadIdentity, getLocalIdentity, identityPayload,
  signData, verifyData, findTrustedKey, trustIdentityPayload
} from './crypto.js';
import { makeQR, CameraScanner, parseQR } from './qr.js';
import { appendAudit, verifyAuditChain } from './audit.js';

const app = document.querySelector('#app');
let identity = null;
let scanner = null;
let activeIncoming = null;
let toastTimer = null;
let escalationMinutes = 5;

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const escapeHTML = (value = '') => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const fmtDate = (value) => value ? new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '—';
const shortId = (value = '') => value.length > 19 ? `${value.slice(0, 10)}…${value.slice(-5)}` : value;
const timeAgo = (value) => {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
};

function toast(message, type = 'success') {
  const node = $('#toast');
  if (!node) return;
  node.className = `toast show ${type}`;
  node.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('show'), 3800);
}

function setOnlineBadge() {
  const badge = $('#network-state');
  if (!badge) return;
  badge.innerHTML = navigator.onLine
    ? '<span class="status-dot online"></span> NETWORK AVAILABLE'
    : '<span class="status-dot offline"></span> OFFLINE MODE';
  badge.classList.toggle('is-offline', !navigator.onLine);
}

function shell() {
  app.innerHTML = `
    <div class="app-shell">
      <aside class="sidebar">
        <div class="brand-lockup"><div class="brand-mark">D<span>.</span></div><div><div class="brand-name">DEADDROP</div><div class="brand-sub">PHANTOM PROTOCOLS</div></div></div>
        <div class="sidebar-label">WORKSPACE</div>
        <nav class="side-nav" aria-label="Main navigation">
          <button class="nav-item active" data-view="dashboard"><span class="nav-icon">▦</span> Overview <span class="nav-count" id="nav-count">0</span></button>
          <button class="nav-item" data-view="create"><span class="nav-icon">＋</span> New incident</button>
          <button class="nav-item" data-view="scan"><span class="nav-icon">⌗</span> QR handover</button>
          <button class="nav-item" data-view="trust"><span class="nav-icon">◇</span> Trust & devices</button>
          <button class="nav-item" data-view="audit"><span class="nav-icon">≋</span> Audit trail</button>
        </nav>
        <div class="sidebar-bottom">
          <div class="offline-card"><div class="offline-icon">⌁</div><div><strong>Offline-first</strong><span>No server. No signal. No problem.</span></div></div>
          <div class="profile-mini"><div class="avatar" id="profile-avatar">DD</div><div class="profile-copy"><strong id="profile-name">Loading…</strong><span id="profile-role">Local device</span></div><span class="profile-live"></span></div>
        </div>
      </aside>

      <main class="main-area">
        <header class="topbar">
          <div class="breadcrumb"><span>PHANTOM PROTOCOLS</span><b>/</b><strong id="page-crumb">OVERVIEW</strong></div>
          <div class="topbar-actions"><span class="network-badge" id="network-state"><span class="status-dot"></span> CHECKING NETWORK</span><button class="icon-button" id="help-button" title="Project help">?</button></div>
        </header>

        <section class="view active" id="view-dashboard">
          <div class="page-heading"><div><div class="eyebrow">INCIDENT COMMAND / 01</div><h1>Situational overview<span>.</span></h1><p>Visibility and accountability, even when the grid goes down.</p></div><button class="button button-primary" data-view="create"><span>＋</span> Create incident</button></div>
          <div class="stat-grid" id="stat-grid"></div>
          <div class="content-grid dashboard-grid">
            <section class="panel incidents-panel">
              <div class="panel-heading"><div><div class="eyebrow">LIVE REGISTER</div><h2>Incident reports</h2></div><div class="heading-controls"><select id="status-filter" class="select-control"><option value="all">All statuses</option><option>Pending</option><option>Acknowledged</option><option>In Progress</option><option>Resolved</option></select><button class="button button-ghost button-small" id="refresh-dashboard">↻ Refresh</button></div></div>
              <div id="incident-list" class="incident-list"></div>
            </section>
            <aside class="right-rail">
              <section class="panel rail-panel"><div class="panel-heading"><div><div class="eyebrow">RESPONSE HEALTH</div><h2>Escalation watch</h2></div><span class="mini-icon orange">◷</span></div><p class="panel-description">Pending reports are flagged when they pass the acknowledgment deadline.</p><label class="field-label" for="escalation-setting">Escalation threshold</label><select class="select-control full-width" id="escalation-setting"><option value="1">1 minute (demo)</option><option value="5" selected>5 minutes</option><option value="15">15 minutes</option><option value="30">30 minutes</option></select><div id="escalation-list" class="escalation-list"></div></section>
              <section class="panel rail-panel"><div class="panel-heading"><div><div class="eyebrow">DEVICE STATUS</div><h2>Local workspace</h2></div><span class="mini-icon green">⌁</span></div><div class="workspace-stat"><span>Storage</span><strong>IndexedDB</strong></div><div class="workspace-stat"><span>Cryptography</span><strong>ECDSA P-256</strong></div><div class="workspace-stat"><span>Connection</span><strong id="workspace-connection">Checking…</strong></div><div class="workspace-foot"><span class="status-dot green-dot"></span> Data stays on this device</div></section>
            </aside>
          </div>
        </section>

        <section class="view" id="view-create">
          <div class="page-heading"><div><div class="eyebrow">REPORTING / 02</div><h1>Create an incident<span>.</span></h1><p>Record the facts locally, sign the report and prepare it for handover.</p></div><div class="heading-chip">LOCAL CREATION <span>●</span></div></div>
          <div class="form-layout"><section class="panel form-panel"><form id="incident-form">
            <div class="form-section-title"><span>01</span><div><h2>Incident details</h2><p>Keep the report concise and actionable.</p></div></div>
            <div class="field-grid"><div class="field field-wide"><label for="incident-title">Incident title <em>*</em></label><input id="incident-title" name="title" required maxlength="100" placeholder="e.g. Power failure in Block A" /></div>
              <div class="field"><label for="incident-category">Incident category</label><select id="incident-category" name="category"><option>Power failure</option><option>Fire / smoke</option><option>Medical emergency</option><option>Security threat</option><option>Water / plumbing</option><option>Infrastructure damage</option><option>Network outage</option><option>Other</option></select></div>
              <div class="field"><label for="incident-priority">Priority <em>*</em></label><select id="incident-priority" name="priority"><option value="Medium">Medium</option><option value="Low">Low</option><option value="High">High</option><option value="Critical">Critical</option></select></div>
              <div class="field"><label for="incident-location">Location <em>*</em></label><input id="incident-location" name="location" required maxlength="120" placeholder="Building, floor, room or area" /></div>
              <div class="field"><label for="incident-team">Assigned team</label><select id="incident-team" name="assignedTeam"><option>Maintenance</option><option>Security</option><option>Administration</option><option>Medical team</option><option>IT support</option><option>Emergency response</option></select></div>
              <div class="field field-wide"><label for="incident-description">Description <em>*</em></label><textarea id="incident-description" name="description" required rows="5" maxlength="800" placeholder="What happened? What is affected? Is anyone at risk?"></textarea><div class="field-hint">Avoid including passwords or other sensitive personal information.</div></div>
            </div>
            <div class="form-footer"><div class="form-assurance"><span>◆</span> This report will be signed by your device key.</div><button class="button button-primary" type="submit">Sign & generate QR <span>↗</span></button></div>
          </form></section>
          <aside class="panel guidance-panel"><div class="guide-emblem">✳</div><div class="eyebrow">BEFORE YOU SEND</div><h2>Good reports move response forward.</h2><p>Include a clear location, an actionable description and the team responsible for the next step.</p><div class="guide-rule"></div><div class="guide-row"><span class="guide-number">01</span><div><strong>Be specific</strong><span>Use a recognizable building or location.</span></div></div><div class="guide-row"><span class="guide-number">02</span><div><strong>Set the right priority</strong><span>Critical means immediate response is required.</span></div></div><div class="guide-row"><span class="guide-number">03</span><div><strong>Keep proof</strong><span>Share the signed QR and scan the return receipt.</span></div></div></aside></div>
        </section>

        <section class="view" id="view-scan">
          <div class="page-heading"><div><div class="eyebrow">DEVICE-TO-DEVICE / 03</div><h1>QR handover<span>.</span></h1><p>Scan incident reports, return receipts, identity cards or signed status updates.</p></div><div class="heading-chip">PEER-TO-PEER <span>●</span></div></div>
          <div class="scan-layout"><section class="panel scanner-panel"><div class="panel-heading"><div><div class="eyebrow">CAMERA INPUT</div><h2>Scan a DeadDrop QR</h2></div><span class="mini-icon green">⌗</span></div><div class="scanner-frame"><div id="qr-reader"></div><div class="scanner-placeholder" id="scanner-placeholder"><div class="scanner-crosshair">⌗</div><strong>Camera is not active</strong><span>Start the scanner and point it at a DeadDrop QR code.</span></div></div><div class="scanner-actions"><button class="button button-primary" id="start-scanner">Start camera</button><button class="button button-ghost" id="stop-scanner" disabled>Stop camera</button></div><div class="camera-note">Camera access requires HTTPS or localhost. Point the camera at another device displaying a DeadDrop QR code.</div><div id="scan-result" class="scan-result" aria-live="polite"></div></section>
            <aside class="scan-side"><section class="panel mini-panel"><div class="eyebrow">HANDOVER SEQUENCE</div><h2>How a report crosses the gap</h2><div class="sequence"><div class="sequence-item"><span>01</span><div><strong>Create & sign</strong><small>Sender creates a signed report QR.</small></div></div><div class="sequence-item"><span>02</span><div><strong>Scan & verify</strong><small>Receiver verifies against trusted keys.</small></div></div><div class="sequence-item"><span>03</span><div><strong>Return receipt</strong><small>Receiver signs an acknowledgment QR.</small></div></div><div class="sequence-item"><span>04</span><div><strong>Track status</strong><small>Both devices retain their local history.</small></div></div></div></section>
            <section class="panel mini-panel"><div class="eyebrow">NO CAMERA?</div><h2>Trust a team device first</h2><p class="panel-description">Use the Trust & devices page to display your identity QR. Scan it on the other phone before exchanging signed reports.</p><button class="button button-outline full-width" data-view="trust">Open trust & devices ↗</button></section></aside></div>
        </section>

        <section class="view" id="view-trust">
          <div class="page-heading"><div><div class="eyebrow">CRYPTOGRAPHIC TRUST / 04</div><h1>Trust & devices<span>.</span></h1><p>Exchange public keys during onboarding. Private keys never leave their device.</p></div><div class="heading-chip">ECDSA P-256 <span>●</span></div></div>
          <div class="trust-grid"><section class="panel identity-panel"><div class="panel-heading"><div><div class="eyebrow">THIS DEVICE</div><h2>Your identity</h2></div><span class="mini-icon green">◇</span></div><div id="my-identity-card"></div><button class="button button-primary full-width" id="show-identity-qr">Display my identity QR</button><div class="security-note"><span>▣</span><div><strong>Private key remains local</strong><p>DeadDrop stores a non-exportable signing key in this browser's local IndexedDB. Only your public key is shared.</p></div></div></section>
            <section class="panel roster-panel"><div class="panel-heading"><div><div class="eyebrow">KNOWN PUBLIC KEYS</div><h2>Trusted team roster</h2></div><span class="roster-count" id="roster-count">0 DEVICES</span></div><div id="roster-list" class="roster-list"></div><div class="roster-help"><strong>To add a teammate</strong><p>On their phone, open this page and display their identity QR. On your phone, open QR handover and scan it. This stores only their public key.</p></div></section></div>
        </section>

        <section class="view" id="view-audit">
          <div class="page-heading"><div><div class="eyebrow">CHAIN OF CUSTODY / 05</div><h1>Audit trail<span>.</span></h1><p>Append-only local events linked with SHA-256 hashes and signed by the acting device.</p></div><button class="button button-outline" id="verify-audit">Verify integrity ↗</button></div>
          <section class="panel audit-panel"><div class="panel-heading"><div><div class="eyebrow">LOCAL EVENT LOG</div><h2>Recorded activity</h2></div><span class="audit-count" id="audit-count">0 EVENTS</span></div><div id="audit-verdict" class="audit-verdict hidden"></div><div id="audit-list" class="audit-list"></div></section>
          <div class="audit-disclaimer">The hash chain detects changes to the stored sequence when verified. This browser-only prototype does not protect against a fully compromised device or malicious browser code.</div>
        </section>

        <footer class="app-footer"><span>DEADDROP <b>·</b> OFFLINE INCIDENT COORDINATION</span><span>LOCAL-FIRST <i></i> SIGNED <i></i> VERIFIED</span></footer>
      </main>
    </div>
    <div class="modal-backdrop hidden" id="qr-modal" role="dialog" aria-modal="true" aria-labelledby="qr-modal-title"><div class="qr-modal panel"><button class="modal-close" id="close-qr-modal" aria-label="Close">×</button><div class="eyebrow" id="qr-modal-kicker">SIGNED PAYLOAD</div><h2 id="qr-modal-title">Scan this QR code</h2><p id="qr-modal-description">Use the camera on the receiving device.</p><div class="qr-image-wrap"><img id="qr-modal-image" alt="DeadDrop QR code" /></div><div class="qr-modal-meta" id="qr-modal-meta"></div><div class="modal-actions"><button class="button button-ghost" id="download-qr">Download QR</button><button class="button button-primary" id="done-qr-modal">Done</button></div></div></div>
    <div class="modal-backdrop hidden" id="onboarding-modal" role="dialog" aria-modal="true"><div class="onboarding-card panel"><div class="brand-mark large">D<span>.</span></div><div class="eyebrow">FIRST-TIME SETUP</div><h2>Set up this device<span>.</span></h2><p>Create a local team identity. DeadDrop will generate a cryptographic key pair and keep the private key on this device.</p><form id="onboarding-form"><div class="field"><label for="setup-name">Your name</label><input id="setup-name" required maxlength="80" placeholder="e.g. Yuvraj" /></div><div class="field"><label for="setup-role">Team / role</label><select id="setup-role"><option>Security</option><option>Maintenance</option><option>Administration</option><option>Emergency response</option><option>IT support</option><option>Team lead</option></select></div><button class="button button-primary full-width" type="submit">Generate device identity <span>↗</span></button></form><div class="onboarding-foot">No account or server required. Your identity is stored only in this browser.</div></div></div>
    <div class="help-drawer hidden" id="help-drawer"><div class="help-card panel"><button class="modal-close" id="close-help">×</button><div class="eyebrow">QUICK GUIDE</div><h2>DeadDrop in 60 seconds</h2><ol><li>Create an incident and display its signed QR.</li><li>Trust the sender's identity QR on the receiving device.</li><li>Scan the incident QR and verify the signature.</li><li>Generate a signed receipt QR on the receiving device.</li><li>Scan the receipt on the sender device to confirm acknowledgment.</li></ol><p>For a real offline demo, install/open the app on both phones while online first, then switch both devices to airplane mode.</p></div></div>
    <div id="toast" class="toast" role="status" aria-live="polite"></div>
  `;
}

function showView(viewName) {
  const target = $(`#view-${viewName}`);
  if (!target) return;
  $$('.view').forEach((view) => view.classList.toggle('active', view === target));
  $$('.nav-item').forEach((item) => item.classList.toggle('active', item.dataset.view === viewName));
  $('#page-crumb').textContent = viewName.replace('-', ' ').toUpperCase();
  if (viewName !== 'scan') stopScannerQuietly();
  if (viewName === 'dashboard') renderDashboard();
  if (viewName === 'trust') renderTrust();
  if (viewName === 'audit') renderAudit();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function openQRModal(title, description, dataUrl, meta = '', kicker = 'SIGNED PAYLOAD') {
  $('#qr-modal-title').textContent = title;
  $('#qr-modal-description').textContent = description;
  $('#qr-modal-image').src = dataUrl;
  $('#qr-modal-meta').textContent = meta;
  $('#qr-modal-kicker').textContent = kicker;
  $('#qr-modal').classList.remove('hidden');
}

function closeQRModal() {
  $('#qr-modal').classList.add('hidden');
  $('#qr-modal-image').removeAttribute('src');
}

async function showPayloadQR(payload, title, description, meta, kicker) {
  const image = await makeQR(payload);
  openQRModal(title, description, image, meta, kicker);
}

async function renderDashboard() {
  if (!identity) return;
  const incidents = (await getAllRecords('incidents')).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const filter = $('#status-filter')?.value || 'all';
  const pending = incidents.filter((item) => item.status === 'Pending');
  const critical = incidents.filter((item) => ['Critical', 'High'].includes(item.priority) && item.status !== 'Resolved');
  const resolved = incidents.filter((item) => item.status === 'Resolved');
  const overdue = pending.filter((item) => Date.now() - new Date(item.createdAt).getTime() > escalationMinutes * 60000);
  $('#stat-grid').innerHTML = `
    <div class="stat-card"><div class="stat-label">TOTAL INCIDENTS <span>↗</span></div><div class="stat-value">${incidents.length.toString().padStart(2, '0')}</div><div class="stat-foot">Reports stored on this device</div></div>
    <div class="stat-card"><div class="stat-label">AWAITING ACTION <span class="stat-symbol amber">◷</span></div><div class="stat-value">${pending.length.toString().padStart(2, '0')}</div><div class="stat-foot">Pending acknowledgment</div></div>
    <div class="stat-card"><div class="stat-label">HIGH PRIORITY <span class="stat-symbol red">◆</span></div><div class="stat-value">${critical.length.toString().padStart(2, '0')}</div><div class="stat-foot">High or critical, unresolved</div></div>
    <div class="stat-card"><div class="stat-label">RESOLVED <span class="stat-symbol green">✓</span></div><div class="stat-value">${resolved.length.toString().padStart(2, '0')}</div><div class="stat-foot">Completed locally</div></div>`;
  $('#nav-count').textContent = pending.length;
  const shown = incidents.filter((item) => filter === 'all' || item.status === filter);
  $('#incident-list').innerHTML = shown.length ? shown.map((item) => incidentCard(item)).join('') : `<div class="empty-state"><div class="empty-icon">⌁</div><strong>${incidents.length ? 'No reports match this filter' : 'No incidents recorded yet'}</strong><span>${incidents.length ? 'Choose another status filter.' : 'Create your first incident to start the local register.'}</span>${incidents.length ? '' : '<button class="button button-primary button-small" data-view="create">Create first incident</button>'}</div>`;
  $('#escalation-list').innerHTML = overdue.length ? overdue.slice(0, 5).map((item) => `<div class="escalation-item"><span class="priority-dot ${priorityClass(item.priority)}"></span><div><strong>${escapeHTML(item.title)}</strong><small>${escapeHTML(item.location)} · ${timeAgo(item.createdAt)}</small></div><span class="escalated-tag">LATE</span></div>`).join('') : `<div class="quiet-state"><span>✓</span><div><strong>No overdue reports</strong><small>Nothing is past the current threshold.</small></div></div>`;
  $('#workspace-connection').textContent = navigator.onLine ? 'Available' : 'Offline';
  setOnlineBadge();
}

function priorityClass(priority) {
  return String(priority || '').toLowerCase();
}

function statusClass(status) {
  return String(status || '').toLowerCase().replace(/\s+/g, '-');
}

function incidentCard(item) {
  const actions = [];
  if (item.status === 'Pending' || item.status === 'Acknowledged') actions.push(`<button class="text-action" data-action="progress" data-id="${escapeHTML(item.id)}">Start work →</button>`);
  if (item.status === 'In Progress') actions.push(`<button class="text-action" data-action="resolve" data-id="${escapeHTML(item.id)}">Resolve →</button>`);
  if (item.signedReport) actions.push(`<button class="text-action muted-action" data-action="show-report-qr" data-id="${escapeHTML(item.id)}">Show report QR</button>`);
  if (item.status !== 'Resolved' && item.signedReport) actions.push(`<button class="text-action muted-action" data-action="share-status" data-id="${escapeHTML(item.id)}">Share status</button>`);
  const escalated = item.status === 'Pending' && Date.now() - new Date(item.createdAt).getTime() > escalationMinutes * 60000;
  return `<article class="incident-card"><div class="incident-priority ${priorityClass(item.priority)}"></div><div class="incident-main"><div class="incident-overline"><span class="incident-id">${escapeHTML(shortId(item.id))}</span><span class="priority-label ${priorityClass(item.priority)}">${escapeHTML(item.priority || 'Medium')} PRIORITY</span>${escalated ? '<span class="late-label">ESCALATED</span>' : ''}</div><h3>${escapeHTML(item.title)}</h3><div class="incident-meta"><span>⌖ ${escapeHTML(item.location)}</span><span>▧ ${escapeHTML(item.category || 'Incident')}</span><span>◷ ${escapeHTML(timeAgo(item.createdAt))}</span></div><div class="incident-footer"><span class="status-pill ${statusClass(item.status)}"><i></i>${escapeHTML(item.status)}</span><span class="assigned-label">→ ${escapeHTML(item.assignedTeam || 'Unassigned')}</span></div></div><div class="incident-actions">${actions.join('')}</div></article>`;
}

async function renderTrust() {
  if (!identity) return;
  const roster = await getAllRecords('roster');
  const my = $('#my-identity-card');
  my.innerHTML = `<div class="identity-avatar">${escapeHTML(identity.name.slice(0, 1).toUpperCase())}</div><div class="identity-name">${escapeHTML(identity.name)}</div><div class="identity-role">${escapeHTML(identity.role)}</div><div class="identity-detail"><span>DEVICE ID</span><strong>${escapeHTML(shortId(identity.deviceId))}</strong></div><div class="identity-detail"><span>KEY FINGERPRINT</span><strong>${escapeHTML(identity.keyId)}</strong></div><div class="identity-detail"><span>CURVE</span><strong>ECDSA · P-256</strong></div><div class="identity-detail"><span>PRIVATE KEY</span><strong class="key-local">● NON-EXPORTABLE / LOCAL</strong></div>`;
  $('#roster-count').textContent = `${roster.length} DEVICE${roster.length === 1 ? '' : 'S'}`;
  $('#roster-list').innerHTML = roster.length ? roster.sort((a, b) => a.name.localeCompare(b.name)).map((member) => `<div class="roster-member"><div class="roster-avatar">${escapeHTML(member.name.slice(0, 1).toUpperCase())}</div><div class="roster-member-copy"><strong>${escapeHTML(member.name)} ${member.isLocal ? '<span class="you-tag">YOU</span>' : ''}</strong><small>${escapeHTML(member.role)} · ${escapeHTML(shortId(member.keyId))}</small></div><span class="trusted-check">✓ TRUSTED</span></div>`).join('') : '<div class="empty-state compact"><strong>No trusted devices</strong><span>Import a teammate identity QR to begin.</span></div>';
}

async function renderAudit() {
  const result = await verifyAuditChain();
  $('#audit-count').textContent = `${result.count} EVENT${result.count === 1 ? '' : 'S'}`;
  $('#audit-list').innerHTML = result.events.length ? [...result.events].reverse().map((event) => `<div class="audit-event"><div class="audit-event-marker">${event.seq.toString().padStart(2, '0')}</div><div class="audit-event-main"><strong>${escapeHTML(event.action)}</strong><span>${escapeHTML(event.actor?.name || 'Unknown')} · ${fmtDate(event.createdAt)}</span><small>${escapeHTML(event.details?.summary || event.details?.incidentTitle || event.details?.incidentId || '')}</small><code>HASH ${escapeHTML(event.hash.slice(0, 18))}…</code></div><span class="audit-valid">SIGNED</span></div>`).join('') : '<div class="empty-state"><div class="empty-icon">≋</div><strong>No events recorded</strong><span>Creating, receiving or updating an incident will add an audit event.</span></div>';
  showAuditVerdict(result, false);
}

function showAuditVerdict(result, visible = true) {
  const node = $('#audit-verdict');
  if (!node) return;
  node.classList.toggle('hidden', !visible);
  node.className = `audit-verdict ${result.valid ? 'valid' : 'invalid'}${visible ? '' : ' hidden'}`;
  node.innerHTML = `<strong>${result.valid ? '✓ Audit chain verified' : '⚠ Audit integrity issue'}</strong><span>${result.valid ? `${result.count} event(s) passed hash-link and signature checks.` : escapeHTML(result.problems.join(' '))}</span>`;
}

async function createIncident(form) {
  const data = new FormData(form);
  const incident = {
    id: uid('INC'),
    title: String(data.get('title') || '').trim(),
    category: String(data.get('category') || 'Other'),
    description: String(data.get('description') || '').trim(),
    location: String(data.get('location') || '').trim(),
    priority: String(data.get('priority') || 'Medium'),
    assignedTeam: String(data.get('assignedTeam') || 'Maintenance'),
    createdAt: new Date().toISOString()
  };
  if (!incident.title || !incident.description || !incident.location) throw new Error('Complete the title, location and description before creating the report.');
  const unsigned = {
    type: 'deaddrop.incident',
    version: 1,
    incident,
    sender: { deviceId: identity.deviceId, name: identity.name, role: identity.role, keyId: identity.keyId },
    sentAt: new Date().toISOString()
  };
  const signature = await signData(identity, unsigned);
  const reportHash = await hashObject(unsigned);
  const signedReport = { ...unsigned, signature };
  const stored = { ...incident, status: 'Pending', reportHash, signedReport, source: 'created', updatedAt: new Date().toISOString() };
  await putRecord('incidents', stored);
  await appendAudit(identity, 'INCIDENT_CREATED', { incidentId: incident.id, incidentTitle: incident.title, summary: `${incident.priority} · ${incident.location}` });
  const qr = await makeQR(signedReport);
  openQRModal('Incident signed & ready', 'Ask the receiving device to scan this QR code. The receiver must already trust your public identity key.', qr, `${incident.id} · ${incident.priority} PRIORITY`, 'SIGNED INCIDENT REPORT');
  form.reset();
  $('#incident-priority').value = 'Medium';
  await renderDashboard();
  return stored;
}

async function createReceipt(incoming) {
  const core = {
    type: 'deaddrop.receipt',
    version: 1,
    incidentId: incoming.incident.id,
    reportHash: incoming.reportHash,
    receiver: { deviceId: identity.deviceId, name: identity.name, role: identity.role, keyId: identity.keyId },
    receivedAt: new Date().toISOString()
  };
  const signature = await signData(identity, core);
  const receipt = { ...core, signature };
  const existing = await getRecord('incidents', incoming.incident.id);
  if (existing) {
    await putRecord('incidents', { ...existing, status: 'Acknowledged', receipt, receiptGeneratedAt: core.receivedAt, updatedAt: core.receivedAt });
  }
  await appendAudit(identity, 'RECEIPT_CREATED', { incidentId: incoming.incident.id, incidentTitle: incoming.incident.title, summary: `Signed receipt for ${incoming.incident.id}` });
  activeIncoming = null;
  $('#scan-result').innerHTML = `<div class="result-card success"><div class="result-icon">✓</div><div><strong>Receipt signed successfully</strong><span>Show this return QR to the sender so they can confirm acknowledgment.</span></div></div>`;
  await showPayloadQR(receipt, 'Return receipt', 'The sender scans this QR to verify that you acknowledged the report.', `${incoming.incident.id} · RECEIPT SIGNED`, 'SIGNED ACKNOWLEDGMENT');
  await renderDashboard();
}

async function verifyAndHandlePayload(rawText) {
  const payload = parseQR(rawText);
  if (payload.type === 'deaddrop.identity') {
    const trusted = await trustIdentityPayload(payload);
    $('#scan-result').innerHTML = `<div class="result-card success"><div class="result-icon">✓</div><div><strong>${trusted.alreadyTrusted ? 'Device already trusted' : 'Device added to trusted roster'}</strong><span>${escapeHTML(trusted.name)} · ${escapeHTML(trusted.role)} · ${escapeHTML(shortId(trusted.keyId))}</span></div></div>`;
    toast(trusted.alreadyTrusted ? 'This device is already trusted.' : `${trusted.name} added to trusted devices.`);
    await renderTrust();
    return;
  }

  if (payload.type === 'deaddrop.incident') {
    const { signature, ...unsigned } = payload;
    const sender = await findTrustedKey(payload.sender?.keyId);
    if (!sender || sender.deviceId !== payload.sender.deviceId) throw new Error('Unknown sender. First scan this sender’s identity QR from Trust & devices, then scan the incident again.');
    if (!(await verifyData(sender.publicJwk, unsigned, signature))) throw new Error('SIGNATURE INVALID — report rejected. The report may have been changed or the sender key is not authentic.');
    if (!payload.incident?.id || !payload.incident?.title || !payload.incident?.location) throw new Error('The signed incident is missing required fields.');
    const reportHash = await hashObject(unsigned);
    const existing = await getRecord('incidents', payload.incident.id);
    if (existing) {
      $('#scan-result').innerHTML = `<div class="result-card warning"><div class="result-icon">!</div><div><strong>Duplicate report received</strong><span>This incident ID is already stored as ${escapeHTML(existing.status)}. No duplicate record was created.</span></div></div>`;
      toast('Duplicate incident — existing report retained.', 'warning');
      return;
    }
    const received = { ...payload.incident, status: 'Pending', reportHash, signedReport: payload, source: 'received', sender: payload.sender, receivedAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    const all = await getAllRecords('incidents');
    const possibleDuplicate = all.find((item) => item.category === received.category && item.location.toLowerCase() === received.location.toLowerCase() && Math.abs(new Date(item.createdAt).getTime() - new Date(received.createdAt).getTime()) < 30 * 60000);
    received.possibleDuplicateOf = possibleDuplicate?.id || null;
    await putRecord('incidents', received);
    await appendAudit(identity, 'INCIDENT_RECEIVED', { incidentId: received.id, incidentTitle: received.title, summary: `Signature verified · from ${sender.name}` });
    activeIncoming = { incident: received, reportHash };
    $('#scan-result').innerHTML = `<div class="result-card success"><div class="result-icon">✓</div><div><strong>Signature valid — report accepted</strong><span>${escapeHTML(received.title)} · ${escapeHTML(received.location)} · ${escapeHTML(sender.name)}</span>${possibleDuplicate ? `<span class="possible-duplicate">Possible duplicate of ${escapeHTML(shortId(possibleDuplicate.id))}; review manually.</span>` : ''}<button class="button button-primary button-small receipt-button" id="create-receipt">Sign & generate return receipt ↗</button></div></div>`;
    toast('Incident verified and stored offline.');
    renderDashboard();
    return;
  }

  if (payload.type === 'deaddrop.receipt') {
    const receiver = await findTrustedKey(payload.receiver?.keyId);
    if (!receiver || receiver.deviceId !== payload.receiver.deviceId) throw new Error('Receipt signer is not in your trusted roster. Import their identity QR first.');
    const { signature, ...unsigned } = payload;
    if (!(await verifyData(receiver.publicJwk, unsigned, signature))) throw new Error('Receipt signature is invalid. Acknowledgment was not recorded.');
    const incident = await getRecord('incidents', payload.incidentId);
    if (!incident) throw new Error('This receipt refers to an incident that is not stored on this device.');
    if (incident.reportHash !== payload.reportHash) throw new Error('Receipt does not match this incident report.');
    await putRecord('incidents', { ...incident, status: 'Acknowledged', receipt: payload, acknowledgedAt: payload.receivedAt, updatedAt: new Date().toISOString() });
    await appendAudit(identity, 'RECEIPT_VERIFIED', { incidentId: incident.id, incidentTitle: incident.title, summary: `Acknowledged by ${receiver.name}` });
    $('#scan-result').innerHTML = `<div class="result-card success"><div class="result-icon">✓</div><div><strong>Acknowledgment verified</strong><span>${escapeHTML(incident.title)} is now marked Acknowledged. Receipt signer: ${escapeHTML(receiver.name)}.</span></div></div>`;
    toast('Signed acknowledgment verified.');
    renderDashboard();
    return;
  }

  if (payload.type === 'deaddrop.update') {
    const sender = await findTrustedKey(payload.sender?.keyId);
    if (!sender || sender.deviceId !== payload.sender.deviceId) throw new Error('Update signer is not trusted. Import their identity QR first.');
    const { signature, ...unsigned } = payload;
    if (!(await verifyData(sender.publicJwk, unsigned, signature))) throw new Error('Status update signature is invalid.');
    const incident = await getRecord('incidents', payload.incidentId);
    if (!incident || incident.reportHash !== payload.reportHash) throw new Error('Status update does not match a known incident report.');
    const allowed = ['Pending', 'Acknowledged', 'In Progress', 'Resolved'];
    if (!allowed.includes(payload.status)) throw new Error('Unknown incident status.');
    await putRecord('incidents', { ...incident, status: payload.status, updatedAt: payload.updatedAt, lastUpdateFrom: sender.name });
    await appendAudit(identity, 'STATUS_UPDATE_RECEIVED', { incidentId: incident.id, incidentTitle: incident.title, summary: `${payload.status} · signed update from ${sender.name}` });
    $('#scan-result').innerHTML = `<div class="result-card success"><div class="result-icon">✓</div><div><strong>Signed status update applied</strong><span>${escapeHTML(incident.title)} → ${escapeHTML(payload.status)}. Sender: ${escapeHTML(sender.name)}.</span></div></div>`;
    toast(`Incident status updated: ${payload.status}`);
    renderDashboard();
    return;
  }
  throw new Error('Unsupported DeadDrop QR payload type.');
}

async function updateIncidentStatus(id, status, shouldShare = false) {
  const incident = await getRecord('incidents', id);
  if (!incident) throw new Error('Incident not found.');
  const updatedAt = new Date().toISOString();
  await putRecord('incidents', { ...incident, status, updatedAt, ...(status === 'Resolved' ? { resolvedAt: updatedAt } : {}) });
  await appendAudit(identity, `STATUS_${status.toUpperCase().replace(/\s+/g, '_')}`, { incidentId: id, incidentTitle: incident.title, summary: `Status changed to ${status}` });
  toast(`Incident marked ${status}.`);
  await renderDashboard();
  if (shouldShare && incident.signedReport) await createStatusQR({ ...incident, status, updatedAt });
}

async function createStatusQR(incident) {
  const core = {
    type: 'deaddrop.update', version: 1,
    incidentId: incident.id,
    reportHash: incident.reportHash,
    status: incident.status,
    updatedAt: incident.updatedAt,
    sender: { deviceId: identity.deviceId, name: identity.name, role: identity.role, keyId: identity.keyId }
  };
  const payload = { ...core, signature: await signData(identity, core) };
  await showPayloadQR(payload, 'Share signed status', 'The other device scans this QR to apply and verify the latest incident status.', `${incident.id} · ${incident.status.toUpperCase()}`, 'SIGNED STATUS UPDATE');
}

async function showExistingReportQR(id) {
  const incident = await getRecord('incidents', id);
  if (!incident?.signedReport) throw new Error('No signed report QR is available for this incident.');
  await showPayloadQR(incident.signedReport, 'Incident report QR', 'The receiving device must trust your public identity key before scanning this report.', `${incident.id} · ${incident.priority} PRIORITY`, 'SIGNED INCIDENT REPORT');
}

async function startScanner() {
  if (scanner) await scanner.stop();
  scanner = new CameraScanner('qr-reader', async (raw) => {
    try {
      await verifyAndHandlePayload(raw);
    } catch (error) {
      $('#scan-result').innerHTML = `<div class="result-card error"><div class="result-icon">!</div><div><strong>Could not accept QR payload</strong><span>${escapeHTML(error.message || 'Unknown scan error')}</span></div></div>`;
      toast(error.message || 'QR verification failed.', 'error');
    }
  });
  await scanner.start();
  $('#scanner-placeholder').classList.add('hidden');
  $('#start-scanner').disabled = true;
  $('#stop-scanner').disabled = false;
}

async function stopScannerQuietly() {
  if (scanner) {
    await scanner.stop();
    scanner = null;
  }
  const start = $('#start-scanner');
  const stop = $('#stop-scanner');
  if (start) start.disabled = false;
  if (stop) stop.disabled = true;
  $('#scanner-placeholder')?.classList.remove('hidden');
}

async function exportMyIdentityQR() {
  const payload = identityPayload(identity);
  await showPayloadQR(payload, 'Your public identity QR', 'On another device, open QR handover and scan this code to add your public key to its trusted roster.', `${identity.name} · ${identity.role} · ${identity.keyId}`, 'PUBLIC IDENTITY CARD');
}

function bindEvents() {
  app.addEventListener('click', async (event) => {
    const nav = event.target.closest('[data-view]');
    if (nav) { showView(nav.dataset.view); return; }
    const action = event.target.closest('[data-action]');
    if (action) {
      try {
        const id = action.dataset.id;
        if (action.dataset.action === 'progress') await updateIncidentStatus(id, 'In Progress');
        if (action.dataset.action === 'resolve') await updateIncidentStatus(id, 'Resolved');
        if (action.dataset.action === 'show-report-qr') await showExistingReportQR(id);
        if (action.dataset.action === 'share-status') {
          const incident = await getRecord('incidents', id);
          await createStatusQR(incident);
        }
      } catch (error) { toast(error.message, 'error'); }
      return;
    }
  });

  $('#incident-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = $('button[type="submit"]', event.currentTarget);
    submit.disabled = true;
    submit.textContent = 'Signing report…';
    try { await createIncident(event.currentTarget); toast('Incident created and signed.'); showView('dashboard'); }
    catch (error) { toast(error.message || 'Could not create incident.', 'error'); }
    finally { submit.disabled = false; submit.innerHTML = 'Sign & generate QR <span>↗</span>'; }
  });

  $('#start-scanner').addEventListener('click', async () => {
    try { await startScanner(); }
    catch (error) { toast(error.message || 'Could not start camera.', 'error'); $('#scan-result').innerHTML = `<div class="result-card error"><div class="result-icon">!</div><div><strong>Camera unavailable</strong><span>${escapeHTML(error.message || '')}</span></div></div>`; }
  });
  $('#stop-scanner').addEventListener('click', () => stopScannerQuietly());
  $('#scan-result').addEventListener('click', async (event) => {
    if (event.target.id === 'create-receipt') {
      event.target.disabled = true;
      try { await createReceipt(activeIncoming); }
      catch (error) { toast(error.message, 'error'); event.target.disabled = false; }
    }
  });
  $('#show-identity-qr').addEventListener('click', () => exportMyIdentityQR().catch((error) => toast(error.message, 'error')));
  $('#status-filter').addEventListener('change', renderDashboard);
  $('#refresh-dashboard').addEventListener('click', renderDashboard);
  $('#escalation-setting').addEventListener('change', (event) => { escalationMinutes = Number(event.target.value) || 5; renderDashboard(); });
  $('#verify-audit').addEventListener('click', async () => { const result = await verifyAuditChain(); showAuditVerdict(result, true); toast(result.valid ? 'Audit chain verified.' : 'Audit chain integrity issue.', result.valid ? 'success' : 'error'); });
  $('#close-qr-modal').addEventListener('click', closeQRModal);
  $('#done-qr-modal').addEventListener('click', closeQRModal);
  $('#qr-modal').addEventListener('click', (event) => { if (event.target.id === 'qr-modal') closeQRModal(); });
  $('#download-qr').addEventListener('click', () => {
    const link = document.createElement('a');
    link.href = $('#qr-modal-image').src;
    link.download = `deaddrop-qr-${Date.now()}.png`;
    link.click();
  });
  $('#help-button').addEventListener('click', () => $('#help-drawer').classList.remove('hidden'));
  $('#close-help').addEventListener('click', () => $('#help-drawer').classList.add('hidden'));
  $('#help-drawer').addEventListener('click', (event) => { if (event.target.id === 'help-drawer') $('#help-drawer').classList.add('hidden'); });
  $('#onboarding-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = $('button[type="submit"]', event.currentTarget);
    button.disabled = true;
    button.textContent = 'Generating cryptographic identity…';
    try {
      identity = await createOrLoadIdentity($('#setup-name').value, $('#setup-role').value);
      $('#onboarding-modal').classList.add('hidden');
      await appendAudit(identity, 'DEVICE_REGISTERED', { summary: `${identity.name} registered this device` });
      updateProfile();
      await renderDashboard();
      toast('Device identity created. Welcome to DeadDrop.');
    } catch (error) { toast(error.message || 'Could not create identity.', 'error'); button.disabled = false; button.textContent = 'Generate device identity ↗'; }
  });
  window.addEventListener('online', setOnlineBadge);
  window.addEventListener('offline', setOnlineBadge);
  window.addEventListener('beforeunload', () => { scanner?.stop(); });
}

function updateProfile() {
  if (!identity) return;
  $('#profile-name').textContent = identity.name;
  $('#profile-role').textContent = identity.role;
  $('#profile-avatar').textContent = identity.name.slice(0, 2).toUpperCase();
}

async function init() {
  shell();
  bindEvents();
  setOnlineBadge();
  if (!window.isSecureContext || !crypto?.subtle) {
    app.insertAdjacentHTML('beforeend', `<div class="blocking-warning"><div class="warning-card panel"><div class="eyebrow">SECURE CONTEXT REQUIRED</div><h2>Open DeadDrop on HTTPS or localhost.</h2><p>Browser cryptography, camera access and service workers require a secure context. Start the local Vite server with <code>npm run dev</code> and open <code>http://localhost:5173</code>, or deploy it to an HTTPS host.</p></div></div>`);
    return;
  }
  try {
    identity = await getLocalIdentity();
    if (!identity) {
      $('#onboarding-modal').classList.remove('hidden');
    } else {
      updateProfile();
      await renderDashboard();
    }
  } catch (error) {
    toast(`Database initialization failed: ${error.message}`, 'error');
  }
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch((error) => console.warn('Service Worker registration failed:', error));
  }
}

init();
