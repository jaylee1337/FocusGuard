/* ==========================================================
   FocusGuard — Popup Logic (popup.js)

   Handles settings UI, live timer countdowns, and daily stats.
   Timer display uses the accumulated-time model:
   remaining = timeLimitMs - accumulatedMs - (now - activeStart)
   ========================================================== */

'use strict';

// ── State ──
let currentSettings = null;
let activeTimers = {};
let timerInterval = null;

// ── DOM refs ──
const $masterToggle   = document.getElementById('masterToggle');
const $timeLimit      = document.getElementById('timeLimit');
const $timeLimitValue = document.getElementById('timeLimitValue');
const $platformsList  = document.getElementById('platformsList');
const $timersList     = document.getElementById('timersList');
const $noTimers       = document.getElementById('noTimers');
const $statTime       = document.getElementById('statTime');
const $statClosed     = document.getElementById('statClosed');
const $container      = document.getElementById('container');

// ── Initialization ──
document.addEventListener('DOMContentLoaded', async () => {
  await loadSettings();
  await loadTimers();
  await loadStats();

  // Live update every second
  timerInterval = setInterval(() => {
    renderTimers();
  }, 1000);

  // Refresh timer data + stats every 5 seconds (catch missed messages)
  setInterval(async () => {
    await loadTimers();
    await loadStats();
  }, 5000);

  // Master toggle
  $masterToggle.addEventListener('change', async () => {
    currentSettings.enabled = $masterToggle.checked;
    document.body.classList.toggle('disabled', !$masterToggle.checked);
    await saveSettings();
  });

  // Time limit slider
  $timeLimit.addEventListener('input', () => {
    $timeLimitValue.textContent = $timeLimit.value;
  });
  $timeLimit.addEventListener('change', async () => {
    currentSettings.timeLimit = parseInt($timeLimit.value, 10);
    await saveSettings();
  });
});

// ── Load Settings ──
async function loadSettings() {
  try {
    const { settings } = await chrome.runtime.sendMessage({ type: 'GET_SETTINGS' });
    currentSettings = settings;
  } catch {
    return;
  }

  $masterToggle.checked = currentSettings.enabled;
  document.body.classList.toggle('disabled', !currentSettings.enabled);
  $timeLimit.value = currentSettings.timeLimit;
  $timeLimitValue.textContent = currentSettings.timeLimit;

  renderPlatforms();
}

// ── Save Settings ──
async function saveSettings() {
  try {
    await chrome.runtime.sendMessage({
      type: 'SAVE_SETTINGS',
      settings: currentSettings
    });
  } catch {
    setTimeout(async () => {
      try {
        await chrome.runtime.sendMessage({
          type: 'SAVE_SETTINGS',
          settings: currentSettings
        });
      } catch {}
    }, 500);
  }
}

// ── Render Platforms ──
function renderPlatforms() {
  $platformsList.innerHTML = '';

  for (const [key, platform] of Object.entries(currentSettings.platforms)) {
    const row = document.createElement('div');
    row.className = 'platform-row';
    row.innerHTML = `
      <div class="platform-info">
        <span class="platform-icon">${platform.icon || '🌐'}</span>
        <span class="platform-name">${platform.name}</span>
      </div>
      <label class="toggle">
        <input type="checkbox" data-platform="${key}" ${platform.enabled ? 'checked' : ''}>
        <span class="toggle-track">
          <span class="toggle-thumb"></span>
        </span>
      </label>
    `;
    $platformsList.appendChild(row);

    const checkbox = row.querySelector('input[type="checkbox"]');
    checkbox.addEventListener('change', async () => {
      currentSettings.platforms[key].enabled = checkbox.checked;
      await saveSettings();
    });
  }
}

// ── Load & Render Active Timers ──
async function loadTimers() {
  try {
    // Read directly from session storage — instant, no service worker wake-up needed
    const data = await chrome.storage.session.get('activeTimers');
    activeTimers = data.activeTimers || {};
  } catch {
    // Fallback: ask the service worker
    try {
      const { timers } = await chrome.runtime.sendMessage({ type: 'GET_TIMER_INFO' });
      activeTimers = timers || {};
    } catch {
      activeTimers = {};
    }
  }
  renderTimers();
}

