
/* Soil trial economic comparison tool
   Version 2.0.0
   Client side only, no server calls.
*/
(function () {
  "use strict";

  const TOOL_VERSION = "2.0.0";
  const EXAMPLE_FILE = "faba_beans_trial_clean_named.tsv";

  // Canonical columns used in calculations
  const CANON = {
    treatment_name: "treatment_name",
    is_control: "is_control",
    replicate_id: "replicate_id",
    yield_t_ha: "yield_t_ha",
    total_cost_per_ha: "total_cost_per_ha",
    plot_id: "plot_id"
  };

  // Tolerant header matching: map normalised tokens to canonical keys
  const HEADER_SYNONYMS = {
    treatment_name: [
      "treatment", "treatmentname", "treatment_name", "practicechangelabel", "practice_change_label",
      "amendmentname", "amendment_name", "treatmentlabel", "treatment_label"
    ],
    is_control: ["iscontrol", "is_control", "control", "controlflag", "control_flag", "is_control_row", "controlrow"],
    replicate_id: ["replicate", "replicateid", "replicate_id", "rep", "block", "blockid", "trialblock"],
    yield_t_ha: ["yield", "yieldtpha", "yield_t_ha", "yield_t_per_ha", "grainyield", "grain_yield", "yieldtha"],
    total_cost_per_ha: ["totalcost", "total_cost", "totalcostperha", "total_cost_per_ha", "costperha", "cost_per_ha", "total_cost_per_ha_raw"],
    plot_id: ["plot", "plotid", "plot_id", "siteplot", "plotnumber"]
  };

  const REQUIRED_MIN = [CANON.treatment_name, CANON.is_control, CANON.yield_t_ha, CANON.total_cost_per_ha];

  // State
  const state = {
    fileName: "Example data",
    uploadedAtISO: null,
    rawText: "",
    delimiter: "\t",
    originalHeaders: [],
    mapping: {}, // canonicalKey -> originalHeader
    cleanedHeaders: [],
    rows: [], // cleaned rows as objects
    validation: {
      ok: false,
      errors: [],
      warnings: [],
      notes: [],
      readiness: "red" // red amber green
    },
    settings: {
      pricePerTonne: 500,
      years: 10,
      persistenceYears: 10,
      discountRatePct: 5,
      controlLabel: "" // chosen control treatment_name
    },
    analysis: null, // computed outputs
    lastLocalCheck: null
  };

  // DOM helpers
  const $ = (id) => document.getElementById(id);
  const qsa = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function safeText(s) {
    return (s === null || s === undefined) ? "" : String(s);
  }

  function normaliseHeader(h) {
    return safeText(h).trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
  }

  function parseDelimited(text, delimiter) {
    const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    // Remove blank trailing lines
    while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();
    if (!lines.length) return { headers: [], rows: [] };

    const headers = splitLine(lines[0], delimiter).map(h => h.trim());
    const rows = [];
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].trim() === "") continue;
      const parts = splitLine(lines[i], delimiter);
      const row = {};
      for (let c = 0; c < headers.length; c++) {
        row[headers[c]] = (parts[c] !== undefined) ? parts[c] : "";
      }
      rows.push(row);
    }
    return { headers, rows };
  }

  function splitLine(line, delimiter) {
    // Minimal CSV support: if delimiter is comma, support quoted fields
    if (delimiter === ",") {
      const out = [];
      let cur = "";
      let inQ = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === "\"") {
          if (inQ && line[i + 1] === "\"") { cur += "\""; i++; }
          else { inQ = !inQ; }
        } else if (ch === "," && !inQ) {
          out.push(cur);
          cur = "";
        } else {
          cur += ch;
        }
      }
      out.push(cur);
      return out;
    }
    return line.split(delimiter);
  }

  function detectDelimiter(text, fileName) {
    const lower = safeText(fileName).toLowerCase();
    if (lower.endsWith(".csv")) return ",";
    // Heuristic: look at first line
    const first = text.split(/\r\n|\r|\n/)[0] || "";
    const tabs = (first.match(/\t/g) || []).length;
    const commas = (first.match(/,/g) || []).length;
    return (tabs >= commas) ? "\t" : ",";
  }

  function parseNumberLoose(value) {
    // Allow empty
    const s = safeText(value).trim();
    if (s === "") return null;

    // Remove currency signs and whitespace
    const cleaned = s.replace(/\$/g, "").replace(/\s/g, "");

    // Replace commas used as thousands separators
    const thousandsClean = cleaned.replace(/,/g, "");

    // Allow percentage signs to remain for later parsing if needed (not used here)
    const num = Number(thousandsClean);
    return Number.isFinite(num) ? num : null;
  }

  function parseBooleanLoose(value) {
    const s = safeText(value).trim().toLowerCase();
    if (s === "") return null;
    if (["1", "true", "t", "yes", "y", "control"].includes(s)) return true;
    if (["0", "false", "f", "no", "n"].includes(s)) return false;
    return null;
  }

  function makeToast(type, title, body) {
    const region = $("toastRegion");
    if (!region) return;
    const toast = document.createElement("div");
    toast.className = `toast ${type}`;
    toast.setAttribute("role", "status");
    toast.innerHTML = `<div class="toast-title">${escapeHtml(title)}</div><div class="toast-body">${escapeHtml(body)}</div>`;
    region.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = "0";
      toast.style.transition = "opacity 250ms ease";
      setTimeout(() => toast.remove(), 350);
    }, 4200);
  }

  function escapeHtml(s) {
    return safeText(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/\"/g, "&quot;")
      .replace(/\'/g, "&#39;");
  }

  function setTab(tabId) {
    qsa(".tab").forEach(btn => {
      const active = btn.getAttribute("data-tab") === tabId;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    qsa(".tab-panel").forEach(panel => {
      panel.classList.toggle("active", panel.id === tabId);
    });
  }

  // Tooltip system (hover and keyboard focus)
  function initTooltips() {
    let tip = null;

    function hideTip() {
      if (tip) { tip.remove(); tip = null; }
    }

    function showTip(target) {
      const text = target.getAttribute("data-tooltip");
      if (!text) return;
      hideTip();
      tip = document.createElement("div");
      tip.className = "tooltip";
      tip.setAttribute("role", "tooltip");
      tip.innerHTML = `<div class="tooltip-title">Help</div><div>${escapeHtml(text)}</div>`;
      document.body.appendChild(tip);

      const rect = target.getBoundingClientRect();
      const top = rect.top + window.scrollY - tip.offsetHeight - 12;
      const left = rect.left + window.scrollX;
      tip.style.top = `${Math.max(8, top)}px`;
      tip.style.left = `${Math.min(left, window.scrollX + window.innerWidth - tip.offsetWidth - 8)}px`;
    }

    qsa("[data-tooltip]").forEach(el => {
      el.setAttribute("tabindex", el.getAttribute("tabindex") || "0");
      el.addEventListener("mouseenter", () => showTip(el));
      el.addEventListener("focus", () => showTip(el));
      el.addEventListener("mouseleave", hideTip);
      el.addEventListener("blur", hideTip);
      el.addEventListener("keydown", (e) => {
        if (e.key === "Escape") hideTip();
      });
    });
  }

  function updateSnapshot() {
    $("snapshotFile").textContent = state.fileName || "-";
    $("snapshotRows").textContent = state.rows.length ? String(state.rows.length) : "-";

    const treatments = new Set(state.rows.map(r => safeText(r[CANON.treatment_name]).trim()).filter(Boolean));
    $("snapshotTreatments").textContent = treatments.size ? String(treatments.size) : "-";

    const controls = state.rows.filter(r => r[CANON.is_control] === true).length;
    $("snapshotControls").textContent = state.rows.length ? String(controls) : "-";
  }

  function buildHeaderMapping(headers) {
    const normToHeader = new Map();
    headers.forEach(h => normToHeader.set(normaliseHeader(h), h));

    const mapping = {};
    for (const [canonKey, synonyms] of Object.entries(HEADER_SYNONYMS)) {
      // Prefer exact canonical if present
      const canonNorm = normaliseHeader(CANON[canonKey] || canonKey);
      if (normToHeader.has(canonNorm)) {
        mapping[CANON[canonKey] || canonKey] = normToHeader.get(canonNorm);
        continue;
      }

      // Otherwise check synonyms
      let found = null;
      for (const s of synonyms) {
        const n = normaliseHeader(s);
        if (normToHeader.has(n)) { found = normToHeader.get(n); break; }
      }

      if (!found) {
        // try near match: contains token
        const want = synonyms.map(s => normaliseHeader(s));
        const keys = Array.from(normToHeader.keys());
        for (const k of keys) {
          for (const w of want) {
            if (w && (k.includes(w) || w.includes(k))) {
              found = normToHeader.get(k);
              break;
            }
          }
          if (found) break;
        }
      }

      if (found) mapping[CANON[canonKey] || canonKey] = found;
    }
    return mapping;
  }

  function applyMapping(rawRows, mapping) {
    const cleanedRows = [];
    for (const raw of rawRows) {
      const row = {};
      // Copy all original columns as-is
      for (const k of Object.keys(raw)) row[k] = raw[k];

      // Add canonical fields
      row[CANON.treatment_name] = safeText(raw[mapping[CANON.treatment_name]]).trim();
      row[CANON.replicate_id] = safeText(raw[mapping[CANON.replicate_id]]).trim();
      row[CANON.plot_id] = safeText(raw[mapping[CANON.plot_id]]).trim();

      // is_control boolean
      row[CANON.is_control] = parseBooleanLoose(raw[mapping[CANON.is_control]]);

      // numeric fields
      row[CANON.yield_t_ha] = parseNumberLoose(raw[mapping[CANON.yield_t_ha]]);
      row[CANON.total_cost_per_ha] = parseNumberLoose(raw[mapping[CANON.total_cost_per_ha]]);

      cleanedRows.push(row);
    }
    return cleanedRows;
  }

  function detectCommonIssues(headers, sampleRows) {
    const issues = [];
    const warnings = [];

    // Merged header detection: duplicated empty headers
    const emptyCount = headers.filter(h => safeText(h).trim() === "").length;
    if (emptyCount > 0) {
      issues.push("Some headers are blank. This often happens when header cells are merged. Use one header row with one label per column.");
    }

    // Commas or currency in numeric fields
    const numericCandidates = ["yield", "cost", "price", "amount"];
    const suspicious = [];
    for (const h of headers) {
      const hn = normaliseHeader(h);
      if (numericCandidates.some(x => hn.includes(x))) suspicious.push(h);
    }
    for (const h of suspicious.slice(0, 6)) {
      const values = sampleRows.map(r => safeText(r[h])).filter(v => v.trim() !== "").slice(0, 20);
      if (values.some(v => /[$]/.test(v))) warnings.push(`Column "${h}" contains $ signs. Remove currency symbols from numbers.`);
      if (values.some(v => /,/.test(v) && /\d/.test(v))) warnings.push(`Column "${h}" contains commas. Remove commas from numbers.`);
    }

    // Unit checks for yield and costs (heuristics)
    // Yield in kg/ha often 1000 to 8000, t/ha often 0.1 to 15.
    const possibleYieldHeaders = headers.filter(h => normaliseHeader(h).includes("yield"));
    if (possibleYieldHeaders.length) {
      const yh = possibleYieldHeaders[0];
      const nums = sampleRows.map(r => parseNumberLoose(r[yh])).filter(v => v !== null);
      const med = median(nums);
      if (med !== null && med > 50) {
        warnings.push("Yield values look large for tonnes per hectare. If yield is in kilograms per hectare, convert to tonnes per hectare by dividing by 1000.");
      }
      if (med !== null && med < 0) {
        warnings.push("Yield has negative values. Check for data entry errors.");
      }
    }

    const costHeaders = headers.filter(h => normaliseHeader(h).includes("cost"));
    if (costHeaders.length) {
      const ch = costHeaders[0];
      const nums = sampleRows.map(r => parseNumberLoose(r[ch])).filter(v => v !== null);
      const med = median(nums);
      if (med !== null && med > 100000) warnings.push("Costs look very large. If costs are in cents, convert to dollars.");
      if (med !== null && med < 0) warnings.push("Costs have negative values. Check whether costs should be positive.");
    }

    return { issues, warnings };
  }

  function median(nums) {
    if (!nums || !nums.length) return null;
    const a = nums.slice().sort((x, y) => x - y);
    const mid = Math.floor(a.length / 2);
    if (a.length % 2) return a[mid];
    return (a[mid - 1] + a[mid]) / 2;
  }

  function validateCleanedRows(rows) {
    const errors = [];
    const warnings = [];
    const notes = [];

    // required columns mapping check is done elsewhere; here validate content
    const treatNames = rows.map(r => safeText(r[CANON.treatment_name]).trim()).filter(Boolean);
    if (!treatNames.length) errors.push(`Missing required column content: "${CANON.treatment_name}". Provide a treatment name on each row.`);

    const controlRows = rows.filter(r => r[CANON.is_control] === true);
    const treatRows = rows.filter(r => r[CANON.is_control] !== true);

    if (controlRows.length < 1) errors.push(`No control identified. In column "${CANON.is_control}", mark at least one row as TRUE.`);
    if (treatRows.length < 1) errors.push(`No treatment rows found. Ensure at least one row has "${CANON.is_control}" set to FALSE or blank.`);

    // numeric required fields
    const missingYield = rows.filter(r => r[CANON.yield_t_ha] === null).length;
    const missingCost = rows.filter(r => r[CANON.total_cost_per_ha] === null).length;
    if (missingYield === rows.length) errors.push(`Missing required column: "${CANON.yield_t_ha}". Add yield values in tonnes per hectare.`);
    if (missingCost === rows.length) errors.push(`Missing required column: "${CANON.total_cost_per_ha}". Add total cost values in dollars per hectare.`);

    if (missingYield > 0 && missingYield < rows.length) warnings.push(`${missingYield} rows have missing yield. Those rows will be excluded from yield based calculations.`);
    if (missingCost > 0 && missingCost < rows.length) warnings.push(`${missingCost} rows have missing total cost. Those rows will be excluded from cost based calculations.`);

    // replicate_id optional but useful
    const hasRep = rows.some(r => safeText(r[CANON.replicate_id]).trim() !== "");
    if (!hasRep) notes.push("Replicate IDs are missing. The tool will compare average treatment against average control across the full dataset.");

    // control label selection
    const controlLabels = Array.from(new Set(controlRows.map(r => safeText(r[CANON.treatment_name]).trim()).filter(Boolean)));
    if (controlLabels.length > 1) notes.push(`Multiple control labels found: ${controlLabels.join(", ")}. Choose the reference control on the Assumptions tab.`);
    if (controlLabels.length === 1) notes.push(`Control label detected: ${controlLabels[0]}.`);

    // Determine readiness
    let readiness = "green";
    if (errors.length) readiness = "red";
    else {
      // Amber if missing any numeric values on required columns
      if (missingYield > 0 || missingCost > 0) readiness = "amber";
    }

    return { errors, warnings, notes, readiness };
  }

  function populateControlChoice() {
    const select = $("controlChoice");
    if (!select) return;

    const controls = state.rows.filter(r => r[CANON.is_control] === true);
    const labels = Array.from(new Set(controls.map(r => safeText(r[CANON.treatment_name]).trim()).filter(Boolean))).sort();

    select.innerHTML = "";
    if (!labels.length) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "No control detected";
      select.appendChild(opt);
      state.settings.controlLabel = "";
      return;
    }

    labels.forEach(lab => {
      const opt = document.createElement("option");
      opt.value = lab;
      opt.textContent = lab;
      select.appendChild(opt);
    });

    // Keep previous selection if still valid
    if (labels.includes(state.settings.controlLabel)) select.value = state.settings.controlLabel;
    else {
      state.settings.controlLabel = labels[0];
      select.value = labels[0];
    }
  }

  function updateAssumptionsBox() {
    const b = $("assumptionsBox");
    if (!b) return;
    const s = state.settings;
    const dr = (Number(s.discountRatePct) || 0) / 100;
    b.innerHTML = `
      <div class="callout info">
        <strong>Assumptions used</strong><br />
        Grain price: ${formatMoney(s.pricePerTonne)} per tonne<br />
        Horizon: ${formatInt(s.years)} years<br />
        Years yield change lasts: ${formatInt(s.persistenceYears)} years<br />
        Discount rate: ${(dr * 100).toFixed(1)}%<br />
        Reference control: ${escapeHtml(s.controlLabel || "Not set")}
      </div>
    `;
  }

  function updateReadinessUI() {
    const box = $("dataReadiness");
    if (!box) return;

    const r = state.validation.readiness;
    const dotColor = r === "green" ? "var(--success)" : (r === "amber" ? "var(--warning)" : "var(--danger)");
    const label = r === "green" ? "Ready" : (r === "amber" ? "Indicative" : "Not ready");
    const msg = r === "green"
      ? "All minimum requirements are met."
      : (r === "amber" ? "Minimum requirements are met, but some values are missing. Outputs are indicative." : "Fix required before analysis can run.");

    box.innerHTML = `
      <div class="item"><span class="dot" style="background:${dotColor}"></span><strong>${label}</strong> ${escapeHtml(msg)}</div>
      <div class="item">Rows: <strong>${state.rows.length}</strong></div>
      <div class="item">Treatments: <strong>${countTreatments()}</strong></div>
      <div class="item">Control rows: <strong>${state.rows.filter(r => r[CANON.is_control] === true).length}</strong></div>
    `;
  }

  function countTreatments() {
    const s = new Set();
    for (const r of state.rows) {
      const t = safeText(r[CANON.treatment_name]).trim();
      if (t) s.add(t);
    }
    return s.size;
  }

  function updatePreviewPanel() {
    const panel = $("previewPanel");
    if (!panel) return;

    if (!state.rows.length) {
      panel.classList.add("empty");
      panel.innerHTML = `<div class="empty-state">Upload a file to see a preview here.</div>`;
      return;
    }
    panel.classList.remove("empty");

    const detected = state.cleanedHeaders;
    const uniqueTreat = countTreatments();
    const controlCount = state.rows.filter(r => r[CANON.is_control] === true).length;

    const mappingRows = Object.keys(state.mapping).sort().map(k => {
      const from = state.mapping[k] || "(not mapped)";
      return `<tr><td>${escapeHtml(k)}</td><td>${escapeHtml(from)}</td></tr>`;
    }).join("");

    const errs = state.validation.errors.map(e => `<li>${escapeHtml(e)}</li>`).join("");
    const warns = state.validation.warnings.map(w => `<li>${escapeHtml(w)}</li>`).join("");
    const notes = state.validation.notes.map(n => `<li>${escapeHtml(n)}</li>`).join("");

    panel.innerHTML = `
      <div class="snapshot" style="grid-template-columns:repeat(2,1fr);">
        <div class="snapshot-item">
          <div class="snapshot-label">Rows loaded</div>
          <div class="snapshot-value">${state.rows.length}</div>
        </div>
        <div class="snapshot-item">
          <div class="snapshot-label">Unique treatments</div>
          <div class="snapshot-value">${uniqueTreat}</div>
        </div>
        <div class="snapshot-item">
          <div class="snapshot-label">Control rows</div>
          <div class="snapshot-value">${controlCount}</div>
        </div>
        <div class="snapshot-item">
          <div class="snapshot-label">Detected columns</div>
          <div class="snapshot-value">${detected.length}</div>
        </div>
      </div>

      <div class="divider"></div>

      <h2 style="margin-top:0">Column mapping</h2>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Canonical name</th><th>Your column</th></tr></thead>
          <tbody>${mappingRows}</tbody>
        </table>
      </div>

      ${(state.validation.errors.length ? `<div class="divider"></div><div class="callout danger"><strong>Fix these before running</strong><ul>${errs}</ul></div>` : "")}
      ${(state.validation.warnings.length ? `<div class="divider"></div><div class="callout warning"><strong>Warnings</strong><ul>${warns}</ul></div>` : "")}
      ${(state.validation.notes.length ? `<div class="divider"></div><div class="callout info"><strong>Notes</strong><ul>${notes}</ul></div>` : "")}
    `;
  }

  function updateFixPanel(localCheck) {
    const panel = $("fixPanel");
    if (!panel) return;

    if (!localCheck) {
      panel.innerHTML = `<div class="empty-state">Select a file, then validate.</div>`;
      return;
    }

    const actions = [];
    localCheck.issues.forEach(x => actions.push({ type: "danger", text: x }));
    localCheck.warnings.forEach(x => actions.push({ type: "warning", text: x }));
    localCheck.mappingNotes.forEach(x => actions.push({ type: "info", text: x }));

    if (!actions.length) actions.push({ type: "success", text: "No common issues detected in the first rows." });

    const list = actions.map(a => `<li><strong>${escapeHtml(a.type.toUpperCase())}</strong>: ${escapeHtml(a.text)}</li>`).join("");

    panel.innerHTML = `
      <div class="callout info"><strong>Suggested actions</strong><ul>${list}</ul></div>
      <div class="small muted">When ready, click “Accept mapping and load” to proceed using canonical column names.</div>
    `;
  }

  function updateResultsStatus(text) {
    const el = $("resultsStatus");
    if (el) el.textContent = text;
  }

  function updateButtonsEnabled() {
    const canExport = !!state.analysis;
    ["btnExportCleanedTsv", "btnExportSummaryCsv", "btnExportComparisonCsv", "btnExportWord", "btnCopyAiPrompt", "btnOpenAiChatgpt", "btnOpenAiCopilot"]
      .forEach(id => { const b = $(id); if (b) b.disabled = !canExport; });
  }

  function updateIndicativeBadge() {
    const badge = $("indicativeBadge");
    if (!badge) return;
    const show = state.validation.readiness === "amber";
    badge.hidden = !show;
  }

  function formatMoney(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return "-";
    return n.toLocaleString(undefined, { maximumFractionDigits: 0 });
  }

  function formatNum(v, digits = 2) {
    const n = Number(v);
    if (!Number.isFinite(n)) return "-";
    return n.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }

  function formatInt(v) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return "-";
    return String(n);
  }

  function discountFactorSum(r, years) {
    let sum = 0;
    for (let t = 1; t <= years; t++) sum += 1 / Math.pow(1 + r, t);
    return sum;
  }

  function runAnalysis() {
    // Must have minimum requirements
    if (state.validation.errors.length) {
      makeToast("danger", "Cannot run analysis", "Fix the errors shown in Data upload.");
      updateResultsStatus("Fix errors on the Data upload tab.");
      return null;
    }
    if (!state.rows.length) {
      makeToast("danger", "No data", "Load example data or upload a file first.");
      return null;
    }

    const s = state.settings;
    const r = (Number(s.discountRatePct) || 0) / 100;
    const horizon = clampInt(Number(s.years) || 10, 1, 40);
    const persistence = clampInt(Number(s.persistenceYears) || horizon, 1, 40);

    const dfH = discountFactorSum(r, horizon);
    const dfP = discountFactorSum(r, Math.min(persistence, horizon));

    // Filter rows with required numeric fields; keep for replication view too
    const pvUsable = state.rows.filter(row =>
      safeText(row[CANON.treatment_name]).trim() !== "" &&
      row[CANON.yield_t_ha] !== null &&
      row[CANON.total_cost_per_ha] !== null
    );

    // Determine control label
    
    // Basic analysis fallback:
    // If there are not enough rows with BOTH yield and cost, show mean yields and mean costs by treatment and control.
    const yieldRows = state.rows.filter(row =>
      safeText(row[CANON.treatment_name]).trim() !== "" &&
      row[CANON.yield_t_ha] !== null
    );
    const costRows = state.rows.filter(row =>
      safeText(row[CANON.treatment_name]).trim() !== "" &&
      row[CANON.total_cost_per_ha] !== null
    );

    if (pvUsable.length < 2) {
      const chosenControlFallback = safeText(s.controlLabel).trim();
      const controlYield = mean(yieldRows.filter(rw => rw[CANON.is_control] === true && safeText(rw[CANON.treatment_name]).trim() === chosenControlFallback).map(rw => rw[CANON.yield_t_ha]));
      const controlCost = mean(costRows.filter(rw => rw[CANON.is_control] === true && safeText(rw[CANON.treatment_name]).trim() === chosenControlFallback).map(rw => rw[CANON.total_cost_per_ha]));

      if (!Number.isFinite(controlYield) && !Number.isFinite(controlCost)) {
        makeToast("danger", "Not enough usable data", "Enter yield and cost values for control and treatments.");
        return null;
      }

      const groups = groupBy(state.rows.filter(rw => safeText(rw[CANON.treatment_name]).trim() !== ""), rw => safeText(rw[CANON.treatment_name]).trim());
      const tableBasic = [];
      let rank = 1;

      for (const [treat, rows] of groups.entries()) {
        if (!treat || treat === chosenControlFallback) continue;

        const yMean = mean(rows.map(rw => rw[CANON.yield_t_ha]).filter(v => Number.isFinite(v)));
        const cMean = mean(rows.map(rw => rw[CANON.total_cost_per_ha]).filter(v => Number.isFinite(v)));

        const yDiff = Number.isFinite(yMean) && Number.isFinite(controlYield) ? (yMean - controlYield) : NaN;
        const cDiff = Number.isFinite(cMean) && Number.isFinite(controlCost) ? (cMean - controlCost) : NaN;

        tableBasic.push({
          rank: rank++,
          treatment: treat,
          replicates: rows.length,
          yield_t_ha: yMean,
          cost_per_ha: cMean,
          yield_diff: yDiff,
          cost_diff: cDiff,
          pv_benefits: NaN,
          pv_costs: NaN,
          net_profit: NaN,
          basic_only: true
        });
      }

      tableBasic.sort((a, b) => (Number.isFinite(b.yield_diff) ? b.yield_diff : -1e18) - (Number.isFinite(a.yield_diff) ? a.yield_diff : -1e18));

      const audit = {
        fileName: state.fileName,
        uploadedAtISO: state.uploadedAtISO,
        rowCount: state.rows.length,
        usableRowCount: pvUsable.length,
        treatmentCount: tableBasic.length,
        controlLabel: chosenControlFallback,
        toolVersion: TOOL_VERSION
      };

      return {
        settings: { ...s, discountRate: r, horizon, persistence, dfH, dfP },
        overallControl: { yield: controlYield, cost: controlCost },
        hasRep: false,
        treatments: tableBasic.map(r => ({
          treatment: r.treatment,
          n: r.replicates,
          meanYield: r.yield_t_ha,
          meanCost: r.cost_per_ha,
          meanYDiff: r.yield_diff,
          meanCDiff: r.cost_diff,
          pvBenefits: NaN,
          pvCosts: NaN,
          netProfit: NaN,
          bcr: null,
          rows: []
        })),
        table: tableBasic,
        executive: {
          headline: "Basic results only",
          paragraph: "The tool could not calculate net profit over time because too few rows have both yield and cost values. The table shows simple average differences versus control where available.",
          cautions: ["Enter both yield and total cost per hectare for each row to enable full analysis."]
        },
        audit
      };
    }

const chosenControl = safeText(s.controlLabel).trim();
    const controlRows = pvUsable.filter(rw => rw[CANON.is_control] === true && safeText(rw[CANON.treatment_name]).trim() === chosenControl);
    const treatmentRows = pvUsable.filter(rw => !(rw[CANON.is_control] === true && safeText(rw[CANON.treatment_name]).trim() === chosenControl));

    if (controlRows.length < 1) {
      makeToast("danger", "No reference control", `Choose a valid control in “Reference control”.`);
      return null;
    }
    if (treatmentRows.length < 1) {
      makeToast("danger", "No treatments", "At least one non control row is needed.");
      return null;
    }

    // Compute replicate-specific control baseline if replicate_id exists
    const hasRep = pvUsable.some(rw => safeText(rw[CANON.replicate_id]).trim() !== "");
    const controlByRep = new Map();
    if (hasRep) {
      const repGroups = groupBy(controlRows, rw => safeText(rw[CANON.replicate_id]).trim() || "__missing__");
      for (const [rep, rows] of repGroups.entries()) {
        controlByRep.set(rep, {
          yield: mean(rows.map(rw => rw[CANON.yield_t_ha])),
          cost: mean(rows.map(rw => rw[CANON.total_cost_per_ha]))
        });
      }
    }
    const overallControl = {
      yield: mean(controlRows.map(rw => rw[CANON.yield_t_ha])),
      cost: mean(controlRows.map(rw => rw[CANON.total_cost_per_ha]))
    };

    // Aggregate treatment rows by treatment_name
    const treatGroups = groupBy(treatmentRows, rw => safeText(rw[CANON.treatment_name]).trim());
    const treatments = [];

    for (const [treat, rows] of treatGroups.entries()) {
      if (!treat) continue;
      const rowMetrics = [];

      for (const rw of rows) {
        const rep = safeText(rw[CANON.replicate_id]).trim() || "__missing__";
        const base = (hasRep && controlByRep.has(rep)) ? controlByRep.get(rep) : overallControl;

        const yDiff = rw[CANON.yield_t_ha] - base.yield;
        const cDiff = rw[CANON.total_cost_per_ha] - base.cost;

        const annualBenefitDiff = yDiff * Number(s.pricePerTonne || 0); // $/ha per year
        const pvBenefits = annualBenefitDiff * dfP;
        const pvCosts = cDiff * dfH;
        const net = pvBenefits - pvCosts;

        rowMetrics.push({
          plot_id: safeText(rw[CANON.plot_id]).trim(),
          replicate_id: safeText(rw[CANON.replicate_id]).trim(),
          yield_t_ha: rw[CANON.yield_t_ha],
          cost_per_ha: rw[CANON.total_cost_per_ha],
          yDiff,
          cDiff,
          annualBenefitDiff,
          pvBenefits,
          pvCosts,
          net
        });
      }

      const meanYield = mean(rows.map(rw => rw[CANON.yield_t_ha]));
      const meanCost = mean(rows.map(rw => rw[CANON.total_cost_per_ha]));
      const meanNet = mean(rowMetrics.map(m => m.net));
      const meanPvBenefits = mean(rowMetrics.map(m => m.pvBenefits));
      const meanPvCosts = mean(rowMetrics.map(m => m.pvCosts));
      const meanYDiff = mean(rowMetrics.map(m => m.yDiff));
      const meanCDiff = mean(rowMetrics.map(m => m.cDiff));

      const bcr = (meanPvCosts !== 0) ? (meanPvBenefits / Math.abs(meanPvCosts)) : null;

      treatments.push({
        treatment: treat,
        n: rows.length,
        meanYield,
        meanCost,
        meanYDiff,
        meanCDiff,
        pvBenefits: meanPvBenefits,
        pvCosts: meanPvCosts,
        netProfit: meanNet,
        bcr,
        rows: rowMetrics
      });
    }

    treatments.sort((a, b) => b.netProfit - a.netProfit);

    // Build comparison rows for table
    const table = treatments.map((t, i) => ({
      rank: i + 1,
      treatment: t.treatment,
      replicates: t.n,
      yield_t_ha: t.meanYield,
      cost_per_ha: t.meanCost,
      yield_diff: t.meanYDiff,
      cost_diff: t.meanCDiff,
      pv_benefits: t.pvBenefits,
      pv_costs: t.pvCosts,
      net_profit: t.netProfit,
      bcr: t.bcr
    }));

    const top = treatments[0];
    const executive = buildExecutiveSummary(top, chosenControl, overallControl, s, dfH, dfP);

    const audit = {
      fileName: state.fileName,
      uploadedAtISO: state.uploadedAtISO,
      rowCount: state.rows.length,
      usableRowCount: pvUsable.length,
      treatmentCount: treatments.length,
      controlLabel: chosenControl,
      toolVersion: TOOL_VERSION
    };

    return {
      settings: { ...s, discountRate: r, horizon, persistence, dfH, dfP },
      overallControl,
      hasRep,
      treatments,
      table,
      executive,
      audit
    };
  }

  function buildExecutiveSummary(top, controlLabel, control, settings, dfH, dfP) {
    if (!top) return { headline: "No results", paragraph: "", cautions: [] };

    const money = (v) => `$${formatNum(v, 0)}`;
    const y = formatNum(top.meanYDiff, 2);
    const c = money(top.meanCDiff);
    const net = money(top.netProfit);

    const headline = `Top treatment: ${top.treatment}`;
    const paragraph =
      `${top.treatment} ranks highest against the reference control (${controlLabel}) based on net profit over time.
       On average, it changes yield by ${y} t/ha and changes total cost by ${c} per hectare compared with the control.
       Using grain price $${formatMoney(settings.pricePerTonne)}/t, a ${formatInt(settings.years)} year horizon and a ${formatNum(settings.discountRatePct, 1)}% discount rate, the estimated net profit difference is ${net} per hectare.`
        .replace(/\s+/g, " ").trim();

    const cautions = [];
    if (state.validation.readiness === "amber") cautions.push("Some required values are missing on some rows, so results are indicative.");
    if (dfP < dfH) cautions.push("Yield benefits are assumed to persist for fewer years than costs. Check the “Years yield changes last” setting.");
    if (!Number.isFinite(control.yield) || !Number.isFinite(control.cost)) cautions.push("Control averages could not be calculated cleanly. Check control rows.");

    return { headline, paragraph, cautions };
  }

  function clampInt(v, min, max) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return min;
    return Math.max(min, Math.min(max, n));
  }

  function mean(arr) {
    const a = arr.filter(v => Number.isFinite(v));
    if (!a.length) return NaN;
    return a.reduce((s, v) => s + v, 0) / a.length;
  }

  function groupBy(rows, keyFn) {
    const m = new Map();
    for (const r of rows) {
      const k = keyFn(r);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(r);
    }
    return m;
  }

  function renderLeaderboard(analysis) {
    const wrap = $("leaderboard");
    if (!wrap) return;

    if (!analysis || !analysis.treatments.length) {
      wrap.innerHTML = `<div class="callout warning">No results to display. Upload data and run analysis.</div>`;
      return;
    }

    const rows = analysis.treatments.slice(0, 20).map((t, i) => {
      const net = `$${formatNum(t.netProfit, 0)}`;
      const y = `${formatNum(t.meanYDiff, 2)} t/ha`;
      const c = `$${formatNum(t.meanCDiff, 0)}`;
      return `
        <div class="leader-row">
          <div class="rank">${i + 1}</div>
          <div>
            <div class="treatment-name">${escapeHtml(t.treatment)}</div>
            <div class="metric">Replicates: <strong>${t.n}</strong></div>
          </div>
          <div class="metric">Yield difference: <strong>${escapeHtml(y)}</strong><br />Cost difference: <strong>${escapeHtml(c)}</strong></div>
          <div class="metric">Net profit over time: <strong>${escapeHtml(net)}</strong></div>
        </div>
      `;
    }).join("");

    wrap.innerHTML = rows;
  }

  function renderComparisonTable(analysis) {
    const wrap = $("comparisonTable");
    if (!wrap) return;

    if (!analysis) { wrap.innerHTML = ""; return; }

    const head = `
      <table>
        <thead>
          <tr>
            <th>Rank</th>
            <th>Treatment</th>
            <th>Replicates</th>
            <th>Yield (t/ha)</th>
            <th>Cost ($/ha)</th>
            <th>Yield diff (t/ha)</th>
            <th>Cost diff ($/ha)</th>
            <th>PV benefits ($/ha)</th>
            <th>PV costs ($/ha)</th>
            <th>Net profit ($/ha)</th>
          </tr>
        </thead>
        <tbody>
    `;
    const body = analysis.table.map(r => `
      <tr>
        <td>${r.rank}</td>
        <td>${escapeHtml(r.treatment)}</td>
        <td class="num">${r.replicates}</td>
        <td class="num">${formatNum(r.yield_t_ha, 2)}</td>
        <td class="num">${formatNum(r.cost_per_ha, 0)}</td>
        <td class="num">${formatNum(r.yield_diff, 2)}</td>
        <td class="num">${formatNum(r.cost_diff, 0)}</td>
        <td class="num">${formatNum(r.pv_benefits, 0)}</td>
        <td class="num">${formatNum(r.pv_costs, 0)}</td>
        <td class="num"><strong>${formatNum(r.net_profit, 0)}</strong></td>
      </tr>
    `).join("");
    wrap.innerHTML = `<div class="table-wrap">${head}${body}</tbody></table></div>`;
  }

  function renderReplicationView(analysis) {
    const wrap = $("replicationTable");
    if (!wrap) return;
    if (!analysis) { wrap.innerHTML = ""; return; }

    const rows = [];
    for (const t of analysis.treatments) {
      for (const r of t.rows) {
        rows.push({
          treatment: t.treatment,
          plot_id: r.plot_id || "",
          replicate_id: r.replicate_id || "",
          yield_t_ha: r.yield_t_ha,
          cost_per_ha: r.cost_per_ha,
          net: r.net
        });
      }
    }

    const head = `
      <table>
        <thead>
          <tr>
            <th>Treatment</th>
            <th>Plot</th>
            <th>Replicate</th>
            <th>Yield (t/ha)</th>
            <th>Cost ($/ha)</th>
            <th>Net profit over time ($/ha)</th>
          </tr>
        </thead>
        <tbody>
    `;
    const body = rows.map(r => `
      <tr>
        <td>${escapeHtml(r.treatment)}</td>
        <td>${escapeHtml(r.plot_id)}</td>
        <td>${escapeHtml(r.replicate_id)}</td>
        <td class="num">${formatNum(r.yield_t_ha, 2)}</td>
        <td class="num">${formatNum(r.cost_per_ha, 0)}</td>
        <td class="num">${formatNum(r.net, 0)}</td>
      </tr>
    `).join("");

    wrap.innerHTML = `<div class="table-wrap">${head}${body}</tbody></table></div>`;
  }

  function renderPlainLanguage(analysis) {
    const box = $("plainLanguageSummary");
    if (!box) return;
    if (!analysis) {
      box.innerHTML = `<div class="small muted">Run analysis to see a summary.</div>`;
      return;
    }

    const ex = analysis.executive;
    const cautionHtml = ex.cautions.length ? `<div class="callout warning"><strong>Note</strong><ul>${ex.cautions.map(c => `<li>${escapeHtml(c)}</li>`).join("")}</ul></div>` : "";

    box.innerHTML = `
      <div class="callout success"><strong>${escapeHtml(ex.headline)}</strong><div>${escapeHtml(ex.paragraph)}</div></div>
      ${cautionHtml}
    `;

    $("chartNote").textContent = analysis.hasRep
      ? "Control baselines were calculated within replicate where replicate IDs exist."
      : "No replicate IDs detected. Comparisons use overall control averages.";
  }

  function renderChartNetProfit(analysis) {
    const canvas = $("chartNetProfit");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const w = canvas.width = canvas.clientWidth;
    const h = canvas.height = 260;

    ctx.clearRect(0, 0, w, h);

    if (!analysis || !analysis.treatments.length) {
      ctx.fillStyle = "#5b6773";
      ctx.font = "14px Arial";
      ctx.fillText("Run analysis to view chart.", 12, 28);
      return;
    }

    const data = analysis.treatments.slice(0, 10).map(t => ({ name: t.treatment, value: t.netProfit }));
    const max = Math.max(...data.map(d => d.value), 0);
    const min = Math.min(...data.map(d => d.value), 0);
    const range = (max - min) || 1;

    const padding = 28;
    const barW = Math.max(16, Math.floor((w - padding * 2) / data.length) - 10);

    // Axis
    ctx.strokeStyle = "#d6dee6";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padding, padding);
    ctx.lineTo(padding, h - padding);
    ctx.lineTo(w - padding, h - padding);
    ctx.stroke();

    // Zero line
    const zeroY = h - padding - ((0 - min) / range) * (h - padding * 2);
    ctx.strokeStyle = "#b8c6d3";
    ctx.beginPath();
    ctx.moveTo(padding, zeroY);
    ctx.lineTo(w - padding, zeroY);
    ctx.stroke();

    ctx.font = "12px Arial";
    ctx.fillStyle = "#1b1f23";

    data.forEach((d, i) => {
      const x = padding + i * (barW + 10) + 6;
      const barH = ((d.value - min) / range) * (h - padding * 2);
      const y = h - padding - barH;

      // bar
      ctx.fillStyle = d.value >= 0 ? "#1f6fb2" : "#b42318";
      ctx.fillRect(x, y, barW, barH);

      // label (truncate)
      ctx.fillStyle = "#1b1f23";
      const label = d.name.length > 14 ? d.name.slice(0, 12) + "…" : d.name;
      ctx.save();
      ctx.translate(x + barW / 2, h - padding + 14);
      ctx.rotate(-Math.PI / 6);
      ctx.textAlign = "center";
      ctx.fillText(label, 0, 0);
      ctx.restore();
    });

    // Y label
    ctx.fillStyle = "#5b6773";
    ctx.textAlign = "left";
    ctx.fillText("Net profit over time ($/ha)", padding, 16);
  }

  function renderChartPvBreakdown(analysis) {
    const canvas = $("chartPvBreakdown");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const w = canvas.width = canvas.clientWidth;
    const h = canvas.height = 260;
    ctx.clearRect(0, 0, w, h);

    if (!analysis || !analysis.treatments.length) {
      ctx.fillStyle = "#5b6773";
      ctx.font = "14px system-ui";
      ctx.fillText("Run analysis to view chart.", 12, 28);
      return;
    }

    const data = analysis.treatments.slice(0, 8).map(t => ({
      name: t.treatment,
      b: t.pvBenefits,
      c: t.pvCosts
    }));

    const maxAbs = Math.max(
      ...data.flatMap(d => [Math.abs(d.b), Math.abs(d.c)]),
      1
    );

    const padding = 30;
    const groupW = Math.max(38, Math.floor((w - padding * 2) / data.length));
    const barW = Math.max(10, Math.floor((groupW - 14) / 2));
    const plotH = h - padding * 2;

    // Axis
    ctx.strokeStyle = "#d6dee6";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padding, padding);
    ctx.lineTo(padding, h - padding);
    ctx.lineTo(w - padding, h - padding);
    ctx.stroke();

    const y0 = h - padding;
    ctx.font = "12px system-ui";
    ctx.fillStyle = "#5b6773";
    ctx.fillText("PV benefits and PV costs difference ($/ha)", padding, 16);

    data.forEach((d, i) => {
      const baseX = padding + i * groupW + 8;
      const bH = (Math.abs(d.b) / maxAbs) * plotH;
      const cH = (Math.abs(d.c) / maxAbs) * plotH;

      // Benefits
      ctx.fillStyle = "#1f6fb2";
      ctx.fillRect(baseX, y0 - bH, barW, bH);

      // Costs
      ctx.fillStyle = "#5b6773";
      ctx.fillRect(baseX + barW + 6, y0 - cH, barW, cH);

      // Labels
      const label = d.name.length > 12 ? d.name.slice(0, 10) + "…" : d.name;
      ctx.fillStyle = "#1b1f23";
      ctx.save();
      ctx.translate(baseX + groupW / 2 - 2, h - padding + 14);
      ctx.rotate(-Math.PI / 6);
      ctx.textAlign = "center";
      ctx.fillText(label, 0, 0);
      ctx.restore();
    });

    // Legend
    const lx = w - padding - 170;
    const ly = padding + 6;
    ctx.fillStyle = "#1f6fb2";
    ctx.fillRect(lx, ly, 10, 10);
    ctx.fillStyle = "#1b1f23";
    ctx.font = "12px system-ui";
    ctx.fillText("Benefits", lx + 14, ly + 10);
    ctx.fillStyle = "#5b6773";
    ctx.fillRect(lx + 82, ly, 10, 10);
    ctx.fillStyle = "#1b1f23";
    ctx.fillText("Costs", lx + 96, ly + 10);
  }

  function renderChartYieldCost(analysis) {
    const canvas = $("chartYieldCost");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const w = canvas.width = canvas.clientWidth;
    const h = canvas.height = 260;
    ctx.clearRect(0, 0, w, h);

    if (!analysis || !analysis.treatments.length) {
      ctx.fillStyle = "#5b6773";
      ctx.font = "14px system-ui";
      ctx.fillText("Run analysis to view chart.", 12, 28);
      return;
    }

    const points = analysis.treatments.slice(0, 18).map(t => ({
      name: t.treatment,
      x: t.meanCost,
      y: t.meanYield
    }));

    // Include control average
    if (Number.isFinite(analysis.overallControl?.cost) && Number.isFinite(analysis.overallControl?.yield)) {
      points.push({ name: analysis.settings.controlLabel || "Control", x: analysis.overallControl.cost, y: analysis.overallControl.yield, isControl: true });
    }

    const xs = points.map(p => p.x).filter(Number.isFinite);
    const ys = points.map(p => p.y).filter(Number.isFinite);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const pad = 34;
    const plotW = w - pad * 2;
    const plotH = h - pad * 2;

    const sx = (x) => pad + ((x - minX) / ((maxX - minX) || 1)) * plotW;
    const sy = (y) => h - pad - ((y - minY) / ((maxY - minY) || 1)) * plotH;

    // Axes
    ctx.strokeStyle = "#d6dee6";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad, pad);
    ctx.lineTo(pad, h - pad);
    ctx.lineTo(w - pad, h - pad);
    ctx.stroke();

    ctx.font = "12px system-ui";
    ctx.fillStyle = "#5b6773";
    ctx.fillText("Cost ($/ha)", w - pad - 70, h - 10);
    ctx.save();
    ctx.translate(12, pad + 60);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText("Yield (t/ha)", 0, 0);
    ctx.restore();

    points.forEach(p => {
      const x = sx(p.x);
      const y = sy(p.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      ctx.beginPath();
      ctx.arc(x, y, p.isControl ? 5 : 4, 0, Math.PI * 2);
      ctx.fillStyle = p.isControl ? "#b42318" : "#1f6fb2";
      ctx.fill();
      if (p.isControl) {
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    });
  }

  function renderChartYieldSpread(analysis) {
    const canvas = $("chartYieldSpread");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const w = canvas.width = canvas.clientWidth;
    const h = canvas.height = 260;
    ctx.clearRect(0, 0, w, h);

    if (!analysis || !analysis.treatments.length) {
      ctx.fillStyle = "#5b6773";
      ctx.font = "14px system-ui";
      ctx.fillText("Run analysis to view chart.", 12, 28);
      return;
    }

    const top = analysis.treatments.slice(0, 10);
    const series = top.map(t => {
      const ys = t.rows.map(r => r.yield_t_ha).filter(Number.isFinite);
      ys.sort((a, b) => a - b);
      const min = ys.length ? ys[0] : NaN;
      const max = ys.length ? ys[ys.length - 1] : NaN;
      return { name: t.treatment, min, max, mean: t.meanYield };
    }).filter(s => Number.isFinite(s.min) && Number.isFinite(s.max));

    const mins = series.map(s => s.min);
    const maxs = series.map(s => s.max);
    const minY = Math.min(...mins);
    const maxY = Math.max(...maxs);
    const pad = 34;
    const plotH = h - pad * 2;
    const step = Math.max(28, Math.floor((w - pad * 2) / (series.length || 1)));
    const sy = (y) => h - pad - ((y - minY) / ((maxY - minY) || 1)) * plotH;

    // Axes
    ctx.strokeStyle = "#d6dee6";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad, pad);
    ctx.lineTo(pad, h - pad);
    ctx.lineTo(w - pad, h - pad);
    ctx.stroke();

    ctx.fillStyle = "#5b6773";
    ctx.font = "12px system-ui";
    ctx.fillText("Yield spread (t/ha)", pad, 16);

    series.forEach((s, i) => {
      const x = pad + i * step + 12;
      const yMin = sy(s.min);
      const yMax = sy(s.max);
      const yMean = sy(s.mean);

      // range line
      ctx.strokeStyle = "#5b6773";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, yMax);
      ctx.lineTo(x, yMin);
      ctx.stroke();

      // mean dot
      ctx.fillStyle = "#1f6fb2";
      ctx.beginPath();
      ctx.arc(x, yMean, 4, 0, Math.PI * 2);
      ctx.fill();

      // label
      ctx.fillStyle = "#1b1f23";
      const label = s.name.length > 12 ? s.name.slice(0, 10) + "…" : s.name;
      ctx.save();
      ctx.translate(x, h - pad + 14);
      ctx.rotate(-Math.PI / 6);
      ctx.textAlign = "center";
      ctx.fillText(label, 0, 0);
      ctx.restore();
    });
  }

  function renderPlotsAll() {
    renderChartNetProfit(state.analysis);
    renderChartPvBreakdown(state.analysis);
    renderChartYieldCost(state.analysis);
    renderChartYieldSpread(state.analysis);
  }

  function buildAiPrompt(analysis) {
    if (!analysis) return "";
    const s = analysis.settings;
    const lines = [];
    lines.push("You are assisting a farmer and extension officer to interpret trial economic results.");
    lines.push("");
    lines.push("Tool settings:");
    lines.push(`- Grain price: $${formatMoney(s.pricePerTonne)}/t`);
    lines.push(`- Horizon: ${formatInt(s.years)} years`);
    lines.push(`- Yield benefit duration: ${formatInt(s.persistenceYears)} years`);
    lines.push(`- Discount rate: ${formatNum(s.discountRatePct, 1)}%`);
    lines.push(`- Reference control: ${s.controlLabel}`);
    lines.push("");
    lines.push("Data and validation notes:");
    lines.push(`- Rows loaded: ${analysis.audit.rowCount}`);
    lines.push(`- Usable rows for calculations: ${analysis.audit.usableRowCount}`);
    lines.push(`- Treatments analysed: ${analysis.audit.treatmentCount}`);
    lines.push(`- Data readiness: ${state.validation.readiness}`);
    if (state.validation.errors.length) lines.push(`- Errors: ${state.validation.errors.join(" | ")}`);
    if (state.validation.warnings.length) lines.push(`- Warnings: ${state.validation.warnings.join(" | ")}`);
    if (state.validation.notes.length) lines.push(`- Notes: ${state.validation.notes.join(" | ")}`);
    lines.push("");
    lines.push("Top ranked treatments (net profit over time, $/ha):");
    analysis.treatments.slice(0, 5).forEach((t, i) => {
      lines.push(`${i + 1}. ${t.treatment}: net ${formatNum(t.netProfit, 0)}, yield diff ${formatNum(t.meanYDiff, 2)} t/ha, cost diff ${formatNum(t.meanCDiff, 0)} $/ha`);
    });
    lines.push("");
    lines.push("Please produce:");
    lines.push("1) A plain language explanation suitable for farmers (one paragraph).");
    lines.push("2) A short list of what assumptions matter most (price, horizon, discount rate).");
    lines.push("3) Any cautions about data quality or indicative results.");
    lines.push("4) One practical next step to improve data quality if needed.");
    return lines.join("\n");
  }

  function buildExplainPromptForFarmers(analysis) {
    if (!analysis) return "";
    const lines = [];
    lines.push("Write an explanation for farmers in plain language.");
    lines.push("Avoid economic jargon. Be specific with numbers.");
    lines.push("");
    lines.push(buildAiPrompt(analysis));
    return lines.join("\n");
  }

  function openAiSite(which, promptText) {
    // Copy prompt then open a new window
    copyToClipboard(promptText).then(() => {
      makeToast("success", "Prompt copied", "A new window will open. Paste the prompt and press enter.");
      const url = which === "chatgpt" ? "https://chat.openai.com/" : "https://copilot.microsoft.com/";
      window.open(url, "_blank", "noopener");
    }).catch(() => {
      makeToast("warning", "Copy failed", "Copy the prompt manually from the AI prompt box.");
      const url = which === "chatgpt" ? "https://chat.openai.com/" : "https://copilot.microsoft.com/";
      window.open(url, "_blank", "noopener");
    });
  }

  function copyToClipboard(text) {
    const t = safeText(text);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(t);
    }
    // fallback
    return new Promise((resolve, reject) => {
      try {
        const ta = document.createElement("textarea");
        ta.value = t;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
        resolve();
      } catch (e) { reject(e); }
    });
  }

  function downloadTextFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime || "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function toTsv(headers, rows) {
    const esc = (v) => safeText(v).replace(/\t/g, " ").replace(/\r?\n/g, " ");
    const head = headers.map(esc).join("\t");
    const lines = rows.map(r => headers.map(h => esc(r[h])).join("\t"));
    return [head, ...lines].join("\n");
  }

  function toCsv(headers, rows) {
    const esc = (v) => {
      const s = safeText(v).replace(/\r?\n/g, " ");
      const needs = /[",\n]/.test(s);
      const out = s.replace(/"/g, "\"\"");
      return needs ? `"${out}"` : out;
    };
    const head = headers.map(esc).join(",");
    const lines = rows.map(r => headers.map(h => esc(r[h])).join(","));
    return [head, ...lines].join("\n");
  }

  function templateRows() {
    return [
      {
        plot_id: "1",
        replicate_id: "1",
        treatment_name: "Control practice",
        is_control: "TRUE",
        yield_t_ha: "",
        total_cost_per_ha: ""
      },
      {
        plot_id: "2",
        replicate_id: "1",
        treatment_name: "Treatment A",
        is_control: "FALSE",
        yield_t_ha: "",
        total_cost_per_ha: ""
      }
    ];
  }

  function downloadTemplateTsv() {
    const headers = [CANON.plot_id, CANON.replicate_id, CANON.treatment_name, CANON.is_control, CANON.yield_t_ha, CANON.total_cost_per_ha];
    const rows = templateRows();
    downloadTextFile("trial_data_template.tsv", toTsv(headers, rows), "text/tab-separated-values;charset=utf-8");
  }

  function downloadTemplateExcel() {
    // HTML table saved with .xls extension for broad compatibility
    const headers = [CANON.plot_id, CANON.replicate_id, CANON.treatment_name, CANON.is_control, CANON.yield_t_ha, CANON.total_cost_per_ha];
    const rows = templateRows();
    const th = headers.map(h => `<th>${escapeHtml(h)}</th>`).join("");
    const trs = rows.map(r => `<tr>${headers.map(h => `<td>${escapeHtml(r[h])}</td>`).join("")}</tr>`).join("");
    const html = `<!doctype html><html><head><meta charset="utf-8"></head><body><table border="1"><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table></body></html>`;
    downloadTextFile("trial_data_template.xls", html, "application/vnd.ms-excel");
  }

  function localValidateSelectedFile(file) {
    if (!file) return Promise.resolve(null);
    return readFileText(file).then(text => {
      const delimiter = detectDelimiter(text, file.name);
      const parsed = parseDelimited(text, delimiter);
      const mapping = buildHeaderMapping(parsed.headers);

      const mappingNotes = [];
      const missingCanon = [];
      REQUIRED_MIN.forEach(k => {
        if (!mapping[k]) missingCanon.push(k);
        else mappingNotes.push(`Mapped "${mapping[k]}" to "${k}".`);
      });

      const sample = parsed.rows.slice(0, 50);
      const issues = [];
      const warnings = [];

      if (missingCanon.length) {
        issues.push(`Missing required columns: ${missingCanon.join(", ")}.`);
        issues.push(`Fix example: rename your yield column to "${CANON.yield_t_ha}" and your cost column to "${CANON.total_cost_per_ha}".`);
      }

      const ci = detectCommonIssues(parsed.headers, sample);
      issues.push(...ci.issues);
      warnings.push(...ci.warnings);

      // Check control flag content
      if (mapping[CANON.is_control]) {
        const vals = sample.map(r => parseBooleanLoose(r[mapping[CANON.is_control]])).filter(v => v !== null);
        if (!vals.length) warnings.push(`The control flag column "${mapping[CANON.is_control]}" has no TRUE or FALSE values in the first rows. Mark at least one control row as TRUE.`);
      }

      return { delimiter, headers: parsed.headers, mapping, sampleRows: sample, issues, warnings, mappingNotes };
    });
  }

  function readFileText(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("File read failed"));
      reader.readAsText(file);
    });
  }

  function loadDataFromText(text, fileName, delimiterOverride) {
    const delimiter = delimiterOverride || detectDelimiter(text, fileName);
    const parsed = parseDelimited(text, delimiter);
    state.delimiter = delimiter;
    state.rawText = text;
    state.originalHeaders = parsed.headers.slice();
    state.mapping = buildHeaderMapping(parsed.headers);

    // Ensure required mapped, if not then validation should be red but still load preview for basic use after mapping accept
    const missing = REQUIRED_MIN.filter(k => !state.mapping[k]);
    if (missing.length) {
      state.rows = [];
      state.cleanedHeaders = parsed.headers.slice();
      state.validation = {
        ok: false,
        errors: [`Missing required column(s): ${missing.join(", ")}.`],
        warnings: [],
        notes: ["Use “Validate file locally” to see mapping suggestions."],
        readiness: "red"
      };
      state.fileName = fileName || "Uploaded file";
      state.uploadedAtISO = new Date().toISOString();
      updateSnapshot();
      populateControlChoice();
      updateAssumptionsBox();
      updateReadinessUI();
      updateIndicativeBadge();
      updatePreviewPanel();
      updateResultsStatus("Data loaded with missing required columns. Fix mapping before analysis.");
      updateButtonsEnabled();
      return;
    }

    const cleaned = applyMapping(parsed.rows, state.mapping);

    state.rows = cleaned;
    state.cleanedHeaders = Array.from(new Set([...parsed.headers, ...Object.values(CANON)]));

    const v = validateCleanedRows(cleaned);
    state.validation = {
      ok: v.errors.length === 0,
      errors: v.errors,
      warnings: v.warnings,
      notes: v.notes,
      readiness: v.readiness
    };

    state.fileName = fileName || "Uploaded file";
    state.uploadedAtISO = new Date().toISOString();

    // Default control choice from detected
    populateControlChoice();
    updateAssumptionsBox();
    updateSnapshot();
    updateReadinessUI();
    updateIndicativeBadge();
    updatePreviewPanel();

    // Clear old analysis
    state.analysis = null;
    updateButtonsEnabled();
    renderLeaderboard(null);
    renderComparisonTable(null);
    renderReplicationView(null);
    renderPlainLanguage(null);
    renderChartNetProfit(null);

    if (state.validation.ok) {
      makeToast("success", "Data uploaded successfully", "Next: review results.");
      updateResultsStatus("Data uploaded. Click “Run analysis”.");
      setTab("resultsTab");
    } else {
      makeToast(state.validation.errors.length ? "danger" : "warning", "Data loaded with issues", "Review the preview panel for fixes.");
      updateResultsStatus("Data loaded. Fix issues on Data upload tab, then run analysis.");
    }
  }

  function applySettingsFromInputs() {
    state.settings.pricePerTonne = Number($("pricePerTonne").value || 0);
    state.settings.years = clampInt($("years").value, 1, 40);
    state.settings.persistenceYears = clampInt($("persistenceYears").value, 1, 40);
    state.settings.discountRatePct = Number($("discountRate").value || 0);
    state.settings.controlLabel = $("controlChoice").value || state.settings.controlLabel;

    updateAssumptionsBox();
    makeToast("success", "Settings applied", "Go to Results and run the analysis.");
  }

  function suggestSettingsFromCoach() {
    const out = $("coachOutput");
    const desiredControl = safeText($("coachControl").value).trim();
    const desiredH = clampInt($("coachHorizon").value, 1, 40);
    const units = $("coachUnits").value;
    const costs = $("coachCosts").value;

    const suggestions = [];
    if (desiredH) suggestions.push(`Set horizon to ${desiredH} years.`);
    if (units === "kg") suggestions.push("Yield looks like kilograms per hectare. Convert to tonnes per hectare by dividing by 1000 before upload.");
    if (units === "unsure") suggestions.push("If yields are larger than 50, they are likely kilograms per hectare.");
    if (costs === "establishment") suggestions.push("This tool uses total cost per hectare. Combine establishment and annual costs into a single total per year for each row.");
    if (desiredControl) suggestions.push(`After upload, choose "${desiredControl}" as the reference control if it appears in your control rows.`);

    $("years").value = String(desiredH);
    $("persistenceYears").value = String(desiredH);

    out.textContent = suggestions.length ? suggestions.join(" ") : "No suggestions available.";
    makeToast("success", "Scenario coaching", "Suggestions added. Apply settings when ready.");
  }

  function buildAskTheToolAnswer(question) {
    const q = safeText(question).trim().toLowerCase();
    const hasData = state.rows.length > 0;

    if (!hasData) return "No data are loaded. Load example data or upload a file on the Data upload tab.";
    if (q.includes("leaderboard") || q.includes("empty")) {
      if (state.validation.errors.length) return `The leaderboard is empty because the file has errors: ${state.validation.errors.join(" ")}`;
      if (!state.analysis) return "The leaderboard is empty because analysis has not been run. Click Run analysis on the Results tab.";
      if (!state.analysis.treatments.length) return "No treatments were found after filtering. Check that treatment_name is filled and at least one non control row exists.";
      return "The leaderboard is shown. If you cannot see it, scroll on the Results tab and check your browser zoom.";
    }
    if (q.includes("control")) {
      const controls = state.rows.filter(r => r[CANON.is_control] === true).length;
      if (!controls) return `No control rows are marked. In the "${CANON.is_control}" column, set TRUE on at least one row.`;
      return `Control rows detected: ${controls}. Choose the reference control on the Assumptions tab.`;
    }
    if (q.includes("upload") || q.includes("load")) {
      if (state.validation.errors.length) return `Upload succeeded but the file has errors. Fix: ${state.validation.errors[0]}`;
      return "Upload succeeded. Next step is to run analysis on the Results tab.";
    }
    return "I can help with: why the leaderboard is empty, control selection, upload issues, and what the next step is. Ask one of those questions.";
  }

  function renderAssumptionsToAiBox() {
    const ta = $("aiBriefing");
    if (!ta) return;
    ta.value = state.analysis ? buildAiPrompt(state.analysis) : "";
  }

  function renderExecutivePromptToHiddenBox() {
    const ta = $("explainPrompt");
    if (!ta) return;
    ta.value = state.analysis ? buildExplainPromptForFarmers(state.analysis) : "";
  }

  function exportCleanedTsv() {
    const headers = [CANON.plot_id, CANON.replicate_id, CANON.treatment_name, CANON.is_control, CANON.yield_t_ha, CANON.total_cost_per_ha];
    const rows = state.rows.map(r => {
      const o = {};
      headers.forEach(h => { o[h] = (r[h] === null || r[h] === undefined) ? "" : (typeof r[h] === "boolean" ? (r[h] ? "TRUE" : "FALSE") : r[h]); });
      return o;
    });
    downloadTextFile("cleaned_data.tsv", toTsv(headers, rows), "text/tab-separated-values;charset=utf-8");
  }

  function exportSummaryCsv() {
    const a = state.analysis;
    if (!a) return;
    const headers = ["rank", "treatment", "replicates", "yield_t_ha", "cost_per_ha", "yield_diff_t_ha", "cost_diff_per_ha", "pv_benefits_per_ha", "pv_costs_per_ha", "net_profit_per_ha"];
    const rows = a.table.map(r => ({
      rank: r.rank,
      treatment: r.treatment,
      replicates: r.replicates,
      yield_t_ha: formatNum(r.yield_t_ha, 2),
      cost_per_ha: formatNum(r.cost_per_ha, 0),
      yield_diff_t_ha: formatNum(r.yield_diff, 2),
      cost_diff_per_ha: formatNum(r.cost_diff, 0),
      pv_benefits_per_ha: formatNum(r.pv_benefits, 0),
      pv_costs_per_ha: formatNum(r.pv_costs, 0),
      net_profit_per_ha: formatNum(r.net_profit, 0)
    }));
    downloadTextFile("treatment_summary.csv", toCsv(headers, rows), "text/csv;charset=utf-8");
  }

  function exportComparisonCsv() {
    const a = state.analysis;
    if (!a) return;
    // same as summary but include bcr
    const headers = ["rank", "treatment", "replicates", "yield_diff_t_ha", "cost_diff_per_ha", "pv_benefits_per_ha", "pv_costs_per_ha", "net_profit_per_ha"];
    const rows = a.table.map(r => ({
      rank: r.rank,
      treatment: r.treatment,
      replicates: r.replicates,
      yield_diff_t_ha: formatNum(r.yield_diff, 2),
      cost_diff_per_ha: formatNum(r.cost_diff, 0),
      pv_benefits_per_ha: formatNum(r.pv_benefits, 0),
      pv_costs_per_ha: formatNum(r.pv_costs, 0),
      net_profit_per_ha: formatNum(r.net_profit, 0)
    }));
    downloadTextFile("comparison_table.csv", toCsv(headers, rows), "text/csv;charset=utf-8");
  }

  function exportWordReport() {
    const a = state.analysis;
    if (!a) return;

    const s = a.settings;
    const audit = a.audit;
    const ex = a.executive;

    const top5 = a.treatments.slice(0, 5).map((t, i) => `
      <tr>
        <td>${i + 1}</td>
        <td>${escapeHtml(t.treatment)}</td>
        <td style="text-align:right">${t.n}</td>
        <td style="text-align:right">${formatNum(t.meanYDiff, 2)}</td>
        <td style="text-align:right">${formatNum(t.meanCDiff, 0)}</td>
        <td style="text-align:right"><strong>${formatNum(t.netProfit, 0)}</strong></td>
      </tr>
    `).join("");

    const notes = []
    if (state.validation.readiness === "amber") notes.push("Some values are missing on some rows, so results are indicative.");
    if (state.validation.warnings.length) notes.push(...state.validation.warnings);

    const html = `
<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>Trial economic comparison report</title>
<style>
  body{font-family:Arial,Helvetica,sans-serif;color:#1b1f23;line-height:1.45}
  h1{font-size:20px;margin:0 0 8px}
  h2{font-size:16px;margin:18px 0 8px}
  p{margin:0 0 8px}
  .box{border:1px solid #d6dee6;border-radius:10px;padding:10px;margin:10px 0}
  table{border-collapse:collapse;width:100%}
  th,td{border:1px solid #d6dee6;padding:8px;font-size:12px}
  th{background:#f1f6fb;text-align:left}
  .muted{color:#5b6773}
</style>
</head>
<body>
  <h1>Executive summary</h1>
  <div class="box">
    <p><strong>${escapeHtml(ex.headline)}</strong></p>
    <p>${escapeHtml(ex.paragraph)}</p>
    ${notes.length ? `<p><strong>Notes:</strong> ${escapeHtml(notes.join(" "))}</p>` : ""}
  </div>

  <h2>Top ranked treatments</h2>
  <table>
    <thead>
      <tr>
        <th>Rank</th><th>Treatment</th><th>Replicates</th><th>Yield diff (t/ha)</th><th>Cost diff ($/ha)</th><th>Net profit over time ($/ha)</th>
      </tr>
    </thead>
    <tbody>${top5}</tbody>
  </table>

  <h2>How the tool calculated results</h2>
  <div class="box">
    <p>Step 1: For each treatment row, the tool finds the matching control baseline. If replicate IDs are provided, the control baseline is calculated within the same replicate. Otherwise, the baseline uses the overall control average.</p>
    <p>Step 2: The tool calculates yield difference (t/ha) and cost difference ($/ha) relative to the control baseline.</p>
    <p>Step 3: Annual benefit difference is yield difference multiplied by grain price. This is converted to present value using the discount rate and the number of years that yield change lasts.</p>
    <p>Step 4: Cost difference is converted to present value using the discount rate and the analysis horizon.</p>
    <p>Step 5: Net profit over time equals present value benefits minus present value costs. Treatments are ranked by net profit over time.</p>
  </div>

  <h2>Assumptions used</h2>
  <div class="box">
    <p>Grain price: $${formatMoney(s.pricePerTonne)}/t<br>
    Horizon: ${formatInt(s.years)} years<br>
    Yield benefit duration: ${formatInt(s.persistenceYears)} years<br>
    Discount rate: ${formatNum(s.discountRatePct, 1)}%<br>
    Reference control: ${escapeHtml(s.controlLabel)}</p>
  </div>

  <h2>Audit trail</h2>
  <div class="box muted">
    <p>File name: ${escapeHtml(audit.fileName)}<br>
    Upload timestamp: ${escapeHtml(audit.uploadedAtISO || "")}<br>
    Rows loaded: ${audit.rowCount}<br>
    Usable rows: ${audit.usableRowCount}<br>
    Treatments analysed: ${audit.treatmentCount}<br>
    Tool version: ${escapeHtml(audit.toolVersion)}</p>
  </div>
</body>
</html>`;

    downloadTextFile("trial_economic_report.doc", html, "application/msword");
  }

  function renderResultsAll() {
    renderLeaderboard(state.analysis);
    renderComparisonTable(state.analysis);
    renderReplicationView(state.analysis);
    renderPlainLanguage(state.analysis);
    renderPlotsAll();
    renderAssumptionsToAiBox();
    renderExecutivePromptToHiddenBox();
    updateButtonsEnabled();
  }

  function onRunAnalysisClicked() {
    state.analysis = runAnalysis();
    if (state.analysis) {
      renderResultsAll();
      makeToast("success", "Analysis complete", "Review the leaderboard and charts. Exports are ready.");
      updateResultsStatus("Analysis complete. You can export results on the Exports and AI tab.");
      setTab("resultsTab");
    }
  }

  function resetAll() {
    // Keep example data loaded after reset to avoid blank tool
    makeToast("success", "Reset", "Reloading example data.");
    loadExampleData(true);
    setTab("homeTab");
  }

  function loadExampleData(silent) {
    fetch(EXAMPLE_FILE, { cache: "no-store" })
      .then(r => r.text())
      .then(text => {
        if (!silent) makeToast("success", "Example data loaded", "Go to Results and run the analysis.");
        loadDataFromText(text, "Example data", "\t");
        // Auto switch to results
        updateResultsStatus("Example data loaded. Click “Run analysis”.");
      })
      .catch(() => {
        makeToast("danger", "Example load failed", "The example dataset could not be loaded.");
      });
  }

  function initTabs() {
    qsa(".tab").forEach(btn => {
      btn.addEventListener("click", () => setTab(btn.getAttribute("data-tab")));
    });
  }

  function initEventHandlers() {
    $("btnDownloadTemplateTsv").addEventListener("click", downloadTemplateTsv);
    $("btnDownloadTemplateExcel").addEventListener("click", downloadTemplateExcel);

    $("btnValidateLocal").addEventListener("click", () => {
      const file = $("fileInput").files[0];
      if (!file) { makeToast("warning", "No file selected", "Choose a TSV or CSV file first."); return; }
      localValidateSelectedFile(file).then(res => {
        state.lastLocalCheck = res;
        updateFixPanel(res);
        if (res.issues.length) {
          makeToast("warning", "Validation found issues", "Review suggested fixes, then accept mapping.");
        } else {
          makeToast("success", "Validation passed", "You can upload and run the analysis.");
        }
        $("btnAcceptMapping").disabled = false;
      }).catch(() => makeToast("danger", "Validation failed", "Check the file and try again."));
    });

    $("btnAcceptMapping").addEventListener("click", () => {
      const file = $("fileInput").files[0];
      if (!file) { makeToast("warning", "No file selected", "Choose a TSV or CSV file first."); return; }
      // Use local check mapping if exists, otherwise default mapping
      readFileText(file).then(text => {
        const del = detectDelimiter(text, file.name);
        loadDataFromText(text, file.name, del);
        $("btnDownloadCleaned").disabled = false;
      }).catch(() => makeToast("danger", "Upload failed", "Check the file and try again."));
    });

    $("btnUpload").addEventListener("click", () => {
      const file = $("fileInput").files[0];
      if (!file) { makeToast("warning", "No file selected", "Choose a TSV or CSV file first."); return; }
      readFileText(file).then(text => {
        const del = detectDelimiter(text, file.name);
        // Preview mapping first, but do load
        loadDataFromText(text, file.name, del);
        $("btnDownloadCleaned").disabled = false;
      }).catch(() => makeToast("danger", "Upload failed", "Check the file and try again."));
    });

    $("btnDownloadCleaned").addEventListener("click", exportCleanedTsv);

    $("applyScenario").addEventListener("click", applySettingsFromInputs);
    $("btnCoachApply").addEventListener("click", suggestSettingsFromCoach);

    $("btnRunAnalysis").addEventListener("click", onRunAnalysisClicked);

    $("btnExplainForFarmers").addEventListener("click", () => {
      if (!state.analysis) { makeToast("warning", "No analysis", "Run the analysis first."); return; }
      const prompt = buildExplainPromptForFarmers(state.analysis);
      $("aiBriefing").value = prompt;
      makeToast("success", "Prompt ready", "Use Open in ChatGPT or Open in Copilot.");
    });

    $("btnOpenChatgpt").addEventListener("click", () => {
      if (!state.analysis) { makeToast("warning", "No analysis", "Run the analysis first."); return; }
      openAiSite("chatgpt", buildExplainPromptForFarmers(state.analysis));
    });
    $("btnOpenCopilot").addEventListener("click", () => {
      if (!state.analysis) { makeToast("warning", "No analysis", "Run the analysis first."); return; }
      openAiSite("copilot", buildExplainPromptForFarmers(state.analysis));
    });

    $("btnCopyAiPrompt").addEventListener("click", () => {
      const t = $("aiBriefing").value;
      if (!t) { makeToast("warning", "Nothing to copy", "Run analysis first."); return; }
      copyToClipboard(t).then(() => makeToast("success", "Copied", "Paste into your AI tool."));
    });
    $("btnOpenAiChatgpt").addEventListener("click", () => openAiSite("chatgpt", $("aiBriefing").value));
    $("btnOpenAiCopilot").addEventListener("click", () => openAiSite("copilot", $("aiBriefing").value));

    $("btnAsk").addEventListener("click", () => {
      const q = $("askInput").value;
      $("askOutput").innerHTML = `<div class="callout info"><strong>Answer</strong><div>${escapeHtml(buildAskTheToolAnswer(q))}</div></div>`;
    });

    $("btnExportCleanedTsv").addEventListener("click", exportCleanedTsv);
    $("btnExportSummaryCsv").addEventListener("click", exportSummaryCsv);
    $("btnExportComparisonCsv").addEventListener("click", exportComparisonCsv);
    $("btnExportWord").addEventListener("click", exportWordReport);

    $("btnLoadExample").addEventListener("click", () => loadExampleData(false));
    $("btnResetAll").addEventListener("click", resetAll);

    $("controlChoice").addEventListener("change", () => {
      state.settings.controlLabel = $("controlChoice").value;
      updateAssumptionsBox();
      makeToast("success", "Control updated", "Run analysis again to refresh results.");
      state.analysis = null;
      updateButtonsEnabled();
    });
  }

  function init() {
    // Set version
    $("versionTag").textContent = `Version ${TOOL_VERSION}`;

    initTabs();
    initTooltips();
    initEventHandlers();

    // Defaults from inputs
    state.settings.pricePerTonne = Number($("pricePerTonne").value || 500);
    state.settings.years = clampInt($("years").value || 10, 1, 40);
    state.settings.persistenceYears = clampInt($("persistenceYears").value || 10, 1, 40);
    state.settings.discountRatePct = Number($("discountRate").value || 5);

    updateAssumptionsBox();

    // Load example data automatically
    loadExampleData(true);
    updateResultsStatus("Example data loaded. Click “Run analysis”.");
  }

  document.addEventListener("DOMContentLoaded", init);
})();
