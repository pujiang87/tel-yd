const state = {
  page: 1,
  size: 10,
  total: 0,
  stores: [],
  records: [],
  pendingDelete: null,
  columnFilters: {},
  activeInlineEdit: null,
  pendingInlineEdit: null,
  activeFilterTrigger: null
};

const $ = (id) => document.getElementById(id);
const dialog = $('recordDialog');
const formIds = ['date', 'phone', 'plateNumber', 'enterpriseWechat', 'personalWechat', 'appointmentTime', 'arrivalTime', 'arrived', 'customerFeedback', 'destinationStore', 'notes'];
const booleanFields = new Set(['enterpriseWechat', 'personalWechat', 'customerFeedback']);
const fieldLabels = { date: '日期', phone: '手机号', plateNumber: '车牌号', enterpriseWechat: '企微添加', personalWechat: '私微添加', appointmentTime: '预约日期', arrivalTime: '到店日期', arrived: '是否到店', customerFeedback: '客资反馈', destinationStore: '去向门店', notes: '备注' };
const plateProvinces = '京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼'.split('');
const plateLetters = 'ABCDEFGHJKLMNPQRSTUVWXYZ'.split('');
const plateSuffixes = 'ABCDEFGHJKLMNPQRSTUVWXYZ0123456789挂学警港澳'.split('');
let plateSelectorValue = '';

function showToast(message, error = false) {
  const toast = $('toast');
  toast.textContent = message;
  toast.className = `show${error ? ' error' : ''}`;
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => { toast.className = ''; }, 3600);
}

async function request(url, options = {}) {
  const response = await fetch(url, options);
  if (response.status === 401) {
    window.location.replace('/login');
    throw new Error('登录已失效，请重新登录');
  }
  const contentType = response.headers.get('content-type') || '';
  const body = contentType.includes('application/json') ? await response.json() : null;
  if (!response.ok) {
    const errors = body?.errors || [];
    const details = errors.length ? `：${errors.slice(0, 3).join('；')}${(body?.totalErrors || errors.length) > errors.length ? `（另有 ${body.totalErrors - errors.length} 条）` : ''}` : '';
    const error = new Error(`${body?.message || '操作失败'}${details}`);
    error.status = response.status;
    error.body = body;
    throw error;
  }
  return body;
}

function text(value) {
  const span = document.createElement('span');
  span.textContent = value ?? '';
  return span.innerHTML;
}

function boolBadge(value) {
  if (value === null || value === undefined || value === '') return '<span class="badge pending">待确认</span>';
  return `<span class="badge ${value ? 'yes' : 'no'}">${value ? '是' : '否'}</span>`;
}

function time(value) { return value ? text(value.slice(0, 10)) : '-'; }
function localDateValue(date) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; }

function hasFilterValue(value) {
  if (typeof value === 'object' && value) return Boolean(value.from || value.to);
  return value !== undefined && value !== null && value !== '';
}

function queryString() {
  const params = new URLSearchParams({ page: state.page, size: state.size });
  const keyword = $('keyword').value.trim();
  if (keyword) params.set('keyword', keyword);
  Object.entries(state.columnFilters).forEach(([field, value]) => {
    if (!hasFilterValue(value)) return;
    if (field === 'date') {
      if (value.from) params.set('dateFrom', value.from);
      if (value.to) params.set('dateTo', value.to);
    } else if (field === 'appointment') {
      if (value.from) params.set('appointmentFrom', value.from);
      if (value.to) params.set('appointmentTo', value.to);
    } else if (field === 'arrival') {
      if (value.from) params.set('arrivalFrom', value.from);
      if (value.to) params.set('arrivalTo', value.to);
    } else params.set(field, value);
  });
  return params.toString();
}

function editableCell(record, field, content) {
  return `<td class="editable-cell" data-record-id="${record.id}" data-inline-field="${field}" tabindex="0" role="button" aria-label="编辑${fieldLabels[field]}" title="双击或按 Enter 可直接修改">${content}</td>`;
}

function recordCellContent(record, field) {
  if (field === 'date' || field === 'phone') return text(record[field]);
  if (field === 'plateNumber') return text(record.plateNumber || '-');
  if (field === 'enterpriseWechat' || field === 'personalWechat' || field === 'arrived') return boolBadge(record[field]);
  if (field === 'customerFeedback') return boolBadge(Boolean(record.customerFeedback));
  if (field === 'appointmentTime' || field === 'arrivalTime') return time(record[field]);
  if (field === 'destinationStore') return text(record.destinationStore || '未指定');
  if (field === 'notes') return `<span class="notes" title="${text(record.notes || '')}">${text(record.notes || '-')}</span>`;
  return text(record[field] || '');
}

function restoreInlineCell(cell, record, field) {
  delete cell.dataset.saving;
  cell.classList.remove('editing', 'is-saving');
  cell.style.removeProperty('--edit-cell-height');
  cell.removeAttribute('aria-busy');
  cell.innerHTML = recordCellContent(record, field);
}

