/**
 * 通用義工報名查詢 / 統計系統 - GAS 後端
 * 資料來源：Google Sheet（表單回應 / 檢視表）
 * 提供：活動列表、活動資訊、名單查詢、統計報表、管理設定
 *
 * 部署：Web App -> 執行身分「我」，存取權「任何人」
 */

const PROP_ACTIVITIES = 'ACTIVITIES_CONFIG';
const PROP_ADMIN_HASH = 'ADMIN_PWD_HASH';
const PROP_ADMIN_SALT = 'ADMIN_PWD_SALT';
const CACHE_PREFIX = 'VOL_V5_DATA_';
const CACHE_TTL = 60;

/* ===== 主進入點 ===== */
function doPost(e) {
  return doGet(e);
}
function doGet(e) {
  const action = e?.parameter?.action || 'listActivities';
  let result;
  try {
    switch (action) {
      case 'listActivities': result = handleListActivities(e.parameter); break;
      case 'getActivityInfo': result = handleGetActivityInfo(e.parameter); break;
      case 'getList': result = handleGetList(e.parameter); break;
      case 'getReport': result = handleGetReport(e.parameter); break;
      case 'getSummary': result = handleGetSummary(e.parameter); break;
      case 'getNoticeData': result = handleGetNoticeData(e.parameter); break;
      case 'getActivityGroups': result = handleGetActivityGroups(e.parameter); break;
      case 'testConnection': result = handleTestConnection(e.parameter); break;
      case 'getCategoryValues': result = handleGetCategoryValues(e.parameter); break;
      case 'admin_login': result = handleAdminLogin(e.parameter); break;
      case 'unit_login': result = handleUnitLogin(e.parameter); break;
      case 'listUnitsPublic': result = handleListUnitsPublic(e.parameter); break;
      case 'getConfig': result = handleGetConfig(e.parameter); break;
      case 'saveActivity': result = handleSaveActivity(e.parameter); break;
      case 'deleteActivity': result = handleDeleteActivity(e.parameter); break;
      case 'generateCategoryPassword': result = handleGenerateCategoryPassword(e.parameter); break;
      case 'clearCategoryPassword': result = handleClearCategoryPassword(e.parameter); break;
      case 'changePassword': result = handleChangePassword(e.parameter); break;
      case 'createUnit': result = handleCreateUnit(e.parameter); break;
      case 'listUnits': result = handleListUnits(e.parameter); break;
      case 'deleteUnit': result = handleDeleteUnit(e.parameter); break;
      case 'setUnitPassword': result = handleSetUnitPassword(e.parameter); break;
      default: result = { ok: false, error: '未知的 action: ' + action };
    }
  } catch (err) {
    result = { ok: false, error: err.toString() };
  }
  return ContentService.createTextOutput(JSON.stringify(result))
    .setMimeType(ContentService.MimeType.JSON);
}

/* ===== 活動列表 ===== */
function handleListActivities(params) {
  const index = getConfigIndex();
  const unitId = params.unit || '';
  const unitToken = params.unitToken || '';
  // 帶 act 的活動連結本身就是通行證：沒帶 unitToken 也能開該活動
  // （連結開啟後 token 會從網址清除，複製網址列分享不該壞掉）。
  // 單位活動「列表」仍需 unitToken，只回傳連結指定的那一個活動。
  const actOnly = () => {
    if (!params.act) return null;
    const act = getActivityById(params.act);
    if (!act || !act.unit) return null;
    if (unitId && act.unit !== unitId) return null;
    const unit = getUnitById(act.unit);
    if (!unit) return null;
    return { ok: true, activities: [{ id: act.id, name: act.name }], publicToken: unit.token || '' };
  };
  if (!unitId) {
    const single = actOnly();
    if (single) return single;
    const activities = index.activityIds.map(id => getActivityById(id)).filter(a => a && !a.unit)
      .map(a => ({ id: a.id, name: a.name }));
    return { ok: true, activities, publicToken: index.publicToken || '' };
  }
  const unit = getUnitById(unitId);
  if (!unit) return { ok: false, error: '找不到該單位' };
  if (!unit.token || unit.token !== unitToken) {
    if (!unitToken) { const single = actOnly(); if (single) return single; }
    return { ok: false, code: 'NEED_UNIT_TOKEN', error: '單位 Token 驗證失敗' };
  }
  const activities = index.activityIds.map(id => getActivityById(id)).filter(a => a && a.unit === unitId)
    .map(a => ({ id: a.id, name: a.name }));
  return { ok: true, activities, publicToken: unit.token || '' };
}

/* ===== 活動資訊 ===== */
function authorizeActivity(params, activity) {
  const index = getConfigIndex();
  // 總管理員／單位管理員已驗證身分，直接放行
  if (resolveAdminAuth(params)) return { ok: true };
  const token = params.token || '';
  const key = params.key || '';
  const unitToken = activity.unit ? (getUnitById(activity.unit)?.token || '') : '';
  const validToken = activity.unit ? unitToken : (index.publicToken || '');
  if (validToken && token !== validToken) return { ok: false, code: 'BAD_TOKEN', error: 'Token 驗證失敗' };
  const accessKey = activity.accessKey || '';
  if (accessKey && key !== accessKey) return { ok: false, code: 'NEED_KEY', error: '此活動需輸入存取金鑰' };
  return { ok: true };
}

/**
 * 表單填錯的資料：大組欄位被填成是非題的答案（例如「是」）。
 * 只排除這類固定值，大組與小組同名（如小組叫「大組」）是正常資料，要保留。
 */
const NOISE_GROUP_VALUES = ['是', '否', '有', '無', 'TRUE', 'FALSE'];

function isNoiseRow(row, gf) {
  if (!gf) return false;
  const g = String(row[gf] ?? '').trim();
  if (!g) return false;
  const upper = g.toUpperCase();
  return NOISE_GROUP_VALUES.some(v => v === g || v === upper);
}

