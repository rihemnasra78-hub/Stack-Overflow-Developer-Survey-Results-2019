/*
 * DATA SETUP — change sourceUrl and the field names below to match your file.
 * Put the CSV/JSON inside data/ (for example data/data.csv), then open index.html
 * with VS Code Live Server. CSV headers are case-sensitive and must match exactly.
 */
const CONFIG = {
  sourceUrl: "data/data.csv",
  format: "auto", // "auto", "csv", or "json"
  description: "2019 developer survey summary by country and employment status. Value shows professional coding years, score shows weekly work hours, and date is the year respondents first visited Stack Overflow. Respondent IDs and compensation fields were excluded.",
  columns: {
    name: "name",
    category: "category",
    value: "value",
    score: "score",
    date: "date"
  },
  pageSize: 10,
  chartCategoryLimit: 7
};

const state = {
  rows: [],
  headers: [],
  metrics: [],
  page: 1,
  charts: {},
  loadedAt: null,
  range: { min: null, max: null },
  explorerMetric: null,
  analyticsMetric: null
};

const COLORS = ["#9d7bff", "#51d8e8", "#f07cc4", "#64d9ad", "#f3bd72", "#7396ff", "#ec7d83", "#70c9a8"];
const $ = (selector) => document.querySelector(selector);

function isMissing(value) {
  return value == null || String(value).trim() === "" || /^(na|n\/a|null|none|nan|-)$/i.test(String(value).trim());
}

function parseNumeric(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (isMissing(value)) return null;
  let text = String(value).trim().replace(/[\s,$€£¥%]/g, "");
  const isParenthesized = /^\(.*\)$/.test(text);
  if (isParenthesized) text = text.slice(1, -1);
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) return null;
  const number = Number(text);
  if (!Number.isFinite(number)) return null;
  return isParenthesized ? -number : number;
}

function parseCsv(text) {
  const source = text.replace(/^\uFEFF/, "");
  const records = [];
  let headers = null;
  let row = [];
  let cell = "";
  let quoted = false;

  function finishRow() {
    row.push(cell);
    cell = "";
    if (!row.some((item) => item.trim() !== "")) {
      row = [];
      return;
    }
    if (!headers) {
      headers = row.map((header) => header.trim());
      if (headers.some((header) => !header)) throw new Error("Every CSV column needs a non-empty header.");
      if (new Set(headers).size !== headers.length) throw new Error("The CSV contains duplicate column names. Rename them so each header is unique.");
    } else {
      records.push(Object.fromEntries(headers.map((header, index) => [header, row[index] ?? ""])));
    }
    row = [];
  }

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted) {
      if (character === '"' && source[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        cell += character;
      }
    } else if (character === '"' && cell.length === 0) {
      quoted = true;
    } else if (character === ",") {
      row.push(cell);
      cell = "";
    } else if (character === "\n" || character === "\r") {
      finishRow();
      if (character === "\r" && source[index + 1] === "\n") index += 1;
    } else {
      cell += character;
    }
  }
  if (quoted) throw new Error("The CSV contains a quoted field that was not closed.");
  if (cell.length || row.length) {
    finishRow();
  }
  if (!headers || !records.length) throw new Error("The CSV must include a header row and at least one data row.");
  return { headers, records };
}

function parseJson(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`The JSON file could not be parsed: ${error.message}`);
  }
  const records = Array.isArray(parsed) ? parsed : parsed && Array.isArray(parsed.data) ? parsed.data : null;
  if (!records || records.length === 0 || !records.every((record) => record && typeof record === "object" && !Array.isArray(record))) {
    throw new Error("JSON must contain an array of records, either at the root or in a \"data\" property.");
  }
  const headers = [...new Set(records.flatMap((record) => Object.keys(record)))];
  return { headers, records };
}

function parseDate(value) {
  if (isMissing(value)) return null;
  const text = String(value).trim();
  if (/^\d{4}$/.test(text)) return { period: text, sortKey: Number(text) };
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  const year = parsed.getUTCFullYear();
  const month = String(parsed.getUTCMonth() + 1).padStart(2, "0");
  return { period: `${year}-${month}`, sortKey: year * 100 + Number(month) };
}

function fieldExists(headers, fieldName) {
  return Boolean(fieldName) && headers.includes(fieldName);
}

