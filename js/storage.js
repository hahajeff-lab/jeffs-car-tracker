/**
 * 資料儲存與雲端同步層 (CarStorage)
 * - 支援「本機假資料模式 (mock)」與「Google 試算表雲端模式 (gas)」無縫切換
 * - 採用 text/plain POST 避開 GAS CORS preflight 問題，並支援 redirect: 'follow'
 * - 雲端模式下會同步快取一份資料至 localStorage，讓手機開啟 PWA 時能瞬間載入
 */
window.CarStorage = (function () {
  /**
   * （選用）若想把 GAS 網址直接寫死在程式碼中（多台裝置免手動輸入），
   * 請填在下方 DEFAULT_GAS_URL（以 /exec 結尾）與 DEFAULT_API_TOKEN。
   * 留空時可在 App 內的「雲端同步設定」視窗貼上網址即可。
   */
  const DEFAULT_GAS_URL = '';
  const DEFAULT_API_TOKEN = '';

  const MOCK_KEY = 'carledger_mock_db_v2';
  const GAS_CACHE_KEY = 'carledger_gas_cache_v1';
  const SYNC_CFG_KEY = 'carledger_sync_cfg_v1';

  function generateId(prefix) {
    const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
    return `${prefix}-${Date.now().toString(36).slice(-4).toUpperCase()}${rand}`;
  }

  function getEmptyDB() {
    return { Vehicles: [], Fuel_Logs: [], Expense_Logs: [], Reminders: [] };
  }

  function loadSyncConfig() {
    try {
      const raw = localStorage.getItem(SYNC_CFG_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return {
            mode: parsed.mode === 'gas' && (parsed.gasUrl || DEFAULT_GAS_URL) ? 'gas' : 'mock',
            gasUrl: parsed.gasUrl || DEFAULT_GAS_URL,
            apiToken: parsed.apiToken ?? DEFAULT_API_TOKEN,
            spreadsheetName: parsed.spreadsheetName || '',
            lastSyncedAt: parsed.lastSyncedAt || ''
          };
        }
      }
    } catch (_) {}

    if (DEFAULT_GAS_URL) {
      return {
        mode: 'gas',
        gasUrl: DEFAULT_GAS_URL,
        apiToken: DEFAULT_API_TOKEN,
        spreadsheetName: '',
        lastSyncedAt: ''
      };
    }
    return {
      mode: 'mock',
      gasUrl: '',
      apiToken: '',
      spreadsheetName: '',
      lastSyncedAt: ''
    };
  }

  function saveSyncConfig(cfg) {
    try {
      localStorage.setItem(SYNC_CFG_KEY, JSON.stringify(cfg));
    } catch (_) {}
    return cfg;
  }

  function isGasMode() {
    const cfg = loadSyncConfig();
    return cfg.mode === 'gas' && Boolean(cfg.gasUrl);
  }

  function normalizeDB(parsed) {
    return {
      Vehicles: Array.isArray(parsed?.Vehicles) ? parsed.Vehicles : [],
      Fuel_Logs: Array.isArray(parsed?.Fuel_Logs) ? parsed.Fuel_Logs : [],
      Expense_Logs: Array.isArray(parsed?.Expense_Logs) ? parsed.Expense_Logs : [],
      Reminders: Array.isArray(parsed?.Reminders) ? parsed.Reminders : []
    };
  }

  function load() {
    const gasMode = isGasMode();
    const key = gasMode ? GAS_CACHE_KEY : MOCK_KEY;
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        return normalizeDB(JSON.parse(raw));
      }
    } catch (e) {
      console.warn('localStorage 讀取失敗', e);
    }
    if (gasMode) {
      return getEmptyDB();
    }
    const fresh = window.CarSchema.getInitialMockData();
    save(fresh);
    return fresh;
  }

  function save(db) {
    const key = isGasMode() ? GAS_CACHE_KEY : MOCK_KEY;
    try {
      localStorage.setItem(key, JSON.stringify(normalizeDB(db)));
    } catch (e) {
      console.warn('localStorage 寫入失敗', e);
    }
    return db;
  }

  function saveGasCache(db) {
    try {
      localStorage.setItem(GAS_CACHE_KEY, JSON.stringify(normalizeDB(db)));
    } catch (_) {}
    return db;
  }

  function resetToMock() {
    const fresh = window.CarSchema.getInitialMockData();
    try {
      localStorage.setItem(MOCK_KEY, JSON.stringify(fresh));
    } catch (_) {}
    return fresh;
  }

  /* ==================== Google Apps Script API 請求層 ==================== */

  async function callGAS(body, overrideCfg = null) {
    const cfg = overrideCfg || loadSyncConfig();
    const url = String(cfg.gasUrl || '').trim();
    if (!url) {
      throw new Error('尚未設定 Google Apps Script 網頁應用程式網址');
    }

    const reqBody = { ...body, token: cfg.apiToken || '' };
    const res = await fetch(url, {
      method: 'POST',
      redirect: 'follow',
      headers: {
        // 使用 text/plain 可避開 CORS OPTIONS 預檢請求（GAS 不支援 OPTIONS）
        'Content-Type': 'text/plain;charset=utf-8'
      },
      body: JSON.stringify(reqBody)
    });

    if (!res.ok) {
      throw new Error(`雲端連線失敗（HTTP ${res.status}）`);
    }

    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch (_) {
      throw new Error('GAS 回傳格式異常，請確認部署權限已設為「誰可以存取：所有人」且網址以 /exec 結尾。');
    }

    if (!json.ok) {
      throw new Error(json.error || 'Google 試算表寫入失敗');
    }
    return json;
  }

  async function pingGAS(gasUrl, apiToken) {
    return callGAS({ action: 'ping' }, { gasUrl, apiToken });
  }

  async function fetchAllFromGAS(overrideCfg = null) {
    const res = await callGAS({ action: 'getAll' }, overrideCfg);
    const db = normalizeDB(res.data);
    saveGasCache(db);
    const cfg = loadSyncConfig();
    if (overrideCfg) {
      cfg.gasUrl = overrideCfg.gasUrl;
      cfg.apiToken = overrideCfg.apiToken || '';
      cfg.mode = 'gas';
    }
    cfg.lastSyncedAt = res.syncedAt || new Date().toISOString();
    saveSyncConfig(cfg);
    return { db, syncedAt: cfg.lastSyncedAt };
  }

  async function upsertRow(sheet, payload) {
    if (!isGasMode()) return { ok: true, mode: 'mock' };
    const res = await callGAS({ action: 'upsert', sheet, payload });
    touchLastSynced(res.syncedAt);
    return res;
  }

  async function deleteRow(sheet, id) {
    if (!isGasMode()) return { ok: true, mode: 'mock' };
    const res = await callGAS({ action: 'delete', sheet, id });
    touchLastSynced(res.syncedAt);
    return res;
  }

  async function upsertExpenseWithReminders(expense, reminders) {
    if (!isGasMode()) return { ok: true, mode: 'mock' };
    const res = await callGAS({
      action: 'upsertExpenseWithReminders',
      payload: { expense, reminders }
    });
    touchLastSynced(res.syncedAt);
    return res;
  }

  async function deleteVehicleCascade(vehicleId) {
    if (!isGasMode()) return { ok: true, mode: 'mock' };
    const res = await callGAS({ action: 'deleteVehicleCascade', vehicle_id: vehicleId });
    touchLastSynced(res.syncedAt);
    return res;
  }

  async function uploadLocalToGAS(db) {
    const res = await callGAS({ action: 'replaceAll', payload: normalizeDB(db) });
    const syncedDb = normalizeDB(res.data);
    saveGasCache(syncedDb);
    touchLastSynced(res.syncedAt);
    return { db: syncedDb, syncedAt: res.syncedAt };
  }

  function touchLastSynced(ts) {
    const cfg = loadSyncConfig();
    cfg.lastSyncedAt = ts || new Date().toISOString();
    saveSyncConfig(cfg);
  }

  function exportSheetsJSON(db) {
    const cols = window.CarSchema.SHEET_COLUMNS;
    const out = {};
    Object.keys(cols).forEach((sheetName) => {
      out[sheetName] = {
        headers: cols[sheetName],
        rows: (db[sheetName] || []).map((item) => cols[sheetName].map((c) => item[c] ?? ''))
      };
    });
    return out;
  }

  return {
    generateId,
    loadSyncConfig,
    saveSyncConfig,
    isGasMode,
    load,
    save,
    saveGasCache,
    resetToMock,
    pingGAS,
    fetchAllFromGAS,
    upsertRow,
    deleteRow,
    upsertExpenseWithReminders,
    deleteVehicleCascade,
    uploadLocalToGAS,
    exportSheetsJSON
  };
})();