function handleGetActivityInfo(params) {
  const actId = params.act;
  if (!actId) return { ok: false, error: '缺少活動 ID' };
  const activity = getActivityById(actId);
  if (!activity) return { ok: false, error: '找不到該活動' };
  // 向下相容：舊活動若無 sheetId，從 sheetUrl 補上並存回
  if (!activity.sheetId && activity.sheetUrl) {
    activity.sheetId = extractSheetId(activity.sheetUrl);
    if (activity.sheetId) saveActivityRecord(activity);
  }
  const auth = authorizeActivity(params, activity);
  if (!auth.ok) return { ok: false, code: auth.code, error: auth.error };
  const data = readSpreadsheetData(activity);
  if (!data.ok) return data;
  const gf = activity.groupField;
  const sf = activity.subgroupField;
  const rows = data.rawRows.filter(r => !isNoiseRow(r, gf));
  // 依大組分組的小組清單
  const subgroupsByGroup = {};
  rows.forEach(r => {
    const g = String(r[gf] ?? '').trim() || '（未分組）';
    const s = String(r[sf] ?? '').trim() || '（未分小組）';
    if (!subgroupsByGroup[g]) subgroupsByGroup[g] = {};
    subgroupsByGroup[g][s] = true;
  });
  const subgroupsByGroupArr = {};
  Object.keys(subgroupsByGroup).forEach(g => {
    subgroupsByGroupArr[g] = Object.keys(subgroupsByGroup[g]).sort((a,b)=>a.localeCompare(b,'zh-TW'));
  });
  const displayFields = (activity.displayFields && activity.displayFields.length) ? activity.displayFields : data.headers;
  // 大組留空的資料在畫面上叫「（未分組）」，下拉選單也要有這個選項，連結才查得到
  const groupValues = uniqueValues(rows, activity.groupField);
  if (rows.some(r => !String(r[gf] ?? '').trim()) && groupValues.indexOf('（未分組）') < 0) {
    groupValues.push('（未分組）');
  }
  return {
    ok: true,
    activity: {
      id: activity.id,
      name: activity.name,
      groupField: activity.groupField || '',
      subgroupField: activity.subgroupField || '',
      roleField: activity.roleField || '',
      genderField: activity.genderField || '',
      birthYearField: activity.birthYearField || '',
      nameField: activity.nameField || '',
      phoneField: activity.phoneField || '',
      numField: activity.numField || '',
      dayMappings: normalizeDayMappings(activity.dayMappings || []),
      displayFields: activity.displayFields || [],
      unit: activity.unit || '',
      accessKey: activity.accessKey || ''
    },
    headers: data.headers,
    groupValues: groupValues,
    subgroupValues: uniqueValues(rows, activity.subgroupField),
    subgroupsByGroup: subgroupsByGroupArr,
    recColWidths: computeRecColWidths(data.headers, rows, displayFields)
  };
}

function uniqueValues(rows, field) {
  if (!field) return [];
  const set = {};
  rows.forEach(r => { const v = String(r[field] ?? '').trim(); if (v) set[v] = true; });
  return Object.keys(set).sort((a,b) => a.localeCompare(b,'zh-TW'));
}

/* ===== 名單查詢 ===== */
function handleGetList(params) {
  const actId = params.act;
  const group = params.group || '';
  const subgroup = params.subgroup || '';
  const pwd = params.pwd || '';
  if (!actId) return { ok: false, error: '缺少活動 ID' };
  const activity = getActivityById(actId);
  if (!activity) return { ok: false, error: '找不到該活動' };
  const auth = authorizeActivity(params, activity);
  if (!auth.ok) return { ok: false, code: auth.code, error: auth.error };

  // 密碼驗證：protectedCategories 以大組／小組名稱為 key。
  // 不在這裡用查詢參數判斷（不指定組別、或只指定小組，都能繞過舊檢查），
  // 改為讀到資料後逐列過濾，見 filterProtectedRows。
  // 管理員已驗證身分，不受組別密碼限制。
  const isAdmin = !!resolveAdminAuth(params);
  const protectedSet = activity.protectedCategories || {};
  const hasProtection = Object.keys(protectedSet).length > 0;

  // 有組別密碼的活動不使用結果快取：快取 key 不含密碼，
  // 已解鎖的結果若被快取，未解鎖的查詢會直接拿到完整名單。
  const cacheKey = CACHE_PREFIX + actId + '_v' + (activity.cacheVersion||0) + '_' + group + '_' + subgroup;
  const cache = CacheService.getScriptCache();
  if (!hasProtection) {
    const cached = cache.get(cacheKey);
    if (cached) return JSON.parse(cached);
  }

  const data = readSpreadsheetData(activity);
  if (!data.ok) return data;

  let rows = data.rawRows.filter(r => !isNoiseRow(r, activity.groupField));
  if (group) rows = rows.filter(r => {
    const v = String(r[activity.groupField] ?? '').trim();
    return group === '（未分組）' ? !v : v === group;
  });
  if (subgroup && subgroup !== '選擇全部') rows = rows.filter(r => {
    const v = String(r[activity.subgroupField] ?? '').trim();
    return subgroup === '（未分小組）' ? !v : v === subgroup;
  });

  // 排序：小組名稱 → 身分別（幹部 → 義工/一般義工 → 學員）→ 姓名
  const sf = activity.subgroupField, rf = activity.roleField, nf = activity.nameField;
  const roleRank = v => {
    const s = String(v ?? '').trim();
    if (s === '幹部') return 0;
    if (s === '義工' || s === '一般義工') return 1;
    if (s === '學員') return 2;
    return s ? 3 : 4;
  };
  rows = rows.slice().sort((a, b) => {
    const sa = String(a[sf] ?? '').trim(), sb = String(b[sf] ?? '').trim();
    if (sa !== sb) return sa.localeCompare(sb, 'zh-TW');
    const ra = roleRank(a[rf]), rb = roleRank(b[rf]);
    if (ra !== rb) return ra - rb;
    return String(a[nf] ?? '').trim().localeCompare(String(b[nf] ?? '').trim(), 'zh-TW');
  });

  // 逐列套用組別密碼：未解鎖的列不回傳。
  // 查全部／查大組時只隱藏鎖定的列（回報 lockedRows 讓前台提示）；
  // 若查詢範圍內的列全部被鎖定，回 NEED_PWD 讓使用者輸入密碼。
  const filtered = filterProtectedRows(rows, activity, protectedSet, pwd, isAdmin);
  if (rows.length > 0 && filtered.rows.length === 0 && filtered.lockedRows > 0) {
    return { ok: false, code: 'NEED_PWD', error: '此組別已鎖定，需輸入正確密碼' };
  }
  rows = filtered.rows;

  const displayFields = (activity.displayFields && activity.displayFields.length) ? activity.displayFields : data.headers;
  const projected = rows.map(row => displayFields.map(f => {
    const i = data.headers.indexOf(f);
    return i >= 0 ? row[data.headers[i]] : null;
  }));

  const result = {
    ok: true, name: activity.name, fields: displayFields, rows: projected,
    lockedRows: filtered.lockedRows,
    updatedAt: new Date().toISOString()
  };
  if (!hasProtection) {
    try { cache.put(cacheKey, JSON.stringify(result), CACHE_TTL); } catch(e) {}
  }
  return result;
}