function renderRecords() {
  $('totalText').textContent = `共 ${state.total} 条`;
  $('totalMetric').textContent = state.total.toLocaleString('zh-CN');
  $('visibleMetric').textContent = state.records.length.toLocaleString('zh-CN');
  $('sectionRecordCount').textContent = state.total.toLocaleString('zh-CN');
  $('storeMetric').textContent = state.stores.length.toLocaleString('zh-CN');
  const totalPages = Math.max(Math.ceil(state.total / state.size), 1);
  $('pageText').textContent = `第 ${state.page} 页，共 ${totalPages} 页`;
  $('previousPage').disabled = state.page <= 1;
  $('nextPage').disabled = state.page >= totalPages;
  $('recordsBody').innerHTML = state.records.length
    ? state.records.map((record) => `<tr>
      ${editableCell(record, 'date', recordCellContent(record, 'date'))}
      ${editableCell(record, 'phone', recordCellContent(record, 'phone'))}
      ${editableCell(record, 'plateNumber', recordCellContent(record, 'plateNumber'))}
      ${editableCell(record, 'enterpriseWechat', recordCellContent(record, 'enterpriseWechat'))}
      ${editableCell(record, 'personalWechat', recordCellContent(record, 'personalWechat'))}
      ${editableCell(record, 'appointmentTime', recordCellContent(record, 'appointmentTime'))}
      ${editableCell(record, 'arrivalTime', recordCellContent(record, 'arrivalTime'))}
      ${editableCell(record, 'arrived', recordCellContent(record, 'arrived'))}
      ${editableCell(record, 'customerFeedback', recordCellContent(record, 'customerFeedback'))}
      ${editableCell(record, 'destinationStore', recordCellContent(record, 'destinationStore'))}
      ${editableCell(record, 'notes', recordCellContent(record, 'notes'))}
      <td class="row-actions"><button class="link-button" data-edit="${record.id}">编辑</button><button class="link-button danger" data-delete="${record.id}">删除</button></td>
    </tr>`).join('')
    : '<tr><td class="empty" colspan="12">暂无数据，请点击“快捷登记”开始录入</td></tr>';
  updateColumnFilterIndicators();
}

async function loadRecords() {
  try {
    const result = await request(`/api/records?${queryString()}`);
    state.total = result.total;
    state.records = result.data;
    state.page = result.page;
    renderRecords();
    resumePendingInlineEdit();
  } catch (error) { showToast(error.message, true); }
}

function setStatisticsDefaultDates() {
  const today = new Date();
  $('statisticsDateFrom').value = localDateValue(new Date(today.getFullYear(), today.getMonth(), 1));
  $('statisticsDateTo').value = localDateValue(today);
}

function statisticsSvgPoints(items, value, width, height, padding) {
  const max = padding.max ?? Math.max(...items.map(value), 1);
  const usableWidth = width - padding.left - padding.right;
  const usableHeight = height - padding.top - padding.bottom;
  return items.map((item, index) => {
    const x = items.length === 1 ? width / 2 : padding.left + usableWidth * index / (items.length - 1);
    const y = padding.top + usableHeight - value(item) / max * usableHeight;
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
  });
}

function renderStatisticsChart(data) {
  const chart = $('statisticsChart');
  const grouped = new Map();
  data.forEach((item) => {
    const summary = grouped.get(item.date) || { date: item.date, registrationCount: 0, arrivalCount: 0 };
    summary.registrationCount += Number(item.registrationCount) || 0;
    summary.arrivalCount += Number(item.arrivalCount) || 0;
    grouped.set(item.date, summary);
  });
  const daily = [...grouped.values()].sort((left, right) => left.date.localeCompare(right.date)).map((item) => ({
    ...item,
    arrivalRate: item.registrationCount ? item.arrivalCount / item.registrationCount * 100 : 0
  }));
  if (!daily.length) {
    chart.innerHTML = '<div class="statistics-chart-empty">当前筛选条件下暂无趋势数据</div>';
    return;
  }
  const width = 720;
  const height = 230;
  const padding = { top: 20, right: 22, bottom: 36, left: 34 };
  const volumeMax = Math.max(...daily.map((item) => item.registrationCount), 1);
  const registrationPoints = statisticsSvgPoints(daily, (item) => item.registrationCount, width, height, padding);
  const arrivalPoints = statisticsSvgPoints(daily, (item) => item.arrivalCount, width, height, padding);
  const ratePoints = statisticsSvgPoints(daily, (item) => item.arrivalRate, width, height, { ...padding, max: 100 });
  const line = (points) => points.map((point, index) => `${index ? 'L' : 'M'} ${point.x} ${point.y}`).join(' ');
  const area = `${line(registrationPoints)} L ${registrationPoints.at(-1).x} ${height - padding.bottom} L ${registrationPoints[0].x} ${height - padding.bottom} Z`;
  const grid = [0, .25, .5, .75, 1].map((ratio) => {
    const y = padding.top + (height - padding.top - padding.bottom) * ratio;
    const label = Math.round(volumeMax * (1 - ratio));
    return `<g><line x1="${padding.left}" y1="${y}" x2="${width - padding.right}" y2="${y}" class="chart-grid-line"/><text x="${padding.left - 9}" y="${y + 4}" class="chart-axis-label" text-anchor="end">${label}</text><text x="${width - padding.right + 9}" y="${y + 4}" class="chart-axis-label rate-axis-label">${Math.round((1 - ratio) * 100)}%</text></g>`;
  }).join('');
  const labels = daily.map((item, index) => {
    const show = daily.length <= 6 || index === 0 || index === daily.length - 1 || index % Math.ceil(daily.length / 5) === 0;
    return show ? `<text x="${registrationPoints[index].x}" y="${height - 12}" class="chart-axis-label" text-anchor="middle">${item.date.slice(5).replace('-', '/')}</text>` : '';
  }).join('');
  const dots = (points, className) => points.map((point) => `<circle cx="${point.x}" cy="${point.y}" r="3.5" class="${className}"/>`).join('');
  chart.innerHTML = `<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="statisticsArea" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#168457" stop-opacity=".22"/><stop offset="1" stop-color="#168457" stop-opacity="0"/></linearGradient></defs>${grid}<path d="${area}" fill="url(#statisticsArea)"/><path d="${line(registrationPoints)}" class="chart-line registration-line"/><path d="${line(arrivalPoints)}" class="chart-line arrival-line"/>${dots(registrationPoints, 'registration-point')}${dots(arrivalPoints, 'arrival-point')}<path d="${line(ratePoints)}" class="chart-line rate-line"/>${dots(ratePoints, 'rate-point')}${labels}</svg>`;
}

