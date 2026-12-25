/**
 * 車帳通 CarLedger — 第二階段後端 (Google Apps Script)
 * ============================================================
 * 使用方式：
 * 1. 建立一個新的 Google 試算表。
 * 2. 點選上方選單「擴充功能」→「Apps Script」。
 * 3. 將此檔案全部內容貼上覆蓋原本的 Code.gs 並儲存。
 * 4. 在上方函式下拉選單選擇 `setupDatabase`，按「執行」並完成授權，
 *    即可自動建立 4 個分頁與格式化表頭。
 * 5. （選用）若想先放入範例資料測試，可再執行一次 `seedSampleData`。
 * 6. 點選右上角「部署」→「新增部署作業」→ 類型選「網頁應用程式」：
 *    - 執行身分：我 (Me)
 *    - 誰可以存取：所有人 (Anyone)
 *    取得網址（以 /exec 結尾）後，貼到前端 App 的「雲端同步設定」即可使用！
 */

/**
 * （選用）個人存取密碼：
 * 若設定非空字串（例如 'my-car-2026'），前端需在「雲端同步設定」輸入相同密碼才能讀寫。
 * 留空 '' 則不檢查密碼。
 */
const API_TOKEN = '';

const SHEET_SCHEMA = {
  Vehicles: {
    idKey: 'vehicle_id',
    headers: ['vehicle_id', '名稱', '車型', '車牌', '預設油品', '初始里程'],
    numberCols: ['初始里程'],
    booleanCols: [],
    dateCols: []
  },
  Fuel_Logs: {
    idKey: 'record_id',
    headers: ['record_id', 'vehicle_id', '日期', '里程', '單價', '公升', '總金額', '是否加滿', '油品', '備註'],
    numberCols: ['里程', '單價', '公升', '總金額'],
    booleanCols: ['是否加滿'],
    dateCols: ['日期']
  },
  Expense_Logs: {
    idKey: 'record_id',
    headers: ['record_id', 'vehicle_id', '日期', '里程', '類別', '項目', '金額', '地點', '備註'],
    numberCols: ['里程', '金額'],
    booleanCols: [],
    dateCols: ['日期']
  },
  Reminders: {
    idKey: 'reminder_id',
    headers: ['reminder_id', 'vehicle_id', '項目名稱', '週期里程', '週期天數', '上次保養里程', '上次保養日期'],
    numberCols: ['週期里程', '週期天數', '上次保養里程'],
    booleanCols: [],
    dateCols: ['上次保養日期']
  }
};

/* ==================== 1. 試算表初始化腳本 ==================== */

/**
 * 一鍵初始化 4 個資料分頁與表頭樣式（可重複執行，不會覆蓋既有資料）
 */
function setupDatabase() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(SHEET_SCHEMA).forEach(function (sheetName) {
    const schema = SHEET_SCHEMA[sheetName];
    let sheet = ss.getSheetByName(sheetName);
    if (!sheet) {
      sheet = ss.insertSheet(sheetName);
    }

    // 若第一列為空才寫入表頭
    const firstRow = sheet.getRange(1, 1, 1, schema.headers.length).getValues()[0];
    const isHeaderEmpty = firstRow.every(function (v) { return v === '' || v === null; });
    if (isHeaderEmpty) {
      sheet.getRange(1, 1, 1, schema.headers.length).setValues([schema.headers]);
    }

    // 美化表頭與凍結首列
    const headerRange = sheet.getRange(1, 1, 1, schema.headers.length);
    headerRange
      .setBackground('#0f766e')
      .setFontColor('#ffffff')
      .setFontWeight('bold')
      .setHorizontalAlignment('center');
    sheet.setFrozenRows(1);

    // 將日期欄整欄設為純文字格式，避免試算表自動轉成含時區的 Date 物件造成差一天
    schema.dateCols.forEach(function (colName) {
      const colIdx = schema.headers.indexOf(colName) + 1;
      if (colIdx > 0) {
        sheet.getRange(2, colIdx, Math.max(1000, sheet.getMaxRows() - 1), 1).setNumberFormat('@');
      }
    });

    // 自動調整欄寬
    for (let c = 1; c <= schema.headers.length; c++) {
      sheet.setColumnWidth(c, c === 1 ? 130 : 120);
    }
  });

  // 移除預設空白的「工作表1 / Sheet1」（若還有其他分頁）
  ['工作表1', 'Sheet1'].forEach(function (defaultName) {
    const s = ss.getSheetByName(defaultName);
    if (s && ss.getSheets().length > 1 && s.getLastRow() === 0) {
      ss.deleteSheet(s);
    }
  });

  Logger.log('✅ 試算表初始化完成：已建立 Vehicles, Fuel_Logs, Expense_Logs, Reminders');
}