/**
 * 逐列判斷組別密碼。一列的解鎖條件（任一成立即可）：
 * - 管理員身分
 * - 該列大組與小組都沒有設定密碼
 * - 輸入密碼等於該列大組的密碼（大組幹部可看全組）
 * - 輸入密碼等於該列小組的密碼（小組幹部可看自己小組，即使大組有鎖）
 * 回傳 { rows: 可顯示的列, lockedRows: 被隱藏的列數 }。
 */
function filterProtectedRows(rows, activity, protectedSet, pwd, isAdmin) {
  if (isAdmin || !protectedSet || Object.keys(protectedSet).length === 0) {
    return { rows: rows, lockedRows: 0 };
  }
  const gf = activity.groupField, sf = activity.subgroupField;
  const visible = [];
  let lockedRows = 0;
  rows.forEach(row => {
    const g = String(row[gf] ?? '').trim();
    const s = String(row[sf] ?? '').trim();
    const gPwd = g ? protectedSet[g] : '';
    const sPwd = s ? protectedSet[s] : '';
    if ((!gPwd && !sPwd) || (pwd && (pwd === gPwd || pwd === sPwd))) visible.push(row);
    else lockedRows++;
  });
  return { rows: visible, lockedRows: lockedRows };
}

/* ===== 統計報表 ===== */
function handleGetReport(params) {
  const actId = params.act;
  if (!actId) return { ok: false, error: '缺少活動 ID' };
  const activity = getActivityById(actId);
  if (!activity) return { ok: false, error: '找不到該活動' };
  // 統計報表僅限管理員或該單位管理員（後台）
  const reportAuth = resolveAdminAuth(params);
  if (!reportAuth) {
    return { ok: false, code: 'NEED_ADMIN', error: '統計報表僅限管理員使用' };
  }
  if (reportAuth.role === 'unit' && activity.unit !== reportAuth.unit.id) {
    return { ok: false, error: '不可查看其他單位的活動' };
  }
  const auth = authorizeActivity(params, activity);
  if (!auth.ok) return { ok: false, code: auth.code, error: auth.error };

  const data = readSpreadsheetData(activity);
  if (!data.ok) return data;

  const gf = activity.groupField;
  const sf = activity.subgroupField;
  const rf = activity.roleField;
  const gendf = activity.genderField;
  const byf = activity.birthYearField;
  // 略過完全空白的日期設定（label 與所有欄位皆空）＋同日合併＋依日期排序
  const days = normalizeDayMappings(activity.dayMappings || []);
  const dayMeta = days.map(d => ({
    label: d.label,
    attendance: !!d.attendanceField,
    breakfast: !!d.breakfastField,
    lunch: !!d.lunchField,
    dinner: !!d.dinnerField,
    lodging: !!d.lodgingField
  }));

  // 過濾（可選）
  const filterGroup = params.group || '';
  const filterSubgroup = params.subgroup || '';
  let rows = data.rawRows.filter(r => !isNoiseRow(r, gf));
  if (filterGroup) rows = rows.filter(r => {
    const v = String(r[gf] ?? '').trim();
    return filterGroup === '（未分組）' ? !v : v === filterGroup;
  });
  if (filterSubgroup) rows = rows.filter(r => {
    const v = String(r[sf] ?? '').trim();
    return filterSubgroup === '（未分小組）' ? !v : v === filterSubgroup;
  });

  // 建立 group -> subgroup 結構
  const groupMap = {};
  rows.forEach(row => {
    const g = String(row[gf] ?? '').trim() || '（未分組）';
    const s = String(row[sf] ?? '').trim() || '（未分小組）';
    if (!groupMap[g]) groupMap[g] = {};
    if (!groupMap[g][s]) groupMap[g][s] = [];
    groupMap[g][s].push(row);
  });

  const groups = Object.keys(groupMap).sort((a,b)=>a.localeCompare(b,'zh-TW')).map(g => {
    const subgroups = Object.keys(groupMap[g]).sort((a,b)=>a.localeCompare(b,'zh-TW')).map(s => {
      const rs = groupMap[g][s];
      return buildSubgroupReport(rs, days, rf, gendf, byf, s);
    });
    // group totals
    const allRows = subgroups.reduce((acc, sg) => acc.concat(sg._rows || []), []);
    // 重新從原始 rows 聚合 group
    const gRows = rows.filter(r => String(r[gf] ?? '').trim() === g || (g === '（未分組）' && !String(r[gf] ?? '').trim()));
    const groupReport = buildAggregate(gRows, days, rf, gendf, byf);
    return {
      name: g,
      subgroups: subgroups.map(({_rows, ...rest}) => rest),
      ...groupReport
    };
  });

  // grand total
  const grand = buildAggregate(rows, days, rf, gendf, byf);

  return {
    ok: true,
    name: activity.name,
    actId: actId,
    accessKey: activity.accessKey || '',
    unitId: activity.unit || '',
    unitToken: activity.unit ? (getUnitById(activity.unit)?.token || '') : '',
    themeColor: activity.themeColor || '',
    groups,
    total: grand,
    dayLabels: days.map(d=>d.label),
    dayMeta
  };
}

const DAY_FIELDS = ['attendanceField', 'breakfastField', 'lunchField', 'dinnerField', 'lodgingField'];

function dayDateKey(label) {
  const m = String(label || '').match(/^(\d{1,2})\/(\d{1,2})/);
  return m ? Number(m[1]) * 100 + Number(m[2]) : null;
}

/**
 * 日期設定整理：
 * 1. 移除完全空白的日期
 * 2. 同一天（8/7 與 8/07）合併欄位；若同欄位指向不同來源則不合併
 * 3. 全部都是 M/D 格式時依日期排序
 */
function normalizeDayMappings(list) {
  const kept = (list || []).filter(d => d && ((d.label && String(d.label).trim()) || DAY_FIELDS.some(f => d[f])));
  const out = [];
  const byKey = {};
  kept.forEach(d => {
    const key = dayDateKey(d.label);
    if (key === null) { out.push(Object.assign({}, d)); return; }
    const cur = byKey[key];
    if (!cur) {
      const o = Object.assign({}, d);
      byKey[key] = o;
      out.push(o);
      return;
    }
    const conflict = DAY_FIELDS.some(f => cur[f] && d[f] && cur[f] !== d[f]);
    if (conflict) { out.push(Object.assign({}, d)); return; }
    DAY_FIELDS.forEach(f => { if (!cur[f] && d[f]) cur[f] = d[f]; });
  });
  if (out.length && out.every(d => dayDateKey(d.label) !== null)) {
    out.sort((a, b) => dayDateKey(a.label) - dayDateKey(b.label));
  }
  return out;
}

function buildSubgroupReport(rows, days, rf, gendf, byf, name) {
  const agg = buildAggregate(rows, days, rf, gendf, byf);
  agg._rows = rows;
  agg.name = name;
  return agg;
}