function normalizeDataset(dataset) {
  const headers = dataset.headers.map((header) => String(header).trim());
  const missingRequired = ["name", "category"].filter((key) => !fieldExists(headers, CONFIG.columns[key]));
  const numericKeys = ["value", "score"].filter((key) => fieldExists(headers, CONFIG.columns[key]));
  if (missingRequired.length) {
    const missingNames = missingRequired.map((key) => `${key} (${CONFIG.columns[key]})`).join(", ");
    throw new Error(`Required column mapping not found: ${missingNames}. Change CONFIG.columns in dashboard.js. Available columns: ${headers.join(", ")}`);
  }
  if (!numericKeys.length) {
    throw new Error(`At least one numeric column must be mapped as value or score. Available columns: ${headers.join(", ")}`);
  }
  if (!dataset.records.length) throw new Error("The dataset has no records.");

  const metricFields = Object.fromEntries(numericKeys.map((key) => [key, CONFIG.columns[key]]));
  const mappedDate = fieldExists(headers, CONFIG.columns.date) ? CONFIG.columns.date : null;
  const rows = dataset.records.map((source, index) => {
    const dateRaw = mappedDate ? source[mappedDate] : "";
    const normalized = {
      id: index,
      name: isMissing(source[CONFIG.columns.name]) ? "(Unnamed)" : String(source[CONFIG.columns.name]).trim(),
      category: isMissing(source[CONFIG.columns.category]) ? "Unspecified" : String(source[CONFIG.columns.category]).trim(),
      value: metricFields.value ? parseNumeric(source[metricFields.value]) : null,
      score: metricFields.score ? parseNumeric(source[metricFields.score]) : null,
      dateRaw: isMissing(dateRaw) ? "" : String(dateRaw).trim(),
      date: mappedDate ? parseDate(dateRaw) : null,
      source
    };
    return normalized;
  });

  const metrics = ["value", "score"].filter((key) => metricFields[key] && rows.some((row) => row[key] !== null));
  if (!metrics.length) {
    throw new Error(`The mapped numeric columns (${numericKeys.map((key) => CONFIG.columns[key]).join(", ")}) contain no usable numeric values.`);
  }
  return { headers, rows, metrics, metricFields, hasDate: Boolean(mappedDate) };
}

function metricLabel(metric) {
  return CONFIG.columns[metric] || metric;
}

function primaryMetric() {
  return state.metrics.includes("score") ? "score" : state.metrics[0];
}

function formatNumber(number, options = {}) {
  if (!Number.isFinite(number)) return "—";
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2, ...options }).format(number);
}

function formatDate(raw) {
  if (!raw) return "—";
  return raw;
}

function setLoading(show, message) {
  const overlay = $("#loadingOverlay");
  overlay.classList.toggle("is-hidden", !show);
  if (message) overlay.querySelector("p").textContent = message;
}

function setStatus(text, status) {
  const element = $("#datasetStatus");
  element.classList.toggle("is-ready", status === "ready");
  element.classList.toggle("is-error", status === "error");
  element.lastChild.textContent = text;
}

function showError(message) {
  $("#loadError").hidden = false;
  $("#errorMessage").textContent = message;
  setStatus("Dataset unavailable", "error");
}

function hideError() {
  $("#loadError").hidden = true;
}

async function loadDataset() {
  hideError();
  setLoading(true, "Loading and processing your dataset…");
  setStatus("Connecting to data", "loading");
  try {
    const response = await fetch(CONFIG.sourceUrl, { cache: "no-store" });
    if (!response.ok) {
      if (response.status === 404) throw new Error(`Could not find ${CONFIG.sourceUrl}. Add your CSV/JSON file to the data folder, update CONFIG.sourceUrl in dashboard.js, then reload with Live Server.`);
      throw new Error(`Could not load ${CONFIG.sourceUrl} (HTTP ${response.status}). Check the file path and try again.`);
    }
    const text = await response.text();
    const extension = CONFIG.sourceUrl.split("?")[0].split(".").pop().toLowerCase();
    const format = CONFIG.format === "auto" ? (extension === "json" ? "json" : "csv") : CONFIG.format;
    const parsed = format === "json" ? parseJson(text) : format === "csv" ? parseCsv(text) : null;
    if (!parsed) throw new Error('CONFIG.format must be "auto", "csv", or "json".');
    const normalized = normalizeDataset(parsed);
    state.rows = normalized.rows;
    state.headers = normalized.headers;
    state.metrics = normalized.metrics;
    state.metricFields = normalized.metricFields;
    state.hasDate = normalized.hasDate;
    state.loadedAt = new Date();
    state.page = 1;
    state.explorerMetric = primaryMetric();
    state.analyticsMetric = primaryMetric();
    updateDashboard();
    hideError();
    setStatus(`${formatNumber(state.rows.length)} records loaded`, "ready");
  } catch (error) {
    state.rows = [];
    state.headers = [];
    state.metrics = [];
    state.metricFields = {};
    state.hasDate = false;
    clearDashboard();
    showError(error instanceof Error ? error.message : "An unexpected data loading error occurred.");
  } finally {
    setLoading(false);
  }
}

