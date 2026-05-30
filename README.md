# <img src="icons/icon128.png" align="left" width="48" height="48" style="margin-right: 15px; border-radius: 12px; box-shadow: 0 4px 12px rgba(0,0,0,0.15);"/> FocusGuard — Anti Doom Scroll

[![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-FocusGuard-blueviolet?logo=google-chrome&logoColor=white&style=flat-square)](https://chrome.google.com/webstore)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-brightgreen?style=flat-square)](#tech-stack)
[![Privacy First](https://img.shields.io/badge/Privacy-100%25_Local-blue?style=flat-square)](#-privacy--security-by-design)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](LICENSE)

**FocusGuard** is a premium, lightweight Chrome extension engineered to help you break free from compulsive doom scrolling. It keeps you accountable by actively tracking your time on addictive social media platforms and executing a **hard stop**—automatically closing the tab—once your daily limit is reached.

Designed with a stunning glassmorphism dark-mode UI, smooth animations, and a strict privacy-first architecture.

---

## ✨ Features

- **⏱️ Active Tab Tracking**: The timer *only* counts down when the tracked tab is active and you are actively looking at it. Switching tabs, minimizing the window, or opening the extension popup pauses the countdown immediately.
- **⚡ Hard Stop Enforcement**: Once your time limit expires, the tab closes immediately. No snooze buttons, no extensions of time, no redirects. Real discipline.
- **🔔 Non-Blocking Toast Notification**: At 60 seconds remaining, a premium, low-intrusion toast notification slides in at the bottom-right corner to warn you. It can be easily dismissed with a click and shakes slightly in its final 10 seconds.
- **🎥 YouTube Shorts Specificity**: Unlike crude blockers, FocusGuard lets you enjoy YouTube's educational videos but targets doom-scrolling by *only* tracking the YouTube Shorts page (`/shorts`).
- **📊 Real-time daily analytics**: High-performance, premium dashboard tracking your total time monitored and the total number of tabs closed today.
- **🛡️ 100% Privacy & Security**: Running completely client-side. Zero trackers, zero analytics, zero external network requests, and minimal permissions.

---

## 🚦 Tracked Platforms

| Platform | Default Status | Detection Rule |
| :--- | :---: | :--- |
| **Facebook** | Enabled ✅ | `facebook.com` |
| **Instagram** | Disabled ❌ | `instagram.com` |
| **TikTok** | Disabled ❌ | `tiktok.com` |
| **Twitter / X** | Disabled ❌ | `twitter.com` & `x.com` |
| **Reddit** | Disabled ❌ | `reddit.com` |
| **YouTube Shorts** | Disabled ❌ | `youtube.com/shorts/*` |

---

## 🎨 User Interface Showcase

FocusGuard features a state-of-the-art dark-mode interface built with sleek glassmorphism and modern CSS styling:

* **Sleek Settings Panel**: A gorgeous slider to adjust your daily doom scrolling limit from 1 to 30 minutes.
* **Smart Cards**: Visual cards representing active timers that display the exact live countdown. A beautiful **PAUSED** animation appears if you switch tabs.
* **Micro-Animations**: Soft transition states, active glowing boundaries, and elegant slide-in warning toasts.

---

## 🛡️ Privacy & Security By Design

Many extensions read your private information or browsing history. **FocusGuard does not.**

- **No Remote Servers**: 100% of calculations and storage happen on your local device.
- **No Page Reading**: The content scripts only inject the styling overlay and dismiss buttons; they **never** read page text, credentials, cookies, or messages.
- **No Host Permissions**: Runs using standard URL patterns in the manifest without requiring wildcard domain access (`<all_urls>`).
- **Zero Third-Party Libraries**: Built using raw Vanilla JavaScript, CSS variables, and native Chrome Extensions API. Zero bundle size, zero npm vulnerabilities.

---

## 🛠️ Tech Stack & Architecture

```mermaid
graph TD
    subgraph Browser Context
        A["Popup Dashboard UI<br/>(popup.html / JS / CSS)"] <-->|Live Updates / chrome.storage.session| B
        C["Tracked Social Tab<br/>(content.js / CSS Warning)"] <-->|SHOW/HIDE Warning | B["Service Worker<br/>(background.js)"]
    end
    
    subgraph Extension Core
        B -->|Saves Limit & Stats| D[("Local Storage<br/>(chrome.storage.local)")]
        B -->|Drives Live Active Timer| E[("Session Storage<br/>(chrome.storage.session)")]
        B -->|Accurate Warning Alarms| F["Chrome Alarms API"]
    end
```

* **Service Worker (`background.js`)**: Tracks system-level tab switching (`chrome.tabs.onActivated`) and window focus (`chrome.windows.onFocusChanged`) to pause/resume timers instantly. Built-in 300ms debounce ensures opening the extension popup doesn't pause your active timer.
* **Warning Alarm Buffering**: Sidesteps the native Google Chrome 1-minute alarm limitation by applying dynamic alarm rescheduling to trigger warning notifications with second-level precision.
* **Single Page App (SPA) Support**: Native routing detection automatically handles navigation transitions on YouTube, Instagram, and TikTok without needing page reloads.

---

## 🚀 Installation & Local Development

To run FocusGuard locally or contribute to the project:

### 1. Clone the repository
```bash
git clone https://github.com/jaylee1337/FocusGuard.git
cd FocusGuard
```

### 2. Load the Extension in Chrome
1. Open Google Chrome.
2. In the URL bar, go to `chrome://extensions/`.
3. In the top-right corner, toggle **Developer mode** to **ON**.
4. In the top-left corner, click the **Load unpacked** button.
5. Select the `FocusGuard` folder (the directory containing `manifest.json`).

### 3. Start Guarding!
Click the Puzzle piece icon in your toolbar, pin **FocusGuard**, and configure your platforms and time limits!

---


## 📄 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.