function isOne(v) {
  const s = String(v ?? '').trim();
  return s === '1' || s === '1.0' || s.toLowerCase() === 'true' || s === '是' || s === 'Y' || s === 'y' || s === '參加' || s === '出席';
}

/* ===== 公開統計總表（只回人數，不含個人資料） ===== */
function countHeadcount(rows, rf, gendf) {
  const hc = { total: rows.length, male: 0, female: 0, cadre: 0, volunteer: 0 };
  rows.forEach(r => {
    const gender = String(r[gendf] ?? '').trim();
    if (gender === '男') hc.male++;
    else if (gender === '女') hc.female++;
    const role = String(r[rf] ?? '').trim();
    if (role === '幹部') hc.cadre++;
    else hc.volunteer++;
  });
  return hc;
}

/* 每日人力：有出席欄用出席人數；沒有出席欄的日期，
   統一用當日用餐最大值（早／午／晚餐人數取最大）呈現。 */
function countDaily(rows, days) {
  return days.map(d => {
    if (d.attendanceField) {
      return rows.filter(r => isOne(r[d.attendanceField])).length;
    }
    const mealCounts = [d.breakfastField, d.lunchField, d.dinnerField]
      .filter(Boolean)
      .map(f => rows.filter(r => isOne(r[f])).length);
    return mealCounts.length ? Math.max.apply(null, mealCounts) : 0;
  });
}

function handleGetSummary(params) {
  const actId = params.act;
  if (!actId) return { ok: false, error: '缺少活動 ID' };
  const activity = getActivityById(actId);
  if (!activity) return { ok: false, error: '找不到該活動' };
  const auth = authorizeActivity(params, activity);
  if (!auth.ok) return { ok: false, code: auth.code, error: auth.error };
  const adminAuth = resolveAdminAuth(params);
  if (adminAuth && adminAuth.role === 'unit' && activity.unit !== adminAuth.unit.id) {
    return { ok: false, error: '不可查看其他單位的活動' };
  }
  const cacheKey = CACHE_PREFIX + 'SUM_' + actId + '_v' + (activity.cacheVersion || 0) + '_d1';
  const cache = CacheService.getScriptCache();
  const cached = cache.get(cacheKey);
  if (cached) return JSON.parse(cached);

  const data = readSpreadsheetData(activity);
  if (!data.ok) return data;

  const gf = activity.groupField, sf = activity.subgroupField;
  const rf = activity.roleField, gendf = activity.genderField;
  const map = {};
  data.rawRows.filter(r => !isNoiseRow(r, gf)).forEach(row => {
    const g = String(row[gf] ?? '').trim() || '（未分組）';
    const s = String(row[sf] ?? '').trim() || '（未分小組）';
    if (!map[g]) map[g] = {};
    if (!map[g][s]) map[g][s] = [];
    map[g][s].push(row);
  });

  const days = normalizeDayMappings(activity.dayMappings || []);
  const groups = Object.keys(map).sort((a, b) => a.localeCompare(b, 'zh-TW')).map(g => {
    const subs = Object.keys(map[g]).sort((a, b) => a.localeCompare(b, 'zh-TW')).map(s => ({
      name: s,
      headcount: countHeadcount(map[g][s], rf, gendf),
      daily: countDaily(map[g][s], days)
    }));
    const allRows = subs.reduce((acc, sg) => acc.concat(map[g][sg.name]), []);
    return {
      name: g,
      headcount: countHeadcount(allRows, rf, gendf),
      daily: countDaily(allRows, days),
      subgroups: subs
    };
  });

  const allValidRows = data.rawRows.filter(r => !isNoiseRow(r, gf));
  const result = {
    ok: true,
    name: activity.name,
    actId: actId,
    themeColor: activity.themeColor || '',
    dayLabels: days.map(d => d.label),
    // 每日人數來源：attendance＝出席欄，meals＝當日用餐最大值，none＝無資料
    daySources: days.map(d => d.attendanceField ? 'attendance'
      : (d.breakfastField || d.lunchField || d.dinnerField) ? 'meals' : 'none'),
    groups,
    total: countHeadcount(allValidRows, rf, gendf),
    totalDaily: countDaily(allValidRows, days)
  };
  try { cache.put(cacheKey, JSON.stringify(result), 300); } catch (e) {}
  return result;
}

/* ===== 通知單套印資料 ===== */
function sortRosterRows(rows, sf, rf, nf) {
  const roleRank = v => {
    const s = String(v ?? '').trim();
    if (s === '幹部') return 0;
    if (s === '義工' || s === '一般義工') return 1;
    if (s === '學員') return 2;
    return s ? 3 : 4;
  };
  return rows.slice().sort((a, b) => {
    const sa = String(a[sf] ?? '').trim(), sb = String(b[sf] ?? '').trim();
    if (sa !== sb) return sa.localeCompare(sb, 'zh-TW');
    const ra = roleRank(a[rf]), rb = roleRank(b[rf]);
    if (ra !== rb) return ra - rb;
    return String(a[nf] ?? '').trim().localeCompare(String(b[nf] ?? '').trim(), 'zh-TW');
  });
}

function handleGetNoticeData(params) {
  const actId = params.act;
  if (!actId) return { ok: false, error: '缺少活動 ID' };
  const activity = getActivityById(actId);
  if (!activity) return { ok: false, error: '找不到該活動' };
  const auth = resolveAdminAuth(params);
  if (!auth) return { ok: false, error: '管理密碼錯誤' };
  if (auth.role === 'unit' && activity.unit !== auth.unit.id) return { ok: false, error: '不可查看其他單位的活動' };

  const data = readSpreadsheetData(activity);
  if (!data.ok) return data;

  const gf = activity.groupField, sf = activity.subgroupField;
  const nf = activity.nameField, rf = activity.roleField;
  let rows = data.rawRows.filter(r => !isNoiseRow(r, gf));

  // 依大組批次篩選（逗號分隔）
  const groupFilter = String(params.group || '').split(',').map(s => s.trim()).filter(Boolean);
  if (groupFilter.length) {
    rows = rows.filter(r => groupFilter.indexOf(String(r[gf] ?? '').trim()) >= 0);
  }

  rows = sortRosterRows(rows, sf, rf, nf);

  const nc = Object.assign({
    region: '', classPrefix: '', serialPrefix: '', reportInfo: '', notices: [],
    contactName: '', contactPhone: '', serialStart: 1, serialDigits: 3,
    showBarcode: true, showQr: true
  }, activity.noticeConfig || {});

  const digits = Math.max(1, Math.min(6, Number(nc.serialDigits) || 3));
  const start = Number(nc.serialStart) || 1;
  // 編號欄位：優先使用管理者指定的欄位，其次才是自動偵測
  const autoNumField = data.headers.filter(h => h === '編號')[0]
    || data.headers.filter(h => String(h).includes('編號'))[0] || '';
  const numField = (activity.numField && data.headers.indexOf(activity.numField) >= 0)
    ? activity.numField : autoNumField;

  const people = rows.map((r, i) => {
    const rawNum = numField ? String(r[numField] ?? '').trim() : '';
    const autoCode = String(nc.serialPrefix || '') + String(start + i).padStart(digits, '0');
    return {
      name: String(r[nf] ?? '').trim(),
      group: String(r[gf] ?? '').trim() || '（未分組）',
      subgroup: String(r[sf] ?? '').trim(),
      role: String(r[rf] ?? '').trim(),
      code: rawNum || autoCode,
      fromSheet: !!rawNum,
      autoCode: autoCode,
      serial: start + i
    };
  });

  return {
    ok: true,
    name: activity.name,
    numField: numField,
    themeColor: activity.themeColor || '',
    noticeConfig: nc,
    groups: uniqueValues(rows, gf),
    people: people
  };
}

