// popup.js — Settings & quick-open for the Salesforce Setup SIID Connector
console.log('[salesforce-setup] Popup loaded');

let currentOrgAlias = null;
let currentInstanceUrl = null;
let pendingOpen = false; // true when popup was opened from toolbar button

document.addEventListener('DOMContentLoaded', async () => {
  await loadSettings();
  await detectCurrentOrg();

  document.getElementById('browseBtn').addEventListener('click', () => {
    document.getElementById('folderPicker').click();
  });

  document.getElementById('folderPicker').addEventListener('change', (e) => {
    if (e.target.files.length > 0) {
      // Extract folder path from the first file's path
      const fullPath = e.target.files[0].webkitRelativePath || e.target.files[0].name;
      // Get just the top-level folder name the user selected
      const folderName = e.target.files[0].webkitRelativePath.split('/')[0];
      // Build path: we can only get relative path in browser; store folder name
      // and use the file object's path if available (Chrome exposes .path on some builds)
      const filePath = e.target.files[0].path || null;
      let folderPath;
      if (filePath) {
        // Chromium-based: .path gives absolute path to the file
        // Go up one level to get the selected folder itself
        const parts = filePath.replace(/\\/g, '/').split('/');
        parts.pop(); // remove filename
        // We want the folder the user selected, which is one above the files
        parts.pop();
        folderPath = parts.join('/') || filePath;
        // Actually the user selected the folder, so path is up to folderName
        const idx = folderPath.lastIndexOf(folderName);
        if (idx !== -1) {
          folderPath = folderPath.substring(0, idx + folderName.length);
        }
      } else {
        folderPath = folderName;
      }
      document.getElementById('projectPath').value = folderPath;
    }
  });

  document.getElementById('saveBtn').addEventListener('click', saveSettings);
  document.getElementById('resetBtn').addEventListener('click', resetSettings);
  document.getElementById('quickOpenBtn').addEventListener('click', quickOpen);
});

// ─── Detect current org & whether popup was opened from toolbar button ────────

async function detectCurrentOrg() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url) return;
    if (!tab.url.includes('salesforce.com') && !tab.url.includes('force.com')) return;

    const url = new URL(tab.url);
    currentInstanceUrl = url.origin;
    const hostname = url.hostname;
    const firstSeg = hostname.split('.')[0];
    currentOrgAlias = firstSeg.split('-')[0] || 'myorg';

    // Check if opened because this org has no path yet (pendingOpen flag in storage)
    const flagKey = `pendingOpen_${currentOrgAlias}`;
    const stored = await chrome.storage.local.get([flagKey]);
    if (stored[flagKey]) {
      pendingOpen = true;
      await chrome.storage.local.remove(flagKey);
      showStatus(`First time for org "${currentOrgAlias}" — select a folder then Save Settings.`, 'success');
    }
  } catch (err) {
    console.error('[salesforce-setup] detectCurrentOrg error:', err);
  }
}

// ─── Settings ─────────────────────────────────────────────────────────────────

async function loadSettings() {
  try {
    const { projectPath } = await chrome.storage.local.get(['projectPath']);
    if (projectPath) document.getElementById('projectPath').value = projectPath;
  } catch (error) {
    console.error('[salesforce-setup] Error loading settings:', error);
  }
}

async function saveSettings() {
  try {
    const projectPath = document.getElementById('projectPath').value.trim();

    if (!projectPath) {
      showStatus('Please select a folder using Browse first.', 'error');
      return;
    }

    // Save as global default AND as this org's specific path if known
    const toSave = { projectPath };
    if (currentOrgAlias) {
      toSave[`orgPath_${currentOrgAlias}`] = projectPath;
    }
    await chrome.storage.local.set(toSave);
    showStatus('Settings saved!', 'success');

    // If popup was opened from toolbar button, auto-open SIID now
    if (pendingOpen) {
      pendingOpen = false;
      setTimeout(() => quickOpen(), 800);
    } else {
      setTimeout(hideStatus, 2000);
    }
  } catch (error) {
    console.error('[salesforce-setup] Error saving settings:', error);
    showStatus('Error saving settings', 'error');
  }
}

async function resetSettings() {
  try {
    await chrome.storage.local.clear();
    document.getElementById('projectPath').value = '';
    showStatus('Settings reset.', 'success');
    setTimeout(hideStatus, 2000);
  } catch (error) {
    showStatus('Error resetting settings', 'error');
  }
}

// ─── Quick open ───────────────────────────────────────────────────────────────

async function quickOpen() {
  const btn = document.getElementById('quickOpenBtn');
  const originalHTML = btn.innerHTML;

  // Check path is set
  const projectPath = document.getElementById('projectPath').value.trim();
  if (!projectPath) {
    showStatus('Please select a folder using Browse and Save Settings first.', 'error');
    return;
  }

  btn.disabled = true;
  btn.innerHTML = `
    <svg width="20" height="20" viewBox="0 0 24 24" fill="white"
         style="animation:spin 1s linear infinite;">
      <path opacity=".3" d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10
        10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8
        8 3.59 8 8-3.59 8-8 8z"/>
      <path d="M12 2v4c3.31 0 6 2.69 6 6h4c0-5.52-4.48-10-10-10z"/>
    </svg>
    Opening SIID...`;

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    if (!tab?.url) {
      showStatus('No active tab found.', 'error');
      return resetBtn(btn, originalHTML);
    }
    if (!tab.url.includes('salesforce.com') && !tab.url.includes('force.com')) {
      showStatus('Please navigate to a Salesforce page first.', 'error');
      return resetBtn(btn, originalHTML);
    }

    const instanceUrl = new URL(tab.url).origin;

    chrome.runtime.sendMessage(
      { action: 'openInSIID', instanceUrl },
      (response) => {
        if (response?.success) {
          btn.innerHTML = `
            <svg width="20" height="20" viewBox="0 0 24 24" fill="white">
              <path d="M9 16.2L4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4L9 16.2z"/>
            </svg>
            Opened in SIID!`;
          showStatus('SIID opened successfully!', 'success');
          setTimeout(() => window.close(), 1500);
        } else {
          resetBtn(btn, originalHTML);
          showStatus(response?.error || 'Failed to open SIID', 'error');
        }
      }
    );

  } catch (error) {
    showStatus('Error: ' + error.message, 'error');
    resetBtn(btn, originalHTML);
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function resetBtn(btn, html) { btn.disabled = false; btn.innerHTML = html; }

function showStatus(msg, type) {
  const el = document.getElementById('status');
  el.textContent = msg;
  el.className = `status ${type}`;
  el.style.display = 'block';
}

function hideStatus() {
  document.getElementById('status').style.display = 'none';
}

const style = document.createElement('style');
style.textContent = `@keyframes spin { from{transform:rotate(0deg)} to{transform:rotate(360deg)} }`;
document.head.appendChild(style);
