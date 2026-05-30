/* ==========================================================
   FocusGuard — Service Worker (background.js)
   
   PRIVACY: This script NEVER reads page content.
   It only uses tab URLs for platform detection and
   chrome.alarms for timing. All data stays local.
   
   TIMER MODEL: Timers only count down when the tracked
   tab is the active tab in the focused window. Switching
   tabs or windows pauses the timer.
   ========================================================== */

'use strict';

// ──────────────────────────────────────────────
//  Default Configuration
// ──────────────────────────────────────────────

const DEFAULT_SETTINGS = {
  enabled: true,
  timeLimit: 5,           // minutes
  warningDuration: 1,     // minutes (warning shown before close)
  platforms: {
    facebook: {
      name: 'Facebook',
      hostPatterns: ['facebook.com'],
      enabled: true,
      icon: '📘'
    },
    instagram: {
      name: 'Instagram',
      hostPatterns: ['instagram.com'],
      enabled: false,
      icon: '📸'
    },
    tiktok: {
      name: 'TikTok',
      hostPatterns: ['tiktok.com'],
      enabled: false,
      icon: '🎵'
    },
    twitter: {
      name: 'Twitter / X',
      hostPatterns: ['twitter.com', 'x.com'],
      enabled: false,
      icon: '🐦'
    },
    reddit: {
      name: 'Reddit',
      hostPatterns: ['reddit.com'],
      enabled: false,
      icon: '🤖'
    },
    youtube_shorts: {
      name: 'YouTube Shorts',
      hostPatterns: ['youtube.com'],
      pathPattern: '/shorts',
      enabled: false,
      icon: '🎬'
    }
  }
};

// ──────────────────────────────────────────────
//  Timer Data Model
// ──────────────────────────────────────────────
//
//  Each timer in storage.session.activeTimers:
//  {
//    tabId:            number
//    platformKey:      string
//    accumulatedMs:    number     — total ms spent while tab was actively viewed
//    activeStart:      number|null — Date.now() when tab became active, null if paused
//    timeLimitMs:      number     — total allowed ms
//    warningDurationMs:number     — how long the warning shows before close
//    createdAt:        number     — when the timer entry was created
//    warned:           boolean    — whether warning overlay has been shown
//  }

// ──────────────────────────────────────────────
//  Utility Functions
// ──────────────────────────────────────────────

function getToday() {
  return new Date().toISOString().split('T')[0];
}

function getHostname(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function getPathname(url) {
  try {
    return new URL(url).pathname;
  } catch {
    return '';
  }
}

async function getSettings() {
  const data = await chrome.storage.local.get('settings');
  if (!data.settings) return DEFAULT_SETTINGS;
  return mergeWithDefaults(data.settings);
}

function mergeWithDefaults(saved) {
  const merged = { ...DEFAULT_SETTINGS, ...saved };
  merged.platforms = { ...DEFAULT_SETTINGS.platforms };
  if (saved.platforms) {
    for (const [key, platform] of Object.entries(saved.platforms)) {
      if (DEFAULT_SETTINGS.platforms[key]) {
        merged.platforms[key] = { ...DEFAULT_SETTINGS.platforms[key], ...platform };
      } else {
        merged.platforms[key] = platform;
      }
    }
  }
  return merged;
}

function matchesPlatform(url, platform) {
  const hostname = getHostname(url);
  const pathname = getPathname(url);

  const hostMatch = platform.hostPatterns.some(
    (pattern) => hostname === pattern || hostname.endsWith('.' + pattern)
  );
  if (!hostMatch) return false;

  if (platform.pathPattern) {
    return pathname.startsWith(platform.pathPattern);
  }
  return true;
}

async function detectPlatform(url) {
  const settings = await getSettings();
  if (!settings.enabled) return null;

  for (const [key, platform] of Object.entries(settings.platforms)) {
    if (platform.enabled && matchesPlatform(url, platform)) {
      return { key, ...platform };
    }
  }
  return null;
}

async function getActiveTimers() {
  const data = await chrome.storage.session.get('activeTimers');
  return data.activeTimers || {};
}

/** How many ms remain before the timer expires */
function getRemainingMs(timer) {
  let elapsed = timer.accumulatedMs || 0;
  if (timer.activeStart) {
    elapsed += Date.now() - timer.activeStart;
  }
  return Math.max(0, timer.timeLimitMs - elapsed);
}

/** How many ms the user has spent on this platform */
function getElapsedMs(timer) {
  let elapsed = timer.accumulatedMs || 0;
  if (timer.activeStart) {
    elapsed += Date.now() - timer.activeStart;
  }
  return elapsed;
}

/** Check whether a tab is the active tab in a focused window */
async function isTabCurrentlyActive(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab.active) return false;
    const win = await chrome.windows.get(tab.windowId);
    return win.focused;
  } catch {
    return false;
  }
}