async function loadStatistics() {
  try {
    const params = new URLSearchParams();
    if ($('statisticsDateFrom').value) params.set('dateFrom', $('statisticsDateFrom').value);
    if ($('statisticsDateTo').value) params.set('dateTo', $('statisticsDateTo').value);
    if ($('statisticsStoreFilter').value) params.set('store', $('statisticsStoreFilter').value);
    const result = await request(`/api/statistics/daily?${params}`);
    $('statisticsRegistrationCount').textContent = result.totals.registrationCount;
    $('statisticsArrivalCount').textContent = result.totals.arrivalCount;
    $('statisticsArrivalRate').textContent = `${result.totals.arrivalRate}%`;
    $('statisticsRecordCount').textContent = `${result.data.length} 条数据`;
    renderStatisticsChart(result.data);
    $('statisticsBody').innerHTML = result.data.length
      ? result.data.map((item) => `<tr><td>${text(item.date)}</td><td>${text(item.store)}</td><td>${item.registrationCount}</td><td>${item.arrivalCount}</td><td>${item.arrivalRate}%</td></tr>`).join('')
      : '<tr><td class="statistics-empty" colspan="5">当前日期范围暂无登记数据</td></tr>';
  } catch (error) { showToast(error.message, true); }
}

function clearFormErrors() {
  document.querySelectorAll('#recordForm .input-invalid').forEach((input) => {
    input.classList.remove('input-invalid');
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
  });
  document.querySelectorAll('#recordForm .input-error-message').forEach((message) => message.remove());
}

function clearFieldError(id) {
  const input = $(id);
  if (!input) return;
  input.classList.remove('input-invalid');
  input.removeAttribute('aria-invalid');
  input.removeAttribute('aria-describedby');
  input.closest('label')?.querySelector('.input-error-message')?.remove();
}

function setFieldError(id, message) {
  const input = $(id);
  const label = input?.closest('label');
  if (!input || !label) return;
  input.classList.add('input-invalid');
  input.setAttribute('aria-invalid', 'true');
  let hint = label.querySelector('.input-error-message');
  if (!hint) {
    hint = document.createElement('span');
    hint.className = 'input-error-message';
    hint.id = `${id}-error`;
    hint.setAttribute('role', 'alert');
    label.append(hint);
  }
  hint.textContent = message;
  input.setAttribute('aria-describedby', hint.id);
}

function validateRecordInput(data) {
  const errors = {};
  if (!data.date) errors.date = '请选择登记日期';
  if (!/^1[3-9]\d{9}$/.test(data.phone)) errors.phone = '请输入正确的 11 位大陆手机号';
  if (!data.destinationStore) errors.destinationStore = '请选择去向门店';
  if (data.plateNumber && !isPlateNumberValid(data.plateNumber)) errors.plateNumber = '车牌号格式不正确，例如：川A12345';
  return errors;
}

function normalizePlateNumber(value) {
  return value.trim().replace(/\s/g, '').toUpperCase();
}

function isPlateNumberValid(value) {
  const standardPlate = /^[\u4E00-\u9FFF][A-HJ-NP-Z][A-HJ-NP-Z0-9]{5,6}$/;
  const specialPlate = /^[\u4E00-\u9FFF][A-HJ-NP-Z][A-HJ-NP-Z0-9]{4}[挂学警港澳]$/;
  return standardPlate.test(value) || specialPlate.test(value);
}

function renderPlateKeys(containerId, keys, className) {
  $(containerId).innerHTML = keys.map((key) => `<button type="button" class="${className}" data-plate-key="${key}">${key}</button>`).join('');
}

