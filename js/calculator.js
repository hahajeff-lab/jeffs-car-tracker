/**
 * 核心計算引擎 (Calculator)
 * - 加滿合併油耗演算法（未加滿自動累計至下次加滿）
 * - 最新里程、每公里油錢、每公里總成本、本月/年度累計花費
 * - 里程 & 日期雙條件保養提醒（取先到者、紅黃綠燈號與進度條）
 * - 圖表統計資料聚合
 */
window.CarCalculator = (function () {
  function getTodayStr() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function daysBetween(dateStrA, dateStrB) {
    const a = new Date(dateStrA + 'T00:00:00');
    const b = new Date(dateStrB + 'T00:00:00');
    return Math.round((b - a) / 86400000);
  }

  function addDays(dateStr, days) {
    const d = new Date(dateStr + 'T00:00:00');
    d.setDate(d.getDate() + Number(days || 0));
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  /**
   * 取得指定車輛的最新里程（從初始里程、加油紀錄、開支紀錄中取最大值）
   */
  function getLatestOdometer(db, vehicleId) {
    const v = db.Vehicles.find((x) => x.vehicle_id === vehicleId);
    let maxOdo = v ? Number(v.初始里程 || 0) : 0;
    db.Fuel_Logs.forEach((f) => {
      if (f.vehicle_id === vehicleId && Number(f.里程) > maxOdo) {
        maxOdo = Number(f.里程);
      }
    });
    db.Expense_Logs.forEach((e) => {
      if (e.vehicle_id === vehicleId && Number(e.里程) > maxOdo) {
        maxOdo = Number(e.里程);
      }
    });
    return maxOdo;
  }

  /**
   * 計算單一車輛的所有加油區間油耗（核心邏輯）
   * 規則：
   * 1. 依里程由小到大排序（同里程則依日期排序）
   * 2. 第一筆「加滿」確立區間基準點 (baseOdo)
   * 3. 後續若「未加滿」，將公升數累計至 pendingLiters，標記為 partial（累計中）
   * 4. 直到下一筆「加滿」，用 (目前里程 - 上次加滿里程) / (pendingLiters + 本次公升) 算出真實區間油耗 (km/L)
   */
  function computeVehicleFuelStats(db, vehicleId) {
    const logs = db.Fuel_Logs
      .filter((f) => f.vehicle_id === vehicleId)
      .slice()
      .sort((a, b) => Number(a.里程) - Number(b.里程) || a.日期.localeCompare(b.日期));

    const economyByRecordId = {};
    const trendPoints = [];
    let lastFullOdo = null;
    let pendingLiters = 0;
    let pendingCount = 0;
    let totalClosedDist = 0;
    let totalClosedLiters = 0;
    let latestEconomy = null;

    logs.forEach((log) => {
      const odo = Number(log.里程 || 0);
      const liters = Number(log.公升 || 0);
      const isFull = Boolean(log.是否加滿);

      if (lastFullOdo === null) {
        if (isFull) {
          lastFullOdo = odo;
          pendingLiters = 0;
          pendingCount = 0;
          economyByRecordId[log.record_id] = {
            status: 'baseline',
            kmPerL: null,
            label: '加滿基準點'
          };
        } else {
          economyByRecordId[log.record_id] = {
            status: 'pre_baseline',
            kmPerL: null,
            label: '未加滿（尚無基準）'
          };
        }
        return;
      }

      pendingLiters += liters;
      pendingCount += 1;

      if (!isFull) {
        economyByRecordId[log.record_id] = {
          status: 'partial',
          kmPerL: null,
          accumulatedLiters: pendingLiters,
          label: `未加滿・累計 ${pendingLiters.toFixed(1)} L`
        };
      } else {
        const dist = odo - lastFullOdo;
        if (dist > 0 && pendingLiters > 0) {
          const kmPerL = dist / pendingLiters;
          totalClosedDist += dist;
          totalClosedLiters += pendingLiters;
          latestEconomy = kmPerL;
          economyByRecordId[log.record_id] = {
            status: 'computed',
            kmPerL,
            dist,
            mergedLiters: pendingLiters,
            mergedCount: pendingCount,
            label: pendingCount > 1
              ? `${kmPerL.toFixed(2)} km/L（合併 ${pendingCount} 筆）`
              : `${kmPerL.toFixed(2)} km/L`
          };
          trendPoints.push({
            record_id: log.record_id,
            vehicle_id: vehicleId,
            日期: log.日期,
            里程: odo,
            kmPerL: Number(kmPerL.toFixed(2)),
            dist,
            liters: Number(pendingLiters.toFixed(2))
          });
        } else {
          economyByRecordId[log.record_id] = {
            status: 'invalid',
            kmPerL: null,
            label: '里程異常無法計算'
          };
        }
        lastFullOdo = odo;
        pendingLiters = 0;
        pendingCount = 0;
      }
    });

    const avgEconomy = totalClosedLiters > 0 ? totalClosedDist / totalClosedLiters : null;
    return {
      economyByRecordId,
      trendPoints,
      latestEconomy,
      avgEconomy,
      totalClosedDist,
      totalClosedLiters
    };
  }

  /**
   * 彙總選取範圍（單一車輛或 'ALL'）的所有儀表板指標
   */
  function computeDashboardMetrics(db, selectedVehicleId) {
    const isAll = selectedVehicleId === 'ALL';
    const vehicles = isAll ? db.Vehicles : db.Vehicles.filter((v) => v.vehicle_id === selectedVehicleId);
    const vehicleIds = new Set(vehicles.map((v) => v.vehicle_id));

    const fuelLogs = db.Fuel_Logs.filter((f) => vehicleIds.has(f.vehicle_id));
    const expenseLogs = db.Expense_Logs.filter((e) => vehicleIds.has(e.vehicle_id));

    const today = getTodayStr();
    const curMonth = today.slice(0, 7);
    const curYear = today.slice(0, 4);

    let monthSpend = 0;
    let yearSpend = 0;
    let totalFuelCost = 0;
    let totalExpenseCost = 0;

    fuelLogs.forEach((f) => {
      const amt = Number(f.總金額 || 0);
      totalFuelCost += amt;
      if (f.日期.startsWith(curMonth)) monthSpend += amt;
      if (f.日期.startsWith(curYear)) yearSpend += amt;
    });

    expenseLogs.forEach((e) => {
      const amt = Number(e.金額 || 0);
      totalExpenseCost += amt;
      if (e.日期.startsWith(curMonth)) monthSpend += amt;
      if (e.日期.startsWith(curYear)) yearSpend += amt;
    });

    // 里程與油耗計算
    let latestOdo = 0;
    let totalDrivenKm = 0;
    let combinedClosedDist = 0;
    let combinedClosedLiters = 0;
    let latestEconomy = null;
    let latestEconomyDate = '';
    const economyByRecordId = {};

    vehicles.forEach((v) => {
      const odo = getLatestOdometer(db, v.vehicle_id);
      const driven = Math.max(0, odo - Number(v.初始里程 || 0));
      totalDrivenKm += driven;
      if (!isAll) latestOdo = odo;

      const fStats = computeVehicleFuelStats(db, v.vehicle_id);
      Object.assign(economyByRecordId, fStats.economyByRecordId);
      combinedClosedDist += fStats.totalClosedDist;
      combinedClosedLiters += fStats.totalClosedLiters;

      if (fStats.trendPoints.length > 0) {
        const lastPt = fStats.trendPoints[fStats.trendPoints.length - 1];
        if (!latestEconomyDate || lastPt.日期 >= latestEconomyDate) {
          latestEconomyDate = lastPt.日期;
          latestEconomy = lastPt.kmPerL;
        }
      }
    });

    if (isAll) {
      latestOdo = totalDrivenKm;
    }

    const avgEconomy = combinedClosedLiters > 0 ? combinedClosedDist / combinedClosedLiters : null;
    const fuelCostPerKm = totalDrivenKm > 0 ? totalFuelCost / totalDrivenKm : null;
    const totalCostPerKm = totalDrivenKm > 0 ? (totalFuelCost + totalExpenseCost) / totalDrivenKm : null;

    return {
      isAll,
      latestOdo,
      totalDrivenKm,
      latestEconomy,
      avgEconomy,
      fuelCostPerKm,
      totalCostPerKm,
      monthSpend,
      yearSpend,
      totalFuelCost,
      totalExpenseCost,
      totalSpend: totalFuelCost + totalExpenseCost,
      economyByRecordId
    };
  }

  /**
   * 評估提醒項目狀態（支援里程 & 日期雙條件，取最緊急者決定燈號）
   * 燈號規則：
   * - red (緊急/逾期): 任一條件已到期、或剩餘比例 <= 12%、或剩餘里程 <= 300km、或剩餘天數 <= 14 天
   * - yellow (即將到期): 任一條件剩餘比例 <= 28%、或剩餘里程 <= 1000km、或剩餘天數 <= 30 天
   * - green (良好): 其餘
   */
  function evaluateReminder(db, reminder) {
    const today = getTodayStr();
    const vehicle = db.Vehicles.find((v) => v.vehicle_id === reminder.vehicle_id);
    const currentOdo = getLatestOdometer(db, reminder.vehicle_id);

    const cycleKm = Number(reminder.週期里程 || 0);
    const cycleDays = Number(reminder.週期天數 || 0);
    const lastOdo = Number(reminder.上次保養里程 || 0);
    const lastDate = reminder.上次保養日期 || today;

    let kmInfo = null;
    if (cycleKm > 0) {
      const nextOdo = lastOdo + cycleKm;
      const usedKm = Math.max(0, currentOdo - lastOdo);
      const remainKm = nextOdo - currentOdo;
      const pctUsed = Math.min(100, Math.max(0, (usedKm / cycleKm) * 100));
      const pctRemain = Math.max(0, 100 - pctUsed);
      let level = 'green';
      if (remainKm <= 0 || remainKm <= 300 || pctRemain <= 12) level = 'red';
      else if (remainKm <= 1000 || pctRemain <= 28) level = 'yellow';
      kmInfo = { nextOdo, usedKm, remainKm, pctUsed, pctRemain, level };
    }

    let dateInfo = null;
    if (cycleDays > 0 && lastDate) {
      const nextDate = addDays(lastDate, cycleDays);
      const usedDays = Math.max(0, daysBetween(lastDate, today));
      const remainDays = daysBetween(today, nextDate);
      const pctUsed = Math.min(100, Math.max(0, (usedDays / cycleDays) * 100));
      const pctRemain = Math.max(0, 100 - pctUsed);
      let level = 'green';
      if (remainDays <= 0 || remainDays <= 14 || pctRemain <= 12) level = 'red';
      else if (remainDays <= 30 || pctRemain <= 28) level = 'yellow';
      dateInfo = { nextDate, usedDays, remainDays, pctUsed, pctRemain, level };
    }

    const severityRank = { red: 3, yellow: 2, green: 1 };
    let status = 'green';
    let triggerBy = 'none';
    let urgencyScore = 0;

    if (kmInfo && dateInfo) {
      const kmScore = (kmInfo.usedKm / cycleKm) * 100;
      const dtScore = (dateInfo.usedDays / cycleDays) * 100;
      if (severityRank[kmInfo.level] > severityRank[dateInfo.level]) {
        status = kmInfo.level;
        triggerBy = 'km';
      } else if (severityRank[dateInfo.level] > severityRank[kmInfo.level]) {
        status = dateInfo.level;
        triggerBy = 'date';
      } else {
        status = kmInfo.level;
        triggerBy = kmScore >= dtScore ? 'km' : 'date';
      }
      urgencyScore = Math.max(kmScore, dtScore);
    } else if (kmInfo) {
      status = kmInfo.level;
      triggerBy = 'km';
      urgencyScore = (kmInfo.usedKm / cycleKm) * 100;
    } else if (dateInfo) {
      status = dateInfo.level;
      triggerBy = 'date';
      urgencyScore = (dateInfo.usedDays / cycleDays) * 100;
    }

    const statusLabel = status === 'red'
      ? ((kmInfo && kmInfo.remainKm <= 0) || (dateInfo && dateInfo.remainDays <= 0) ? '已逾期' : '即將到期')
      : status === 'yellow' ? '建議安排' : '狀態良好';

    return {
      ...reminder,
      vehicleName: vehicle ? vehicle.名稱 : '未知車輛',
      currentOdo,
      kmInfo,
      dateInfo,
      status,
      statusLabel,
      triggerBy,
      urgencyScore
    };
  }

  function getEvaluatedReminders(db, selectedVehicleId) {
    const list = selectedVehicleId === 'ALL'
      ? db.Reminders
      : db.Reminders.filter((r) => r.vehicle_id === selectedVehicleId);
    const rank = { red: 3, yellow: 2, green: 1 };
    return list
      .map((r) => evaluateReminder(db, r))
      .sort((a, b) => rank[b.status] - rank[a.status] || b.urgencyScore - a.urgencyScore);
  }

  /**
   * 產生整合時間軸紀錄（加油 + 開支/保養）
   */
  function getTimelineRecords(db, selectedVehicleId) {
    const metrics = computeDashboardMetrics(db, selectedVehicleId);
    const isAll = selectedVehicleId === 'ALL';
    const vMap = Object.fromEntries(db.Vehicles.map((v) => [v.vehicle_id, v]));

    const items = [];
    db.Fuel_Logs.forEach((f) => {
      if (!isAll && f.vehicle_id !== selectedVehicleId) return;
      items.push({
        type: 'fuel',
        category: '加油',
        id: f.record_id,
        vehicle_id: f.vehicle_id,
        vehicleName: vMap[f.vehicle_id]?.名稱 || '',
        date: f.日期,
        odometer: Number(f.里程 || 0),
        amount: Number(f.總金額 || 0),
        title: `${f.油品} 加油 ${Number(f.公升).toFixed(2)} L`,
        subtitle: `單價 $${Number(f.單價).toFixed(1)} · ${f.是否加滿 ? '已加滿' : '未加滿'}`,
        economy: metrics.economyByRecordId[f.record_id] || null,
        note: f.備註 || '',
        raw: f
      });
    });

    db.Expense_Logs.forEach((e) => {
      if (!isAll && e.vehicle_id !== selectedVehicleId) return;
      items.push({
        type: 'expense',
        category: e.類別,
        id: e.record_id,
        vehicle_id: e.vehicle_id,
        vehicleName: vMap[e.vehicle_id]?.名稱 || '',
        date: e.日期,
        odometer: Number(e.里程 || 0),
        amount: Number(e.金額 || 0),
        title: e.項目,
        subtitle: e.地點 ? `${e.類別} · ${e.地點}` : e.類別,
        economy: null,
        note: e.備註 || '',
        raw: e
      });
    });

    items.sort((a, b) => b.date.localeCompare(a.date) || b.odometer - a.odometer);
    return items;
  }

  /**
   * 統計圖表資料聚合
   */
  function computeChartData(db, selectedVehicleId, rangeMonths) {
    const isAll = selectedVehicleId === 'ALL';
    const vehicles = isAll ? db.Vehicles : db.Vehicles.filter((v) => v.vehicle_id === selectedVehicleId);
    const vIds = new Set(vehicles.map((v) => v.vehicle_id));

    let cutoffDate = null;
    if (rangeMonths && rangeMonths !== 'ALL') {
      const d = new Date();
      d.setMonth(d.getMonth() - Number(rangeMonths));
      cutoffDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
    }

    const inRange = (dateStr) => !cutoffDate || dateStr >= cutoffDate;

    // 1. 花費佔比
    const breakdown = {
      加油: 0,
      定期保養: 0,
      耗材維修: 0,
      固定與日常開支: 0
    };

    // 3. 月度花費
    const monthlyMap = {};
    const ensureMonth = (ym) => {
      if (!monthlyMap[ym]) {
        monthlyMap[ym] = { fuel: 0, maintenance: 0, repair: 0, fixed: 0 };
      }
      return monthlyMap[ym];
    };

    db.Fuel_Logs.forEach((f) => {
      if (!vIds.has(f.vehicle_id) || !inRange(f.日期)) return;
      const amt = Number(f.總金額 || 0);
      breakdown.加油 += amt;
      ensureMonth(f.日期.slice(0, 7)).fuel += amt;
    });

    db.Expense_Logs.forEach((e) => {
      if (!vIds.has(e.vehicle_id) || !inRange(e.日期)) return;
      const amt = Number(e.金額 || 0);
      if (breakdown[e.類別] !== undefined) breakdown[e.類別] += amt;
      else breakdown.固定與日常開支 += amt;

      const m = ensureMonth(e.日期.slice(0, 7));
      if (e.類別 === '定期保養') m.maintenance += amt;
      else if (e.類別 === '耗材維修') m.repair += amt;
      else m.fixed += amt;
    });

    const months = Object.keys(monthlyMap).sort();

    // 2. 油耗趨勢（依車輛分組）
    const fuelSeries = vehicles.map((v) => {
      const fStats = computeVehicleFuelStats(db, v.vehicle_id);
      const pts = fStats.trendPoints.filter((p) => inRange(p.日期));
      return {
        vehicle_id: v.vehicle_id,
        name: v.名稱,
        avgEconomy: fStats.avgEconomy,
        points: pts
      };
    }).filter((s) => s.points.length > 0);

    return {
      breakdown,
      months,
      monthlyMap,
      fuelSeries
    };
  }

  /**
   * 預估單一車輛下次加油的剩餘里程與大約時間（含已過期判定）
   * 依據歷史「加滿」週期的平均單桶續航里程與平均加油天數間隔計算，
   * 若最後一次加滿後有「未加滿」補油紀錄，會按平均油耗換算補入預估續航。
   */
  function computeNextFuelEstimate(db, vehicleId) {
    const vehicle = db.Vehicles.find((v) => v.vehicle_id === vehicleId);
    const today = getTodayStr();
    const currentOdo = getLatestOdometer(db, vehicleId);
    const logs = db.Fuel_Logs
      .filter((f) => f.vehicle_id === vehicleId)
      .slice()
      .sort((a, b) => Number(a.里程) - Number(b.里程) || a.日期.localeCompare(b.日期));

    const fullLogs = logs.filter((f) => Boolean(f.是否加滿));
    if (fullLogs.length < 2) {
      return {
        vehicle_id: vehicleId,
        vehicleName: vehicle ? vehicle.名稱 : '未知車輛',
        fuelType: vehicle ? vehicle.預設油品 : '',
        ready: false,
        currentOdo,
        message: '至少需要 2 筆「加滿」紀錄，系統即可自動推估下次加油里程與日期。'
      };
    }

    const fStats = computeVehicleFuelStats(db, vehicleId);
    const distList = [];
    const dayList = [];
    for (let i = 1; i < fullLogs.length; i++) {
      const prev = fullLogs[i - 1];
      const curr = fullLogs[i];
      const dKm = Number(curr.里程) - Number(prev.里程);
      const dDays = daysBetween(prev.日期, curr.日期);
      // 若兩次加滿之間夾有未加滿補油，則計算單桶平均里程需按比例折算
      const betweenPartials = logs.filter((l) => !l.是否加滿 && Number(l.里程) > Number(prev.里程) && Number(l.里程) < Number(curr.里程));
      const fullLiters = Number(curr.公升 || 0);
      const partialLiters = betweenPartials.reduce((s, l) => s + Number(l.公升 || 0), 0);
      const scale = fullLiters > 0 ? fullLiters / (fullLiters + partialLiters) : 1;
      if (dKm > 0) distList.push(dKm * scale);
      if (dDays > 0) dayList.push(dDays * scale);
    }

    const avgRangeKm = distList.length > 0
      ? Math.round(distList.reduce((a, b) => a + b, 0) / distList.length)
      : 400;
    const avgIntervalDays = dayList.length > 0
      ? Math.max(1, Math.round(dayList.reduce((a, b) => a + b, 0) / dayList.length))
      : 14;

    const lastFull = fullLogs[fullLogs.length - 1];
    const lastLog = logs[logs.length - 1];
    const partialsAfterLastFull = logs.filter((l) => !l.是否加滿 && Number(l.里程) > Number(lastFull.里程));
    const extraPartialLiters = partialsAfterLastFull.reduce((s, l) => s + Number(l.公升 || 0), 0);
    const extraRangeKm = fStats.avgEconomy ? Math.round(extraPartialLiters * fStats.avgEconomy) : 0;

    const totalExpectedRange = Math.max(1, avgRangeKm + extraRangeKm);
    const nextFuelOdo = Math.round(Number(lastFull.里程) + totalExpectedRange);
    const remainKm = nextFuelOdo - currentOdo;
    const usedKm = Math.max(0, currentOdo - Number(lastFull.里程));
    const kmPctUsed = Math.min(100, Math.max(0, (usedKm / totalExpectedRange) * 100));

    const expectedDays = Math.max(1, Math.round(avgIntervalDays * (totalExpectedRange / Math.max(1, avgRangeKm))));
    const nextFuelDate = addDays(lastFull.日期, expectedDays);
    const remainDays = daysBetween(today, nextFuelDate);
    const usedDays = Math.max(0, daysBetween(lastFull.日期, today));
    const dayPctUsed = Math.min(100, Math.max(0, (usedDays / expectedDays) * 100));

    const pctUsed = Math.max(kmPctUsed, dayPctUsed);
    const isOverdue = remainKm <= 0 || remainDays < 0;
    let status = 'green';
    let statusLabel = '油量充裕';
    if (isOverdue || remainDays <= 2 || pctUsed >= 88) {
      status = 'red';
      statusLabel = isOverdue ? '已過期・建議加油' : '即將見底';
    } else if (remainDays <= 5 || pctUsed >= 72) {
      status = 'yellow';
      statusLabel = '近期需加油';
    }

    return {
      vehicle_id: vehicleId,
      vehicleName: vehicle ? vehicle.名稱 : '未知車輛',
      fuelType: vehicle ? vehicle.預設油品 : '',
      ready: true,
      currentOdo,
      lastFuelDate: lastLog.日期,
      lastFullOdo: Number(lastFull.里程),
      avgRangeKm,
      avgIntervalDays,
      nextFuelOdo,
      remainKm,
      nextFuelDate,
      remainDays,
      pctUsed,
      isOverdue,
      status,
      statusLabel
    };
  }

  function getNextFuelEstimates(db, selectedVehicleId) {
    const vehicles = selectedVehicleId === 'ALL'
      ? db.Vehicles
      : db.Vehicles.filter((v) => v.vehicle_id === selectedVehicleId);
    const rank = { red: 3, yellow: 2, green: 1 };
    return vehicles
      .map((v) => computeNextFuelEstimate(db, v.vehicle_id))
      .sort((a, b) => {
        if (a.ready !== b.ready) return a.ready ? -1 : 1;
        return (rank[b.status] || 0) - (rank[a.status] || 0) || (b.pctUsed || 0) - (a.pctUsed || 0);
      });
  }

  return {
    getTodayStr,
    daysBetween,
    addDays,
    getLatestOdometer,
    computeVehicleFuelStats,
    computeDashboardMetrics,
    computeNextFuelEstimate,
    getNextFuelEstimates,
    evaluateReminder,
    getEvaluatedReminders,
    getTimelineRecords,
    computeChartData
  };
})();