// ──────────────────────────────────────────────
//  Timer Lifecycle
// ──────────────────────────────────────────────

/**
 * Create a timer entry for a tab.
 * The timer starts paused — it only counts when the tab is actively viewed.
 */
async function startTimer(tabId, platformKey) {
  const settings = await getSettings();

  const timerData = {
    tabId,
    platformKey,
    accumulatedMs: 0,
    activeStart: null,
    timeLimitMs: settings.timeLimit * 60000,
    warningDurationMs: settings.warningDuration * 60000,
    createdAt: Date.now(),
    warned: false
  };

  const activeTimers = await getActiveTimers();
  activeTimers[tabId] = timerData;
  await chrome.storage.session.set({ activeTimers });

  // If the tab is currently being viewed, start counting immediately
  if (await isTabCurrentlyActive(tabId)) {
    await activateTimer(tabId);
  }

  // Re-read for the latest state (activateTimer may have updated it)
  const updated = await getActiveTimers();
  chrome.runtime.sendMessage({
    type: 'TIMER_STARTED',
    tabId,
    timerData: updated[tabId] || timerData
  }).catch(() => {});
}

/**
 * Resume counting for a timer (tab became the active viewed tab).
 */
async function activateTimer(tabId) {
  const activeTimers = await getActiveTimers();
  const timer = activeTimers[tabId];
  if (!timer || timer.activeStart) return; // no timer or already running

  timer.activeStart = Date.now();
  activeTimers[tabId] = timer;
  await chrome.storage.session.set({ activeTimers });

  const remainingMs = getRemainingMs(timer);

  // Clear any stale alarms
  await chrome.alarms.clear(`warning_${tabId}`);
  await chrome.alarms.clear(`close_${tabId}`);

  // Already expired?
  if (remainingMs <= 0) {
    await handleTimerExpired(tabId);
    return;
  }

  // Warning zone check
  if (remainingMs <= timer.warningDurationMs && !timer.warned) {
    // We're already inside the warning window — show overlay now
    timer.warned = true;
    activeTimers[tabId] = timer;
    await chrome.storage.session.set({ activeTimers });
    try {
      await chrome.tabs.sendMessage(tabId, {
        type: 'SHOW_WARNING',
        duration: Math.round(remainingMs / 1000)
      });
    } catch {}
  } else if (!timer.warned) {
    // Schedule the warning alarm with a 15-second buffer to compensate
    // for chrome.alarms imprecision (alarms can fire up to 30s late)
    const warningDelayMs = remainingMs - timer.warningDurationMs;
    const bufferMs = Math.min(15000, warningDelayMs * 0.5);
    const adjustedDelayMin = (warningDelayMs - bufferMs) / 60000;
    if (adjustedDelayMin > 0) {
      chrome.alarms.create(`warning_${tabId}`, {
        delayInMinutes: Math.max(adjustedDelayMin, 0.08)
      });
    } else {
      // Buffer makes it immediate — show warning now
      timer.warned = true;
      activeTimers[tabId] = timer;
      await chrome.storage.session.set({ activeTimers });
      try {
        await chrome.tabs.sendMessage(tabId, {
          type: 'SHOW_WARNING',
          duration: Math.round(remainingMs / 1000)
        });
      } catch {}
    }
  } else {
    // Warning already shown previously — re-show with updated remaining time
    try {
      await chrome.tabs.sendMessage(tabId, {
        type: 'SHOW_WARNING',
        duration: Math.round(remainingMs / 1000)
      });
    } catch {}
  }

  // Schedule the close alarm
  chrome.alarms.create(`close_${tabId}`, {
    delayInMinutes: Math.max(remainingMs / 60000, 0.08)
  });

  chrome.runtime.sendMessage({
    type: 'TIMER_ACTIVATED',
    tabId,
    activeStart: timer.activeStart
  }).catch(() => {});
}