function updatePlateSelector() {
  const value = plateSelectorValue;
  $('plateSelectorPreview').innerHTML = `<span class="plate-preview-label">当前车牌</span><strong>${text(value || '请选择')}</strong><span>${value.length}/8</span>`;
  const suffixLength = Math.max(value.length - 2, 0);
  $('plateSelectorHint').textContent = value.length < 1 ? '请先选择省份简称' : value.length < 2 ? '请选择地区字母' : suffixLength < 5 ? `请选择号码字符（还需 ${5 - suffixLength} 位）` : isPlateNumberValid(value) ? '车牌格式正确，可确认使用' : '请补全或调整车牌号码';
  document.querySelectorAll('[data-plate-key]').forEach((button) => {
    const key = button.dataset.plateKey;
    const type = button.dataset.plateType;
    const disabled = (type === 'province' && value.length > 0) || (type === 'letter' && value.length !== 1) || (type === 'suffix' && (value.length < 2 || value.length >= 8));
    button.disabled = disabled;
    button.classList.toggle('selected', value.includes(key) && (type === 'province' ? value[0] === key : type === 'letter' ? value[1] === key : false));
  });
  $('confirmPlateButton').disabled = !isPlateNumberValid(value);
}

function openPlateDialog() {
  plateSelectorValue = normalizePlateNumber($('plateNumber').value);
  if (!plateSelectorValue) plateSelectorValue = '川A';
  renderPlateKeys('plateProvinceKeys', plateProvinces, 'plate-key province-key');
  renderPlateKeys('plateLetterKeys', plateLetters, 'plate-key letter-key');
  renderPlateKeys('plateSuffixKeys', plateSuffixes, 'plate-key suffix-key');
  document.querySelectorAll('#plateDialog [data-plate-key]').forEach((button) => {
    button.dataset.plateType = button.classList.contains('province-key') ? 'province' : button.classList.contains('letter-key') ? 'letter' : 'suffix';
  });
  updatePlateSelector();
  $('plateDialog').showModal();
}

function collectForm() {
  const data = Object.fromEntries(formIds.map((id) => [id, $(id).value]));
  data.phone = data.phone.trim();
  data.plateNumber = normalizePlateNumber(data.plateNumber);
  if (data.plateNumber === '川A') data.plateNumber = '';
  return data;
}

function openNewDialog() {
  $('recordForm').reset();
  clearFormErrors();
  $('recordId').value = '';
  $('dialogTitle').textContent = '快捷登记';
  $('date').value = localDateValue(new Date());
  $('plateNumber').value = '川A';
  $('enterpriseWechat').value = 'false';
  $('personalWechat').value = 'false';
  $('customerFeedback').value = 'false';
  $('arrived').value = '';
  dialog.showModal();
  $('phone').focus();
}

function fillDialog(record) {
  clearFormErrors();
  $('recordId').value = record.id;
  $('dialogTitle').textContent = '编辑登记';
  formIds.forEach((id) => {
    const value = id === 'customerFeedback' && record[id] === undefined ? false : record[id];
    const dateValue = (id === 'appointmentTime' || id === 'arrivalTime') && value ? String(value).slice(0, 10) : value;
    $(id).value = typeof dateValue === 'boolean' ? String(dateValue) : (dateValue ?? '');
  });
  dialog.showModal();
}

function recordPayload(record) {
  return {
    date: record.date,
    phone: record.phone,
    plateNumber: record.plateNumber || '',
    enterpriseWechat: String(Boolean(record.enterpriseWechat)),
    personalWechat: String(Boolean(record.personalWechat)),
    appointmentTime: record.appointmentTime || '',
    arrivalTime: record.arrivalTime || '',
    arrived: record.arrived === null || record.arrived === undefined ? '' : String(Boolean(record.arrived)),
    customerFeedback: String(Boolean(record.customerFeedback)),
    destinationStore: record.destinationStore || '',
    notes: record.notes || ''
  };
}

async function download(url, fileName) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('文件下载失败');
  const blob = await response.blob();
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(link.href);
}

function requestDelete(message, action) {
  state.pendingDelete = action;
  $('deleteMessage').textContent = message;
  $('deleteDialog').showModal();
}

function renderStoreOptions() {
  const formValue = $('destinationStore').value;
  const statisticsValue = $('statisticsStoreFilter').value;
  const options = state.stores.map((store) => `<option value="${text(store)}">${text(store)}</option>`).join('');
  $('statisticsStoreFilter').innerHTML = `<option value="">全部门店</option>${options}`;
  $('destinationStore').innerHTML = `<option value="" disabled>请选择门店</option>${options}`;
  if (state.stores.includes(formValue)) $('destinationStore').value = formValue;
  if (state.stores.includes(statisticsValue)) $('statisticsStoreFilter').value = statisticsValue;
}

function renderStoreList() {
  $('storeList').innerHTML = state.stores.length
    ? state.stores.map((store) => `<li><span>${text(store)}</span><div><button type="button" class="link-button" data-store-edit="${text(store)}">修改</button><button type="button" class="link-button danger" data-store-delete="${text(store)}">删除</button></div></li>`).join('')
    : '<li><span>暂无门店，请先新增。</span></li>';
}