function buildAggregate(rows, days, rf, gendf, byf) {
  const headcount = countHeadcount(rows, rf, gendf);

  const manpowerByDay = days.map(d => {
    const m = { label: d.label, male: 0, female: 0, total: 0 };
    rows.forEach(r => {
      const f = d.attendanceField;
      if (!f) return;
      if (isOne(r[f])) {
        m.total++;
        const gender = String(r[gendf] ?? '').trim();
        if (gender === '男') m.male++;
        else if (gender === '女') m.female++;
      }
    });
    return m;
  });

  const mealsByDay = days.map(d => {
    const mk = (field) => {
      const o = { male: 0, female: 0, total: 0 };
      if (!field) return o;
      rows.forEach(r => {
        if (isOne(r[field])) {
          o.total++;
          const gender = String(r[gendf] ?? '').trim();
          if (gender === '男') o.male++;
          else if (gender === '女') o.female++;
        }
      });
      return o;
    };
    return {
      label: d.label,
      breakfast: mk(d.breakfastField),
      lunch: mk(d.lunchField),
      dinner: mk(d.dinnerField)
    };
  });

  const lodgingByDay = days.map(d => {
    const o = { label: d.label, male: 0, female: 0, total: 0 };
    const field = d.lodgingField;
    if (field) rows.forEach(r => {
      if (isOne(r[field])) {
        o.total++;
        const gender = String(r[gendf] ?? '').trim();
        if (gender === '男') o.male++;
        else if (gender === '女') o.female++;
      }
    });
    return o;
  });

  let maxBedTotal = 0, maxBedMale = 0, maxBedFemale = 0;
  lodgingByDay.forEach(d => {
    if (d.total > maxBedTotal) maxBedTotal = d.total;
    if (d.male > maxBedMale) maxBedMale = d.male;
    if (d.female > maxBedFemale) maxBedFemale = d.female;
  });

  return {
    headcount,
    manpowerByDay,
    mealsByDay,
    lodgingByDay,
    maxBed: { male: maxBedMale, female: maxBedFemale, total: maxBedTotal }
  };
}

/* ===== 測試連線 ===== */
function handleTestConnection(params) {
  if (!resolveAdminAuth(params)) return { ok: false, error: '管理密碼錯誤' };
  const url = params.url;
  if (!url) return { ok: false, error: '缺少試算表網址' };
  const sheetId = extractSheetId(url);
  if (!sheetId) return { ok: false, error: '無法從網址解析試算表 ID' };
  try {
    const ss = SpreadsheetApp.openById(sheetId);
    const sheet = params.sheetName ? ss.getSheetByName(params.sheetName) : ss.getSheets()[0];
    if (!sheet) return { ok: false, error: '找不到工作表' };
    const headers = sheet.getRange(1,1,1,sheet.getLastColumn()).getValues()[0].map(h=>String(h).trim()).filter(h=>h);
    return { ok: true, fields: headers, sheetName: sheet.getName(), sheetId };
  } catch (err) {
    const msg = err.toString();
    if (msg.includes('permission') || msg.includes('權限') || msg.includes('找不到')) {
      return { ok: false, error: '無法存取試算表，請確認已分享給 krad1985@gmail.com' };
    }
    return { ok: false, error: msg };
  }
}

function handleGetCategoryValues(params) {
  if (!resolveAdminAuth(params)) return { ok: false, error: '管理密碼錯誤' };
  const url = params.url; const field = params.field;
  if (!url) return { ok: false, error: '缺少試算表網址' };
  if (!field) return { ok: false, error: '缺少欄位' };
  const sheetId = extractSheetId(url);
  if (!sheetId) return { ok: false, error: '無法解析試算表 ID' };
  try {
    const ss = SpreadsheetApp.openById(sheetId);
    const sheet = params.sheetName ? ss.getSheetByName(params.sheetName) : ss.getSheets()[0];
    const lastRow = sheet.getLastRow(); const lastCol = sheet.getLastColumn();
    if (lastRow < 2) return { ok: true, values: [] };
    const headers = sheet.getRange(1,1,1,lastCol).getValues()[0].map(h=>String(h).trim());
    const idx = headers.indexOf(field);
    if (idx < 0) return { ok: true, values: [] };
    const data = sheet.getRange(2, idx+1, lastRow-1, 1).getValues().flat();
    const set = {};
    data.forEach(v => { const s = String(v).trim(); if (s) set[s]=true; });
    return { ok: true, values: Object.keys(set).sort((a,b)=>a.localeCompare(b,'zh-TW')) };
  } catch (err) { return { ok: false, error: err.toString() }; }
}

/* ===== Auth ===== */
function resolveAdminAuth(params) {
  if (params.unit && params.unitPwd) {
    const unit = getUnitById(params.unit);
    if (unit && verifyUnitAdminPassword(unit, params.unitPwd)) return { role: 'unit', unit };
    return null;
  }
  if (verifyAdminPassword(params.pwd)) return { role: 'admin' };
  return null;
}
function handleAdminLogin(params) {
  const pwd = params.pwd || '';
  const storedHash = PropertiesService.getScriptProperties().getProperty(PROP_ADMIN_HASH);
  const storedSalt = PropertiesService.getScriptProperties().getProperty(PROP_ADMIN_SALT);
  if (!storedHash || !storedSalt) {
    const salt = generateSalt(); const hash = hashPassword(pwd, salt);
    const props = PropertiesService.getScriptProperties();
    props.setProperty(PROP_ADMIN_HASH, hash); props.setProperty(PROP_ADMIN_SALT, salt);
    return { ok: true, firstTime: true };
  }
  return { ok: verifyPassword(pwd, storedHash, storedSalt), firstTime: false };
}
function handleUnitLogin(params) {
  const unitId = params.unit || ''; const pwd = params.pwd || '';
  if (!unitId) return { ok: false, error: '缺少單位 ID' };
  const unit = getUnitById(unitId);
  if (!unit) return { ok: false, error: '找不到該單位' };
  if (!verifyUnitAdminPassword(unit, pwd)) return { ok: false, error: '單位管理密碼錯誤' };
  return { ok: true, unit: { id: unit.id, name: unit.name, token: unit.token || '' } };
}
function verifyUnitAdminPassword(unit, pwd) {
  if (!unit || !unit.adminHash || !unit.adminSalt) return false;
  return verifyPassword(pwd || '', unit.adminHash, unit.adminSalt);
}
function handleListUnitsPublic(params) {
  const index = getConfigIndex();
  const units = index.units.map(id => getUnitById(id)).filter(u=>u);
  return { ok: true, units: units.map(u=>({id:u.id, name:u.name})) };
}