/**
 * Pause counting for a timer (tab lost focus or window blurred).
 */
async function deactivateTimer(tabId) {
  const activeTimers = await getActiveTimers();
  const timer = activeTimers[tabId];
  if (!timer || !timer.activeStart) return; // no timer or already paused

  // Accumulate elapsed time
  timer.accumulatedMs += Date.now() - timer.activeStart;
  timer.activeStart = null;
  activeTimers[tabId] = timer;
  await chrome.storage.session.set({ activeTimers });

  // Clear alarms while paused
  await chrome.alarms.clear(`warning_${tabId}`);
  await chrome.alarms.clear(`close_${tabId}`);

  // Hide warning overlay (will be re-shown when tab is viewed again)
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'HIDE_WARNING' });
  } catch {}

  chrome.runtime.sendMessage({
    type: 'TIMER_DEACTIVATED',
    tabId,
    accumulatedMs: timer.accumulatedMs
  }).catch(() => {});
}

/**
 * Time's up — record stats and close the tab.
 */
async function handleTimerExpired(tabId) {
  const activeTimers = await getActiveTimers();
  const timer = activeTimers[tabId];

  if (timer) {
    await recordUsage(timer, true);
    await chrome.alarms.clear(`warning_${tabId}`);
    await chrome.alarms.clear(`close_${tabId}`);
    delete activeTimers[tabId];
    await chrome.storage.session.set({ activeTimers });
  }

  try {
    await chrome.tabs.remove(tabId);
  } catch {}
}

/**
 * Remove a timer entirely (tab navigated away or closed by user).
 */
async function clearTimer(tabId) {
  await chrome.alarms.clear(`warning_${tabId}`);
  await chrome.alarms.clear(`close_${tabId}`);

  const activeTimers = await getActiveTimers();
  if (activeTimers[tabId]) {
    await recordUsage(activeTimers[tabId], false);
    delete activeTimers[tabId];
    await chrome.storage.session.set({ activeTimers });
  }

  chrome.runtime.sendMessage({ type: 'TIMER_CLEARED', tabId }).catch(() => {});
}

// ──────────────────────────────────────────────
//  Active-Tab Tracking
// ──────────────────────────────────────────────

/** Deactivate every running timer except the given tabId. */
async function deactivateAllExcept(exceptTabId) {
  const activeTimers = await getActiveTimers();
  for (const [id, timer] of Object.entries(activeTimers)) {
    const numId = parseInt(id, 10);
    if (numId !== exceptTabId && timer.activeStart) {
      await deactivateTimer(numId);
    }
  }
}

// User switched tabs within a window
chrome.tabs.onActivated.addListener(async (activeInfo) => {
  await deactivateAllExcept(activeInfo.tabId);

  const activeTimers = await getActiveTimers();
  if (activeTimers[activeInfo.tabId]) {
    await activateTimer(activeInfo.tabId);
  }
});

// User switched windows or left Chrome entirely
// NOTE: Opening the extension popup briefly fires WINDOW_ID_NONE,
// so we debounce to avoid falsely pausing timers.
let _focusLostTimeout = null;

chrome.windows.onFocusChanged.addListener(async (windowId) => {
  // Cancel any pending blur-deactivation
  if (_focusLostTimeout !== null) {
    clearTimeout(_focusLostTimeout);
    _focusLostTimeout = null;
  }

  if (windowId === chrome.windows.WINDOW_ID_NONE) {
    // Wait 300ms then re-check — popup opening causes a transient blur
    _focusLostTimeout = setTimeout(async () => {
      _focusLostTimeout = null;
      try {
        const allWindows = await chrome.windows.getAll();
        const anyFocused = allWindows.some((w) => w.focused);
        if (!anyFocused) {
          // Chrome genuinely lost focus (user switched apps)
          await deactivateAllExcept(-1);
        }
      } catch {}
    }, 300);
  } else {
    // A window gained focus — activate the timer for its active tab
    try {
      const tabs = await chrome.tabs.query({ active: true, windowId });
      if (tabs.length > 0) {
        await deactivateAllExcept(tabs[0].id);
        const activeTimers = await getActiveTimers();
        if (activeTimers[tabs[0].id]) {
          await activateTimer(tabs[0].id);
        }
      }
    } catch {}
  }
});