async function loadStores() {
  state.stores = (await request('/api/stores')).data;
  renderStoreOptions();
  renderStoreList();
}

const columnFilterConfig = {
  date: { title: '日期', type: 'date-range' },
  phone: { title: '手机号', type: 'text', placeholder: '输入手机号' },
  plateNumber: { title: '车牌号', type: 'text', placeholder: '输入车牌号' },
  enterpriseWechat: { title: '企微添加', type: 'boolean' },
  personalWechat: { title: '私微添加', type: 'boolean' },
  appointment: { title: '预约日期', type: 'date-range' },
  arrival: { title: '到店日期', type: 'date-range' },
  arrived: { title: '是否到店', type: 'arrived' },
  customerFeedback: { title: '客资反馈', type: 'boolean' },
  store: { title: '去向门店', type: 'store' },
  notes: { title: '备注', type: 'text', placeholder: '输入备注关键字' }
};

function columnFilterContent(field, config, value) {
  if (config.type === 'date-range') {
    return `<div class="filter-date-range"><div class="date-control"><input id="columnFilterFrom" type="date" value="${text(value?.from || '')}"><button type="button" class="clear-date-button" data-clear-filter-date="columnFilterFrom" aria-label="清空开始日期">×</button></div><span>至</span><div class="date-control"><input id="columnFilterTo" type="date" value="${text(value?.to || '')}"><button type="button" class="clear-date-button" data-clear-filter-date="columnFilterTo" aria-label="清空结束日期">×</button></div></div>`;
  }
  if (config.type === 'boolean') return `<select id="columnFilterValue"><option value="">全部</option><option value="true" ${value === 'true' ? 'selected' : ''}>是</option><option value="false" ${value === 'false' ? 'selected' : ''}>否</option></select>`;
  if (config.type === 'arrived') return `<select id="columnFilterValue"><option value="">全部</option><option value="true" ${value === 'true' ? 'selected' : ''}>是</option><option value="false" ${value === 'false' ? 'selected' : ''}>否</option><option value="pending" ${value === 'pending' ? 'selected' : ''}>待确认</option></select>`;
  if (config.type === 'store') return `<select id="columnFilterValue"><option value="">全部门店</option>${state.stores.map((store) => `<option value="${text(store)}" ${value === store ? 'selected' : ''}>${text(store)}</option>`).join('')}</select>`;
  return `<input id="columnFilterValue" type="text" maxlength="100" value="${text(value || '')}" placeholder="${config.placeholder}">`;
}

function openColumnFilter(field, trigger) {
  const config = columnFilterConfig[field];
  if (!config) return;
  const panel = $('columnFilterPanel');
  panel.innerHTML = `<div class="column-filter-heading"><button type="button" class="link-button danger" data-column-filter-reset>取消筛选</button><strong>${config.title}</strong><button type="button" class="link-button" data-column-filter-confirm>确认</button></div><div class="column-filter-content">${columnFilterContent(field, config, state.columnFilters[field])}</div>`;
  const rect = trigger.getBoundingClientRect();
  panel.hidden = false;
  document.querySelectorAll('[data-column-filter]').forEach((button) => button.setAttribute('aria-expanded', String(button === trigger)));
  state.activeFilterTrigger = trigger;
  panel.style.left = `${Math.min(Math.max(12, rect.left), window.innerWidth - Math.min(320, window.innerWidth - 24) - 12)}px`;
  panel.style.top = `${Math.min(rect.bottom + 6, window.innerHeight - 180)}px`;
  panel.dataset.field = field;
  panel.querySelector('input, select')?.focus();
}

function closeColumnFilter() {
  const panel = $('columnFilterPanel');
  panel.hidden = true;
  panel.dataset.field = '';
  document.querySelectorAll('[data-column-filter]').forEach((button) => button.setAttribute('aria-expanded', 'false'));
  state.activeFilterTrigger = null;
}

function columnFilterDisplayValue(field, value) {
  if (columnFilterConfig[field]?.type === 'date-range') {
    return [value?.from, value?.to].filter(Boolean).join(' 至 ');
  }
  if (field === 'enterpriseWechat' || field === 'personalWechat' || field === 'customerFeedback') return value === 'true' ? '是' : '否';
  if (field === 'arrived') return value === 'pending' ? '待确认' : value === 'true' ? '是' : '否';
  return String(value ?? '');
}

function updateColumnFilterIndicators() {
  document.querySelectorAll('[data-column-filter]').forEach((button) => {
    const field = button.dataset.columnFilter;
    const value = state.columnFilters[field];
    const active = hasFilterValue(value);
    const label = button.dataset.filterLabel || [...button.childNodes].find((node) => node.nodeType === Node.TEXT_NODE)?.textContent.trim() || columnFilterConfig[field]?.title || field;
    button.dataset.filterLabel = label;
    button.classList.toggle('active', active);
    button.innerHTML = active
      ? `<span class="column-filter-value">${text(columnFilterDisplayValue(field, value))}</span><span class="column-filter-chevron" aria-hidden="true">⌄</span><span class="column-filter-clear" data-clear-column-filter="${field}" role="button" tabindex="0" aria-label="清除${text(label)}筛选">×</span>`
      : `${text(label)} <span>⌄</span>`;
  });
}