/**
 * （選用）寫入一組範例資料（1 台汽車 + 1 台機車），僅在 Vehicles 為空時寫入
 */
function seedSampleData() {
  setupDatabase();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const vSheet = ss.getSheetByName('Vehicles');
  if (vSheet.getLastRow() > 1) {
    Logger.log('⚠️ Vehicles 分頁已有資料，略過寫入範例資料以免重複。');
    return;
  }

  const sample = {
    Vehicles: [
      { vehicle_id: 'VEH-001', 名稱: '家用休旅 RAV4', 車型: 'Toyota RAV4 2.0 尊爵（汽車）', 車牌: 'BKL-8821', 預設油品: '95', 初始里程: 42000 },
      { vehicle_id: 'VEH-002', 名稱: '通勤機車 JET SL', 車型: 'SYM JET SL 125（機車）', 車牌: 'NMP-3590', 預設油品: '92', 初始里程: 11200 }
    ],
    Fuel_Logs: [
      { record_id: 'FUEL-101', vehicle_id: 'VEH-001', 日期: '2026-10-08', 里程: 44510, 單價: 30.4, 公升: 45.8, 總金額: 1392, 是否加滿: true, 油品: '95', 備註: '加滿跳停（基準起點）' },
      { record_id: 'FUEL-102', vehicle_id: 'VEH-001', 日期: '2026-11-04', 里程: 45120, 單價: 29.9, 公升: 43.2, 總金額: 1292, 是否加滿: true, 油品: '95', 備註: '中油自助加油' },
      { record_id: 'FUEL-103', vehicle_id: 'VEH-001', 日期: '2026-12-19', 里程: 46280, 單價: 30.6, 公升: 42.3, 總金額: 1294, 是否加滿: true, 油品: '95', 備註: '中油直營加滿' },
      { record_id: 'FUEL-201', vehicle_id: 'VEH-002', 日期: '2026-11-18', 里程: 12198, 單價: 28.8, 公升: 4.88, 總金額: 141, 是否加滿: true, 油品: '92', 備註: '通勤加油' },
      { record_id: 'FUEL-202', vehicle_id: 'VEH-002', 日期: '2026-12-04', 里程: 12395, 單價: 29.2, 公升: 5.02, 總金額: 147, 是否加滿: true, 油品: '92', 備註: '中油自助加油' }
    ],
    Expense_Logs: [
      { record_id: 'EXP-101', vehicle_id: 'VEH-001', 日期: '2026-09-12', 里程: 43900, 類別: '定期保養', 項目: '機油 + 機油濾芯', 金額: 3850, 地點: 'Toyota 原廠保養廠', 備註: '0W-20 全合成機油' },
      { record_id: 'EXP-201', vehicle_id: 'VEH-002', 日期: '2026-09-28', 里程: 11680, 類別: '定期保養', 項目: '更換機油 + 齒輪油', 金額: 450, 地點: '三陽 SBC 車行', 備註: '10W-40 機油' }
    ],
    Reminders: [
      { reminder_id: 'REM-101', vehicle_id: 'VEH-001', 項目名稱: '更換機油與機油濾芯', 週期里程: 5000, 週期天數: 180, 上次保養里程: 43900, 上次保養日期: '2026-09-12' },
      { reminder_id: 'REM-201', vehicle_id: 'VEH-002', 項目名稱: '更換機油', 週期里程: 1000, 週期天數: 90, 上次保養里程: 11680, 上次保養日期: '2026-09-28' }
    ]
  };

  Object.keys(sample).forEach(function (sheetName) {
    sample[sheetName].forEach(function (rowObj) {
      upsertRowInternal_(sheetName, rowObj);
    });
  });

  Logger.log('✅ 範例資料寫入完成！');
}

/* ==================== 2. Web App HTTP 進入點 ==================== */