function renderTimers() {
  const entries = Object.entries(activeTimers);
  const currentTabIds = new Set();

  for (const [tabId, timer] of entries) {
    // ── Calculate remaining time with accumulated model ──
    let elapsedMs = timer.accumulatedMs || 0;
    if (timer.activeStart) {
      elapsedMs += Date.now() - timer.activeStart;
    }
    const remainingMs = Math.max(0, (timer.timeLimitMs || 0) - elapsedMs);
    const remaining = Math.round(remainingMs / 1000);

    // Remove expired timer from local cache
    if (remaining <= 0 && timer.activeStart) {
      delete activeTimers[tabId];
      continue;
    }

    currentTabIds.add(String(tabId));

    const minutes = Math.floor(remaining / 60);
    const seconds = remaining % 60;
    const timeStr = `${minutes}:${String(seconds).padStart(2, '0')}`;
    const isWarning = remaining <= 60 && timer.activeStart;
    const isPaused = !timer.activeStart;

    const platformData = currentSettings?.platforms?.[timer.platformKey];
    const icon = platformData?.icon || '🌐';
    const name = platformData?.name || timer.platformKey;

    // Try to find an existing card for this tab
    let card = $timersList.querySelector(`.timer-card[data-tab-id="${tabId}"]`);

    if (card) {
      // ── Update existing card in-place (no flicker) ──
      const countdown = card.querySelector('.timer-countdown');
      if (countdown) {
        countdown.textContent = timeStr;
        countdown.className = `timer-countdown${isWarning ? ' warning' : ''}${isPaused ? ' paused' : ''}`;
      }
      card.className = `timer-card${isPaused ? ' timer-card-paused' : ''}`;

      // Toggle paused badge
      const badge = card.querySelector('.timer-paused-badge');
      if (isPaused && !badge) {
        const nameEl = card.querySelector('.timer-name');
        if (nameEl) {
          const b = document.createElement('span');
          b.className = 'timer-paused-badge';
          b.textContent = 'PAUSED';
          nameEl.after(b);
        }
      } else if (!isPaused && badge) {
        badge.remove();
      }
    } else {
      // ── Create new card ──
      card = document.createElement('div');
      card.className = `timer-card${isPaused ? ' timer-card-paused' : ''}`;
      card.dataset.tabId = tabId;
      card.innerHTML = `
        <div class="timer-info">
          <span class="timer-icon">${icon}</span>
          <span class="timer-name">${name}</span>
          ${isPaused ? '<span class="timer-paused-badge">PAUSED</span>' : ''}
        </div>
        <span class="timer-countdown${isWarning ? ' warning' : ''}${isPaused ? ' paused' : ''}">${timeStr}</span>
      `;
      $timersList.appendChild(card);
    }
  }

  // Remove cards for timers that no longer exist
  $timersList.querySelectorAll('.timer-card').forEach((card) => {
    if (!currentTabIds.has(card.dataset.tabId)) {
      card.remove();
    }
  });

  // Show/hide empty state
  $noTimers.style.display = currentTabIds.size > 0 ? 'none' : 'flex';
}

// ── Load Stats ──
async function loadStats() {
  try {
    const { stats } = await chrome.runtime.sendMessage({ type: 'GET_DAILY_STATS' });
    renderStats(stats);
  } catch {}
}

function renderStats(stats) {
  const totalSeconds = stats.totalTime || 0;
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);

  if (hours > 0) {
    $statTime.textContent = `${hours}h ${minutes}m`;
  } else if (minutes > 0) {
    $statTime.textContent = `${minutes}m`;
  } else if (totalSeconds > 0) {
    $statTime.textContent = `${totalSeconds}s`;
  } else {
    $statTime.textContent = '0m';
  }

  $statClosed.textContent = stats.tabsClosed || 0;
}

// ── Listen for realtime updates from the service worker ──
chrome.runtime.onMessage.addListener((message) => {
  if (message.type === 'TIMER_STARTED') {
    activeTimers[message.tabId] = message.timerData;
    renderTimers();
  }
  if (message.type === 'TIMER_CLEARED') {
    delete activeTimers[message.tabId];
    renderTimers();
  }
  if (message.type === 'TIMER_ACTIVATED') {
    if (activeTimers[message.tabId]) {
      activeTimers[message.tabId].activeStart = message.activeStart;
      renderTimers();
    }
  }
  if (message.type === 'TIMER_DEACTIVATED') {
    if (activeTimers[message.tabId]) {
      activeTimers[message.tabId].accumulatedMs = message.accumulatedMs;
      activeTimers[message.tabId].activeStart = null;
      renderTimers();
    }
  }
});