function saveColumnFilter() {
  const panel = $('columnFilterPanel');
  const field = panel.dataset.field;
  const config = columnFilterConfig[field];
  if (!field || !config) return;
  const value = config.type === 'date-range'
    ? { from: $('columnFilterFrom').value, to: $('columnFilterTo').value }
    : $('columnFilterValue').value.trim();
  if (hasFilterValue(value)) state.columnFilters[field] = value;
  else delete state.columnFilters[field];
  state.page = 1;
  closeColumnFilter();
  loadRecords();
}

function resetColumnFilter() {
  const field = $('columnFilterPanel').dataset.field;
  if (field) delete state.columnFilters[field];
  state.page = 1;
  closeColumnFilter();
  loadRecords();
}

function inlineEditor(field, value) {
  if (field === 'date') return `<input type="date" value="${text(value || '')}">`;
  if (field === 'phone') return `<input type="tel" inputmode="numeric" maxlength="11" value="${text(value || '')}">`;
  if (field === 'plateNumber') return `<input type="text" maxlength="8" value="${text(value || '')}">`;
  if (field === 'appointmentTime' || field === 'arrivalTime') return `<input type="date" value="${text(value ? value.slice(0, 10) : '')}">`;
  if (field === 'notes') return `<textarea rows="3" maxlength="500">${text(value || '')}</textarea>`;
  if (field === 'destinationStore') return `<select><option value="">未指定</option>${state.stores.map((store) => `<option value="${text(store)}" ${value === store ? 'selected' : ''}>${text(store)}</option>`).join('')}</select>`;
  if (booleanFields.has(field)) return `<select><option value="true" ${value ? 'selected' : ''}>是</option><option value="false" ${!value ? 'selected' : ''}>否</option></select>`;
  if (field === 'arrived') return `<select><option value="" ${value === null || value === undefined ? 'selected' : ''}>待确认</option><option value="true" ${value === true ? 'selected' : ''}>是</option><option value="false" ${value === false ? 'selected' : ''}>否</option></select>`;
  return `<input type="text" value="${text(value || '')}">`;
}

function normalizeInlineValue(field, rawValue) {
  if (booleanFields.has(field)) return rawValue === 'true';
  if (field === 'arrived') return rawValue === '' ? null : rawValue === 'true';
  if (field === 'phone') return rawValue.trim();
  if (field === 'plateNumber') return rawValue.trim().replace(/\s/g, '').toUpperCase();
  return rawValue.trim();
}