function clearDashboard() {
  for (const chart of Object.values(state.charts)) chart.destroy();
  state.charts = {};
  state.page = 1;
  state.range = { min: null, max: null };
  state.explorerMetric = null;
  state.analyticsMetric = null;
  $("#totalRecords").textContent = "—";
  $("#averageValue").textContent = "—";
  $("#averageCaption").textContent = "Waiting for numeric data";
  $("#topItem").textContent = "—";
  $("#topItemCaption").textContent = "Highest average in the selected metric";
  $("#categoryCount").textContent = "—";
  $("#recordsCaption").textContent = "Rows in the loaded dataset";
  $("#topItemsBody").replaceChildren(makeEmptyRow(5, "Add a dataset to see ranked items."));
  $("#explorerBody").replaceChildren(makeEmptyRow(5, "Load a dataset to browse its records."));
  $("#explorerResultCount").textContent = "— records";
  $("#pageInfo").textContent = "Page — of —";
  $("#previousPage").disabled = true;
  $("#nextPage").disabled = true;
  populateSelect($("#categoryFilter"), [{ value: "", label: "All categories" }], "");
  populateSelect($("#explorerMetric"), [], "");
  populateSelect($("#analyticsMetric"), [], "");
  $("#minRange").disabled = true;
  $("#maxRange").disabled = true;
  $("#rangeOutput").textContent = "No numeric values";
  $("#aboutRecordCount").textContent = "—";
  $("#dataLoadedAt").textContent = "—";
  $("#columnList").replaceChildren(createTextElement("span", "column-chip muted-chip", "Waiting for data"));
  $("#insightList").replaceChildren(createTextElement("p", "insight-item", "Load a dataset to generate data-driven summaries."));
  for (const id of ["overviewTrendEmpty", "distributionEmpty", "analyticsTrendEmpty", "categoryChartEmpty", "relationshipEmpty"]) {
    const empty = document.getElementById(id);
    empty.hidden = false;
    empty.textContent = "Load data to display this visualization.";
  }
  $("#distributionLegend").replaceChildren();
}