function handleGetConfig(params) {
  if (params.unit && params.unitPwd) {
    const unit = getUnitById(params.unit);
    if (!unit) return { ok: false, error: '找不到該單位' };
    if (!verifyUnitAdminPassword(unit, params.unitPwd)) return { ok: false, error: '單位管理密碼錯誤' };
    const activities = getAllActivities().filter(a => a.unit === unit.id).map(withNormalizedDays);
    return { ok: true, role: 'unit', unit: { id: unit.id, name: unit.name, token: unit.token || '' },
      config: { activities, units: [{ id: unit.id, name: unit.name, token: unit.token || '' }] } };
  }
  if (!verifyAdminPassword(params.pwd)) return { ok: false, error: '管理密碼錯誤' };
  const index = getConfigIndex();
  const units = index.units.map(id => getUnitById(id)).filter(u=>u);
  const allActivities = getAllActivities().map(withNormalizedDays);
  return { ok: true, role: 'admin', config: {
    activities: allActivities,
    units: units.map(u => ({ id: u.id, name: u.name, token: u.token || '', activityCount: allActivities.filter(a=>a.unit===u.id).length })),
    publicToken: index.publicToken || ''
  } };
}

function withNormalizedDays(a) {
  if (!a) return a;
  return Object.assign({}, a, { dayMappings: normalizeDayMappings(a.dayMappings || []) });
}

function handleCreateUnit(params) {
  if (!verifyAdminPassword(params.pwd)) return { ok: false, error: '管理密碼錯誤' };
  const name = (params.name || '').trim(); const unitAdminPwd = params.unitAdminPwd || '';
  if (!name) return { ok: false, error: '請輸入單位名稱' };
  if (unitAdminPwd.length < 6) return { ok: false, error: '單位管理密碼至少 6 碼' };
  const unitId = 'unit_' + Date.now() + '_' + Math.random().toString(36).slice(2,6);
  const salt = generateSalt();
  const unit = { id: unitId, name, adminHash: hashPassword(unitAdminPwd, salt), adminSalt: salt, token: generatePublicToken() };
  saveUnitRecord(unit);
  const index = getConfigIndex(); index.units.push(unitId); saveConfigIndex(index);
  return { ok: true, id: unitId, name, token: unit.token };
}
function handleListUnits(params) {
  if (!verifyAdminPassword(params.pwd)) return { ok: false, error: '管理密碼錯誤' };
  const index = getConfigIndex();
  const units = index.units.map(id => getUnitById(id)).filter(u=>u);
  return { ok: true, units: units.map(u => ({ id: u.id, name: u.name, token: u.token || '', activityCount: getAllActivities().filter(a=>a.unit===u.id).length })) };
}
function handleDeleteUnit(params) {
  if (!verifyAdminPassword(params.pwd)) return { ok: false, error: '管理密碼錯誤' };
  const unitId = params.id;
  if (!unitId) return { ok: false, error: '缺少單位 ID' };
  const unit = getUnitById(unitId); if (!unit) return { ok: false, error: '找不到該單位' };
  if (getAllActivities().some(a => a.unit === unitId)) return { ok: false, error: '該單位尚有活動' };
  deleteUnitRecord(unitId);
  const index = getConfigIndex(); index.units = index.units.filter(u=>u!==unitId); saveConfigIndex(index);
  return { ok: true };
}
function handleSetUnitPassword(params) {
  if (!verifyAdminPassword(params.pwd)) return { ok: false, error: '管理密碼錯誤' };
  const unitId = params.id; const newPwd = params.newPwd || '';
  if (!unitId) return { ok: false, error: '缺少單位 ID' };
  if (newPwd.length < 6) return { ok: false, error: '新密碼至少 6 碼' };
  const unit = getUnitById(unitId); if (!unit) return { ok: false, error: '找不到該單位' };
  const salt = generateSalt(); unit.adminHash = hashPassword(newPwd, salt); unit.adminSalt = salt; saveUnitRecord(unit);
  return { ok: true };
}

function handleSaveActivity(params) {
  // unit admin
  if (params.unit && params.unitPwd) {
    const unit = getUnitById(params.unit);
    if (!unit) return { ok: false, error: '找不到該單位' };
    if (!verifyUnitAdminPassword(unit, params.unitPwd)) return { ok: false, error: '單位管理密碼錯誤' };
    const activityData = JSON.parse(params.data || '{}');
    if (!activityData.sheetId && activityData.sheetUrl) activityData.sheetId = extractSheetId(activityData.sheetUrl);
    activityData.unit = unit.id;
    activityData.protectedCategories = activityData.protectedCategories || {};
    activityData.cacheVersion = (activityData.cacheVersion || 0) + 1;
    if (!activityData.id) {
      activityData.id = 'act_' + Date.now() + '_' + Math.random().toString(36).slice(2,6);
      saveActivityRecord(activityData);
      const index = getConfigIndex(); index.activityIds.push(activityData.id); saveConfigIndex(index);
    } else {
      const existing = getActivityById(activityData.id);
      if (!existing) return { ok: false, error: '找不到該活動' };
      if (existing.unit !== unit.id) return { ok: false, error: '不可編輯其他單位的活動' };
      // _partial update（如代表色、通知單設定）需與現有設定合併，避免整筆覆蓋
      saveActivityRecord(Object.assign({}, existing, activityData));
    }
    return { ok: true, id: activityData.id };
  }
  if (!verifyAdminPassword(params.pwd)) return { ok: false, error: '管理密碼錯誤' };
  const activityData = JSON.parse(params.data || '{}');
  if (!activityData.sheetId && activityData.sheetUrl) activityData.sheetId = extractSheetId(activityData.sheetUrl);
  if (activityData.unit && !getUnitById(activityData.unit)) return { ok: false, error: '找不到指定的單位' };
  activityData.protectedCategories = activityData.protectedCategories || {};
  activityData.cacheVersion = (activityData.cacheVersion || 0) + 1;
  if (!activityData.id) {
    activityData.id = 'act_' + Date.now() + '_' + Math.random().toString(36).slice(2,6);
    saveActivityRecord(activityData);
    const index = getConfigIndex(); index.activityIds.push(activityData.id); saveConfigIndex(index);
  } else {
    const existing = getActivityById(activityData.id);
    if (!existing) return { ok: false, error: '找不到該活動' };
    // 部分更新（代表色、通知單設定）需與現有設定合併，避免整筆覆蓋
    saveActivityRecord(Object.assign({}, existing, activityData));
  }
  return { ok: true, id: activityData.id };
}