function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    verifyToken_(params.token || '');
    const action = params.action || 'ping';

    if (action === 'ping') {
      return jsonResponse_(handlePing_());
    }
    if (action === 'getAll') {
      return jsonResponse_({
        ok: true,
        data: readAllSheets_(),
        syncedAt: new Date().toISOString()
      });
    }
    return jsonResponse_({ ok: false, error: '不支援的 GET action: ' + action });
  } catch (err) {
    return jsonResponse_({ ok: false, error: err.message || String(err) });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    const body = JSON.parse(raw);
    verifyToken_(body.token || '');

    const action = body.action;
    if (action === 'ping') {
      return jsonResponse_(handlePing_());
    }
    if (action === 'getAll') {
      return jsonResponse_({
        ok: true,
        data: readAllSheets_(),
        syncedAt: new Date().toISOString()
      });
    }

    // 寫入類操作加上 ScriptLock 防止併發寫入衝突
    lock.waitLock(12000);

    if (action === 'upsert') {
      const saved = upsertRowInternal_(body.sheet, body.payload);
      return jsonResponse_({ ok: true, record: saved, syncedAt: new Date().toISOString() });
    }

    if (action === 'delete') {
      const removed = deleteRowInternal_(body.sheet, body.id);
      return jsonResponse_({ ok: true, deleted: removed, syncedAt: new Date().toISOString() });
    }

    if (action === 'upsertExpenseWithReminders') {
      const savedExp = upsertRowInternal_('Expense_Logs', body.payload.expense);
      const updatedRems = [];
      (body.payload.reminders || []).forEach(function (rem) {
        updatedRems.push(upsertRowInternal_('Reminders', rem));
      });
      return jsonResponse_({
        ok: true,
        expense: savedExp,
        reminders: updatedRems,
        syncedAt: new Date().toISOString()
      });
    }

    if (action === 'deleteVehicleCascade') {
      const vid = body.vehicle_id;
      if (!vid) throw new Error('缺少 vehicle_id');
      deleteRowInternal_('Vehicles', vid);
      deleteByFieldInternal_('Fuel_Logs', 'vehicle_id', vid);
      deleteByFieldInternal_('Expense_Logs', 'vehicle_id', vid);
      deleteByFieldInternal_('Reminders', 'vehicle_id', vid);
      return jsonResponse_({ ok: true, vehicle_id: vid, syncedAt: new Date().toISOString() });
    }

    if (action === 'replaceAll') {
      setupDatabase();
      const incoming = body.payload || {};
      Object.keys(SHEET_SCHEMA).forEach(function (sheetName) {
        const schema = SHEET_SCHEMA[sheetName];
        const sheet = getOrCreateSheet_(sheetName);
        if (sheet.getLastRow() > 1) {
          sheet.getRange(2, 1, sheet.getLastRow() - 1, schema.headers.length).clearContent();
        }
        const items = incoming[sheetName] || [];
        if (items.length > 0) {
          const rows = items.map(function (obj) {
            return objectToRowArray_(sheetName, obj);
          });
          sheet.getRange(2, 1, rows.length, schema.headers.length).setValues(rows);
        }
      });
      return jsonResponse_({
        ok: true,
        data: readAllSheets_(),
        syncedAt: new Date().toISOString()
      });
    }

    return jsonResponse_({ ok: false, error: '未知的 action: ' + action });
  } catch (err) {
    return jsonResponse_({ ok: false, error: err.message || String(err) });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/* ==================== 3. 核心讀寫輔助函式 ==================== */

function verifyToken_(incomingToken) {
  if (API_TOKEN && String(incomingToken || '') !== String(API_TOKEN)) {
    throw new Error('存取密碼 (API_TOKEN) 錯誤，請確認前端同步設定。');
  }
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getOrCreateSheet_(sheetName) {
  if (!SHEET_SCHEMA[sheetName]) {
    throw new Error('不合法的分頁名稱：' + sheetName);
  }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    setupDatabase();
    sheet = ss.getSheetByName(sheetName);
  }
  return sheet;
}

function handlePing_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const counts = {};
  Object.keys(SHEET_SCHEMA).forEach(function (name) {
    const s = ss.getSheetByName(name);
    counts[name] = s ? Math.max(0, s.getLastRow() - 1) : 0;
  });
  return {
    ok: true,
    spreadsheetName: ss.getName(),
    sheetsReady: Object.keys(SHEET_SCHEMA).every(function (n) { return Boolean(ss.getSheetByName(n)); }),
    counts: counts,
    syncedAt: new Date().toISOString()
  };
}