function createTextElement(tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

function makeEmptyRow(columnCount, message) {
  const row = document.createElement("tr");
  const cell = createTextElement("td", "empty-cell", message);
  cell.colSpan = columnCount;
  row.append(cell);
  return row;
}

function getMetricValues(metric) {
  return state.rows.map((row) => row[metric]).filter(Number.isFinite);
}

function mean(values) {
  if (!values.length) return null;
  return values.reduce((total, value) => total + value, 0) / values.length;
}

function median(values) {
  if (!values.length) return null;
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
}

function getTopItems(metric, limit = 5) {
  const grouped = new Map();
  for (const row of state.rows) {
    if (row[metric] === null) continue;
    const key = JSON.stringify([row.name, row.category]);
    if (!grouped.has(key)) grouped.set(key, { name: row.name, category: row.category, values: [] });
    grouped.get(key).values.push(row[metric]);
  }
  return [...grouped.values()]
    .map((item) => ({ ...item, average: mean(item.values), count: item.values.length }))
    .sort((a, b) => b.average - a.average || b.count - a.count)
    .slice(0, limit);
}

function populateSelect(select, options, selected) {
  select.replaceChildren();
  for (const item of options) {
    const option = document.createElement("option");
    option.value = item.value;
    option.textContent = item.label;
    select.append(option);
  }
  if (options.some((item) => item.value === selected)) select.value = selected;
}

function setupControls() {
  const metricOptions = state.metrics.map((metric) => ({ value: metric, label: metricLabel(metric) }));
  populateSelect($("#explorerMetric"), metricOptions, state.explorerMetric);
  populateSelect($("#analyticsMetric"), metricOptions, state.analyticsMetric);
  $("#valueColumnHeading").textContent = state.metricFields.value || "Value";
  $("#scoreColumnHeading").textContent = state.metricFields.score || "Score";
  $("#datasetFileLabel").textContent = CONFIG.sourceUrl;
  $("#aboutSourceFile").textContent = CONFIG.sourceUrl;
  $("#datasetDescription").textContent = CONFIG.description;
  $("#topTableMetric").textContent = metricLabel(primaryMetric());
  const mapping = $("#mappingList");
  mapping.replaceChildren(...["name", "category", "value", "score", "date"].map((key) => {
    const row = document.createElement("div");
    const term = createTextElement("dt", "", key);
    const detail = createTextElement("dd", "", CONFIG.columns[key] || "not mapped");
    row.append(term, detail);
    return row;
  }));
  const categories = [...new Set(state.rows.map((row) => row.category))].sort((a, b) => a.localeCompare(b));
  populateSelect($("#categoryFilter"), [{ value: "", label: "All categories" }, ...categories.map((category) => ({ value: category, label: category }))], "");
  setupRange();
}

function setupRange() {
  const metric = state.explorerMetric;
  const values = getMetricValues(metric);
  const minInput = $("#minRange");
  const maxInput = $("#maxRange");
  if (!values.length) {
    minInput.disabled = true;
    maxInput.disabled = true;
    $("#rangeOutput").textContent = "No numeric values";
    state.range = { min: null, max: null };
    return;
  }
  let dataMin = Infinity;
  let dataMax = -Infinity;
  for (const value of values) {
    if (value < dataMin) dataMin = value;
    if (value > dataMax) dataMax = value;
  }
  const rangeMax = dataMax === dataMin ? dataMin + 1 : dataMax;
  minInput.min = String(dataMin);
  minInput.max = String(rangeMax);
  maxInput.min = String(dataMin);
  maxInput.max = String(rangeMax);
  minInput.step = maxInput.step = String((rangeMax - dataMin) / 100 || 1);
  minInput.value = String(dataMin);
  maxInput.value = String(dataMax);
  minInput.disabled = false;
  maxInput.disabled = false;
  state.range = { min: dataMin, max: dataMax };
  updateRangeOutput();
}

function updateRangeOutput() {
  const minInput = $("#minRange");
  const maxInput = $("#maxRange");
  state.range = { min: Number(minInput.value), max: Number(maxInput.value) };
  $("#rangeOutput").textContent = `${formatNumber(state.range.min)} — ${formatNumber(state.range.max)}`;
}

function updateDashboard() {
  setupControls();
  updateOverview();
  updateExplorer();
  updateAnalytics();
  $("#aboutRecordCount").textContent = formatNumber(state.rows.length);
  $("#dataLoadedAt").textContent = state.loadedAt.toLocaleString();
  $("#columnList").replaceChildren(...state.headers.map((header) => createTextElement("span", "column-chip", header)));
  $("#recordsCaption").textContent = `${formatNumber(state.rows.length)} rows in the loaded dataset`;
}

function updateOverview() {
  const metric = primaryMetric();
  const values = getMetricValues(metric);
  $("#totalRecords").textContent = formatNumber(state.rows.length);
  $("#averageValue").textContent = values.length ? formatNumber(mean(values)) : "—";
  $("#averageCaption").textContent = `${metricLabel(metric)} · ${formatNumber(values.length)} usable values`;
  $("#categoryCount").textContent = formatNumber(new Set(state.rows.map((row) => row.category)).size);
  $("#topTableMetric").textContent = metricLabel(metric);

  const top = getTopItems(metric, 5);
  if (top.length) {
    $("#topItem").textContent = top[0].name;
    $("#topItemCaption").textContent = `${metricLabel(metric)} average ${formatNumber(top[0].average)}`;
    const tbody = $("#topItemsBody");
    tbody.replaceChildren(...top.map((item, index) => {
      const tr = document.createElement("tr");
      tr.append(
        createTextElement("td", "rank-cell", String(index + 1).padStart(2, "0")),
        createTextElement("td", "name-cell", item.name),
        createPillCell(item.category),
        createTextElement("td", "value-cell", formatNumber(item.average)),
        createTextElement("td", "", formatNumber(item.count))
      );
      return tr;
    }));
  } else {
    $("#topItem").textContent = "—";
    $("#topItemCaption").textContent = "No usable metric values";
    $("#topItemsBody").replaceChildren(makeEmptyRow(5, "No usable numeric values are available for this ranking."));
  }
  renderTrendChart("overviewTrendChart", "overviewTrendEmpty", metric);
  renderDistributionChart();
}

function createPillCell(text) {
  const cell = document.createElement("td");
  cell.append(createTextElement("span", "category-pill", text));
  return cell;
}

function getFilteredRows() {
  const search = $("#searchInput").value.trim().toLocaleLowerCase();
  const category = $("#categoryFilter").value;
  const metric = state.explorerMetric;
  const min = state.range.min;
  const max = state.range.max;
  const sortBy = $("#sortField").value;
  const direction = $("#sortOrder").value === "asc" ? 1 : -1;
  const filtered = state.rows.filter((row) => {
    if (category && row.category !== category) return false;
    if (min !== null && max !== null && row[metric] !== null && (row[metric] < min || row[metric] > max)) return false;
    if (min !== null && max !== null && row[metric] === null) return false;
    if (search) {
      const haystack = [row.name, row.category, row.dateRaw, ...Object.values(row.source)].join(" ").toLocaleLowerCase();
      if (!haystack.includes(search)) return false;
    }
    return true;
  });
  filtered.sort((left, right) => {
    let comparison = 0;
    if (sortBy === "metric") comparison = (left[metric] ?? -Infinity) - (right[metric] ?? -Infinity);
    else if (sortBy === "date") comparison = (left.date?.sortKey ?? -Infinity) - (right.date?.sortKey ?? -Infinity);
    else comparison = String(left[sortBy] || "").localeCompare(String(right[sortBy] || ""));
    if (Number.isNaN(comparison)) comparison = 0;
    return comparison * direction || left.id - right.id;
  });
  return filtered;
}

function updateExplorer() {
  const rows = getFilteredRows();
  const pages = Math.max(1, Math.ceil(rows.length / CONFIG.pageSize));
  state.page = Math.min(state.page, pages);
  const start = (state.page - 1) * CONFIG.pageSize;
  const visible = rows.slice(start, start + CONFIG.pageSize);
  $("#explorerResultCount").textContent = `${formatNumber(rows.length)} ${rows.length === 1 ? "record" : "records"}`;
  $("#pageInfo").textContent = rows.length ? `Page ${state.page} of ${pages} · ${formatNumber(start + 1)}–${formatNumber(Math.min(start + CONFIG.pageSize, rows.length))}` : "Page 0 of 0";
  $("#previousPage").disabled = state.page <= 1 || !rows.length;
  $("#nextPage").disabled = state.page >= pages || !rows.length;
  if (!visible.length) {
    $("#explorerBody").replaceChildren(makeEmptyRow(5, "No records match these filters."));
    return;
  }
  $("#explorerBody").replaceChildren(...visible.map((row) => {
    const tr = document.createElement("tr");
    tr.append(
      createTextElement("td", "name-cell", row.name),
      createPillCell(row.category),
      createTextElement("td", "value-cell", row.value === null ? "—" : formatNumber(row.value)),
      createTextElement("td", "value-cell", row.score === null ? "—" : formatNumber(row.score)),
      createTextElement("td", "", formatDate(row.dateRaw))
    );
    return tr;
  }));
}

function aggregateByDate(metric) {
  const groups = new Map();
  for (const row of state.rows) {
    if (!row.date || row[metric] === null) continue;
    if (!groups.has(row.date.period)) groups.set(row.date.period, { period: row.date.period, sortKey: row.date.sortKey, values: [] });
    groups.get(row.date.period).values.push(row[metric]);
  }
  return [...groups.values()].sort((a, b) => a.sortKey - b.sortKey);
}

function setChartEmpty(canvasId, emptyId, message) {
  if (state.charts[canvasId]) {
    state.charts[canvasId].destroy();
    delete state.charts[canvasId];
  }
  const canvas = document.getElementById(canvasId);
  canvas.hidden = true;
  const empty = document.getElementById(emptyId);
  empty.textContent = message;
  empty.hidden = false;
}

function chartBaseOptions() {
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: { duration: 450 },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: "rgba(12,15,24,.96)",
        borderColor: "rgba(177,190,224,.18)",
        borderWidth: 1,
        titleColor: "#f0f2fb",
        bodyColor: "#c5ccda",
        padding: 10,
        displayColors: true,
        boxPadding: 4
      }
    },
    scales: {
      x: { grid: { display: false }, border: { display: false }, ticks: { color: "#8792a8", maxRotation: 0, autoSkip: true, font: { family: "DM Sans", size: 9 } } },
      y: { grid: { color: "rgba(177,190,224,.07)" }, border: { display: false }, ticks: { color: "#8792a8", font: { family: "DM Sans", size: 9 } } }
    }
  };
}