async function saveInlineEdit(cell, record, field, editor, originalValue) {
  if (cell.dataset.saving === 'true') return;
  const nextValue = normalizeInlineValue(field, editor.value);
  try {
    if (String(nextValue ?? '') === String(originalValue ?? '')) return;
    const data = recordPayload(record);
    data[field] = booleanFields.has(field) || field === 'arrived' ? (nextValue === null ? '' : String(nextValue)) : nextValue;
    const errors = validateRecordInput(data);
    if (Object.keys(errors).length) {
      showToast(errors[field] || '当前记录必填信息不完整，无法保存', true);
      return;
    }
    cell.dataset.saving = 'true';
    cell.classList.add('is-saving');
    cell.setAttribute('aria-busy', 'true');
    const result = await request(`/api/records/${record.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    Object.assign(record, result.data);
    showToast('已自动保存');
  } catch (error) { showToast(error.message, true); }
  finally {
    state.activeInlineEdit = null;
    restoreInlineCell(cell, record, field);
    resumePendingInlineEdit();
  }
}

function resumePendingInlineEdit() {
  const pending = state.pendingInlineEdit;
  if (!pending || state.activeInlineEdit) return;
  state.pendingInlineEdit = null;
  const cell = document.querySelector(`.editable-cell[data-record-id="${pending.recordId}"][data-inline-field="${pending.field}"]`);
  if (cell) startInlineEdit(cell);
}

function startInlineEdit(cell) {
  const record = state.records.find((item) => item.id === cell.dataset.recordId);
  const field = cell.dataset.inlineField;
  if (!record || !field) return;
  if (cell.querySelector('input, select, textarea')) return;
  if (state.activeInlineEdit) {
    if (state.activeInlineEdit.cell === cell) return;
    state.pendingInlineEdit = { recordId: record.id, field };
    state.activeInlineEdit.editor.blur();
    return;
  }
  const originalValue = record[field];
  // 编辑器以覆盖层方式出现，保留单元格原始尺寸，避免整张表发生重排或闪动。
  cell.classList.add('editing');
  cell.style.setProperty('--edit-cell-height', `${cell.getBoundingClientRect().height}px`);
  cell.innerHTML = inlineEditor(field, originalValue);
  const editor = cell.querySelector('input, select, textarea');
  state.activeInlineEdit = { cell, record, field, editor, originalValue };
  editor.focus();
  if (editor.select && editor.type !== 'date') editor.select();
  let committed = false;
  const commit = () => {
    if (committed) return;
    committed = true;
    saveInlineEdit(cell, record, field, editor, originalValue);
  };
  editor.addEventListener('blur', commit);
  editor.addEventListener('change', () => { if (editor.tagName === 'SELECT') commit(); });
  editor.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      committed = true;
      state.activeInlineEdit = null;
      restoreInlineCell(cell, record, field);
      resumePendingInlineEdit();
    }
    if (event.key === 'Enter' && editor.tagName !== 'TEXTAREA') { event.preventDefault(); commit(); }
  });
}

async function initialize() {
  try {
    const today = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' }).format(new Date());
    $('headerDate').textContent = `${today} · 客户触点管理`;
    await loadStores();
    await loadRecords();
  } catch (error) { showToast(error.message, true); }
}

$('newRecordButton').addEventListener('click', openNewDialog);
$('closeDialog').addEventListener('click', () => dialog.close());
$('cancelButton').addEventListener('click', () => dialog.close());
$('choosePlateButton').addEventListener('click', openPlateDialog);
$('closePlateDialog').addEventListener('click', () => $('plateDialog').close());
$('plateDialog').addEventListener('click', (event) => {
  const key = event.target.dataset.plateKey;
  if (key) {
    const type = event.target.dataset.plateType;
    if ((type === 'province' && !plateSelectorValue) || (type === 'letter' && plateSelectorValue.length === 1) || (type === 'suffix' && plateSelectorValue.length >= 2 && plateSelectorValue.length < 8)) {
      plateSelectorValue += key;
      updatePlateSelector();
    }
    return;
  }
  if (event.target.id === 'plateBackspaceButton') { plateSelectorValue = plateSelectorValue.slice(0, -1); updatePlateSelector(); }
  if (event.target.id === 'plateClearButton') { plateSelectorValue = ''; updatePlateSelector(); }
  if (event.target.id === 'confirmPlateButton' && isPlateNumberValid(plateSelectorValue)) {
    $('plateNumber').value = plateSelectorValue;
    clearFieldError('plateNumber');
    $('plateDialog').close();
  }
});
$('plateNumber').addEventListener('input', () => {
  const input = $('plateNumber');
  const cursor = input.selectionStart;
  input.value = normalizePlateNumber(input.value);
  input.setSelectionRange(cursor, cursor);
});
$('plateNumber').addEventListener('blur', () => {
  const value = normalizePlateNumber($('plateNumber').value);
  $('plateNumber').value = value;
  if (value && !isPlateNumberValid(value)) setFieldError('plateNumber', '车牌号格式不正确，例如：川A12345');
});
$('statisticsButton').addEventListener('click', async () => { setStatisticsDefaultDates(); $('statisticsStoreFilter').value = ''; $('statisticsDialog').showModal(); await loadStatistics(); });
$('closeStatisticsDialog').addEventListener('click', () => $('statisticsDialog').close());
$('statisticsSearchButton').addEventListener('click', loadStatistics);
$('statisticsResetButton').addEventListener('click', () => { setStatisticsDefaultDates(); $('statisticsStoreFilter').value = ''; loadStatistics(); });
$('storeManageButton').addEventListener('click', () => { renderStoreList(); $('storeDialog').showModal(); $('storeName').focus(); });
$('closeStoreDialog').addEventListener('click', () => $('storeDialog').close());
$('cancelStoreButton').addEventListener('click', () => $('storeDialog').close());

$('storeForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = $('storeName').value.trim();
  if (!name) return;
  const button = $('saveStoreButton'); button.disabled = true;
  try { await request('/api/stores', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) }); $('storeName').value = ''; await loadStores(); showToast('门店已新增'); }
  catch (error) { showToast(error.message, true); }
  finally { button.disabled = false; }
});

$('storeList').addEventListener('click', async (event) => {
  const name = event.target.dataset.storeEdit || event.target.dataset.storeDelete;
  if (!name) return;
  try {
    if (event.target.dataset.storeEdit) {
      const nextName = window.prompt('请输入新的门店名称', name);
      if (!nextName || nextName.trim() === name) return;
      await request(`/api/stores/${encodeURIComponent(name)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: nextName.trim() }) });
      showToast('门店已修改'); await loadStores(); await loadRecords();
    } else requestDelete(`确定删除门店“${name}”吗？删除后无法恢复。`, async () => { await request(`/api/stores/${encodeURIComponent(name)}`, { method: 'DELETE' }); showToast('门店已删除'); await loadStores(); await loadRecords(); });
  } catch (error) { showToast(error.message, true); }
});

$('searchButton').addEventListener('click', () => { state.page = 1; loadRecords(); });
$('keyword').addEventListener('keydown', (event) => { if (event.key === 'Enter') { state.page = 1; loadRecords(); } });
$('resetButton').addEventListener('click', () => { $('keyword').value = ''; state.columnFilters = {}; state.page = 1; loadRecords(); });
$('previousPage').addEventListener('click', () => { if (state.page > 1) { state.page--; loadRecords(); } });
$('nextPage').addEventListener('click', () => { state.page++; loadRecords(); });