function readAllSheets_() {
  const result = {};
  Object.keys(SHEET_SCHEMA).forEach(function (sheetName) {
    result[sheetName] = readSheetObjects_(sheetName);
  });
  return result;
}

function readSheetObjects_(sheetName) {
  const schema = SHEET_SCHEMA[sheetName];
  const sheet = getOrCreateSheet_(sheetName);
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];

  const tz = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone() || 'Asia/Taipei';
  const values = sheet.getRange(2, 1, lastRow - 1, schema.headers.length).getValues();
  const out = [];

  values.forEach(function (row) {
    // 跳過全空白列
    if (!row[0] && row.every(function (v) { return v === '' || v === null; })) return;
    const obj = {};
    schema.headers.forEach(function (h, idx) {
      let val = row[idx];
      if (schema.dateCols.indexOf(h) !== -1) {
        if (Object.prototype.toString.call(val) === '[object Date]') {
          val = Utilities.formatDate(val, tz, 'yyyy-MM-dd');
        } else {
          val = String(val || '').trim().replace(/^'/, '');
        }
      } else if (schema.numberCols.indexOf(h) !== -1) {
        val = val === '' || val === null ? 0 : Number(val);
      } else if (schema.booleanCols.indexOf(h) !== -1) {
        val = val === true || String(val).toUpperCase() === 'TRUE' || val === 1 || val === '1';
      } else {
        val = val === null || val === undefined ? '' : String(val);
      }
      obj[h] = val;
    });
    out.push(obj);
  });

  return out;
}

function objectToRowArray_(sheetName, obj) {
  const schema = SHEET_SCHEMA[sheetName];
  return schema.headers.map(function (h) {
    let val = obj[h];
    if (schema.dateCols.indexOf(h) !== -1) {
      // 加上前導單引號強制試算表以純文字保存 YYYY-MM-DD
      const s = String(val || '').trim();
      return s ? "'" + s : '';
    }
    if (schema.numberCols.indexOf(h) !== -1) {
      return val === '' || val === null || val === undefined ? 0 : Number(val);
    }
    if (schema.booleanCols.indexOf(h) !== -1) {
      return Boolean(val);
    }
    return val === null || val === undefined ? '' : String(val);
  });
}

function upsertRowInternal_(sheetName, payload) {
  const schema = SHEET_SCHEMA[sheetName];
  const sheet = getOrCreateSheet_(sheetName);
  const idKey = schema.idKey;
  const targetId = String(payload[idKey] || '').trim();
  if (!targetId) throw new Error('缺少主鍵欄位：' + idKey);

  const rowArr = objectToRowArray_(sheetName, payload);
  const lastRow = sheet.getLastRow();

  if (lastRow > 1) {
    const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0]).trim() === targetId) {
        sheet.getRange(i + 2, 1, 1, schema.headers.length).setValues([rowArr]);
        return payload;
      }
    }
  }

  sheet.getRange(lastRow + 1, 1, 1, schema.headers.length).setValues([rowArr]);
  return payload;
}

function deleteRowInternal_(sheetName, idValue) {
  const sheet = getOrCreateSheet_(sheetName);
  const targetId = String(idValue || '').trim();
  if (!targetId) throw new Error('缺少刪除 ID');
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return false;

  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = ids.length - 1; i >= 0; i--) {
    if (String(ids[i][0]).trim() === targetId) {
      sheet.deleteRow(i + 2);
      return true;
    }
  }
  return false;
}

function deleteByFieldInternal_(sheetName, fieldName, matchValue) {
  const schema = SHEET_SCHEMA[sheetName];
  const colIdx = schema.headers.indexOf(fieldName) + 1;
  if (colIdx <= 0) return 0;

  const sheet = getOrCreateSheet_(sheetName);
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return 0;

  const vals = sheet.getRange(2, colIdx, lastRow - 1, 1).getValues();
  let deleted = 0;
  for (let i = vals.length - 1; i >= 0; i--) {
    if (String(vals[i][0]).trim() === String(matchValue).trim()) {
      sheet.deleteRow(i + 2);
      deleted++;
    }
  }
  return deleted;
}