function drawChart(canvasId, emptyId, config) {
  if (typeof Chart === "undefined") {
    setChartEmpty(canvasId, emptyId, "Charts are unavailable. Check your internet connection to load Chart.js.");
    return;
  }
  if (state.charts[canvasId]) state.charts[canvasId].destroy();
  const canvas = document.getElementById(canvasId);
  canvas.hidden = false;
  document.getElementById(emptyId).hidden = true;
  state.charts[canvasId] = new Chart(canvas, config);
}

function renderTrendChart(canvasId, emptyId, metric) {
  const groups = aggregateByDate(metric);
  if (!state.hasDate) {
    setChartEmpty(canvasId, emptyId, `No date field is mapped. Set CONFIG.columns.date to a date column to show this trend.`);
    return;
  }
  if (!groups.length) {
    setChartEmpty(canvasId, emptyId, "No usable date and numeric values are available for this trend.");
    return;
  }
  const options = chartBaseOptions();
  options.scales.y.ticks.callback = (value) => formatNumber(value);
  drawChart(canvasId, emptyId, {
    type: "line",
    data: {
      labels: groups.map((group) => group.period),
      datasets: [{
        label: `Average ${metricLabel(metric)}`,
        data: groups.map((group) => mean(group.values)),
        borderColor: COLORS[0],
        backgroundColor: (context) => {
          const gradient = context.chart.ctx.createLinearGradient(0, 0, 0, context.chart.height);
          gradient.addColorStop(0, "rgba(157,123,255,.26)");
          gradient.addColorStop(1, "rgba(157,123,255,0)");
          return gradient;
        },
        fill: true,
        tension: .38,
        borderWidth: 2,
        pointRadius: groups.length > 36 ? 0 : 3,
        pointHoverRadius: 5,
        pointBackgroundColor: "#c7b6ff"
      }]
    },
    options
  });
}