$('recordsBody').addEventListener('click', async (event) => {
  const id = event.target.dataset.edit || event.target.dataset.delete;
  if (!id) return;
  if (event.target.dataset.edit) { const record = state.records.find((item) => item.id === id); if (record) fillDialog(record); return; }
  requestDelete('确定删除这条登记记录吗？删除后无法恢复。', async () => {
    await request(`/api/records/${id}`, { method: 'DELETE' });
    showToast('已删除');
    if (state.page > 1 && (state.total - 1) <= (state.page - 1) * state.size) state.page--;
    await loadRecords();
  });
});
$('recordsBody').addEventListener('dblclick', (event) => {
  if (event.target.closest('button')) return;
  const cell = event.target.closest('.editable-cell');
  if (cell) startInlineEdit(cell);
});
$('recordsBody').addEventListener('keydown', (event) => {
  const cell = event.target.closest('.editable-cell');
  if (!cell || (event.key !== 'Enter' && event.key !== ' ')) return;
  event.preventDefault();
  startInlineEdit(cell);
});

$('closeDeleteDialog').addEventListener('click', () => $('deleteDialog').close());
$('cancelDeleteButton').addEventListener('click', () => $('deleteDialog').close());
$('deleteDialog').addEventListener('close', () => { if (!$('confirmDeleteButton').disabled) state.pendingDelete = null; });
$('confirmDeleteButton').addEventListener('click', async () => {
  const action = state.pendingDelete;
  if (!action) return;
  const button = $('confirmDeleteButton'); button.disabled = true;
  try { await action(); $('deleteDialog').close(); }
  catch (error) { showToast(error.message, true); }
  finally { button.disabled = false; state.pendingDelete = null; }
});

$('recordForm').addEventListener('input', (event) => { if (formIds.includes(event.target.id)) clearFieldError(event.target.id); });
$('recordForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  clearFormErrors();
  const data = collectForm();
  const errors = validateRecordInput(data);
  if (Object.keys(errors).length) { Object.entries(errors).forEach(([id, message]) => setFieldError(id, message)); return; }
  const id = $('recordId').value;
  const button = $('saveButton'); button.disabled = true;
  try {
    await request(id ? `/api/records/${id}` : '/api/records', { method: id ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    dialog.close(); showToast(id ? '修改成功' : '登记成功'); await loadRecords();
  } catch (error) {
    const message = error.body?.message || error.message;
    if (error.status === 409) { setFieldError('date', message); setFieldError('phone', message); }
    else if (message.includes('车牌')) setFieldError('plateNumber', message);
    else if (message.includes('手机号')) setFieldError('phone', message);
    else if (message.includes('门店')) setFieldError('destinationStore', message);
    showToast(message, true);
  } finally { button.disabled = false; }
});

document.addEventListener('click', (event) => {
  const clearColumnFilter = event.target.dataset.clearColumnFilter;
  if (clearColumnFilter) {
    delete state.columnFilters[clearColumnFilter];
    state.page = 1;
    loadRecords();
    return;
  }
  const clearId = event.target.dataset.clearInput;
  if (clearId) { $(clearId).value = ''; clearFieldError(clearId); return; }
  const filterClearId = event.target.dataset.clearFilterDate;
  if (filterClearId) { $(filterClearId).value = ''; return; }
  const filterButton = event.target.closest('[data-column-filter]');
  if (filterButton) { openColumnFilter(filterButton.dataset.columnFilter, filterButton); return; }
  if (event.target.closest('[data-column-filter-confirm]')) { saveColumnFilter(); return; }
  if (event.target.closest('[data-column-filter-reset]')) { resetColumnFilter(); return; }
  const panel = $('columnFilterPanel');
  if (!panel.hidden && !event.target.closest('#columnFilterPanel')) closeColumnFilter();
});
document.addEventListener('keydown', (event) => {
  if ((event.key === 'Enter' || event.key === ' ') && event.target.dataset.clearColumnFilter) {
    event.preventDefault();
    event.target.click();
    return;
  }
  if (event.key !== 'Escape' || $('columnFilterPanel').hidden) return;
  event.preventDefault();
  const trigger = state.activeFilterTrigger;
  closeColumnFilter();
  trigger?.focus();
});

$('templateButton').addEventListener('click', () => download('/api/records/template', '到店登记导入模板.xlsx').catch((error) => showToast(error.message, true)));
$('exportButton').addEventListener('click', () => download(`/api/records/export?${queryString()}`, '到店登记导出.xlsx').catch((error) => showToast(error.message, true)));
$('importButton').addEventListener('click', () => $('importFile').click());
$('importFile').addEventListener('change', async (event) => {
  const file = event.target.files[0]; if (!file) return;
  const data = new FormData(); data.append('file', file);
  try { const result = await request('/api/records/import', { method: 'POST', body: data }); showToast(result.message); state.page = 1; await loadRecords(); }
  catch (error) { showToast(error.message, true); }
  finally { event.target.value = ''; }
});

$('logoutButton')?.addEventListener('click', async () => {
  try { await fetch('/api/auth/logout', { method: 'POST' }); } catch { /* 忽略网络错误，直接跳登录页 */ }
  window.location.replace('/login');
});

initialize();