// ──────────────────────────────────────────────
//  Daily Stats
// ──────────────────────────────────────────────

async function recordUsage(timerData, autoClosed) {
  const today = getToday();
  const data = await chrome.storage.local.get('dailyStats');
  const dailyStats = data.dailyStats || {};

  if (!dailyStats[today]) {
    dailyStats[today] = { totalTime: 0, tabsClosed: 0, platforms: {} };
  }

  const elapsed = Math.round(getElapsedMs(timerData) / 1000);
  dailyStats[today].totalTime += elapsed;

  const pk = timerData.platformKey;
  if (!dailyStats[today].platforms[pk]) {
    dailyStats[today].platforms[pk] = { time: 0, tabsClosed: 0 };
  }
  dailyStats[today].platforms[pk].time += elapsed;

  if (autoClosed) {
    dailyStats[today].tabsClosed += 1;
    dailyStats[today].platforms[pk].tabsClosed += 1;
  }

  // Prune stats older than 30 days
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 30);
  const cutoffStr = cutoff.toISOString().split('T')[0];
  for (const date of Object.keys(dailyStats)) {
    if (date < cutoffStr) delete dailyStats[date];
  }

  await chrome.storage.local.set({ dailyStats });
}

// ──────────────────────────────────────────────
//  Event Listeners
// ──────────────────────────────────────────────

// — Installation / Update —
chrome.runtime.onInstalled.addListener(async () => {
  const data = await chrome.storage.local.get('settings');
  if (!data.settings) {
    await chrome.storage.local.set({ settings: DEFAULT_SETTINGS });
  }

  const statsData = await chrome.storage.local.get('dailyStats');
  if (!statsData.dailyStats) {
    await chrome.storage.local.set({ dailyStats: {} });
  }

  // Scan already-open tabs
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (tab.url) {
      const platform = await detectPlatform(tab.url);
      if (platform) {
        const timers = await getActiveTimers();
        if (!timers[tab.id]) {
          await startTimer(tab.id, platform.key);
        }
      }
    }
  }
});

// — Tab URL changes —
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (!changeInfo.url && changeInfo.status !== 'complete') return;

  const url = changeInfo.url || tab.url;
  if (!url) return;

  const platform = await detectPlatform(url);
  const activeTimers = await getActiveTimers();

  if (platform) {
    if (!activeTimers[tabId]) {
      await startTimer(tabId, platform.key);
    }
  } else if (activeTimers[tabId]) {
    await clearTimer(tabId);
  }
});

// — Tab closed by user —
chrome.tabs.onRemoved.addListener(async (tabId) => {
  const activeTimers = await getActiveTimers();
  if (activeTimers[tabId]) {
    await recordUsage(activeTimers[tabId], false);
    await chrome.alarms.clear(`warning_${tabId}`);
    await chrome.alarms.clear(`close_${tabId}`);
    delete activeTimers[tabId];
    await chrome.storage.session.set({ activeTimers });
  }
});

// — Alarms —
chrome.alarms.onAlarm.addListener(async (alarm) => {
  const [type, ...rest] = alarm.name.split('_');
  const tabId = parseInt(rest.join('_'), 10);
  if (isNaN(tabId)) return;

  const activeTimers = await getActiveTimers();
  const timer = activeTimers[tabId];
  if (!timer) return;

  if (type === 'warning') {
    // Only show warning if the tab is actively being viewed
    if (!timer.activeStart) return;

    const remainingMs = getRemainingMs(timer);

    // If alarm fired too early (buffer brought it forward), re-arm
    if (remainingMs > timer.warningDurationMs + 3000 && !timer.warned) {
      const retryDelayMin = (remainingMs - timer.warningDurationMs) / 60000;
      chrome.alarms.create(`warning_${tabId}`, {
        delayInMinutes: Math.max(retryDelayMin, 0.08)
      });
      return;
    }

    if (!timer.warned) {
      timer.warned = true;
      activeTimers[tabId] = timer;
      await chrome.storage.session.set({ activeTimers });
      try {
        await chrome.tabs.sendMessage(tabId, {
          type: 'SHOW_WARNING',
          duration: Math.round(remainingMs / 1000)
        });
      } catch {}
    }
  } else if (type === 'close') {
    // Only close if the tab is actively being viewed
    if (!timer.activeStart) return;

    const remainingMs = getRemainingMs(timer);
    if (remainingMs > 2000) {
      // Alarm fired early (browser minimum-delay rounding) — re-arm
      chrome.alarms.create(`close_${tabId}`, {
        delayInMinutes: Math.max(remainingMs / 60000, 0.08)
      });
      return;
    }

    // Time's up
    await handleTimerExpired(tabId);
  }
});

