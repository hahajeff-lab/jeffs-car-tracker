/**
 * 車帳通 CarLedger — 第一階段前端互動控制器
 */
(function () {
  const { FUEL_TYPES, EXPENSE_CATEGORIES, SHEET_COLUMNS } = window.CarSchema;
  const Storage = window.CarStorage;
  const Calc = window.CarCalculator;
  const Weather = window.CarWeather;

  const state = {
    db: Storage.load(),
    selectedVehicleId: 'VEH-001',
    activeTab: 'home',
    historyCategory: '全部',
    historyMonth: 'ALL',
    statsRange: '12',
    excludeFuelOutliers: true,
    weatherCityId: Weather ? Weather.getSelectedCityId() : 'changhua_city',
    yoyBaseYear: null,
    yoyCompareYear: null,
    weatherReqSeq: 0,
    fabOpen: false,
    syncStatus: Storage.isGasMode() ? 'synced' : 'mock', // 'mock' | 'synced' | 'syncing' | 'error'
    charts: {}
  };

  function ensureValidSelectedVehicle() {
    if (state.db.Vehicles.length === 0) {
      state.selectedVehicleId = 'ALL';
      return;
    }
    if (state.selectedVehicleId !== 'ALL' && !state.db.Vehicles.some((v) => v.vehicle_id === state.selectedVehicleId)) {
      state.selectedVehicleId = state.db.Vehicles[0].vehicle_id;
    }
  }
  ensureValidSelectedVehicle();

  // DOM 參照
  const $ = (id) => document.getElementById(id);
  const elSwitcher = $('vehicleSwitcher');
  const elMain = $('mainContent');
  const elModalOverlay = $('modalOverlay');
  const elModalTitle = $('modalTitle');
  const elModalBody = $('modalBody');
  const elFabMain = $('fabMain');
  const elFabMenu = $('fabMenu');
  const elFabBackdrop = $('fabBackdrop');
  const elReminderBadge = $('reminderNavBadge');
  const elToast = $('toast');
  const elSyncDot = $('syncDot');
  const elSyncIcon = $('syncIcon');

  const fmtNum = (n, decimals = 0) =>
    Number(n || 0).toLocaleString('zh-TW', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    });

  const fmtMoney = (n) => `NT$${fmtNum(Math.round(Number(n || 0)))}`;

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  let toastTimer = null;
  function showToast(msg) {
    elToast.textContent = msg;
    elToast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => elToast.classList.remove('show'), 2800);
  }

  function updateSyncIndicator(status) {
    if (status) state.syncStatus = status;
    if (!elSyncDot || !elSyncIcon) return;
    elSyncDot.className = 'sync-dot dot-' + state.syncStatus;
    elSyncIcon.classList.toggle('spin', state.syncStatus === 'syncing');
  }

  async function runWithLoading(btn, loadingText, fn) {
    const origText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = loadingText;
    }
    if (Storage.isGasMode()) updateSyncIndicator('syncing');
    try {
      await fn();
      updateSyncIndicator(Storage.isGasMode() ? 'synced' : 'mock');
    } catch (err) {
      console.error(err);
      updateSyncIndicator(Storage.isGasMode() ? 'error' : 'mock');
      showToast(err.message || '操作失敗，請檢查網路或 GAS 權限');
    } finally {
      if (btn && btn.isConnected) {
        btn.disabled = false;
        btn.textContent = origText;
      }
    }
  }

  async function syncFromCloud(silent = false) {
    if (!Storage.isGasMode()) return;
    updateSyncIndicator('syncing');
    try {
      const { db } = await Storage.fetchAllFromGAS();
      state.db = db;
      ensureValidSelectedVehicle();
      updateSyncIndicator('synced');
      renderAll();
      if (!silent) showToast('已從 Google 試算表同步最新資料');
    } catch (err) {
      console.error(err);
      updateSyncIndicator('error');
      if (!silent) showToast(err.message || '雲端同步失敗，目前顯示本機快取');
    }
  }

  function persist() {
    Storage.save(state.db);
  }

  function toggleFab(force) {
    state.fabOpen = typeof force === 'boolean' ? force : !state.fabOpen;
    elFabMain.classList.toggle('open', state.fabOpen);
    elFabMenu.classList.toggle('open', state.fabOpen);
    elFabBackdrop.classList.toggle('open', state.fabOpen);
  }

  let isBodyScrollLocked = false;
  let lockedScrollY = 0;

  function lockBodyScroll() {
    if (isBodyScrollLocked) return;
    lockedScrollY = window.scrollY || window.pageYOffset || 0;
    document.documentElement.classList.add('modal-open');
    document.body.classList.add('modal-open');
    document.body.style.top = `-${lockedScrollY}px`;
    isBodyScrollLocked = true;
  }

  function unlockBodyScroll() {
    if (!isBodyScrollLocked) return;
    document.documentElement.classList.remove('modal-open');
    document.body.classList.remove('modal-open');
    document.body.style.top = '';
    window.scrollTo(0, lockedScrollY);
    isBodyScrollLocked = false;
  }

  function openModal(title, html) {
    toggleFab(false);
    lockBodyScroll();
    elModalTitle.textContent = title;
    elModalBody.innerHTML = html;
    elModalBody.scrollTop = 0;
    elModalOverlay.classList.add('open');
  }

  function closeModal() {
    elModalOverlay.classList.remove('open');
    elModalBody.innerHTML = '';
    unlockBodyScroll();
  }

  function getDefaultFormVehicleId() {
    if (state.selectedVehicleId !== 'ALL') return state.selectedVehicleId;
    return state.db.Vehicles[0]?.vehicle_id || '';
  }

  function renderVehicleSwitcher() {
    ensureValidSelectedVehicle();
    const opts = state.db.Vehicles.length === 0
      ? [`<option value="ALL">尚未建立車輛</option>`]
      : [
          ...state.db.Vehicles.map((v) =>
            `<option value="${v.vehicle_id}">${escapeHtml(v.名稱)} (${escapeHtml(v.車牌)})</option>`
          ),
          `<option value="ALL">全部車輛總覽 (${state.db.Vehicles.length} 輛)</option>`
        ];
    elSwitcher.innerHTML = opts.join('');
    elSwitcher.value = state.selectedVehicleId;
  }

  function updateReminderNavBadge() {
    const allReminders = Calc.getEvaluatedReminders(state.db, state.selectedVehicleId);
    const urgentCount = allReminders.filter((r) => r.status === 'red' || r.status === 'yellow').length;
    if (urgentCount > 0) {
      elReminderBadge.textContent = urgentCount;
      elReminderBadge.style.display = 'flex';
    } else {
      elReminderBadge.style.display = 'none';
    }
  }

  function destroyCharts() {
    Object.values(state.charts).forEach((ch) => {
      if (ch && typeof ch.destroy === 'function') ch.destroy();
    });
    state.charts = {};
  }

  function renderAll() {
    renderVehicleSwitcher();
    updateReminderNavBadge();
    updateSyncIndicator();
    destroyCharts();

    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === state.activeTab);
    });

    if (state.activeTab === 'home') renderHome();
    else if (state.activeTab === 'history') renderHistory();
    else if (state.activeTab === 'reminders') renderReminders();
    else if (state.activeTab === 'stats') renderStats();
  }

  function renderFuelEstimateCardHtml(est, showVehicle) {
    if (!est.ready) {
      return `
        <button type="button" class="fuel-predict-card" data-quick-fuel="${est.vehicle_id}">
          <div class="reminder-head">
            <div>
              <div class="reminder-title">預計加油估算${showVehicle ? ' · ' + escapeHtml(est.vehicleName) : ''}</div>
              <div class="reminder-vehicle">${escapeHtml(est.message)}</div>
            </div>
            <span class="status-badge status-green"><span class="dot"></span>待建立</span>
          </div>
          <div class="fuel-predict-cta">
            <span>立即新增一筆加油紀錄</span>
            <span>→</span>
          </div>
        </button>
      `;
    }

    const remainKmText = est.remainKm <= 0
      ? `已超出約 ${fmtNum(Math.abs(est.remainKm))} km`
      : `約 ${fmtNum(est.remainKm)} km`;

    let remainDateText = '';
    if (est.remainDays < 0) {
      remainDateText = `已過期約 ${Math.abs(est.remainDays)} 天`;
    } else if (est.remainDays === 0) {
      remainDateText = '預計今天加油';
    } else {
      remainDateText = `約 ${est.remainDays} 天後`;
    }

    return `
      <button type="button" class="fuel-predict-card" data-quick-fuel="${est.vehicle_id}">
        <div class="reminder-head">
          <div>
            <div class="reminder-title">${showVehicle ? escapeHtml(est.vehicleName) + '・' : ''}預計下次加油</div>
            <div class="reminder-vehicle num">上次加滿 ${est.lastFuelDate}（平均每桶 ${fmtNum(est.avgRangeKm)} km / ${est.avgIntervalDays} 天）</div>
          </div>
          <span class="status-badge status-${est.status}">
            <span class="dot"></span>${est.statusLabel}
          </span>
        </div>

        <div class="fuel-predict-metrics">
          <div>
            <div class="kpi-label">預估剩餘里程</div>
            <div class="num" style="font-size:16px;font-weight:800;margin-top:2px;color:${est.remainKm <= 0 ? 'var(--red)' : 'var(--text)'};">${remainKmText}</div>
            <div class="field-hint num">預計 ${fmtNum(est.nextFuelOdo)} km</div>
          </div>
          <div>
            <div class="kpi-label">預估加油時間</div>
            <div class="num" style="font-size:16px;font-weight:800;margin-top:2px;color:${est.remainDays < 0 ? 'var(--red)' : 'var(--text)'};">${remainDateText}</div>
            <div class="field-hint num">約 ${est.nextFuelDate}</div>
          </div>
        </div>

        <div class="progress-block">
          <div class="progress-track">
            <div class="progress-fill fill-${est.status}" style="width:${Math.min(100, Math.max(6, est.pctUsed))}%"></div>
          </div>
        </div>

        <div class="fuel-predict-cta">
          <span>點此直接記加油（${escapeHtml(est.fuelType)}）</span>
          <span>+ 記加油 →</span>
        </div>
      </button>
    `;
  }

  /* ==================== 1. 首頁儀表板 ==================== */
  function renderHome() {
    if (state.db.Vehicles.length === 0) {
      elMain.innerHTML = `
        <div class="empty-state" style="padding:40px 20px;">
          <div style="font-size:17px;font-weight:800;color:var(--text);margin-bottom:6px;">歡迎使用車帳通 CarLedger</div>
          <div style="font-size:13.5px;margin-bottom:18px;">
            ${Storage.isGasMode()
              ? '已連線至 Google 試算表，目前尚無車輛資料。請新增您的第一輛車即可開始記帳！'
              : '目前尚無車輛資料，請新增您的第一輛車或連結 Google 試算表。'}
          </div>
          <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
            <button id="emptyAddVehBtn" type="button" class="btn btn-primary">+ 新增第一輛車</button>
            <button id="emptySyncBtn" type="button" class="btn btn-secondary">雲端同步設定</button>
          </div>
        </div>
      `;
      $('emptyAddVehBtn').addEventListener('click', () => openVehiclesModal(null));
      $('emptySyncBtn').addEventListener('click', () => openSyncModal());
      return;
    }

    const m = Calc.computeDashboardMetrics(state.db, state.selectedVehicleId);
    const currentVehicle = state.db.Vehicles.find((v) => v.vehicle_id === state.selectedVehicleId);
    const fuelEstimates = Calc.getNextFuelEstimates(state.db, state.selectedVehicleId);
    const recentRecords = Calc.getTimelineRecords(state.db, state.selectedVehicleId).slice(0, 4);

    const heroTitle = m.isAll ? '全部車輛累計行駛里程' : '目前最新里程數';
    const heroPill = m.isAll
      ? `${state.db.Vehicles.length} 輛車總覽`
      : `${escapeHtml(currentVehicle?.預設油品 || '')} · ${escapeHtml(currentVehicle?.車牌 || '')}`;

    const fleetHtml = m.isAll ? `
      <div class="fleet-strip">
        ${state.db.Vehicles.map((v) => {
          const odo = Calc.getLatestOdometer(state.db, v.vehicle_id);
          const fs = Calc.computeVehicleFuelStats(state.db, v.vehicle_id);
          return `
            <button type="button" class="fleet-chip" data-switch-vehicle="${v.vehicle_id}">
              <div class="fleet-chip-name">${escapeHtml(v.名稱)}</div>
              <div class="fleet-chip-meta num">${fmtNum(odo)} km · ${fs.avgEconomy ? fs.avgEconomy.toFixed(1) + ' km/L' : '尚無油耗'}</div>
            </button>
          `;
        }).join('')}
      </div>
    ` : '';

    elMain.innerHTML = `
      <section class="hero-card">
        <div class="hero-top">
          <div>
            <div class="hero-label">${heroTitle}</div>
            <div class="hero-odo num">${fmtNum(m.latestOdo)}<span>km</span></div>
          </div>
          <span class="hero-pill">${heroPill}</span>
        </div>
        <div class="hero-fuel-row">
          <div>
            <div class="hero-sub-label">最近一次實測油耗</div>
            <div class="hero-sub-val num">${m.latestEconomy ? m.latestEconomy.toFixed(2) : '--'} <small>km/L</small></div>
          </div>
          <div>
            <div class="hero-sub-label">歷史平均油耗（加權）</div>
            <div class="hero-sub-val num">${m.avgEconomy ? m.avgEconomy.toFixed(2) : '--'} <small>km/L</small></div>
          </div>
        </div>
      </section>

      <section class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">純油錢成本</div>
          <div class="kpi-value num">${m.fuelCostPerKm !== null ? '$' + m.fuelCostPerKm.toFixed(2) : '--'}</div>
          <div class="kpi-sub">元 / 公里</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">總持有成本</div>
          <div class="kpi-value num">${m.totalCostPerKm !== null ? '$' + m.totalCostPerKm.toFixed(2) : '--'}</div>
          <div class="kpi-sub">含保養與開支 / 公里</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">本月累計花費</div>
          <div class="kpi-value num">${fmtMoney(m.monthSpend)}</div>
          <div class="kpi-sub">${Calc.getTodayStr().slice(0, 7)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">年度累計花費</div>
          <div class="kpi-value num">${fmtMoney(m.yearSpend)}</div>
          <div class="kpi-sub">${Calc.getTodayStr().slice(0, 4)} 年總計</div>
        </div>
      </section>

      ${fleetHtml}

      <div class="section-header">
        <h2 class="section-title">預計加油提醒</h2>
        <span class="field-hint" style="margin:0;">點擊卡片直接記加油</span>
      </div>
      ${fuelEstimates.length === 0
        ? `<div class="empty-state">尚未建立車輛資料</div>`
        : fuelEstimates.map((est) => renderFuelEstimateCardHtml(est, m.isAll)).join('')
      }

      <div class="section-header">
        <h2 class="section-title">近期紀錄</h2>
        <button type="button" class="section-link" data-goto="history">查看全部</button>
      </div>
      ${recentRecords.length === 0
        ? `<div class="empty-state">尚無任何紀錄，點右下角「+」開始記帳</div>`
        : recentRecords.map((rec) => renderRecordItemHtml(rec, m.isAll)).join('')
      }
    `;

    elMain.querySelectorAll('[data-switch-vehicle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedVehicleId = btn.dataset.switchVehicle;
        renderAll();
      });
    });

    elMain.querySelectorAll('[data-quick-fuel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openFuelModal(null, btn.dataset.quickFuel);
      });
    });

    elMain.querySelectorAll('[data-goto]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeTab = btn.dataset.goto;
        renderAll();
      });
    });

    bindRecordAndReminderEvents();
  }

  /* ==================== 2. 時間軸歷史紀錄 ==================== */
  function renderHistory() {
    const allItems = Calc.getTimelineRecords(state.db, state.selectedVehicleId);
    const months = Array.from(new Set(allItems.map((x) => x.date.slice(0, 7)))).sort((a, b) => b.localeCompare(a));
    if (state.historyMonth !== 'ALL' && !months.includes(state.historyMonth)) {
      state.historyMonth = 'ALL';
    }

    const filtered = allItems.filter((item) => {
      const catOk = state.historyCategory === '全部' || item.category === state.historyCategory;
      const monOk = state.historyMonth === 'ALL' || item.date.startsWith(state.historyMonth);
      return catOk && monOk;
    });

    const filteredTotal = filtered.reduce((acc, x) => acc + x.amount, 0);
    const categories = ['全部', '加油', '定期保養', '耗材維修', '固定與日常開支'];

    // 依月份分組
    const grouped = {};
    filtered.forEach((item) => {
      const ym = item.date.slice(0, 7);
      if (!grouped[ym]) grouped[ym] = [];
      grouped[ym].push(item);
    });

    const isAll = state.selectedVehicleId === 'ALL';
    const timelineHtml = Object.keys(grouped).length === 0
      ? `<div class="empty-state">目前篩選條件下沒有紀錄</div>`
      : Object.keys(grouped).map((ym) => {
          const subtotal = grouped[ym].reduce((s, r) => s + r.amount, 0);
          return `
            <div class="month-divider">
              <span>${ym.replace('-', ' 年 ')} 月</span>
              <span class="num">${fmtMoney(subtotal)}</span>
            </div>
            ${grouped[ym].map((rec) => renderRecordItemHtml(rec, isAll)).join('')}
          `;
        }).join('');

    elMain.innerHTML = `
      <div class="filter-row">
        ${categories.map((cat) => `
          <button type="button" class="pill-btn ${state.historyCategory === cat ? 'active' : ''}" data-filter-cat="${cat}">${cat}</button>
        `).join('')}
      </div>
      <div class="filter-controls">
        <select id="historyMonthSelect" class="month-select" aria-label="篩選月份">
          <option value="ALL">全部月份</option>
          ${months.map((m) => `<option value="${m}" ${state.historyMonth === m ? 'selected' : ''}>${m}</option>`).join('')}
        </select>
        <div class="filter-summary num">共 ${filtered.length} 筆 · ${fmtMoney(filteredTotal)}</div>
      </div>
      <div>${timelineHtml}</div>
    `;

    elMain.querySelectorAll('[data-filter-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.historyCategory = btn.dataset.filterCat;
        renderHistory();
      });
    });

    $('historyMonthSelect').addEventListener('change', (e) => {
      state.historyMonth = e.target.value;
      renderHistory();
    });

    bindRecordAndReminderEvents();
  }

  function renderRecordItemHtml(rec, showVehicle) {
    let iconClass = 'icon-fixed';
    let iconSvg = '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>';
    if (rec.type === 'fuel') {
      iconClass = 'icon-fuel';
      iconSvg = '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M3 22h12"/><path d="M4 9h10"/><path d="M14 22V4a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v18"/><path d="M14 13h2a2 2 0 0 1 2 2v2a2 2 0 0 0 2 2h0a2 2 0 0 0 2-2V9.83a2 2 0 0 0-.59-1.42L18 5"/></svg>';
    } else if (rec.category === '定期保養') {
      iconClass = 'icon-maint';
      iconSvg = '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>';
    } else if (rec.category === '耗材維修') {
      iconClass = 'icon-repair';
      iconSvg = '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>';
    }

    let ecoTag = '';
    if (rec.economy) {
      if (rec.economy.status === 'computed') {
        ecoTag = `<span class="mini-tag eco-good num">${escapeHtml(rec.economy.label)}</span>`;
      } else if (rec.economy.status === 'partial' || rec.economy.status === 'pre_baseline') {
        ecoTag = `<span class="mini-tag eco-partial">${escapeHtml(rec.economy.label)}</span>`;
      } else {
        ecoTag = `<span class="mini-tag">${escapeHtml(rec.economy.label)}</span>`;
      }
    }

    return `
      <div class="record-item">
        <div class="record-icon ${iconClass}">${iconSvg}</div>
        <div class="record-body">
          <div class="record-top">
            <div class="record-title">${escapeHtml(rec.title)}</div>
            <div class="record-amount num">${fmtMoney(rec.amount)}</div>
          </div>
          <div class="record-sub-row">
            <div class="record-sub">${escapeHtml(rec.subtitle)}</div>
            <button type="button" class="record-edit-btn" data-edit-record="${rec.type}:${rec.id}" aria-label="編輯此筆紀錄">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
              <span>編輯</span>
            </button>
          </div>
          <div class="record-tags">
            <span class="mini-tag num">${rec.date}</span>
            ${rec.odometer ? `<span class="mini-tag num">${fmtNum(rec.odometer)} km</span>` : ''}
            ${showVehicle ? `<span class="mini-tag">${escapeHtml(rec.vehicleName)}</span>` : ''}
            ${ecoTag}
          </div>
          ${rec.note ? `<div class="record-note">備註：${escapeHtml(rec.note)}</div>` : ''}
        </div>
      </div>
    `;
  }

  /* ==================== 3. 保養與繳費提醒 ==================== */
  function renderReminderCardHtml(r, compact = false) {
    const showVehicle = state.selectedVehicleId === 'ALL';
    const kmBlock = r.kmInfo ? `
      <div class="progress-block">
        <div class="progress-meta">
          <span>里程條件（每 ${fmtNum(r.週期里程)} km）</span>
          <strong class="num">${r.kmInfo.remainKm <= 0 ? '已超過 ' + fmtNum(Math.abs(r.kmInfo.remainKm)) + ' km' : '剩餘 ' + fmtNum(r.kmInfo.remainKm) + ' km'}</strong>
        </div>
        <div class="progress-track">
          <div class="progress-fill fill-${r.kmInfo.level}" style="width:${Math.min(100, Math.max(4, r.kmInfo.pctUsed))}%"></div>
        </div>
        <div class="field-hint num">上次 ${fmtNum(r.上次保養里程)} km → 下次預計 ${fmtNum(r.kmInfo.nextOdo)} km</div>
      </div>
    ` : '';

    const dateBlock = r.dateInfo ? `
      <div class="progress-block">
        <div class="progress-meta">
          <span>日期條件（每 ${fmtNum(r.週期天數)} 天）</span>
          <strong class="num">${r.dateInfo.remainDays <= 0 ? '已逾期 ' + Math.abs(r.dateInfo.remainDays) + ' 天' : '剩餘 ' + r.dateInfo.remainDays + ' 天'}</strong>
        </div>
        <div class="progress-track">
          <div class="progress-fill fill-${r.dateInfo.level}" style="width:${Math.min(100, Math.max(4, r.dateInfo.pctUsed))}%"></div>
        </div>
        <div class="field-hint num">上次 ${r.上次保養日期} → 下次預計 ${r.dateInfo.nextDate}</div>
      </div>
    ` : '';

    return `
      <div class="reminder-card">
        <div class="reminder-head">
          <div>
            <div class="reminder-title">${escapeHtml(r.項目名稱)}</div>
            ${showVehicle ? `<div class="reminder-vehicle">${escapeHtml(r.vehicleName)} · 目前 ${fmtNum(r.currentOdo)} km</div>` : ''}
          </div>
          <span class="status-badge status-${r.status}">
            <span class="dot"></span>${r.statusLabel}
          </span>
        </div>
        ${kmBlock}
        ${dateBlock}
        <div class="reminder-actions">
          <button type="button" class="btn btn-soft btn-sm" style="flex:1;" data-complete-reminder="${r.reminder_id}">完成並記保養</button>
          ${compact ? '' : `<button type="button" class="btn btn-secondary btn-sm" data-edit-reminder="${r.reminder_id}">編輯設定</button>`}
        </div>
      </div>
    `;
  }

  function renderReminders() {
    const reminders = Calc.getEvaluatedReminders(state.db, state.selectedVehicleId);
    const redCnt = reminders.filter((r) => r.status === 'red').length;
    const yelCnt = reminders.filter((r) => r.status === 'yellow').length;
    const grnCnt = reminders.filter((r) => r.status === 'green').length;

    elMain.innerHTML = `
      <div class="section-header">
        <div>
          <h2 class="section-title">保養與繳費提醒</h2>
          <div class="field-hint">支援里程與日期雙條件（先到者觸發燈號）</div>
        </div>
        <button id="addReminderBtn" type="button" class="btn btn-primary btn-sm">+ 新增提醒</button>
      </div>

      <div class="kpi-grid" style="grid-template-columns:repeat(3,1fr);margin-bottom:14px;">
        <div class="kpi-card" style="padding:10px 12px;">
          <div class="kpi-label" style="color:var(--red);">紅燈緊急</div>
          <div class="kpi-value num">${redCnt}</div>
        </div>
        <div class="kpi-card" style="padding:10px 12px;">
          <div class="kpi-label" style="color:var(--yellow);">黃燈注意</div>
          <div class="kpi-value num">${yelCnt}</div>
        </div>
        <div class="kpi-card" style="padding:10px 12px;">
          <div class="kpi-label" style="color:var(--green);">綠燈良好</div>
          <div class="kpi-value num">${grnCnt}</div>
        </div>
      </div>

      ${reminders.length === 0
        ? `<div class="empty-state">此車輛尚無提醒項目，點擊右上角「+ 新增提醒」建立。</div>`
        : reminders.map((r) => renderReminderCardHtml(r, false)).join('')
      }
    `;

    $('addReminderBtn').addEventListener('click', () => openReminderModal(null));
    bindRecordAndReminderEvents();
  }

  /* ==================== 4. 統計圖表 (Chart.js) ==================== */
  function renderStats() {
    const data = Calc.computeChartData(state.db, state.selectedVehicleId, state.statsRange, state.excludeFuelOutliers);
    const yoy = Calc.computeYoYComparison(state.db, state.selectedVehicleId, state.yoyBaseYear, state.yoyCompareYear, state.excludeFuelOutliers);
    state.yoyBaseYear = yoy.baseYear;
    state.yoyCompareYear = yoy.compareYear;

    const totalBreak = Object.values(data.breakdown).reduce((a, b) => a + b, 0);
    const catColors = {
      加油: '#fbbf24',
      定期保養: '#34d399',
      耗材維修: '#fb7185',
      固定與日常開支: '#60a5fa'
    };

    const cities = Weather ? Weather.TAIWAN_CITIES : [];
    const curCity = Weather ? Weather.getCityById(state.weatherCityId) : { id: 'changhua_city', name: '彰化市' };
    const isMultiVeh = state.selectedVehicleId === 'ALL' && state.db.Vehicles.length > 1;

    // 同期比較摘要文字
    const yoyInsights = [];
    if (yoy.overlap.ecoDiffPct !== null) {
      const sign = yoy.overlap.ecoDiffPct > 0 ? '+' : '';
      yoyInsights.push(
        `同月份平均油耗：${yoy.baseYear} 年 ${yoy.overlap.baseEco.toFixed(2)} vs ${yoy.compareYear} 年 ${yoy.overlap.compareEco.toFixed(2)} km/L（${sign}${yoy.overlap.ecoDiffPct.toFixed(1)}%）`
      );
    }
    if (yoy.overlap.spendDiffPct !== null) {
      const sign = yoy.overlap.spendDiffPct > 0 ? '+' : '';
      yoyInsights.push(
        `同月份累計花費：${yoy.baseYear} 年 ${fmtMoney(yoy.overlap.baseSpend)} vs ${yoy.compareYear} 年 ${fmtMoney(yoy.overlap.compareSpend)}（${sign}${yoy.overlap.spendDiffPct.toFixed(1)}%）`
      );
    }

    elMain.innerHTML = `
      <div class="filter-row" style="margin-bottom:4px;">
        ${[
          { val: '6', label: '近 6 個月' },
          { val: '12', label: '近 12 個月' },
          { val: 'ALL', label: '全部時間' }
        ].map((opt) => `
          <button type="button" class="pill-btn ${state.statsRange === opt.val ? 'active' : ''}" data-stats-range="${opt.val}">${opt.label}</button>
        `).join('')}
        ${data.totalOutlierCount > 0 ? `
          <button id="toggleOutlierBtn" type="button" class="pill-btn ${state.excludeFuelOutliers ? 'active' : ''}">
            ${state.excludeFuelOutliers ? `已略過 ${data.totalOutlierCount} 筆斷層極端油耗` : `已包含極端油耗 (${data.totalOutlierCount})`}
          </button>
        ` : ''}
      </div>

      <div class="chart-card">
        <h3 class="chart-title">花費佔比圓餅圖</h3>
        <p class="chart-subtitle">區間總花費：<strong class="num">${fmtMoney(totalBreak)}</strong></p>
        ${totalBreak > 0
          ? `<div class="chart-canvas-wrap" style="height:210px;"><canvas id="chartPie"></canvas></div>`
          : `<div class="empty-state">此區間尚無花費資料</div>`
        }
        <div class="breakdown-list">
          ${Object.entries(data.breakdown).map(([cat, val]) => {
            const pct = totalBreak > 0 ? ((val / totalBreak) * 100).toFixed(1) : '0.0';
            return `
              <div class="breakdown-row">
                <span class="breakdown-left"><span class="swatch" style="background:${catColors[cat]}"></span>${cat}</span>
                <span class="num"><strong>${fmtMoney(val)}</strong> <span style="color:var(--text-muted);">(${pct}%)</span></span>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <div class="chart-card">
        <h3 class="chart-title">油耗趨勢折線圖</h3>
        <p class="chart-subtitle">僅採計「加滿」後的真實區間油耗 (km/L)，未加滿自動合併計算</p>
        ${data.fuelSeries.length > 0
          ? `<div class="chart-canvas-wrap"><canvas id="chartFuelLine"></canvas></div>`
          : `<div class="empty-state">至少需要兩筆「加滿」紀錄才能繪製油耗趨勢</div>`
        }
      </div>

      <div class="chart-card">
        <div class="chart-head-row">
          <h3 class="chart-title">油耗與氣溫關聯分析</h3>
          <div class="chart-controls">
            <select id="weatherCitySelect" class="mini-select" aria-label="選擇氣象縣市">
              ${cities.map((c) => `<option value="${c.id}" ${c.id === curCity.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
            </select>
            <button id="weatherLocateBtn" type="button" class="mini-icon-btn" title="自動定位最近縣市">📍定位</button>
          </div>
        </div>
        <p class="chart-subtitle">
          依每次加滿行駛期間自動計算 <strong>${escapeHtml(curCity.name)}</strong> 區間平均氣溫，觀察冷氣與氣溫對油耗影響${isMultiVeh ? '（建議切換單一車輛檢視更精準溫區差異）' : ''}
        </p>
        <div id="weatherAnalysisBody"></div>
      </div>

      <div class="chart-card">
        <h3 class="chart-title">月度花費長條圖</h3>
        <p class="chart-subtitle">按月份堆疊顯示加油與保養/維修/開支花費</p>
        ${data.months.length > 0
          ? `<div class="chart-canvas-wrap"><canvas id="chartMonthlyBar"></canvas></div>`
          : `<div class="empty-state">此區間尚無月度花費資料</div>`
        }
      </div>

      <div class="chart-card">
        <div class="chart-head-row">
          <h3 class="chart-title">年度過去同期比較</h3>
          <div class="chart-controls">
            <select id="yoyBaseSelect" class="mini-select" aria-label="基準年份">
              ${yoy.availableYears.map((y) => `<option value="${y}" ${y === yoy.baseYear ? 'selected' : ''}>${y} 年</option>`).join('')}
            </select>
            <span style="font-size:12px;color:var(--text-muted);font-weight:700;">對比</span>
            <select id="yoyCompareSelect" class="mini-select" aria-label="對比年份">
              ${yoy.availableYears.filter((y) => y !== yoy.baseYear).map((y) => `<option value="${y}" ${y === yoy.compareYear ? 'selected' : ''}>${y} 年</option>`).join('')}
            </select>
          </div>
        </div>
        <p class="chart-subtitle">固定以全年度 1～12 月並排比較同月份「平均油耗」與「月度總花費」</p>

        ${yoyInsights.length > 0
          ? `<div class="chart-insight num" style="margin-top:0;margin-bottom:12px;">${yoyInsights.join('<br>')}</div>`
          : (!yoy.hasCompareData
              ? `<div class="alert-box alert-info" style="margin-bottom:12px;font-weight:500;">💡 目前 ${yoy.compareYear} 年尚無歷史紀錄，待累積跨年度資料或切換其他年份即可並排對照同期表現。</div>`
              : '')
        }

        <h4 class="yoy-sub-title">1～12 月同期平均油耗對比 (km/L)</h4>
        <div class="chart-canvas-wrap" style="height:210px;"><canvas id="chartYoYFuel"></canvas></div>

        <div class="yoy-sub-divider">
          <h4 class="yoy-sub-title">1～12 月同期總花費對比 (NT$)</h4>
          <div class="chart-canvas-wrap" style="height:210px;"><canvas id="chartYoYSpend"></canvas></div>
        </div>
      </div>
    `;

    elMain.querySelectorAll('[data-stats-range]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.statsRange = btn.dataset.statsRange;
        renderStats();
      });
    });

    if ($('toggleOutlierBtn')) {
      $('toggleOutlierBtn').addEventListener('click', () => {
        state.excludeFuelOutliers = !state.excludeFuelOutliers;
        renderStats();
      });
    }

    if ($('weatherCitySelect')) {
      $('weatherCitySelect').addEventListener('change', (e) => {
        state.weatherCityId = e.target.value;
        if (Weather) Weather.setSelectedCityId(state.weatherCityId);
        renderStats();
      });
    }

    if ($('weatherLocateBtn') && Weather) {
      $('weatherLocateBtn').addEventListener('click', async () => {
        const btn = $('weatherLocateBtn');
        btn.disabled = true;
        btn.textContent = '定位中...';
        try {
          const matched = await Weather.detectNearestCity();
          state.weatherCityId = matched.id;
          showToast(`已切換至最近縣市：${matched.name}`);
          renderStats();
        } catch (err) {
          showToast(err.message || '無法取得定位');
          if (btn.isConnected) {
            btn.disabled = false;
            btn.textContent = '📍定位';
          }
        }
      });
    }

    if ($('yoyBaseSelect')) {
      $('yoyBaseSelect').addEventListener('change', (e) => {
        state.yoyBaseYear = e.target.value;
        if (state.yoyCompareYear === state.yoyBaseYear) {
          state.yoyCompareYear = String(Number(state.yoyBaseYear) - 1);
        }
        renderStats();
      });
    }

    if ($('yoyCompareSelect')) {
      $('yoyCompareSelect').addEventListener('change', (e) => {
        state.yoyCompareYear = e.target.value;
        renderStats();
      });
    }

    if (typeof window.Chart === 'undefined') {
      const chartScript = document.querySelector('script[src*="chart.umd"]');
      if (chartScript) {
        chartScript.addEventListener('load', () => {
          if (state.activeTab === 'stats') renderStats();
        }, { once: true });
      }
      return;
    }

    // 1. Doughnut Pie Chart
    if (totalBreak > 0 && $('chartPie')) {
      const labels = Object.keys(data.breakdown);
      const values = Object.values(data.breakdown);
      state.charts.pie = new Chart($('chartPie'), {
        type: 'doughnut',
        data: {
          labels,
          datasets: [{
            data: values,
            backgroundColor: labels.map((l) => catColors[l]),
            borderWidth: 2,
            borderColor: '#ffffff'
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '64%',
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label: (ctx) => `${ctx.label}: ${fmtMoney(ctx.raw)} (${((ctx.raw / totalBreak) * 100).toFixed(1)}%)`
              }
            }
          }
        }
      });
    }

    // 2. Fuel Trend Line Chart
    if (data.fuelSeries.length > 0 && $('chartFuelLine')) {
      const linePalette = ['#2dd4bf', '#60a5fa', '#fbbf24', '#fb7185'];
      const allDates = Array.from(new Set(data.fuelSeries.flatMap((s) => s.points.map((p) => p.日期)))).sort();
      const multiYears = new Set(allDates.map((d) => d.slice(0, 4))).size > 1;

      const datasets = data.fuelSeries.map((series, idx) => {
        const ptMap = Object.fromEntries(series.points.map((p) => [p.日期, p.kmPerL]));
        return {
          label: series.name,
          data: allDates.map((d) => ptMap[d] ?? null),
          borderColor: linePalette[idx % linePalette.length],
          backgroundColor: linePalette[idx % linePalette.length] + '26',
          spanGaps: true,
          tension: 0.32,
          pointBackgroundColor: '#ffffff',
          pointBorderWidth: 2.5,
          pointRadius: 4.5,
          pointHoverRadius: 6,
          fill: data.fuelSeries.length === 1
        };
      });

      state.charts.fuelLine = new Chart($('chartFuelLine'), {
        type: 'line',
        data: {
          labels: allDates.map((d) => multiYears ? d.slice(2).replace(/-/g, '/') : d.slice(5)),
          datasets
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { display: data.fuelSeries.length > 1, position: 'bottom' },
            tooltip: {
              callbacks: {
                label: (ctx) => ctx.raw !== null ? `${ctx.dataset.label}: ${ctx.raw} km/L` : ''
              }
            }
          },
          scales: {
            y: {
              beginAtZero: false,
              ticks: { callback: (v) => `${v}` },
              grid: { color: '#f1f5f9' }
            },
            x: { grid: { display: false } }
          }
        }
      });
    }

    // 3. Monthly Stacked Bar Chart
    if (data.months.length > 0 && $('chartMonthlyBar')) {
      state.charts.monthlyBar = new Chart($('chartMonthlyBar'), {
        type: 'bar',
        data: {
          labels: data.months.map((m) => m.slice(2).replace('-', '/')),
          datasets: [
            {
              label: '加油',
              data: data.months.map((m) => data.monthlyMap[m].fuel),
              backgroundColor: '#fbbf24',
              borderRadius: 5
            },
            {
              label: '定期保養',
              data: data.months.map((m) => data.monthlyMap[m].maintenance),
              backgroundColor: '#34d399',
              borderRadius: 5
            },
            {
              label: '耗材維修',
              data: data.months.map((m) => data.monthlyMap[m].repair),
              backgroundColor: '#fb7185',
              borderRadius: 5
            },
            {
              label: '固定與日常開支',
              data: data.months.map((m) => data.monthlyMap[m].fixed),
              backgroundColor: '#60a5fa',
              borderRadius: 5
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { position: 'bottom', labels: { boxWidth: 11, font: { size: 11 } } },
            tooltip: {
              callbacks: {
                label: (ctx) => `${ctx.dataset.label}: ${fmtMoney(ctx.raw)}`
              }
            }
          },
          scales: {
            x: { stacked: true, grid: { display: false } },
            y: {
              stacked: true,
              grid: { color: '#f1f5f9' },
              ticks: { callback: (v) => `$${v}` }
            }
          }
        }
      });
    }

    // 4. YoY Fuel Economy Comparison Bar Chart
    if ($('chartYoYFuel')) {
      state.charts.yoyFuel = new Chart($('chartYoYFuel'), {
        type: 'bar',
        data: {
          labels: yoy.monthLabels,
          datasets: [
            {
              label: `${yoy.compareYear} 年`,
              data: yoy.compare.economy,
              backgroundColor: '#a5b4fc',
              borderRadius: 4
            },
            {
              label: `${yoy.baseYear} 年`,
              data: yoy.base.economy,
              backgroundColor: '#2dd4bf',
              borderRadius: 4
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { position: 'bottom', labels: { boxWidth: 11, font: { size: 11 } } },
            tooltip: {
              callbacks: {
                label: (ctx) => ctx.raw !== null ? `${ctx.dataset.label}: ${ctx.raw} km/L` : `${ctx.dataset.label}: 無紀錄`
              }
            }
          },
          scales: {
            x: { grid: { display: false }, ticks: { font: { size: 11 } } },
            y: {
              beginAtZero: false,
              grid: { color: '#f1f5f9' },
              ticks: { callback: (v) => `${v}` }
            }
          }
        }
      });
    }

    // 5. YoY Monthly Total Spend Comparison Bar Chart
    if ($('chartYoYSpend')) {
      state.charts.yoySpend = new Chart($('chartYoYSpend'), {
        type: 'bar',
        data: {
          labels: yoy.monthLabels,
          datasets: [
            {
              label: `${yoy.compareYear} 年`,
              data: yoy.compare.totalSpend,
              backgroundColor: '#fcd34d',
              borderRadius: 4
            },
            {
              label: `${yoy.baseYear} 年`,
              data: yoy.base.totalSpend,
              backgroundColor: '#60a5fa',
              borderRadius: 4
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { position: 'bottom', labels: { boxWidth: 11, font: { size: 11 } } },
            tooltip: {
              callbacks: {
                label: (ctx) => `${ctx.dataset.label}: ${fmtMoney(ctx.raw)}`
              }
            }
          },
          scales: {
            x: { grid: { display: false }, ticks: { font: { size: 11 } } },
            y: {
              beginAtZero: true,
              grid: { color: '#f1f5f9' },
              ticks: { callback: (v) => `$${v}` }
            }
          }
        }
      });
    }

    // 6. 油耗 vs 氣溫雙軸圖與溫區統計（支援快取秒開與背景載入歷史氣象）
    renderWeatherSection(data, curCity);
  }

  function renderWeatherSection(data, curCity) {
    const container = $('weatherAnalysisBody');
    if (!container) return;

    if (data.fuelSeries.length === 0) {
      container.innerHTML = `<div class="empty-state">至少需要兩筆「加滿」紀錄才能分析油耗與氣溫關聯</div>`;
      return;
    }

    if (!Weather) {
      container.innerHTML = `<div class="empty-state">氣象模組未載入</div>`;
      return;
    }

    const allIntervals = data.fuelSeries.flatMap((s) =>
      s.points.map((p) => ({ startDate: p.startDate, endDate: p.endDate || p.日期 }))
    );

    function drawFromCache(isLoading, errorMsg) {
      if (!container.isConnected) return;
      if (state.charts.tempFuel) {
        state.charts.tempFuel.destroy();
        delete state.charts.tempFuel;
      }

      const corr = Calc.computeTempFuelCorrelation(data.fuelSeries, (s, e) =>
        Weather.getIntervalMeanTemp(curCity.id, s, e)
      );

      if (!corr.hasTempData) {
        if (isLoading) {
          container.innerHTML = `<div class="empty-state">☁️ 正在載入 ${escapeHtml(curCity.name)} 歷史每日氣溫...</div>`;
        } else {
          container.innerHTML = `<div class="empty-state">${escapeHtml(errorMsg || '目前離線或無法連線至氣象服務，連線後將自動載入歷史氣溫')}</div>`;
        }
        return;
      }

      const zCold = corr.zones.cold;
      const zMild = corr.zones.mild;
      const zHot = corr.zones.hot;

      container.innerHTML = `
        ${isLoading ? `<div class="field-hint" style="margin-bottom:6px;color:var(--primary);">☁️ 正在補齊部分歷史區間氣溫...</div>` : ''}
        <div class="chart-canvas-wrap" style="height:235px;"><canvas id="chartTempFuel"></canvas></div>
        <div class="temp-zone-grid">
          <div class="temp-zone-card zone-cold">
            <div class="temp-zone-title">❄️ ${zCold.label}</div>
            <div class="temp-zone-range num">${zCold.rangeText}</div>
            <div class="temp-zone-val num">${zCold.avgKmPerL !== null ? zCold.avgKmPerL.toFixed(2) : '--'}</div>
            <div class="temp-zone-cnt num">${zCold.avgKmPerL !== null ? `km/L · ${zCold.count} 筆` : '尚無樣本'}</div>
          </div>
          <div class="temp-zone-card zone-mild">
            <div class="temp-zone-title">🌤️ ${zMild.label}</div>
            <div class="temp-zone-range num">${zMild.rangeText}</div>
            <div class="temp-zone-val num">${zMild.avgKmPerL !== null ? zMild.avgKmPerL.toFixed(2) : '--'}</div>
            <div class="temp-zone-cnt num">${zMild.avgKmPerL !== null ? `km/L · ${zMild.count} 筆` : '尚無樣本'}</div>
          </div>
          <div class="temp-zone-card zone-hot">
            <div class="temp-zone-title">☀️ ${zHot.label}</div>
            <div class="temp-zone-range num">${zHot.rangeText}</div>
            <div class="temp-zone-val num">${zHot.avgKmPerL !== null ? zHot.avgKmPerL.toFixed(2) : '--'}</div>
            <div class="temp-zone-cnt num">${zHot.avgKmPerL !== null ? `km/L · ${zHot.count} 筆` : '尚無樣本'}</div>
          </div>
        </div>
        ${corr.insight ? `<div class="chart-insight num">💡 ${escapeHtml(corr.insight)}</div>` : ''}
      `;

      const canvas = $('chartTempFuel');
      if (!canvas || typeof window.Chart === 'undefined') return;

      const fuelPalette = ['#2dd4bf', '#60a5fa', '#34d399', '#a78bfa'];
      const multiYears = new Set(corr.allDates.map((d) => d.slice(0, 4))).size > 1;

      const fuelDatasets = corr.enrichedSeries.map((series, idx) => {
        const ptMap = Object.fromEntries(series.points.map((p) => [p.日期, p.kmPerL]));
        return {
          label: corr.enrichedSeries.length > 1 ? `${series.name} 油耗` : '實測油耗 (km/L)',
          data: corr.allDates.map((d) => ptMap[d] ?? null),
          borderColor: fuelPalette[idx % fuelPalette.length],
          backgroundColor: fuelPalette[idx % fuelPalette.length] + '22',
          yAxisID: 'y',
          spanGaps: true,
          tension: 0.32,
          pointBackgroundColor: '#ffffff',
          pointBorderWidth: 2.5,
          pointRadius: 4.5,
          pointHoverRadius: 6,
          order: 1
        };
      });

      const tempDataset = {
        label: `${curCity.name} 區間均溫 (°C)`,
        data: corr.allDates.map((d) => corr.dateTempMap[d] ?? null),
        borderColor: '#fb923c',
        backgroundColor: '#fb923c20',
        borderDash: [5, 4],
        borderWidth: 2.2,
        yAxisID: 'yTemp',
        spanGaps: true,
        tension: 0.35,
        pointBackgroundColor: '#fff7ed',
        pointBorderColor: '#fb923c',
        pointBorderWidth: 2,
        pointRadius: 4,
        pointHoverRadius: 6,
        order: 2
      };

      state.charts.tempFuel = new Chart(canvas, {
        type: 'line',
        data: {
          labels: corr.allDates.map((d) => multiYears ? d.slice(2).replace(/-/g, '/') : d.slice(5)),
          datasets: [...fuelDatasets, tempDataset]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { position: 'bottom', labels: { boxWidth: 11, font: { size: 11 } } },
            tooltip: {
              callbacks: {
                label: (ctx) => {
                  if (ctx.raw === null || ctx.raw === undefined) return '';
                  if (ctx.dataset.yAxisID === 'yTemp') {
                    const rawDate = corr.allDates[ctx.dataIndex];
                    const win = rawDate && corr.dateWindowMap[rawDate] ? ` (${corr.dateWindowMap[rawDate]})` : '';
                    return `${ctx.dataset.label}: ${ctx.raw}°C${win}`;
                  }
                  return `${ctx.dataset.label}: ${ctx.raw} km/L`;
                }
              }
            }
          },
          scales: {
            x: { grid: { display: false } },
            y: {
              type: 'linear',
              position: 'left',
              beginAtZero: false,
              title: { display: true, text: 'km/L', color: '#0f766e', font: { size: 11, weight: 'bold' } },
              grid: { color: '#f1f5f9' }
            },
            yTemp: {
              type: 'linear',
              position: 'right',
              beginAtZero: false,
              title: { display: true, text: '°C', color: '#ea580c', font: { size: 11, weight: 'bold' } },
              ticks: { callback: (v) => `${v}°` },
              grid: { drawOnChartArea: false }
            }
          }
        }
      });
    }

    // 先嘗試以快取同步繪製，若有缺漏再非同步向 Open-Meteo 抓取
    const missingAny = allIntervals.some((iv) => Weather.getIntervalMeanTemp(curCity.id, iv.startDate, iv.endDate) === null);
    if (!missingAny) {
      drawFromCache(false, '');
      return;
    }

    drawFromCache(true, '');
    const reqId = ++state.weatherReqSeq;
    Weather.ensureTemperaturesForIntervals(curCity.id, allIntervals)
      .then(() => {
        if (reqId !== state.weatherReqSeq || state.activeTab !== 'stats') return;
        drawFromCache(false, '');
      })
      .catch(() => {
        if (reqId !== state.weatherReqSeq || state.activeTab !== 'stats') return;
        drawFromCache(false, '目前無法連線至 Open-Meteo 氣象服務，請稍後再試');
      });
  }

  function bindRecordAndReminderEvents() {
    elMain.querySelectorAll('[data-edit-record]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [type, id] = btn.dataset.editRecord.split(':');
        if (type === 'fuel') {
          const rec = state.db.Fuel_Logs.find((x) => x.record_id === id);
          if (rec) openFuelModal(rec);
        } else {
          const rec = state.db.Expense_Logs.find((x) => x.record_id === id);
          if (rec) openExpenseModal(rec);
        }
      });
    });

    elMain.querySelectorAll('[data-edit-reminder]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rem = state.db.Reminders.find((x) => x.reminder_id === btn.dataset.editReminder);
        if (rem) openReminderModal(rem);
      });
    });

    elMain.querySelectorAll('[data-complete-reminder]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rem = state.db.Reminders.find((x) => x.reminder_id === btn.dataset.completeReminder);
        if (rem) {
          openExpenseModal(null, {
            vehicle_id: rem.vehicle_id,
            類別: rem.項目名稱.includes('險') || rem.項目名稱.includes('稅') || rem.項目名稱.includes('驗車')
              ? '固定與日常開支' : '定期保養',
            項目: rem.項目名稱,
            precheckReminderId: rem.reminder_id
          });
        }
      });
    });
  }

  function attachNumericSanitizer(el, allowDecimal = false) {
    if (!el) return;
    el.addEventListener('input', () => {
      let v = el.value.replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0)).replace(/。/g, '.');
      if (allowDecimal) {
        v = v.replace(/[^0-9.]/g, '');
        const parts = v.split('.');
        if (parts.length > 2) v = parts[0] + '.' + parts.slice(1).join('');
      } else {
        v = v.replace(/[^0-9]/g, '');
      }
      if (el.value !== v) el.value = v;
    });
  }

  /* ==================== 表單 1：加油紀錄（三欄自動反推 + 里程防呆） ==================== */
  function openFuelModal(existing = null, prefillVehicleId = null) {
    if (state.db.Vehicles.length === 0) {
      showToast('請先新增至少一輛車');
      openVehiclesModal();
      return;
    }

    const isEdit = Boolean(existing);
    const vId = existing ? existing.vehicle_id : (prefillVehicleId || getDefaultFormVehicleId());
    const vehicle = state.db.Vehicles.find((v) => v.vehicle_id === vId) || state.db.Vehicles[0];

    const html = `
      <form id="fuelForm" class="form-grid">
        <div class="form-row-2">
          <div class="field">
            <label for="fVehicle">車輛</label>
            <select id="fVehicle" required>
              ${state.db.Vehicles.map((v) => `<option value="${v.vehicle_id}" ${v.vehicle_id === vehicle.vehicle_id ? 'selected' : ''}>${escapeHtml(v.名稱)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="fDate">加油日期</label>
            <input id="fDate" type="date" value="${existing ? existing.日期 : Calc.getTodayStr()}" required />
          </div>
        </div>

        <div class="field">
          <label for="fOdo">
            <span>目前里程 (km)</span>
            <span id="fPrevOdoHint" class="num" style="color:var(--primary-text);font-weight:700;"></span>
          </label>
          <input id="fOdo" class="num" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" placeholder="請輸入儀表板總里程" value="${existing ? existing.里程 : ''}" required />
        </div>
        <div id="fOdoWarn" class="alert-box alert-warning" style="display:none;"></div>

        <div class="field">
          <label for="fFuelType">油品</label>
          <select id="fFuelType">
            ${FUEL_TYPES.map((ft) => `<option value="${ft}" ${(existing ? existing.油品 : vehicle.預設油品) === ft ? 'selected' : ''}>${ft}</option>`).join('')}
          </select>
        </div>

        <div class="alert-box alert-info" style="font-weight:500;">
          💡 單價、公升數、總金額輸入任意兩項，系統會自動反推第三項。
        </div>

        <div class="form-row-3">
          <div class="field">
            <label for="fPrice">單價 <span id="autoPrice" class="auto-badge" style="display:none;">自動</span></label>
            <input id="fPrice" class="num" type="text" inputmode="decimal" autocomplete="off" placeholder="30.5" value="${existing ? existing.單價 : ''}" required />
          </div>
          <div class="field">
            <label for="fLiters">公升 <span id="autoLiters" class="auto-badge" style="display:none;">自動</span></label>
            <input id="fLiters" class="num" type="text" inputmode="decimal" autocomplete="off" placeholder="40.00" value="${existing ? existing.公升 : ''}" required />
          </div>
          <div class="field">
            <label for="fTotal">總金額 <span id="autoTotal" class="auto-badge" style="display:none;">自動</span></label>
            <input id="fTotal" class="num" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" placeholder="1220" value="${existing ? existing.總金額 : ''}" required />
          </div>
        </div>

        <div class="toggle-row">
          <div>
            <div class="toggle-title">這次有加滿（跳停）</div>
            <div class="toggle-desc">僅在加滿時計算真實區間油耗；未加滿會自動累計至下次加滿合併計算。</div>
          </div>
          <label class="switch">
            <input id="fIsFull" type="checkbox" ${existing ? (existing.是否加滿 ? 'checked' : '') : 'checked'} />
            <span class="slider"></span>
          </label>
        </div>

        <div class="field">
          <label for="fNote">備註</label>
          <input id="fNote" type="text" placeholder="例如：中油自助加油、高速居多" value="${existing ? escapeHtml(existing.備註) : ''}" />
        </div>

        <div style="display:flex;gap:10px;margin-top:4px;">
          ${isEdit ? `<button id="deleteFuelBtn" type="button" class="btn btn-danger-soft">刪除</button>` : ''}
          <button type="submit" class="btn btn-primary" style="flex:1;">${isEdit ? '儲存變更' : '儲存加油紀錄'}</button>
        </div>
      </form>
    `;

    openModal(isEdit ? '編輯加油紀錄' : '記加油', html);

    const elV = $('fVehicle');
    const elOdo = $('fOdo');
    const elPrevHint = $('fPrevOdoHint');
    const elWarn = $('fOdoWarn');
    const elFuelType = $('fFuelType');
    const elPrice = $('fPrice');
    const elLiters = $('fLiters');
    const elTotal = $('fTotal');

    attachNumericSanitizer(elOdo, false);
    attachNumericSanitizer(elPrice, true);
    attachNumericSanitizer(elLiters, true);
    attachNumericSanitizer(elTotal, false);

    function getReferencePrevOdo(vehId) {
      const othersFuel = state.db.Fuel_Logs.filter((f) => f.vehicle_id === vehId && (!existing || f.record_id !== existing.record_id));
      const othersExp = state.db.Expense_Logs.filter((e) => e.vehicle_id === vehId);
      const vObj = state.db.Vehicles.find((v) => v.vehicle_id === vehId);
      let maxOdo = vObj ? Number(vObj.初始里程 || 0) : 0;
      othersFuel.forEach((f) => { if (Number(f.里程) > maxOdo) maxOdo = Number(f.里程); });
      othersExp.forEach((e) => { if (Number(e.里程) > maxOdo) maxOdo = Number(e.里程); });
      return maxOdo;
    }

    function refreshPrevOdoHint(autoUpdateFuelType = false) {
      const prevOdo = getReferencePrevOdo(elV.value);
      elPrevHint.textContent = `上次里程：${fmtNum(prevOdo)} km`;
      if (autoUpdateFuelType && !isEdit) {
        const vObj = state.db.Vehicles.find((v) => v.vehicle_id === elV.value);
        if (vObj) elFuelType.value = vObj.預設油品;
      }
      validateOdometer();
    }

    function validateOdometer() {
      const prevOdo = getReferencePrevOdo(elV.value);
      const val = Number(elOdo.value);
      if (elOdo.value !== '' && val < prevOdo) {
        elWarn.innerHTML = `⚠️ 輸入里程 (${fmtNum(val)} km) 小於上次紀錄里程 (${fmtNum(prevOdo)} km)，請確認是否誤填；若為補登歷史紀錄仍可儲存。`;
        elWarn.style.display = 'flex';
      } else {
        elWarn.style.display = 'none';
      }
    }

    // 三欄互相反推：追蹤最近手動輸入的兩個欄位
    const editedOrder = [];
    function markAutoBadge(targetKey) {
      $('autoPrice').style.display = targetKey === 'price' ? 'inline' : 'none';
      $('autoLiters').style.display = targetKey === 'liters' ? 'inline' : 'none';
      $('autoTotal').style.display = targetKey === 'total' ? 'inline' : 'none';
    }

    function onCalcInput(changedKey) {
      const idx = editedOrder.indexOf(changedKey);
      if (idx !== -1) editedOrder.splice(idx, 1);
      editedOrder.push(changedKey);
      if (editedOrder.length > 2) editedOrder.shift();

      const p = parseFloat(elPrice.value);
      const l = parseFloat(elLiters.value);
      const t = parseFloat(elTotal.value);

      const hasP = !Number.isNaN(p) && p > 0;
      const hasL = !Number.isNaN(l) && l > 0;
      const hasT = !Number.isNaN(t) && t > 0;

      // 決定要反推哪一個欄位
      let target = null;
      if (editedOrder.length === 2) {
        const allKeys = ['price', 'liters', 'total'];
        target = allKeys.find((k) => !editedOrder.includes(k));
      } else {
        if (hasP && hasL && !hasT) target = 'total';
        else if (hasP && hasT && !hasL) target = 'liters';
        else if (hasL && hasT && !hasP) target = 'price';
      }

      if (target === 'total' && hasP && hasL) {
        elTotal.value = Math.round(p * l);
        markAutoBadge('total');
      } else if (target === 'liters' && hasP && hasT) {
        elLiters.value = (t / p).toFixed(2);
        markAutoBadge('liters');
      } else if (target === 'price' && hasL && hasT) {
        elPrice.value = (t / l).toFixed(1);
        markAutoBadge('price');
      }
    }

    elPrice.addEventListener('input', () => onCalcInput('price'));
    elLiters.addEventListener('input', () => onCalcInput('liters'));
    elTotal.addEventListener('input', () => onCalcInput('total'));
    elOdo.addEventListener('input', validateOdometer);
    elV.addEventListener('change', () => refreshPrevOdoHint(true));
    refreshPrevOdoHint(false);

    if (isEdit && $('deleteFuelBtn')) {
      $('deleteFuelBtn').addEventListener('click', () => {
        if (!confirm('確定要刪除這筆加油紀錄嗎？')) return;
        runWithLoading($('deleteFuelBtn'), '刪除中...', async () => {
          await Storage.deleteRow('Fuel_Logs', existing.record_id);
          state.db.Fuel_Logs = state.db.Fuel_Logs.filter((x) => x.record_id !== existing.record_id);
          persist();
          closeModal();
          renderAll();
          showToast('已刪除加油紀錄');
        });
      });
    }

    $('fuelForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const submitBtn = $('fuelForm').querySelector('button[type="submit"]');
      const record = {
        record_id: existing ? existing.record_id : Storage.generateId('FUEL'),
        vehicle_id: elV.value,
        日期: $('fDate').value,
        里程: Number(elOdo.value),
        單價: Number(parseFloat(elPrice.value).toFixed(2)),
        公升: Number(parseFloat(elLiters.value).toFixed(2)),
        總金額: Math.round(Number(elTotal.value)),
        是否加滿: $('fIsFull').checked,
        油品: elFuelType.value,
        備註: $('fNote').value.trim()
      };

      runWithLoading(submitBtn, '同步中...', async () => {
        await Storage.upsertRow('Fuel_Logs', record);
        if (isEdit) {
          const i = state.db.Fuel_Logs.findIndex((x) => x.record_id === existing.record_id);
          if (i !== -1) state.db.Fuel_Logs[i] = record;
        } else {
          state.db.Fuel_Logs.push(record);
        }
        persist();
        closeModal();
        renderAll();
        showToast(isEdit ? '已更新加油紀錄' : '已儲存加油紀錄');
      });
    });
  }

  /* ==================== 表單 2：保養與開支紀錄（連動重設提醒週期） ==================== */
  function openExpenseModal(existing = null, prefill = null) {
    if (state.db.Vehicles.length === 0) {
      showToast('請先新增至少一輛車');
      openVehiclesModal();
      return;
    }

    const isEdit = Boolean(existing);
    const vId = existing ? existing.vehicle_id : (prefill?.vehicle_id || getDefaultFormVehicleId());
    const initCat = existing ? existing.類別 : (prefill?.類別 || '定期保養');
    const initItem = existing ? existing.項目 : (prefill?.項目 || '');
    const latestOdo = Calc.getLatestOdometer(state.db, vId);

    const html = `
      <form id="expenseForm" class="form-grid">
        <div class="form-row-2">
          <div class="field">
            <label for="eVehicle">車輛</label>
            <select id="eVehicle" required>
              ${state.db.Vehicles.map((v) => `<option value="${v.vehicle_id}" ${v.vehicle_id === vId ? 'selected' : ''}>${escapeHtml(v.名稱)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="eDate">日期</label>
            <input id="eDate" type="date" value="${existing ? existing.日期 : Calc.getTodayStr()}" required />
          </div>
        </div>

        <div class="field">
          <label>開支分類</label>
          <div class="filter-row" style="padding-bottom:0;">
            ${Object.keys(EXPENSE_CATEGORIES).map((cat) => `
              <button type="button" class="pill-btn ${cat === initCat ? 'active' : ''}" data-exp-cat="${cat}">${cat}</button>
            `).join('')}
          </div>
          <input id="eCategory" type="hidden" value="${initCat}" />
        </div>

        <div class="field">
          <label for="eItem">項目說明</label>
          <input id="eItem" type="text" placeholder="例如：更換機油與機油濾芯" value="${escapeHtml(initItem)}" required />
          <div id="ePresetChips" class="chip-group"></div>
        </div>

        <div class="form-row-2">
          <div class="field">
            <label for="eAmount">金額 (NT$)</label>
            <input id="eAmount" class="num" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" placeholder="1500" value="${existing ? existing.金額 : ''}" required />
          </div>
          <div class="field">
            <label for="eOdo">當時里程 (km)</label>
            <input id="eOdo" class="num" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" placeholder="${latestOdo}" value="${existing ? existing.里程 : latestOdo}" />
          </div>
        </div>

        <div class="field">
          <label for="ePlace">廠商 / 地點</label>
          <input id="ePlace" type="text" placeholder="例如：原廠保養廠、三陽車行、監理站" value="${existing ? escapeHtml(existing.地點) : ''}" />
        </div>

        <div id="eReminderResetSection"></div>

        <div class="field">
          <label for="eNote">備註</label>
          <textarea id="eNote" rows="4" placeholder="品項規格、保養工單明細、保固期限等">${existing ? escapeHtml(existing.備註) : ''}</textarea>
        </div>

        <div style="display:flex;gap:10px;margin-top:4px;">
          ${isEdit ? `<button id="deleteExpBtn" type="button" class="btn btn-danger-soft">刪除</button>` : ''}
          <button type="submit" class="btn btn-primary" style="flex:1;">${isEdit ? '儲存變更' : '儲存開支紀錄'}</button>
        </div>
      </form>
    `;

    openModal(isEdit ? '編輯開支/保養紀錄' : '記保養 / 開支', html);

    const elV = $('eVehicle');
    const elCat = $('eCategory');
    const elItem = $('eItem');
    const elOdo = $('eOdo');
    const elChips = $('ePresetChips');
    const elResetSec = $('eReminderResetSection');

    attachNumericSanitizer($('eAmount'), false);
    attachNumericSanitizer(elOdo, false);

    function renderPresets() {
      const presets = EXPENSE_CATEGORIES[elCat.value]?.presets || [];
      elChips.innerHTML = presets.map((p) => `<button type="button" class="chip" data-preset="${escapeHtml(p)}">+ ${escapeHtml(p)}</button>`).join('');
      elChips.querySelectorAll('[data-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const cur = elItem.value.trim();
          const val = btn.dataset.preset;
          elItem.value = cur ? (cur.includes(val) ? cur : `${cur} + ${val}`) : val;
          renderReminderResetBox();
        });
      });
    }

    function renderReminderResetBox() {
      const vehReminders = state.db.Reminders.filter((r) => r.vehicle_id === elV.value);
      const showBox = vehReminders.length > 0 && (elCat.value === '定期保養' || prefill?.precheckReminderId || elCat.value === '固定與日常開支');
      if (!showBox) {
        elResetSec.innerHTML = '';
        return;
      }
      const itemText = elItem.value.trim();
      elResetSec.innerHTML = `
        <div class="reset-box">
          <div class="reset-box-title">🔄 重設對應的提醒週期（儲存時自動更新上次保養里程與日期）</div>
          ${vehReminders.map((r) => {
            const autoMatch = prefill?.precheckReminderId
              ? r.reminder_id === prefill.precheckReminderId
              : (!isEdit && itemText && (r.項目名稱.includes(itemText) || itemText.includes(r.項目名稱.replace('更換', ''))));
            return `
              <label class="reset-item">
                <input type="checkbox" name="resetReminder" value="${r.reminder_id}" ${autoMatch ? 'checked' : ''} />
                <span>${escapeHtml(r.項目名稱)}</span>
              </label>
            `;
          }).join('')}
        </div>
      `;
    }

    elModalBody.querySelectorAll('[data-exp-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        elCat.value = btn.dataset.expCat;
        elModalBody.querySelectorAll('[data-exp-cat]').forEach((b) => b.classList.toggle('active', b === btn));
        renderPresets();
        renderReminderResetBox();
      });
    });

    elV.addEventListener('change', () => {
      if (!isEdit) elOdo.value = Calc.getLatestOdometer(state.db, elV.value);
      renderReminderResetBox();
    });

    renderPresets();
    renderReminderResetBox();

    if (isEdit && $('deleteExpBtn')) {
      $('deleteExpBtn').addEventListener('click', () => {
        if (!confirm('確定要刪除這筆紀錄嗎？')) return;
        runWithLoading($('deleteExpBtn'), '刪除中...', async () => {
          await Storage.deleteRow('Expense_Logs', existing.record_id);
          state.db.Expense_Logs = state.db.Expense_Logs.filter((x) => x.record_id !== existing.record_id);
          persist();
          closeModal();
          renderAll();
          showToast('已刪除紀錄');
        });
      });
    }

    $('expenseForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const submitBtn = $('expenseForm').querySelector('button[type="submit"]');
      const recDate = $('eDate').value;
      const recOdo = Number(elOdo.value || 0);
      const record = {
        record_id: existing ? existing.record_id : Storage.generateId('EXP'),
        vehicle_id: elV.value,
        日期: recDate,
        里程: recOdo,
        類別: elCat.value,
        項目: elItem.value.trim(),
        金額: Math.round(Number($('eAmount').value)),
        地點: $('ePlace').value.trim(),
        備註: $('eNote').value.trim()
      };

      const checkedIds = Array.from(elModalBody.querySelectorAll('input[name="resetReminder"]:checked')).map((el) => el.value);
      const updatedReminders = checkedIds
        .map((rid) => state.db.Reminders.find((r) => r.reminder_id === rid))
        .filter(Boolean)
        .map((rem) => ({
          ...rem,
          上次保養里程: (Number(rem.週期里程) > 0 && recOdo > 0) ? recOdo : rem.上次保養里程,
          上次保養日期: recDate
        }));

      runWithLoading(submitBtn, '同步中...', async () => {
        if (updatedReminders.length > 0) {
          await Storage.upsertExpenseWithReminders(record, updatedReminders);
        } else {
          await Storage.upsertRow('Expense_Logs', record);
        }

        if (isEdit) {
          const i = state.db.Expense_Logs.findIndex((x) => x.record_id === existing.record_id);
          if (i !== -1) state.db.Expense_Logs[i] = record;
        } else {
          state.db.Expense_Logs.push(record);
        }

        updatedReminders.forEach((uRem) => {
          const ri = state.db.Reminders.findIndex((r) => r.reminder_id === uRem.reminder_id);
          if (ri !== -1) state.db.Reminders[ri] = uRem;
        });

        persist();
        closeModal();
        renderAll();
        showToast(updatedReminders.length > 0 ? `已儲存並重設 ${updatedReminders.length} 項提醒週期` : (isEdit ? '已更新紀錄' : '已儲存開支紀錄'));
      });
    });
  }

  /* ==================== 表單 3：保養與繳費提醒設定 ==================== */
  function openReminderModal(existing = null) {
    if (state.db.Vehicles.length === 0) {
      showToast('請先新增至少一輛車');
      openVehiclesModal();
      return;
    }

    const isEdit = Boolean(existing);
    const vId = existing ? existing.vehicle_id : getDefaultFormVehicleId();
    const curOdo = Calc.getLatestOdometer(state.db, vId);

    const html = `
      <form id="reminderForm" class="form-grid">
        <div class="field">
          <label for="rVehicle">適用車輛</label>
          <select id="rVehicle" required>
            ${state.db.Vehicles.map((v) => `<option value="${v.vehicle_id}" ${v.vehicle_id === vId ? 'selected' : ''}>${escapeHtml(v.名稱)}</option>`).join('')}
          </select>
        </div>

        <div class="field">
          <label for="rName">提醒項目名稱</label>
          <input id="rName" type="text" placeholder="例如：更換機油、汽車強制險續保" value="${existing ? escapeHtml(existing.項目名稱) : ''}" required />
        </div>

        <div class="alert-box alert-info" style="font-weight:500;">
          💡 可單獨填寫「週期里程」或「週期天數」，或兩者皆填（以先到達的條件優先提醒）。填 0 代表不啟用該條件。
        </div>

        <div class="form-row-2">
          <div class="field">
            <label for="rCycleKm">週期里程 (km)</label>
            <input id="rCycleKm" class="num" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" value="${existing ? existing.週期里程 : 5000}" />
          </div>
          <div class="field">
            <label for="rCycleDays">週期天數 (天)</label>
            <input id="rCycleDays" class="num" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" value="${existing ? existing.週期天數 : 180}" />
          </div>
        </div>

        <div class="form-row-2">
          <div class="field">
            <label for="rLastOdo">上次保養里程</label>
            <input id="rLastOdo" class="num" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" value="${existing ? existing.上次保養里程 : curOdo}" />
          </div>
          <div class="field">
            <label for="rLastDate">上次保養日期</label>
            <input id="rLastDate" type="date" value="${existing ? existing.上次保養日期 : Calc.getTodayStr()}" />
          </div>
        </div>

        <div style="display:flex;gap:10px;margin-top:4px;">
          ${isEdit ? `<button id="deleteRemBtn" type="button" class="btn btn-danger-soft">刪除</button>` : ''}
          <button type="submit" class="btn btn-primary" style="flex:1;">${isEdit ? '儲存變更' : '建立提醒'}</button>
        </div>
      </form>
    `;

    openModal(isEdit ? '編輯提醒項目' : '新增保養/繳費提醒', html);

    attachNumericSanitizer($('rCycleKm'), false);
    attachNumericSanitizer($('rCycleDays'), false);
    attachNumericSanitizer($('rLastOdo'), false);

    if (isEdit && $('deleteRemBtn')) {
      $('deleteRemBtn').addEventListener('click', () => {
        if (!confirm('確定要刪除此提醒項目嗎？')) return;
        runWithLoading($('deleteRemBtn'), '刪除中...', async () => {
          await Storage.deleteRow('Reminders', existing.reminder_id);
          state.db.Reminders = state.db.Reminders.filter((x) => x.reminder_id !== existing.reminder_id);
          persist();
          closeModal();
          renderAll();
          showToast('已刪除提醒');
        });
      });
    }

    $('reminderForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const cKm = Number($('rCycleKm').value || 0);
      const cDays = Number($('rCycleDays').value || 0);
      if (cKm <= 0 && cDays <= 0) {
        showToast('請至少設定「週期里程」或「週期天數」其中一項');
        return;
      }
      const submitBtn = $('reminderForm').querySelector('button[type="submit"]');
      const item = {
        reminder_id: existing ? existing.reminder_id : Storage.generateId('REM'),
        vehicle_id: $('rVehicle').value,
        項目名稱: $('rName').value.trim(),
        週期里程: cKm,
        週期天數: cDays,
        上次保養里程: Number($('rLastOdo').value || 0),
        上次保養日期: $('rLastDate').value || Calc.getTodayStr()
      };

      runWithLoading(submitBtn, '同步中...', async () => {
        await Storage.upsertRow('Reminders', item);
        if (isEdit) {
          const i = state.db.Reminders.findIndex((x) => x.reminder_id === existing.reminder_id);
          if (i !== -1) state.db.Reminders[i] = item;
        } else {
          state.db.Reminders.push(item);
        }
        persist();
        closeModal();
        renderAll();
        showToast(isEdit ? '已更新提醒設定' : '已新增提醒項目');
      });
    });
  }

  /* ==================== 表單 4：多車輛管理 ==================== */
  function openVehiclesModal(editingVehicle = null) {
    const isEdit = Boolean(editingVehicle);
    const gasMode = Storage.isGasMode();
    const html = `
      <div class="form-grid">
        <div>
          ${state.db.Vehicles.length === 0
            ? `<div class="alert-box alert-info">目前尚未建立任何車輛，請使用下方表單新增第一輛車。</div>`
            : state.db.Vehicles.map((v) => {
              const latest = Calc.getLatestOdometer(state.db, v.vehicle_id);
              return `
                <div class="vehicle-row">
                  <div>
                    <div style="font-weight:700;font-size:14.5px;">${escapeHtml(v.名稱)} <span style="color:var(--text-muted);font-weight:600;font-size:12.5px;">(${escapeHtml(v.車牌)})</span></div>
                    <div class="field-hint">${escapeHtml(v.車型)} · ${escapeHtml(v.預設油品)} · 目前 ${fmtNum(latest)} km</div>
                  </div>
                  <div style="display:flex;gap:6px;">
                    <button type="button" class="btn btn-secondary btn-sm" data-edit-veh="${v.vehicle_id}">編輯</button>
                    <button type="button" class="btn btn-danger-soft btn-sm" data-del-veh="${v.vehicle_id}">刪除</button>
                  </div>
                </div>
              `;
            }).join('')
          }
        </div>

        <hr style="border:none;border-top:1px solid var(--border);margin:4px 0;" />

        <form id="vehicleForm" class="form-grid">
          <div style="font-weight:800;font-size:15px;">${isEdit ? '編輯車輛資料' : '新增車輛'}</div>
          <div class="form-row-2">
            <div class="field">
              <label for="vName">車輛名稱</label>
              <input id="vName" type="text" placeholder="例如：家用休旅 RAV4" value="${editingVehicle ? escapeHtml(editingVehicle.名稱) : ''}" required />
            </div>
            <div class="field">
              <label for="vPlate">車牌號碼</label>
              <input id="vPlate" type="text" placeholder="例如：BKL-8821" value="${editingVehicle ? escapeHtml(editingVehicle.車牌) : ''}" required />
            </div>
          </div>

          <div class="field">
            <label for="vModel">車型</label>
            <input id="vModel" type="text" placeholder="例如：Toyota RAV4 2.0 / SYM JET SL" value="${editingVehicle ? escapeHtml(editingVehicle.車型) : ''}" required />
          </div>

          <div class="form-row-2">
            <div class="field">
              <label for="vFuel">預設油品</label>
              <select id="vFuel">
                ${FUEL_TYPES.map((ft) => `<option value="${ft}" ${(editingVehicle?.預設油品 || '95') === ft ? 'selected' : ''}>${ft}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label for="vInitOdo">初始里程 (km)</label>
              <input id="vInitOdo" class="num" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" value="${editingVehicle ? editingVehicle.初始里程 : 0}" required />
            </div>
          </div>

          <div style="display:flex;gap:8px;">
            ${isEdit ? `<button id="cancelEditVeh" type="button" class="btn btn-secondary">取消編輯</button>` : ''}
            <button type="submit" class="btn btn-primary" style="flex:1;">${isEdit ? '儲存車輛變更' : '+ 新增這輛車'}</button>
          </div>
        </form>

        <hr style="border:none;border-top:1px solid var(--border);margin:4px 0;" />

        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button id="openSyncFromVehBtn" type="button" class="btn btn-soft btn-sm" style="flex:1;">☁️ Google 試算表同步設定</button>
          <button id="toggleSchemaBtn" type="button" class="btn btn-secondary btn-sm">試算表結構</button>
          ${gasMode ? '' : `<button id="resetMockBtn" type="button" class="btn btn-danger-soft btn-sm">重設假資料</button>`}
        </div>
        <div id="schemaPreviewWrap" style="display:none;">
          <pre class="schema-pre">${escapeHtml(JSON.stringify(SHEET_COLUMNS, null, 2))}</pre>
        </div>
      </div>
    `;

    openModal('管理車輛與資料設定', html);
    attachNumericSanitizer($('vInitOdo'), false);

    elModalBody.querySelectorAll('[data-edit-veh]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const v = state.db.Vehicles.find((x) => x.vehicle_id === btn.dataset.editVeh);
        if (v) openVehiclesModal(v);
      });
    });

    elModalBody.querySelectorAll('[data-del-veh]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const vid = btn.dataset.delVeh;
        if (!confirm('刪除車輛會一併清除該車輛的加油、開支與提醒紀錄，確定要刪除嗎？')) return;
        runWithLoading(btn, '刪除中...', async () => {
          await Storage.deleteVehicleCascade(vid);
          state.db.Vehicles = state.db.Vehicles.filter((x) => x.vehicle_id !== vid);
          state.db.Fuel_Logs = state.db.Fuel_Logs.filter((x) => x.vehicle_id !== vid);
          state.db.Expense_Logs = state.db.Expense_Logs.filter((x) => x.vehicle_id !== vid);
          state.db.Reminders = state.db.Reminders.filter((x) => x.vehicle_id !== vid);
          ensureValidSelectedVehicle();
          persist();
          renderAll();
          openVehiclesModal(null);
          showToast('已刪除車輛');
        });
      });
    });

    if ($('cancelEditVeh')) {
      $('cancelEditVeh').addEventListener('click', () => openVehiclesModal(null));
    }

    $('openSyncFromVehBtn').addEventListener('click', () => openSyncModal());

    $('toggleSchemaBtn').addEventListener('click', () => {
      const wrap = $('schemaPreviewWrap');
      wrap.style.display = wrap.style.display === 'none' ? 'block' : 'none';
    });

    if ($('resetMockBtn')) {
      $('resetMockBtn').addEventListener('click', () => {
        if (!confirm('確定要還原成預設的假資料（RAV4 與 JET SL）嗎？')) return;
        state.db = Storage.resetToMock();
        state.selectedVehicleId = state.db.Vehicles[0]?.vehicle_id || 'ALL';
        closeModal();
        renderAll();
        showToast('已還原預設假資料');
      });
    }

    $('vehicleForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const submitBtn = $('vehicleForm').querySelector('button[type="submit"]');
      const veh = {
        vehicle_id: editingVehicle ? editingVehicle.vehicle_id : Storage.generateId('VEH'),
        名稱: $('vName').value.trim(),
        車型: $('vModel').value.trim(),
        車牌: $('vPlate').value.trim().toUpperCase(),
        預設油品: $('vFuel').value,
        初始里程: Number($('vInitOdo').value || 0)
      };

      runWithLoading(submitBtn, '同步中...', async () => {
        await Storage.upsertRow('Vehicles', veh);
        if (isEdit) {
          const i = state.db.Vehicles.findIndex((x) => x.vehicle_id === editingVehicle.vehicle_id);
          if (i !== -1) state.db.Vehicles[i] = veh;
        } else {
          state.db.Vehicles.push(veh);
          state.selectedVehicleId = veh.vehicle_id;
        }
        persist();
        renderAll();
        openVehiclesModal(null);
        showToast(isEdit ? '已更新車輛資料' : '已新增車輛');
      });
    });
  }

  /* ==================== 表單 5：Google 試算表雲端同步設定 (Phase 2) ==================== */
  function openSyncModal() {
    const cfg = Storage.loadSyncConfig();
    const isGas = Storage.isGasMode();
    const lastSyncText = cfg.lastSyncedAt
      ? new Date(cfg.lastSyncedAt).toLocaleString('zh-TW')
      : '尚未同步';

    const html = `
      <div class="form-grid">
        <div class="sync-status-card">
          <div>
            <div style="font-weight:800;font-size:14.5px;">
              ${isGas ? '🟢 Google 試算表雲端模式' : '⚪ 本機假資料預覽模式'}
            </div>
            <div class="field-hint">
              ${isGas
                ? `${cfg.spreadsheetName ? '試算表：' + escapeHtml(cfg.spreadsheetName) + ' · ' : ''}最後同步：${lastSyncText}`
                : '資料僅保存在此瀏覽器，連結 GAS 後即可跨裝置同步。'}
            </div>
          </div>
        </div>

        <form id="syncForm" class="form-grid">
          <div class="field">
            <label for="sGasUrl">Google Apps Script 網頁應用程式網址</label>
            <input id="sGasUrl" type="url" placeholder="https://script.google.com/macros/s/.../exec" value="${escapeHtml(cfg.gasUrl)}" required />
            <div class="field-hint">請貼上 GAS 部署後以 <code>/exec</code> 結尾的網址。</div>
          </div>

          <div class="field">
            <label for="sToken">存取密碼 API_TOKEN（選填）</label>
            <input id="sToken" type="password" placeholder="若 Code.gs 內的 API_TOKEN 留空，此欄免填" value="${escapeHtml(cfg.apiToken)}" />
          </div>

          <button id="connectGasBtn" type="submit" class="btn btn-primary btn-block">測試連線並切換為 Google 試算表模式</button>
        </form>

        ${isGas ? `
          <hr style="border:none;border-top:1px solid var(--border);margin:2px 0;" />
          <div class="form-row-2">
            <button id="pullNowBtn" type="button" class="btn btn-soft btn-sm">↓ 從試算表重新拉取</button>
            <button id="pushLocalBtn" type="button" class="btn btn-secondary btn-sm">↑ 上傳本機資料覆蓋試算表</button>
          </div>
          <button id="switchMockBtn" type="button" class="btn btn-danger-soft btn-sm btn-block">切換回本機假資料模式（不刪除試算表資料）</button>
        ` : ''}
      </div>
    `;

    openModal('Google 試算表雲端同步', html);

    $('syncForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const url = $('sGasUrl').value.trim();
      const token = $('sToken').value.trim();
      if (!url.includes('script.google.com')) {
        showToast('請確認網址為 Google Apps Script 部署網址');
        return;
      }

      runWithLoading($('connectGasBtn'), '測試連線與拉取資料中...', async () => {
        const ping = await Storage.pingGAS(url, token);
        const { db, syncedAt } = await Storage.fetchAllFromGAS({ gasUrl: url, apiToken: token });
        Storage.saveSyncConfig({
          mode: 'gas',
          gasUrl: url,
          apiToken: token,
          spreadsheetName: ping.spreadsheetName || '',
          lastSyncedAt: syncedAt
        });
        state.db = db;
        ensureValidSelectedVehicle();
        closeModal();
        renderAll();
        showToast(`已連線至「${ping.spreadsheetName || 'Google 試算表'}」並同步完成`);
      });
    });

    if ($('pullNowBtn')) {
      $('pullNowBtn').addEventListener('click', () => {
        runWithLoading($('pullNowBtn'), '拉取中...', async () => {
          const { db } = await Storage.fetchAllFromGAS();
          state.db = db;
          ensureValidSelectedVehicle();
          closeModal();
          renderAll();
          showToast('已從 Google 試算表同步最新資料');
        });
      });
    }

    if ($('pushLocalBtn')) {
      $('pushLocalBtn').addEventListener('click', () => {
        if (!confirm('此動作會用目前畫面上的所有資料覆蓋 Google 試算表的 4 個分頁，確定要繼續嗎？')) return;
        runWithLoading($('pushLocalBtn'), '上傳中...', async () => {
          const { db } = await Storage.uploadLocalToGAS(state.db);
          state.db = db;
          closeModal();
          renderAll();
          showToast('已將本機資料完整匯入 Google 試算表');
        });
      });
    }

    if ($('switchMockBtn')) {
      $('switchMockBtn').addEventListener('click', () => {
        const curCfg = Storage.loadSyncConfig();
        Storage.saveSyncConfig({ ...curCfg, mode: 'mock' });
        state.db = Storage.load();
        ensureValidSelectedVehicle();
        updateSyncIndicator('mock');
        closeModal();
        renderAll();
        showToast('已切換回本機假資料模式');
      });
    }
  }

  /* ==================== 事件綁定與初始化 ==================== */
  elSwitcher.addEventListener('change', (e) => {
    state.selectedVehicleId = e.target.value;
    renderAll();
  });

  $('openSyncBtn').addEventListener('click', () => openSyncModal());
  $('openVehiclesBtn').addEventListener('click', () => openVehiclesModal(null));

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.dataset.tab;
      renderAll();
      window.scrollTo({ top: 0, behavior: 'instant' });
    });
  });

  elFabMain.addEventListener('click', () => toggleFab());
  elFabBackdrop.addEventListener('click', () => toggleFab(false));
  $('fabAddFuel').addEventListener('click', () => openFuelModal(null));
  $('fabAddExpense').addEventListener('click', () => openExpenseModal(null));

  $('modalCloseBtn').addEventListener('click', closeModal);
  elModalOverlay.addEventListener('click', (e) => {
    if (e.target === elModalOverlay) closeModal();
  });
  elModalOverlay.addEventListener('touchmove', (e) => {
    if (!e.target.closest('.modal-body')) {
      e.preventDefault();
    }
  }, { passive: false });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && elModalOverlay.classList.contains('open')) {
      closeModal();
    }
  });

  // 註冊 PWA Service Worker（在 http/https 環境啟用）
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  renderAll();
  // 若已設定 Google 試算表雲端模式，啟動時在背景自動拉取最新資料
  if (Storage.isGasMode()) {
    syncFromCloud(true);
  }
})();
