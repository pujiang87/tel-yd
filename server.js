import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import express from 'express';
import multer from 'multer';
import { createAuth } from './auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDirectory = process.env.DATA_DIRECTORY ? path.resolve(process.env.DATA_DIRECTORY) : path.join(__dirname, 'data');
const dataFile = path.join(dataDirectory, 'records.json');
const storesFile = path.join(dataDirectory, 'stores.json');
const uploadDirectory = path.join(__dirname, 'uploads');
const app = express();
const port = Number(process.env.PORT || 3000);
const defaultStores = ['武侯簇桥店', '双流东升店'];
const templateHeaders = ['日期', '手机号', '车牌号', '企微添加', '私微添加', '预约日期', '到店日期', '是否到店', '是否反馈客资', '去向门店', '备注'];
const headerAliases = {
  日期: 'date', 手机号: 'phone', 车牌号: 'plateNumber', 企微添加: 'enterpriseWechat', 是否添加企业微信: 'enterpriseWechat',
  私微添加: 'personalWechat', 是否添加个人微信: 'personalWechat', 预约日期: 'appointmentTime', 预约时间: 'appointmentTime', 到店日期: 'arrivalTime', 到店时间: 'arrivalTime',
  是否到店: 'arrived', 到店: 'arrived', 是否反馈客资: 'customerFeedback', 客资反馈: 'customerFeedback', 去向门店: 'destinationStore', 备注: 'notes'
};
let mutationQueue = Promise.resolve();

await fs.mkdir(dataDirectory, { recursive: true });
await fs.mkdir(uploadDirectory, { recursive: true });
try { await fs.access(dataFile); } catch { await fs.writeFile(dataFile, '[]\n', 'utf8'); }
try { await fs.access(storesFile); } catch { await fs.writeFile(storesFile, `${JSON.stringify(defaultStores, null, 2)}\n`, 'utf8'); }

app.set('trust proxy', 'loopback');
app.use(express.json({ limit: '1mb' }));
await createAuth({ app, publicDir: path.join(__dirname, 'public'), dataDirectory });
app.get('/api/health', (_request, response) => response.json({ status: 'ok', app: 'tel-yd' }));
app.use(express.static(path.join(__dirname, 'public')));
const upload = multer({ dest: uploadDirectory, limits: { fileSize: 5 * 1024 * 1024 } });

async function readRecords() {
  return JSON.parse(await fs.readFile(dataFile, 'utf8'));
}

async function writeRecords(records) {
  const temporaryFile = `${dataFile}.${process.pid}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(temporaryFile, `${JSON.stringify(records, null, 2)}\n`, 'utf8');
  await fs.rename(temporaryFile, dataFile);
}

async function readStores() {
  const stores = JSON.parse(await fs.readFile(storesFile, 'utf8'));
  return Array.isArray(stores) ? stores : defaultStores;
}

async function writeStores(stores) {
  const temporaryFile = `${storesFile}.${process.pid}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(temporaryFile, `${JSON.stringify(stores, null, 2)}\n`, 'utf8');
  await fs.rename(temporaryFile, storesFile);
}

// JSON 文件存储没有事务；同一服务实例内将读改写操作串行化，避免并发覆盖。
function runMutation(task) {
  const next = mutationQueue.then(task, task);
  mutationQueue = next.catch(() => {});
  return next;
}

function cleanText(value) {
  return String(value ?? '').trim();
}

function cellValueToText(cell) {
  const value = cell.value?.result ?? cell.value;
  if (value instanceof Date) {
    const date = formatDate(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate());
    if (value.getUTCHours() || value.getUTCMinutes() || value.getUTCSeconds()) return `${date} ${String(value.getUTCHours()).padStart(2, '0')}:${String(value.getUTCMinutes()).padStart(2, '0')}`;
    return date;
  }
  return cleanText(cell.text);
}

function parseBoolean(value, fieldName, allowEmpty = false) {
  if (typeof value === 'boolean') return value;
  const normalized = cleanText(value).toLowerCase();
  if (['是', 'yes', 'true', '1', '已添加'].includes(normalized)) return true;
  if (['否', 'no', 'false', '0', '未添加'].includes(normalized)) return false;
  if (!normalized && allowEmpty) return null;
  if (!normalized) return false;
  throw new Error(`${fieldName}仅支持“是”或“否”`);
}