function handleDeleteActivity(params) {
  if (params.unit && params.unitPwd) {
    const unit = getUnitById(params.unit);
    if (!unit) return { ok: false, error: '找不到該單位' };
    if (!verifyUnitAdminPassword(unit, params.unitPwd)) return { ok: false, error: '單位管理密碼錯誤' };
    const id = params.id; if (!id) return { ok: false, error: '缺少活動 ID' };
    const existing = getActivityById(id); if (!existing) return { ok: false, error: '找不到該活動' };
    if (existing.unit !== unit.id) return { ok: false, error: '不可刪除其他單位的活動' };
    deleteActivityRecord(id);
    const index = getConfigIndex(); index.activityIds = index.activityIds.filter(a=>a!==id); saveConfigIndex(index);
    return { ok: true };
  }
  if (!verifyAdminPassword(params.pwd)) return { ok: false, error: '管理密碼錯誤' };
  const id = params.id; if (!id) return { ok: false, error: '缺少活動 ID' };
  deleteActivityRecord(id);
  const index = getConfigIndex(); index.activityIds = index.activityIds.filter(a=>a!==id); saveConfigIndex(index);
  return { ok: true };
}

/* 活動設定編輯權限：總管理員或該單位管理員 */
function authorizeActivityEdit(params, activity) {
  if (params.unit && params.unitPwd) {
    const unit = getUnitById(params.unit);
    if (!unit || !verifyUnitAdminPassword(unit, params.unitPwd)) return false;
    return activity.unit === unit.id;
  }
  return verifyAdminPassword(params.pwd);
}

function handleGenerateCategoryPassword(params) {
  const actId = params.act; const cat = params.cat;
  if (!actId || !cat) return { ok: false, error: '缺少活動或分類' };
  const activity = getActivityById(actId); if (!activity) return { ok: false, error: '找不到該活動' };
  if (!authorizeActivityEdit(params, activity)) return { ok: false, error: '管理密碼錯誤' };
  activity.protectedCategories = activity.protectedCategories || {};
  const password = generateCategoryPassword();
  activity.protectedCategories[cat] = password;
  activity.cacheVersion = (activity.cacheVersion || 0) + 1;
  saveActivityRecord(activity);
  return { ok: true, password, cat };
}

function handleClearCategoryPassword(params) {
  const actId = params.act; const cat = params.cat;
  if (!actId || !cat) return { ok: false, error: '缺少活動或分類' };
  const activity = getActivityById(actId); if (!activity) return { ok: false, error: '找不到該活動' };
  if (!authorizeActivityEdit(params, activity)) return { ok: false, error: '管理密碼錯誤' };
  activity.protectedCategories = activity.protectedCategories || {};
  delete activity.protectedCategories[cat];
  activity.cacheVersion = (activity.cacheVersion || 0) + 1;
  saveActivityRecord(activity);
  return { ok: true, cat };
}

/* 列出活動的大組／小組，以及已設定的密碼 */
function handleGetActivityGroups(params) {
  const actId = params.act;
  if (!actId) return { ok: false, error: '缺少活動 ID' };
  const activity = getActivityById(actId);
  if (!activity) return { ok: false, error: '找不到該活動' };
  const auth = resolveAdminAuth(params);
  if (!auth) return { ok: false, error: '管理密碼錯誤' };
  if (auth.role === 'unit' && activity.unit !== auth.unit.id) return { ok: false, error: '不可查看其他單位的活動' };
  const data = readSpreadsheetData(activity);
  if (!data.ok) return data;
  const gf = activity.groupField, sf = activity.subgroupField;
  const rows = data.rawRows.filter(r => !isNoiseRow(r, gf));
  const map = {};
  rows.forEach(r => {
    const g = String(r[gf] ?? '').trim() || '（未分組）';
    const s = String(r[sf] ?? '').trim();
    if (!map[g]) map[g] = [];
    if (s && map[g].indexOf(s) < 0) map[g].push(s);
  });
  Object.keys(map).forEach(g => map[g].sort((a,b)=>a.localeCompare(b,'zh-TW')));
  const groups = Object.keys(map).sort((a,b)=>a.localeCompare(b,'zh-TW')).map(g => ({ name: g, subgroups: map[g] }));
  return { ok: true, groups, protectedCategories: activity.protectedCategories || {} };
}


function handleChangePassword(params) {
  if (!verifyAdminPassword(params.oldPwd)) return { ok: false, error: '舊密碼錯誤' };
  const newPwd = params.newPwd || '';
  if (newPwd.length < 6) return { ok: false, error: '新密碼至少 6 碼' };
  const salt = generateSalt(); const hash = hashPassword(newPwd, salt);
  const props = PropertiesService.getScriptProperties();
  props.setProperty(PROP_ADMIN_HASH, hash); props.setProperty(PROP_ADMIN_SALT, salt);
  return { ok: true };
}

