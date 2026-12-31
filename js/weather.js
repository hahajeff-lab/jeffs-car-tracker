/**
 * 台灣歷史與即時氣溫服務 (CarWeather)
 * - 使用免費免金鑰的 Open-Meteo Archive & Forecast API
 * - 依「所在縣市 + 每次加滿的實際行駛日期區間」自動計算該桶油的區間平均氣溫 (°C)
 * - 歷史每日均溫永久快取於 localStorage，舊紀錄自動補齊且無須修改 Google 試算表或 Code.gs
 */
window.CarWeather = (function () {
  const CITY_PREF_KEY = 'carledger_weather_city_v2';
  const TEMP_CACHE_KEY = 'carledger_weather_cache_v1';
  const DEFAULT_CITY_ID = 'changhua_city';

  const TAIWAN_CITIES = [
    { id: 'changhua_city', name: '彰化市', lat: 24.0809, lon: 120.5383 },
    { id: 'changhua', name: '彰化縣', lat: 23.9591, lon: 120.5714 },
    { id: 'keelung', name: '基隆市', lat: 25.1276, lon: 121.7392 },
    { id: 'taipei', name: '台北市', lat: 25.0330, lon: 121.5654 },
    { id: 'newtaipei', name: '新北市', lat: 25.0120, lon: 121.4657 },
    { id: 'taoyuan', name: '桃園市', lat: 24.9936, lon: 121.3010 },
    { id: 'hsinchu_city', name: '新竹市', lat: 24.8138, lon: 120.9675 },
    { id: 'hsinchu_county', name: '新竹縣', lat: 24.8387, lon: 121.0177 },
    { id: 'miaoli', name: '苗栗縣', lat: 24.5602, lon: 120.8214 },
    { id: 'taichung', name: '台中市', lat: 24.1477, lon: 120.6736 },
    { id: 'nantou', name: '南投縣', lat: 23.9101, lon: 120.6859 },
    { id: 'yunlin', name: '雲林縣', lat: 23.7092, lon: 120.5433 },
    { id: 'chiayi_city', name: '嘉義市', lat: 23.4801, lon: 120.4491 },
    { id: 'chiayi_county', name: '嘉義縣', lat: 23.4518, lon: 120.2555 },
    { id: 'tainan', name: '台南市', lat: 22.9997, lon: 120.2270 },
    { id: 'kaohsiung', name: '高雄市', lat: 22.6273, lon: 120.3014 },
    { id: 'pingtung', name: '屏東縣', lat: 22.6761, lon: 120.4929 },
    { id: 'yilan', name: '宜蘭縣', lat: 24.7570, lon: 121.7533 },
    { id: 'hualien', name: '花蓮縣', lat: 23.9872, lon: 121.6015 },
    { id: 'taitung', name: '台東縣', lat: 22.7583, lon: 121.1444 },
    { id: 'penghu', name: '澎湖縣', lat: 23.5711, lon: 119.5793 },
    { id: 'kinmen', name: '金門縣', lat: 24.4327, lon: 118.3171 },
    { id: 'lienchiang', name: '連江縣', lat: 26.1580, lon: 119.9397 }
  ];

  let persistentCache = null;
  const sessionTodayCache = {}; // cityId -> { 'YYYY-MM-DD': temp }
  const inflightMap = {};

  function getRealTodayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function addDays(dateStr, days) {
    const d = new Date(dateStr + 'T00:00:00');
    d.setDate(d.getDate() + Number(days || 0));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function daysBetween(dateStrA, dateStrB) {
    const a = new Date(dateStrA + 'T00:00:00');
    const b = new Date(dateStrB + 'T00:00:00');
    return Math.round((b - a) / 86400000);
  }

  function loadCache() {
    if (persistentCache) return persistentCache;
    try {
      const raw = localStorage.getItem(TEMP_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          persistentCache = parsed;
          return persistentCache;
        }
      }
    } catch (_) {}
    persistentCache = {};
    return persistentCache;
  }

  function saveCache() {
    if (!persistentCache) return;
    try {
      localStorage.setItem(TEMP_CACHE_KEY, JSON.stringify(persistentCache));
    } catch (_) {}
  }

  function getSelectedCityId() {
    try {
      const saved = localStorage.getItem(CITY_PREF_KEY);
      if (saved && TAIWAN_CITIES.some((c) => c.id === saved)) return saved;
    } catch (_) {}
    return DEFAULT_CITY_ID;
  }

  function setSelectedCityId(cityId) {
    if (!TAIWAN_CITIES.some((c) => c.id === cityId)) return;
    try {
      localStorage.setItem(CITY_PREF_KEY, cityId);
    } catch (_) {}
  }

  function getCityById(cityId) {
    return TAIWAN_CITIES.find((c) => c.id === cityId) || TAIWAN_CITIES[0];
  }

  /**
   * 將超過今日的未來日期（例如預覽用的假資料日期）對應至最近一個已發生的同月同日，避免氣象 API 回傳 400
   */
  function normalizeLookupDate(dateStr, realToday) {
    if (!dateStr || dateStr <= realToday) return dateStr;
    const todayYear = Number(realToday.slice(0, 4));
    let md = dateStr.slice(5);
    let candidate = `${todayYear}-${md}`;
    if (candidate > realToday) {
      candidate = `${todayYear - 1}-${md}`;
    }
    if (md === '02-29') {
      const y = Number(candidate.slice(0, 4));
      const isLeap = (y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0);
      if (!isLeap) candidate = `${y}-02-28`;
    }
    return candidate;
  }

  function getEffectiveWindow(startDate, endDate) {
    if (!endDate) return null;
    if (!startDate || startDate > endDate) {
      return { effStart: endDate, effEnd: endDate };
    }
    // 若兩筆加滿間隔超過 45 天（例如中間曾漏記），僅取結算前 21 天均溫代表該桶油行駛期氣候
    const span = daysBetween(startDate, endDate);
    const effStart = span > 45 ? addDays(endDate, -20) : startDate;
    return { effStart, effEnd: endDate };
  }

  function getCachedDayTemp(cityId, lookupDate) {
    const mem = sessionTodayCache[cityId];
    if (mem && typeof mem[lookupDate] === 'number') return mem[lookupDate];
    const store = loadCache()[cityId];
    if (store && typeof store[lookupDate] === 'number') return store[lookupDate];
    return null;
  }

  function storeDailyResponse(cityId, daily, realToday) {
    if (!daily || !Array.isArray(daily.time)) return;
    const cache = loadCache();
    if (!cache[cityId]) cache[cityId] = {};
    if (!sessionTodayCache[cityId]) sessionTodayCache[cityId] = {};

    const means = daily.temperature_2m_mean || [];
    const maxs = daily.temperature_2m_max || [];
    const mins = daily.temperature_2m_min || [];

    daily.time.forEach((dt, idx) => {
      let val = means[idx];
      if ((val === null || val === undefined) && typeof maxs[idx] === 'number' && typeof mins[idx] === 'number') {
        val = (maxs[idx] + mins[idx]) / 2;
      }
      if (typeof val === 'number' && !Number.isNaN(val)) {
        const rounded = Number(val.toFixed(1));
        if (dt < realToday) {
          cache[cityId][dt] = rounded;
        } else {
          sessionTodayCache[cityId][dt] = rounded;
        }
      }
    });
    saveCache();
  }

  /**
   * 確保指定縣市在所有加油區間所需的每日均溫皆已載入快取
   */
  async function ensureTemperaturesForIntervals(cityId, intervals) {
    const city = getCityById(cityId);
    const realToday = getRealTodayStr();
    const neededDates = new Set();

    (intervals || []).forEach((iv) => {
      const win = getEffectiveWindow(iv.startDate, iv.endDate);
      if (!win) return;
      let cur = win.effStart;
      let guard = 0;
      while (cur <= win.effEnd && guard < 50) {
        neededDates.add(normalizeLookupDate(cur, realToday));
        cur = addDays(cur, 1);
        guard++;
      }
    });

    const missing = Array.from(neededDates)
      .filter((d) => getCachedDayTemp(city.id, d) === null)
      .sort();

    if (missing.length === 0) {
      return { ok: true, fromCache: true };
    }

    const inflightKey = `${city.id}:${missing[0]}:${missing[missing.length - 1]}`;
    if (inflightMap[inflightKey]) {
      return inflightMap[inflightKey];
    }

    const task = (async () => {
      const recentCutoff = addDays(realToday, -88);
      const archiveMaxDate = addDays(realToday, -5);

      const needsRecent = missing.some((d) => d >= recentCutoff && d <= realToday);
      if (needsRecent) {
        const url = `https://api.open-meteo.com/v1/forecast?latitude=${city.lat}&longitude=${city.lon}&past_days=92&forecast_days=1&daily=temperature_2m_mean,temperature_2m_max,temperature_2m_min&timezone=Asia%2FTaipei`;
        const res = await fetch(url);
        if (res.ok) {
          const json = await res.json();
          storeDailyResponse(city.id, json.daily, realToday);
        }
      }

      // 檢查還有哪些歷史日期尚未補齊（以年份分組向 archive-api 批次查詢）
      const stillMissingOld = missing.filter((d) => d <= archiveMaxDate && getCachedDayTemp(city.id, d) === null);
      if (stillMissingOld.length > 0) {
        const byYear = {};
        stillMissingOld.forEach((d) => {
          const y = d.slice(0, 4);
          if (!byYear[y]) byYear[y] = [];
          byYear[y].push(d);
        });

        const yearKeys = Object.keys(byYear).sort();
        for (const y of yearKeys) {
          const list = byYear[y];
          const startD = list[0];
          const endD = list[list.length - 1] > archiveMaxDate ? archiveMaxDate : list[list.length - 1];
          if (startD > endD) continue;
          const url = `https://archive-api.open-meteo.com/v1/archive?latitude=${city.lat}&longitude=${city.lon}&start_date=${startD}&end_date=${endD}&daily=temperature_2m_mean,temperature_2m_max,temperature_2m_min&timezone=Asia%2FTaipei`;
          const res = await fetch(url);
          if (res.ok) {
            const json = await res.json();
            storeDailyResponse(city.id, json.daily, realToday);
          }
        }
      }

      return { ok: true, fromCache: false };
    })();

    inflightMap[inflightKey] = task;
    try {
      return await task;
    } finally {
      delete inflightMap[inflightKey];
    }
  }

  /**
   * 同步讀取某段加油區間的平均氣溫 (°C)
   */
  function getIntervalMeanTemp(cityId, startDate, endDate) {
    const city = getCityById(cityId);
    const realToday = getRealTodayStr();
    const win = getEffectiveWindow(startDate, endDate);
    if (!win) return null;

    let sum = 0;
    let count = 0;
    let cur = win.effStart;
    let guard = 0;
    while (cur <= win.effEnd && guard < 50) {
      const lookup = normalizeLookupDate(cur, realToday);
      const t = getCachedDayTemp(city.id, lookup);
      if (typeof t === 'number') {
        sum += t;
        count++;
      }
      cur = addDays(cur, 1);
      guard++;
    }

    if (count === 0) return null;
    return {
      avgTemp: Number((sum / count).toFixed(1)),
      effStart: win.effStart,
      effEnd: win.effEnd,
      days: count
    };
  }

  /**
   * 使用瀏覽器定位自動匹配距離最近的台灣縣市（選用）
   */
  function detectNearestCity() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        reject(new Error('此瀏覽器不支援定位功能'));
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const { latitude, longitude } = pos.coords;
          let best = TAIWAN_CITIES[0];
          let minDist = Infinity;
          TAIWAN_CITIES.forEach((c) => {
            const d = Math.hypot(c.lat - latitude, c.lon - longitude);
            if (d < minDist) {
              minDist = d;
              best = c;
            }
          });
          setSelectedCityId(best.id);
          resolve(best);
        },
        () => reject(new Error('無法取得定位權限，請直接由下拉選單選擇縣市')),
        { enableHighAccuracy: false, timeout: 6000, maximumAge: 600000 }
      );
    });
  }

  return {
    TAIWAN_CITIES,
    getSelectedCityId,
    setSelectedCityId,
    getCityById,
    ensureTemperaturesForIntervals,
    getIntervalMeanTemp,
    detectNearestCity
  };
})();