// — Messages from popup & content scripts —
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.type) {

    case 'GET_SETTINGS':
      getSettings().then((settings) => sendResponse({ settings }));
      return true;

    case 'SAVE_SETTINGS':
      chrome.storage.local.set({ settings: message.settings }).then(async () => {
        const settings = message.settings;
        const newTimeLimitMs = settings.timeLimit * 60000;
        const newWarningMs = settings.warningDuration * 60000;

        // 1. Update time limits on ALL existing timers
        const activeTimers = await getActiveTimers();
        const tabsToRearm = [];

        for (const [tabId, timer] of Object.entries(activeTimers)) {
          if (timer.timeLimitMs !== newTimeLimitMs || timer.warningDurationMs !== newWarningMs) {
            timer.timeLimitMs = newTimeLimitMs;
            timer.warningDurationMs = newWarningMs;
            timer.warned = false; // reset so warning fires at the right time
            activeTimers[tabId] = timer;

            if (timer.activeStart) {
              tabsToRearm.push(parseInt(tabId, 10));
            }
          }
        }
        await chrome.storage.session.set({ activeTimers });

        // Re-arm alarms for timers that are currently running
        for (const tabId of tabsToRearm) {
          await deactivateTimer(tabId);
          await activateTimer(tabId);
        }

        // 2. Handle platform enable/disable changes
        const tabs = await chrome.tabs.query({});
        const currentTimers = await getActiveTimers();
        for (const tab of tabs) {
          if (!tab.url) continue;
          const platform = await detectPlatform(tab.url);
          if (platform && !currentTimers[tab.id]) {
            await startTimer(tab.id, platform.key);
          } else if (!platform && currentTimers[tab.id]) {
            await clearTimer(tab.id);
          }
        }

        sendResponse({ success: true });
      });
      return true;

    case 'GET_TIMER_INFO':
      getActiveTimers().then((timers) => sendResponse({ timers }));
      return true;

    case 'GET_DAILY_STATS':
      chrome.storage.local.get('dailyStats').then((data) => {
        const today = getToday();
        const stats = (data.dailyStats || {})[today] || {
          totalTime: 0,
          tabsClosed: 0,
          platforms: {}
        };
        sendResponse({ stats });
      });
      return true;

    case 'CLOSE_TAB_NOW': {
      const tabId = sender.tab?.id || message.tabId;
      if (!tabId) return false;
      (async () => {
        const activeTimers = await getActiveTimers();
        if (activeTimers[tabId]) {
          await recordUsage(activeTimers[tabId], true);
          await chrome.alarms.clear(`warning_${tabId}`);
          await chrome.alarms.clear(`close_${tabId}`);
          delete activeTimers[tabId];
          await chrome.storage.session.set({ activeTimers });
        }
        try { await chrome.tabs.remove(tabId); } catch {}
      })();
      return false;
    }

    case 'URL_CHANGED': {
      const tabId = sender.tab?.id;
      const url = message.url;
      if (!tabId || !url) return false;
      (async () => {
        const platform = await detectPlatform(url);
        const activeTimers = await getActiveTimers();
        if (platform && !activeTimers[tabId]) {
          await startTimer(tabId, platform.key);
        } else if (!platform && activeTimers[tabId]) {
          await clearTimer(tabId);
        }
      })();
      return false;
    }

    case 'CHECK_WARNING': {
      const tabId = sender.tab?.id;
      if (!tabId) { sendResponse({ showWarning: false }); return true; }
      getActiveTimers().then((timers) => {
        const timer = timers[tabId];
        if (timer && timer.warned && timer.activeStart) {
          const remaining = Math.max(0, Math.round(getRemainingMs(timer) / 1000));
          sendResponse({ showWarning: true, remainingSeconds: remaining });
        } else {
          sendResponse({ showWarning: false });
        }
      });
      return true;
    }

    default:
      return false;
  }
});