/* ===== 儲存工具 ===== */
function getConfigIndex() {
  const props = PropertiesService.getScriptProperties();
  const idxJson = props.getProperty('ACTIVITIES_INDEX');
  if (idxJson) { try { return JSON.parse(idxJson); } catch(e){} }
  const json = props.getProperty(PROP_ACTIVITIES);
  if (json) {
    try {
      const legacy = JSON.parse(json);
      if (legacy.activities || legacy.publicToken) {
        const index = { publicToken: legacy.publicToken || '', units: [], activityIds: [] };
        (legacy.activities || []).forEach(a => { if (a.id) { props.setProperty('ACT_' + a.id, JSON.stringify(a)); index.activityIds.push(a.id); } });
        props.deleteProperty(PROP_ACTIVITIES);
        props.setProperty('ACTIVITIES_INDEX', JSON.stringify(index));
        return index;
      }
    } catch(e) {}
  }
  return { publicToken: generatePublicToken(), units: [], activityIds: [] };
}
function saveConfigIndex(index) {
  PropertiesService.getScriptProperties().setProperty('ACTIVITIES_INDEX', JSON.stringify(index));
}
function getActivityById(actId) {
  const json = PropertiesService.getScriptProperties().getProperty('ACT_' + actId);
  if (!json) return null;
  try { return JSON.parse(json); } catch(e) { return null; }
}
function saveActivityRecord(act) {
  PropertiesService.getScriptProperties().setProperty('ACT_' + act.id, JSON.stringify(act));
}
function deleteActivityRecord(actId) {
  PropertiesService.getScriptProperties().deleteProperty('ACT_' + actId);
}
function getUnitById(unitId) {
  const json = PropertiesService.getScriptProperties().getProperty('UNIT_' + unitId);
  if (!json) return null;
  try { return JSON.parse(json); } catch(e) { return null; }
}
function saveUnitRecord(unit) {
  PropertiesService.getScriptProperties().setProperty('UNIT_' + unit.id, JSON.stringify(unit));
}
function deleteUnitRecord(unitId) {
  PropertiesService.getScriptProperties().deleteProperty('UNIT_' + unitId);
}
function getAllActivities() {
  const index = getConfigIndex();
  return index.activityIds.map(id => getActivityById(id)).filter(a=>a);
}
function verifyAdminPassword(pwd) {
  const props = PropertiesService.getScriptProperties();
  const hash = props.getProperty(PROP_ADMIN_HASH); const salt = props.getProperty(PROP_ADMIN_SALT);
  if (!hash || !salt) return false;
  return verifyPassword(pwd, hash, salt);
}
function hashPassword(pwd, salt) {
  const input = pwd + ':' + salt;
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, input);
  return bytesToHex(digest);
}
function verifyPassword(pwd, hash, salt) { return hashPassword(pwd, salt) === hash; }
function generateSalt() {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Math.random().toString(36) + Date.now());
  return bytesToHex(bytes).slice(0,16);
}
function bytesToHex(bytes) { return bytes.map(b => ('0' + (b & 0xFF).toString(16)).slice(-2)).join(''); }
function generatePublicToken() { return 'pub_' + Math.random().toString(36).slice(2) + Date.now().toString(36); }
function generateCategoryPassword() {
  // 用 UUID 當亂數來源（Math.random 可預測），8 碼、避開易混淆字元
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const hex = Utilities.getUuid().replace(/-/g, '');
  let pwd = '';
  for (let i = 0; i < 8; i++) {
    pwd += chars.charAt(parseInt(hex.substr(i * 4, 4), 16) % chars.length);
  }
  return pwd;
}
function extractSheetId(url) { const m = (url||'').match(/\/d\/([a-zA-Z0-9-_]+)/); return m ? m[1] : null; }

function readSpreadsheetData(activity) {
  try {
    const ss = SpreadsheetApp.openById(activity.sheetId);
    let sheet;
    if (activity.sheetName) { sheet = ss.getSheetByName(activity.sheetName); if (!sheet) return { ok: false, error: '找不到指定工作表：' + activity.sheetName }; }
    else sheet = ss.getSheets()[0];
    const lastRow = sheet.getLastRow();
    if (lastRow < 2) return { ok: true, headers: [], rawRows: [] };
    const lastCol = sheet.getLastColumn();
    const headers = sheet.getRange(1,1,1,lastCol).getValues()[0].map(h=>String(h).trim());
    const data = sheet.getRange(2,1,lastRow-1,lastCol).getValues();
    const nf = activity.nameField, gf = activity.groupField, sf = activity.subgroupField;
    // 整列沒有任何內容，或姓名／大組／小組全部空白（只有其他非人員欄位有值）→ 視為噪音資料，不列入名單與統計
    const rawRows = data.filter(row => row.some(c => String(c).trim() !== ''))
      .map(row => { const obj = {}; headers.forEach((h,i) => { obj[h] = row[i]; }); return obj; })
      .filter(obj => {
        const n = nf ? String(obj[nf] ?? '').trim() : '';
        const g = gf ? String(obj[gf] ?? '').trim() : '';
        const s = sf ? String(obj[sf] ?? '').trim() : '';
        return n !== '' || g !== '' || s !== '';
      });
    return { ok: true, headers, rawRows };
  } catch (err) { return { ok: false, error: err.toString() }; }
}

/**
 * 依實際填寫內容估算各顯示欄位的建議欄寬（px）
 */
function estimateTextUnits(text) {
  let u = 0;
  for (const ch of String(text)) {
    u += ch.codePointAt(0) > 0x2E7F ? 2 : 1;
  }
  return u;
}
function computeRecColWidths(headers, rawRows, fields) {
  const UNIT_PX = 7.5;
  const PADDING_PX = 40;
  const MIN_W = 76;
  const MAX_W = 640;
  const rec = {};
  if (!fields || !fields.length) return rec;
  fields.forEach(f => {
    if (headers.indexOf(f) < 0) return;
    // 小組至少 5 個中文字；其他三欄至少 4 個中文字；日期欄（11/16早餐）表頭換行，可窄
    const isDateCol = /^\d{1,2}\/\d{1,2}/.test(f);
    let minForField = isDateCol ? 58 : MIN_W;
    if (f === '小組') minForField = 120;
    else if (f === '身分別' || f === '大組' || f === '姓名') minForField = 100;
    const lens = [];
    rawRows.forEach(row => {
      const v = row[f];
      if (v === null || v === undefined) return;
      const s = String(v).trim();
      if (s === '') return;
      lens.push(estimateTextUnits(s));
    });
    let base = 0;
    if (lens.length) {
      const sum = lens.reduce(function(acc, v) { return acc + v; }, 0);
      const avg = sum / lens.length;
      const sorted = lens.slice().sort(function(a, b) { return a - b; });
      const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.85));
      base = Math.max(avg, sorted[idx]);
    }
    const headerUnits = isDateCol
      ? Math.max(
          estimateTextUnits(f.match(/^\d{1,2}\/\d{1,2}/)[0]),
          estimateTextUnits(f.replace(/^\d{1,2}\/\d{1,2}\s*/, ''))
        )
      : Math.min(estimateTextUnits(f), 20);
    const units = Math.max(base, Math.ceil(headerUnits / 2));
    rec[f] = Math.max(minForField, Math.min(MAX_W, Math.round(units * UNIT_PX + PADDING_PX)));
  });
  return rec;
}

function setDefaultAdminPassword() {
  const pwd = 'cyccadmin'; const salt = generateSalt(); const hash = hashPassword(pwd, salt);
  const props = PropertiesService.getScriptProperties();
  props.setProperty(PROP_ADMIN_HASH, hash); props.setProperty(PROP_ADMIN_SALT, salt);
  return '管理密碼已設定為 cyccadmin';
}