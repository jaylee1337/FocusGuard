/* ==========================================================
   FocusGuard — Content Script (content.js)

   PRIVACY NOTICE:
   This script does NOT read any page content, user data,
   cookies, or DOM text. It ONLY:
   1. Listens for messages from the service worker
   2. Injects / removes a small toast notification
   3. Monitors location.href for SPA navigation (YouTube)
   ========================================================== */

'use strict';

(function () {
  let warningEl = null;
  let countdownInterval = null;
  let currentRemaining = 0;
  let dismissed = false;

  // ── On load: check if warning should already be visible ──
  try {
    chrome.runtime.sendMessage({ type: 'CHECK_WARNING' }, (response) => {
      if (chrome.runtime.lastError) return;
      if (response && response.showWarning && response.remainingSeconds > 0) {
        showWarning(response.remainingSeconds);
      }
    });
  } catch {
    // Extension context invalidated
  }

  // ── Listen for messages from service worker ──
  chrome.runtime.onMessage.addListener((message, _sender, _sendResponse) => {
    if (message.type === 'SHOW_WARNING') {
      showWarning(message.duration || 60);
    }
    if (message.type === 'HIDE_WARNING') {
      hideWarning();
    }
  });

  // ── SPA navigation detection (for YouTube, etc.) ──
  if (
    location.hostname.includes('youtube.com') ||
    location.hostname.includes('instagram.com') ||
    location.hostname.includes('tiktok.com')
  ) {
    let lastUrl = location.href;
    setInterval(() => {
      if (location.href !== lastUrl) {
        lastUrl = location.href;
        try {
          chrome.runtime.sendMessage({
            type: 'URL_CHANGED',
            url: location.href
          }).catch(() => {});
        } catch {}
      }
    }, 2000);
  }

  // ── Show / update toast notification ──
  function showWarning(durationSeconds) {
    currentRemaining = Math.max(0, Math.round(durationSeconds));

    // If user dismissed the toast, don't re-show it
    if (dismissed) return;

    // If toast already exists, just restart the countdown
    if (warningEl) {
      restartCountdown(currentRemaining);
      return;
    }

    // Create toast container
    warningEl = document.createElement('div');
    warningEl.id = 'focusguard-warning';
    warningEl.innerHTML = `
      <div class="focusguard-toast" id="focusguard-toast">
        <div class="focusguard-toast-header">
          <div class="focusguard-toast-icon">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M6 2h12v6l-4 4 4 4v6H6v-6l4-4-4-4V2zm2 1.5v4.7l4 3.8-4 3.8v4.7h8v-4.7l-4-3.8 4-3.8V3.5H8z"
                    fill="url(#focusguard-tg)"/>
              <defs>
                <linearGradient id="focusguard-tg" x1="6" y1="2" x2="18" y2="22">
                  <stop offset="0%" stop-color="#a78bfa"/>
                  <stop offset="100%" stop-color="#3b82f6"/>
                </linearGradient>
              </defs>
            </svg>
          </div>
          <span class="focusguard-toast-title">Tab closing soon</span>
          <button class="focusguard-toast-dismiss" id="focusguard-dismiss" aria-label="Dismiss">&times;</button>
        </div>
        <div class="focusguard-toast-body">
          <span class="focusguard-toast-countdown" id="focusguard-countdown-num">${currentRemaining}</span>
          <span class="focusguard-toast-unit">seconds left</span>
        </div>
        <span class="focusguard-toast-message">Take a break — your future self will thank you.</span>
        <button class="focusguard-toast-btn" id="focusguard-close-now">Close Now</button>
      </div>
    `;

    document.documentElement.appendChild(warningEl);

    // "Close Now" handler
    const closeBtn = document.getElementById('focusguard-close-now');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        try {
          chrome.runtime.sendMessage({ type: 'CLOSE_TAB_NOW' });
        } catch {
          window.close();
        }
      });
    }

    // "Dismiss" handler — hides the toast but timer keeps running
    const dismissBtn = document.getElementById('focusguard-dismiss');
    if (dismissBtn) {
      dismissBtn.addEventListener('click', () => {
        dismissed = true;
        hideWarning();
      });
    }

    // Start countdown
    restartCountdown(currentRemaining);
  }

  // ── Restart or start the visual countdown ──
  function restartCountdown(seconds) {
    currentRemaining = seconds;

    if (countdownInterval) {
      clearInterval(countdownInterval);
      countdownInterval = null;
    }

    updateCountdownDisplay();

    countdownInterval = setInterval(() => {
      currentRemaining--;
      updateCountdownDisplay();
      if (currentRemaining <= 0) {
        clearInterval(countdownInterval);
        countdownInterval = null;
      }
    }, 1000);
  }

  function updateCountdownDisplay() {
    const numEl = document.getElementById('focusguard-countdown-num');
    const toastEl = document.getElementById('focusguard-toast');
    if (numEl) {
      numEl.textContent = Math.max(0, currentRemaining);
      const isDanger = currentRemaining <= 10;
      numEl.classList.toggle('focusguard-danger', isDanger);
      if (toastEl) {
        toastEl.classList.toggle('focusguard-danger-border', isDanger);
      }
    }
  }

  // ── Hide warning (timer paused or tab navigated away) ──
  function hideWarning() {
    if (countdownInterval) {
      clearInterval(countdownInterval);
      countdownInterval = null;
    }
    if (warningEl) {
      // Animate out
      warningEl.classList.add('focusguard-hiding');
      warningEl.addEventListener('animationend', () => {
        if (warningEl) {
          warningEl.remove();
          warningEl = null;
        }
      }, { once: true });
      // Fallback removal if animation doesn't fire
      setTimeout(() => {
        if (warningEl) {
          warningEl.remove();
          warningEl = null;
        }
      }, 400);
    }
  }
})();