function formatDate(year, month, day) {
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) throw new Error('日期不存在');
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function excelSerialToDate(serial) {
  const date = new Date(Date.UTC(1899, 11, 30) + Number(serial) * 24 * 60 * 60 * 1000);
  return formatDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

function normalizeDate(value, fallbackYear = new Date().getFullYear()) {
  const text = cleanText(value);
  if (!text) return '';
  if (/^\d{5}(?:\.0+)?$/.test(text)) return excelSerialToDate(text);
  const normalized = text.replace(/[／]/g, '/').replace(/[．]/g, '.').replace(/年/g, '-').replace(/月/g, '-').replace(/日/g, '').trim();
  const dateText = normalized.replace(/(?:T|\s)+\d{1,2}:\d{1,2}(?::\d{1,2})?(?:\.\d+)?(?:Z)?$/i, '').replace(/\s/g, '');
  const match = dateText.match(/^(?:(\d{4})[-/.])?(\d{1,2})[-/.](\d{1,2})$/);
  if (!match) throw new Error('日期格式无法识别，请填写如 2026-06-01、2026/6/1 或 6.1');
  return formatDate(Number(match[1] || fallbackYear), Number(match[2]), Number(match[3]));
}

function normalizeDateOnly(value, fieldName, fallbackDate) {
  if (!cleanText(value)) return '';
  try {
    return normalizeDate(value, Number(fallbackDate.slice(0, 4)) || new Date().getFullYear());
  } catch (error) {
    throw new Error(`${fieldName}${error.message}`);
  }
}

function normalizeStore(value) {
  const store = cleanText(value);
  const aliases = { 双流店: '双流东升店', 东升店: '双流东升店', 武侯店: '武侯簇桥店', 簇桥店: '武侯簇桥店' };
  return aliases[store] || store;
}

function normalizePlateNumber(value) {
  const plateNumber = cleanText(value).replace(/\s/g, '').toUpperCase();
  if (!plateNumber || plateNumber === '川A') return '';
  const standardPlate = /^[\u4E00-\u9FFF][A-HJ-NP-Z][A-HJ-NP-Z0-9]{5,6}$/;
  const specialPlate = /^[\u4E00-\u9FFF][A-HJ-NP-Z][A-HJ-NP-Z0-9]{4}[挂学警港澳]$/;
  if (!standardPlate.test(plateNumber) && !specialPlate.test(plateNumber)) throw new Error('车牌号格式不正确，请填写如 川A12345');
  return plateNumber;
}

function normalizeStoreName(value) {
  const name = cleanText(value);
  if (!name) throw new Error('门店名称不能为空');
  if (name.length > 30) throw new Error('门店名称不能超过 30 个字符');
  return name;
}

async function ensureDestinationStore(record) {
  const stores = await readStores();
  if (record.destinationStore && !stores.includes(record.destinationStore)) throw new Error(`去向门店不存在，请从门店字典中选择或留空`);
}

function normalizeRecord(input) {
  const date = normalizeDate(input.date);
  const record = {
    date,
    phone: cleanText(input.phone).replace(/[\s-]/g, ''),
    plateNumber: normalizePlateNumber(input.plateNumber),
    enterpriseWechat: parseBoolean(input.enterpriseWechat, '企业微信'),
    personalWechat: parseBoolean(input.personalWechat, '个人微信'),
    appointmentTime: normalizeDateOnly(input.appointmentTime, '预约日期', date),
    arrivalTime: normalizeDateOnly(input.arrivalTime, '到店日期', date),
    arrived: parseBoolean(input.arrived, '是否到店', true),
    customerFeedback: parseBoolean(input.customerFeedback ?? false, '是否反馈客资'),
    destinationStore: normalizeStore(input.destinationStore),
    notes: cleanText(input.notes)
  };
  if (!record.date) throw new Error('日期不能为空');
  if (!/^1[3-9]\d{9}$/.test(record.phone)) throw new Error('请输入正确的 11 位中国大陆手机号');
  if (!record.destinationStore) throw new Error('去向门店不能为空');
  if (record.notes.length > 500) throw new Error('备注不能超过 500 个字符');
  return record;
}

function toExcelRow(record) {
  return {
    日期: record.date,
    手机号: record.phone,
    车牌号: record.plateNumber,
    企微添加: record.enterpriseWechat ? '是' : '否',
    私微添加: record.personalWechat ? '是' : '否',
    预约日期: record.appointmentTime?.slice(0, 10) || '',
    到店日期: record.arrivalTime?.slice(0, 10) || '',
    是否到店: record.arrived === null ? '' : (record.arrived ? '是' : '否'),
    是否反馈客资: record.customerFeedback ? '是' : '否',
    去向门店: record.destinationStore,
    备注: record.notes
  };
}

function filterRecords(records, query) {
  const keyword = cleanText(query.keyword).toLowerCase();
  return records.filter((record) => {
    if (keyword && ![record.phone, record.plateNumber, record.notes].join(' ').toLowerCase().includes(keyword)) return false;
    if (query.phone && !record.phone.includes(cleanText(query.phone))) return false;
    if (query.plateNumber && !record.plateNumber.toLowerCase().includes(cleanText(query.plateNumber).toLowerCase())) return false;
    if (query.enterpriseWechat !== undefined && query.enterpriseWechat !== '' && String(Boolean(record.enterpriseWechat)) !== query.enterpriseWechat) return false;
    if (query.personalWechat !== undefined && query.personalWechat !== '' && String(Boolean(record.personalWechat)) !== query.personalWechat) return false;
    if (query.store && record.destinationStore !== query.store) return false;
    if (query.arrived === 'pending' && record.arrived !== null) return false;
    if (query.arrived !== undefined && query.arrived !== '' && query.arrived !== 'pending' && String(record.arrived) !== query.arrived) return false;
    if (query.customerFeedback !== undefined && query.customerFeedback !== '' && String(Boolean(record.customerFeedback)) !== query.customerFeedback) return false;
    if (query.dateFrom && record.date < query.dateFrom) return false;
    if (query.dateTo && record.date > query.dateTo) return false;
    const appointmentDate = record.appointmentTime?.slice(0, 10) || '';
    if (query.appointmentFrom && (!appointmentDate || appointmentDate < query.appointmentFrom)) return false;
    if (query.appointmentTo && (!appointmentDate || appointmentDate > query.appointmentTo)) return false;
    const arrivalDate = record.arrivalTime?.slice(0, 10) || '';
    if (query.arrivalFrom && (!arrivalDate || arrivalDate < query.arrivalFrom)) return false;
    if (query.arrivalTo && (!arrivalDate || arrivalDate > query.arrivalTo)) return false;
    if (query.notes && !record.notes.toLowerCase().includes(cleanText(query.notes).toLowerCase())) return false;
    return true;
  });
}

function sortRecords(records) {
  return [...records].sort((a, b) => `${b.date}${b.createdAt}`.localeCompare(`${a.date}${a.createdAt}`));
}

function recordKey(record) {
  return `${record.date}::${record.phone}`;
}

app.get('/api/stores', async (_request, response, next) => {
  try { response.json({ data: await readStores() }); } catch (error) { next(error); }
});

app.post('/api/stores', async (request, response, next) => {
  try {
    await runMutation(async () => {
      const name = normalizeStoreName(request.body.name);
      const stores = await readStores();
      if (stores.includes(name)) return response.status(409).json({ message: '该门店已存在' });
      stores.push(name);
      await writeStores(stores);
      response.status(201).json({ data: name });
    });
  } catch (error) { next(error); }
});

app.put('/api/stores/:name', async (request, response, next) => {
  try {
    await runMutation(async () => {
      const previousName = cleanText(request.params.name);
      const name = normalizeStoreName(request.body.name);
      const stores = await readStores();
      const index = stores.indexOf(previousName);
      if (index < 0) return response.status(404).json({ message: '门店不存在或已删除' });
      if (name !== previousName && stores.includes(name)) return response.status(409).json({ message: '该门店已存在' });
      stores[index] = name;
      const records = await readRecords();
      records.forEach((record) => { if (record.destinationStore === previousName) record.destinationStore = name; });
      await writeStores(stores);
      await writeRecords(records);
      response.json({ data: name });
    });
  } catch (error) { next(error); }
});

app.delete('/api/stores/:name', async (request, response, next) => {
  try {
    await runMutation(async () => {
      const name = cleanText(request.params.name);
      const stores = await readStores();
      if (!stores.includes(name)) return response.status(404).json({ message: '门店不存在或已删除' });
      if (stores.length === 1) return response.status(409).json({ message: '至少保留一个门店' });
      const records = await readRecords();
      if (records.some((record) => record.destinationStore === name)) return response.status(409).json({ message: '该门店已有登记数据，不能删除；可先重命名或调整记录门店' });
      await writeStores(stores.filter((store) => store !== name));
      response.status(204).end();
    });
  } catch (error) { next(error); }
});

app.get('/api/records', async (request, response, next) => {
  try {
    const requestedPage = Number(request.query.page);
    const requestedSize = Number(request.query.size);
    const page = Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
    const size = Number.isInteger(requestedSize) && requestedSize > 0 ? Math.min(requestedSize, 100) : 10;
    const filtered = sortRecords(filterRecords(await readRecords(), request.query));
    response.json({ data: filtered.slice((page - 1) * size, page * size), total: filtered.length, page, size });
  } catch (error) { next(error); }
});

app.get('/api/statistics/daily', async (request, response, next) => {
  try {
    const grouped = new Map();
    filterRecords(await readRecords(), request.query).forEach((record) => {
      const store = record.destinationStore || '未指定门店';
      const key = `${record.date}::${store}`;
      const summary = grouped.get(key) || { date: record.date, store, registrationCount: 0, arrivalCount: 0 };
      summary.registrationCount += 1;
      if (record.arrived === true) summary.arrivalCount += 1;
      grouped.set(key, summary);
    });
    const data = [...grouped.values()].sort((left, right) => right.date.localeCompare(left.date) || left.store.localeCompare(right.store)).map((item) => ({ ...item, arrivalRate: item.registrationCount ? Number((item.arrivalCount / item.registrationCount * 100).toFixed(1)) : 0 }));
    const totals = data.reduce((result, item) => ({ registrationCount: result.registrationCount + item.registrationCount, arrivalCount: result.arrivalCount + item.arrivalCount }), { registrationCount: 0, arrivalCount: 0 });
    response.json({ data, totals: { ...totals, arrivalRate: totals.registrationCount ? Number((totals.arrivalCount / totals.registrationCount * 100).toFixed(1)) : 0 } });
  } catch (error) { next(error); }
});

app.post('/api/records', async (request, response, next) => {
  try {
    await runMutation(async () => {
      const normalized = normalizeRecord(request.body);
      await ensureDestinationStore(normalized);
      const records = await readRecords();
      if (records.some((item) => recordKey(item) === recordKey(normalized))) return response.status(409).json({ message: '该日期和手机号的登记记录已存在，请在列表中编辑' });
      const record = { id: crypto.randomUUID(), ...normalized, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      records.push(record);
      await writeRecords(records);
      response.status(201).json({ data: record });
    });
  } catch (error) { next(error); }
});

app.put('/api/records/:id', async (request, response, next) => {
  try {
    await runMutation(async () => {
      const records = await readRecords();
      const index = records.findIndex((item) => item.id === request.params.id);
      if (index < 0) return response.status(404).json({ message: '登记记录不存在或已删除' });
      const normalized = normalizeRecord(request.body);
      await ensureDestinationStore(normalized);
      if (records.some((item, itemIndex) => itemIndex !== index && recordKey(item) === recordKey(normalized))) return response.status(409).json({ message: '该日期和手机号的登记记录已存在，请合并后保存' });
      records[index] = { ...records[index], ...normalized, updatedAt: new Date().toISOString() };
      await writeRecords(records);
      response.json({ data: records[index] });
    });
  } catch (error) { next(error); }
});

app.delete('/api/records/:id', async (request, response, next) => {
  try {
    await runMutation(async () => {
      const records = await readRecords();
      const retained = records.filter((item) => item.id !== request.params.id);
      if (retained.length === records.length) return response.status(404).json({ message: '登记记录不存在或已删除' });
      await writeRecords(retained);
      response.status(204).end();
    });
  } catch (error) { next(error); }
});

async function sendWorkbook(response, rows, fileName) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = '到店登记应用';
  const worksheet = workbook.addWorksheet('到店登记');
  worksheet.columns = [12, 16, 14, 11, 11, 20, 20, 11, 12, 16, 40].map((width, index) => ({ header: templateHeaders[index], key: templateHeaders[index], width }));
  rows.forEach((row) => worksheet.addRow(row));
  worksheet.getRow(1).font = { bold: true };
  const buffer = await workbook.xlsx.writeBuffer();
  response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  response.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`);
  response.send(buffer);
}

app.get('/api/records/export', async (request, response, next) => {
  try { await sendWorkbook(response, filterRecords(sortRecords(await readRecords()), request.query).map(toExcelRow), `到店登记_${new Date().toISOString().slice(0, 10)}.xlsx`); } catch (error) { next(error); }
});

app.get('/api/records/template', async (_request, response, next) => {
  try { await sendWorkbook(response, [{ 日期: '2026-07-11', 手机号: '13800138000', 车牌号: '川A12345', 企微添加: '是', 私微添加: '否', 预约日期: '2026-07-11', 到店日期: '2026-07-11', 是否到店: '是', 是否反馈客资: '否', 去向门店: (await readStores())[0] || '', 备注: '示例数据，请删除后填写' }], '到店登记导入模板.xlsx'); } catch (error) { next(error); }
});

app.post('/api/records/import', upload.single('file'), async (request, response, next) => {
  try {
    if (!request.file) return response.status(400).json({ message: '请上传 Excel 文件' });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await fs.readFile(request.file.path));
    const sheet = workbook.worksheets[0];
    if (!sheet) throw new Error('Excel 中未找到工作表');
    const headers = [];
    sheet.getRow(1).eachCell({ includeEmpty: false }, (cell, columnNumber) => { headers[columnNumber] = cleanText(cell.text); });
    if (!headers.filter(Boolean).length || !headers.some((header) => headerAliases[header])) throw new Error('未识别到有效表头，请使用下载的导入模板');
    const rows = [];
    sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber === 1) return;
      const mapped = {};
      headers.forEach((header, columnNumber) => { if (header) mapped[headerAliases[header] || header] = cellValueToText(row.getCell(columnNumber)); });
      rows.push({ rowNumber, values: mapped });
    });
    if (!rows.length) throw new Error('Excel 中没有可导入的数据');
    await runMutation(async () => {
      const errors = [];
      const imported = [];
      const availableStores = await readStores();
      let lastDate = '';
      let skippedRows = 0;
      rows.forEach((row) => {
        const values = { ...row.values };
        if (!cleanText(values.date) && !cleanText(values.phone)) { skippedRows += 1; return; }
        if (!cleanText(values.date) && lastDate) values.date = lastDate;
        if (!cleanText(values.enterpriseWechat)) values.enterpriseWechat = false;
        if (!cleanText(values.personalWechat)) values.personalWechat = false;
        if (!cleanText(values.arrived)) values.arrived = null;
        if (!cleanText(values.customerFeedback)) values.customerFeedback = false;
        try {
          const record = normalizeRecord(values);
          if (!availableStores.includes(record.destinationStore)) throw new Error('去向门店不存在，请先在门店管理中维护');
          lastDate = record.date;
          imported.push(record);
        } catch (error) { errors.push(`第 ${row.rowNumber} 行：${error.message}`); }
      });
      if (errors.length) return response.status(422).json({ message: `导入失败，共 ${errors.length} 行不符合要求`, errors: errors.slice(0, 20), totalErrors: errors.length });
      if (!imported.length) return response.status(400).json({ message: '未识别到包含有效手机号的数据行' });
      const now = new Date().toISOString();
      const records = await readRecords();
      const recordIndexes = new Map(records.map((record, index) => [recordKey(record), index]));
      let createdCount = 0;
      let updatedCount = 0;
      imported.forEach((record) => {
        const key = recordKey(record);
        const index = recordIndexes.get(key);
        if (index === undefined) {
          recordIndexes.set(key, records.length);
          records.push({ id: crypto.randomUUID(), ...record, createdAt: now, updatedAt: now });
          createdCount += 1;
        } else {
          records[index] = { ...records[index], ...record, updatedAt: now };
          updatedCount += 1;
        }
      });
      await writeRecords(records);
      response.status(201).json({ message: `导入完成：新增 ${createdCount} 条，更新 ${updatedCount} 条${skippedRows ? `，已跳过 ${skippedRows} 行空手机号数据` : ''}`, count: imported.length, createdCount, updatedCount, skippedRows });
    });
  } catch (error) { next(error); } finally { if (request.file) fs.unlink(request.file.path).catch(() => {}); }
});

app.use((error, _request, response, _next) => {
  if (error instanceof multer.MulterError) return response.status(400).json({ message: '上传失败，Excel 文件不得超过 5MB' });
  response.status(400).json({ message: error.message || '请求处理失败' });
});

app.listen(port, process.env.HOST || '127.0.0.1', () => console.log(`到店登记应用已启动：http://${process.env.HOST || '127.0.0.1'}:${port}`));