function countCategories() {
  const counts = new Map();
  for (const row of state.rows) counts.set(row.category, (counts.get(row.category) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

function renderDistributionChart() {
  const categories = countCategories();
  if (!categories.length) {
    setChartEmpty("distributionChart", "distributionEmpty", "No category values are available.");
    return;
  }
  const visible = categories.slice(0, CONFIG.chartCategoryLimit);
  const rest = categories.slice(CONFIG.chartCategoryLimit);
  if (rest.length) visible.push(["Other categories", rest.reduce((total, item) => total + item[1], 0)]);
  const chartColors = visible.map((_, index) => COLORS[index % COLORS.length]);
  const options = chartBaseOptions();
  options.cutout = "72%";
  options.scales = {};
  options.plugins.tooltip.callbacks = {
    label: (context) => ` ${context.label}: ${formatNumber(context.raw)} records`
  };
  drawChart("distributionChart", "distributionEmpty", {
    type: "doughnut",
    data: { labels: visible.map(([category]) => category), datasets: [{ data: visible.map(([, count]) => count), backgroundColor: chartColors, borderColor: "rgba(17,21,32,.95)", borderWidth: 3, hoverOffset: 6 }] },
    options
  });
  $("#distributionLegend").replaceChildren(...visible.map(([label], index) => {
    const item = createTextElement("span", "legend-item", label);
    const dot = createTextElement("span", "legend-dot", "");
    dot.style.backgroundColor = chartColors[index];
    item.prepend(dot);
    return item;
  }));
}

function renderCategoryChart(metric) {
  const categories = new Map();
  for (const row of state.rows) {
    if (row[metric] === null) continue;
    if (!categories.has(row.category)) categories.set(row.category, []);
    categories.get(row.category).push(row[metric]);
  }
  const ordered = [...categories.entries()]
    .map(([category, values]) => ({ category, average: mean(values), count: values.length }))
    .sort((a, b) => b.average - a.average)
    .slice(0, 12);
  if (!ordered.length) {
    setChartEmpty("categoryChart", "categoryChartEmpty", `No usable ${metricLabel(metric)} values are available by category.`);
    return;
  }
  const options = chartBaseOptions();
  options.indexAxis = "y";
  options.scales.x.ticks.callback = (value) => formatNumber(value);
  options.plugins.tooltip.callbacks = {
    label: (context) => ` Average: ${formatNumber(context.raw)}`
  };
  drawChart("categoryChart", "categoryChartEmpty", {
    type: "bar",
    data: {
      labels: ordered.map((item) => item.category),
      datasets: [{ label: `Average ${metricLabel(metric)}`, data: ordered.map((item) => item.average), backgroundColor: ordered.map((_, index) => `${COLORS[index % COLORS.length]}bb`), borderColor: ordered.map((_, index) => COLORS[index % COLORS.length]), borderWidth: 1, borderRadius: 5, maxBarThickness: 18 }]
    },
    options
  });
}

function pearsonCorrelation(pairs) {
  if (pairs.length < 2) return null;
  const xMean = mean(pairs.map((pair) => pair.x));
  const yMean = mean(pairs.map((pair) => pair.y));
  let numerator = 0;
  let xVariance = 0;
  let yVariance = 0;
  for (const pair of pairs) {
    const dx = pair.x - xMean;
    const dy = pair.y - yMean;
    numerator += dx * dy;
    xVariance += dx * dx;
    yVariance += dy * dy;
  }
  const denominator = Math.sqrt(xVariance * yVariance);
  return denominator ? numerator / denominator : null;
}

function renderRelationshipChart() {
  if (!state.metrics.includes("value") || !state.metrics.includes("score")) {
    const metric = state.metrics[0];
    const groups = new Map();
    for (const row of state.rows) {
      if (row[metric] === null) continue;
      if (!groups.has(row.category)) groups.set(row.category, []);
      groups.get(row.category).push(row[metric]);
    }
    const categories = [...groups.entries()].map(([category, values]) => ({ category, average: mean(values) })).sort((a, b) => b.average - a.average).slice(0, 12);
    $("#relationshipSubtitle").textContent = "Category comparison · only one numeric metric is mapped";
    if (!categories.length) {
      setChartEmpty("relationshipChart", "relationshipEmpty", "Map another numeric metric as value or score to compare fields.");
      return null;
    }
    const options = chartBaseOptions();
    options.scales.y.ticks.callback = (value) => formatNumber(value);
    drawChart("relationshipChart", "relationshipEmpty", {
      type: "bar",
      data: { labels: categories.map((item) => item.category), datasets: [{ data: categories.map((item) => item.average), backgroundColor: categories.map((_, index) => `${COLORS[index % COLORS.length]}aa`), borderRadius: 5, maxBarThickness: 28 }] },
      options
    });
    return null;
  }

  const pairs = state.rows
    .filter((row) => row.value !== null && row.score !== null)
    .map((row) => ({ x: row.value, y: row.score }));
  if (!pairs.length) {
    setChartEmpty("relationshipChart", "relationshipEmpty", "No records have both numeric metrics available for comparison.");
    $("#relationshipSubtitle").textContent = "No overlapping numeric values";
    return null;
  }
  const stride = Math.max(1, Math.ceil(pairs.length / 1200));
  const chartPairs = pairs.filter((_, index) => index % stride === 0);
  const options = chartBaseOptions();
  options.scales.x.title = { display: true, text: metricLabel("value"), color: "#9ba6ba", font: { family: "DM Sans", size: 10 } };
  options.scales.y.title = { display: true, text: metricLabel("score"), color: "#9ba6ba", font: { family: "DM Sans", size: 10 } };
  options.scales.x.ticks.callback = (value) => formatNumber(value);
  options.scales.y.ticks.callback = (value) => formatNumber(value);
  options.plugins.tooltip.callbacks = {
    label: (context) => `${metricLabel("value")}: ${formatNumber(context.raw.x)} · ${metricLabel("score")}: ${formatNumber(context.raw.y)}`
  };
  drawChart("relationshipChart", "relationshipEmpty", {
    type: "scatter",
    data: { datasets: [{ label: "Records", data: chartPairs, backgroundColor: "rgba(81,216,232,.64)", borderColor: "rgba(81,216,232,.9)", pointRadius: 3, pointHoverRadius: 5 }] },
    options
  });
  $("#relationshipSubtitle").textContent = `Correlation · ${formatNumber(pairs.length)} records with both metrics`;
  return pearsonCorrelation(pairs);
}

function updateAnalytics() {
  if (!state.rows.length) return;
  const metric = state.analyticsMetric || primaryMetric();
  renderTrendChart("analyticsTrendChart", "analyticsTrendEmpty", metric);
  $("#analyticsTrendSubtitle").textContent = `Average ${metricLabel(metric)} by date period`;
  renderCategoryChart(metric);
  const correlation = renderRelationshipChart();
  updateInsights(metric, correlation);
}

function updateInsights(metric, correlation) {
  const values = getMetricValues(metric);
  const usableCount = values.length;
  const categoryCounts = countCategories();
  const insights = [];
  if (usableCount) {
    insights.push(`The mean <strong>${escapeHtml(metricLabel(metric))}</strong> is ${formatNumber(mean(values))} across ${formatNumber(usableCount)} usable records; the median is ${formatNumber(median(values))}.`);
    const top = getTopItems(metric, 1)[0];
    if (top) insights.push(`<strong>${escapeHtml(top.name)}</strong> has the highest grouped average at ${formatNumber(top.average)}.`);
  } else {
    insights.push(`No numeric values are available for <strong>${escapeHtml(metricLabel(metric))}</strong>.`);
  }
  if (categoryCounts.length) {
    const [category, count] = categoryCounts[0];
    insights.push(`The most frequent category is <strong>${escapeHtml(category)}</strong> (${formatNumber(count)} records, ${formatNumber(count / state.rows.length * 100)}% of the dataset).`);
  }
  if (state.hasDate) {
    const trend = aggregateByDate(metric);
    if (trend.length >= 2) {
      const first = mean(trend[0].values);
      const last = mean(trend[trend.length - 1].values);
      const delta = last - first;
      const direction = delta > 0 ? "increased" : delta < 0 ? "decreased" : "was unchanged";
      insights.push(`Average ${escapeHtml(metricLabel(metric))} ${direction} by ${formatNumber(Math.abs(delta))} from ${trend[0].period} to ${trend[trend.length - 1].period}.`);
    } else {
      insights.push("There are not enough dated metric groups to describe a time trend.");
    }
  } else {
    insights.push("Map a date column in the setup block to enable time-based trend analysis.");
  }
  if (correlation !== null) {
    const strength = Math.abs(correlation) >= .7 ? "strong" : Math.abs(correlation) >= .35 ? "moderate" : "weak";
    insights.push(`The mapped numeric fields have a ${strength} ${correlation >= 0 ? "positive" : "negative"} correlation (r = ${formatNumber(correlation)}).`);
  }
  $("#insightList").replaceChildren(...insights.slice(0, 4).map((text) => {
    const item = document.createElement("p");
    item.className = "insight-item";
    item.innerHTML = text;
    return item;
  }));
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function setPage(name) {
  const pages = document.querySelectorAll(".page");
  for (const page of pages) {
    const active = page.dataset.page === name;
    page.hidden = !active;
    page.classList.toggle("is-visible", active);
  }
  for (const button of document.querySelectorAll(".nav-link")) {
    const active = button.dataset.view === name;
    button.classList.toggle("is-active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
  const labels = { overview: "Overview", explorer: "Explorer", analytics: "Analytics", about: "About data" };
  $("#currentPageLabel").textContent = labels[name] || labels.overview;
  closeMobileNavigation();
}

function openMobileNavigation() {
  $("#sidebar").classList.add("is-open");
  $("#sidebarBackdrop").classList.add("is-visible");
  $("#menuButton").setAttribute("aria-expanded", "true");
}

function closeMobileNavigation() {
  $("#sidebar").classList.remove("is-open");
  $("#sidebarBackdrop").classList.remove("is-visible");
  $("#menuButton").setAttribute("aria-expanded", "false");
}

function bindEvents() {
  for (const button of document.querySelectorAll("[data-view]")) {
    button.addEventListener("click", () => setPage(button.dataset.view));
  }
  $("#refreshButton").addEventListener("click", loadDataset);
  $("#errorRetryButton").addEventListener("click", loadDataset);
  $("#menuButton").addEventListener("click", () => {
    if ($("#sidebar").classList.contains("is-open")) closeMobileNavigation();
    else openMobileNavigation();
  });
  $("#sidebarBackdrop").addEventListener("click", closeMobileNavigation);
  $("#searchInput").addEventListener("input", () => { state.page = 1; updateExplorer(); });
  $("#categoryFilter").addEventListener("change", () => { state.page = 1; updateExplorer(); });
  $("#explorerMetric").addEventListener("change", (event) => {
    state.explorerMetric = event.target.value;
    state.page = 1;
    setupRange();
    updateExplorer();
  });
  $("#sortField").addEventListener("change", () => updateExplorer());
  $("#sortOrder").addEventListener("change", () => updateExplorer());
  $("#minRange").addEventListener("input", () => {
    if (Number($("#minRange").value) > Number($("#maxRange").value)) $("#maxRange").value = $("#minRange").value;
    updateRangeOutput();
    state.page = 1;
    updateExplorer();
  });
  $("#maxRange").addEventListener("input", () => {
    if (Number($("#maxRange").value) < Number($("#minRange").value)) $("#minRange").value = $("#maxRange").value;
    updateRangeOutput();
    state.page = 1;
    updateExplorer();
  });
  $("#previousPage").addEventListener("click", () => { state.page -= 1; updateExplorer(); });
  $("#nextPage").addEventListener("click", () => { state.page += 1; updateExplorer(); });
  $("#analyticsMetric").addEventListener("change", (event) => {
    state.analyticsMetric = event.target.value;
    updateAnalytics();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeMobileNavigation();
  });
}

bindEvents();
clearDashboard();
loadDataset();
