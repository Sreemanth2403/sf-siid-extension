// content.js — Injected into every Salesforce page
// Adds a SIID connector button to the Salesforce Lightning global toolbar.
console.log('[salesforce-setup] Content script loaded');

// ─── Button injection ─────────────────────────────────────────────────────────

function injectSIIDButton() {
  if (document.querySelector('.siid-connector-icon')) return; // already injected

  // Salesforce renders its header with different selectors across versions
  const headerSelectors = [
    'header.slds-global-header',
    '.oneGlobalHeader',
    '.slds-global-header_container',
    'header[data-aura-rendered-by]'
  ];
  let header = null;
  for (const s of headerSelectors) {
    header = document.querySelector(s);
    if (header) break;
  }
  if (!header) {
    console.log('[salesforce-setup] Header not found — will retry...');
    return;
  }

  // Right-side utility / actions bar
  const utilitySelectors = [
    '.slds-global-actions',
    'ul.slds-global-actions__list',
    '.oneUtilityBar',
    '[data-aura-class="oneUtilityBar"]'
  ];
  let utilityBar = null;
  for (const s of utilitySelectors) {
    utilityBar = header.querySelector(s);
    if (utilityBar) break;
  }
  if (!utilityBar) {
    console.log('[salesforce-setup] Utility bar not found — will retry...');
    return;
  }

  // ── Build button ──────────────────────────────────────────────────────────

  const iconContainer = document.createElement('li');
  iconContainer.className = 'slds-global-actions__item siid-connector-icon';

  const button = document.createElement('button');
  button.className = [
    'slds-button',
    'slds-button_icon',
    'slds-global-actions__favorites',
    'slds-global-actions__item-action',
    'siid-connector-btn'
  ].join(' ');
  button.title = 'Open in SIID — Authorize org and retrieve metadata';
  button.setAttribute('aria-label', 'Open in SIID');

  // Custom SIID icon (your logo)
  button.innerHTML = `
    <span class="slds-icon_container slds-icon-utility-check">
      <img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAYAAADgdz34AAAAh0lEQVR4nL3WzQ2AIAyA0dZ1nMEwkPN0IZiBefQEMUagv/bU0/vSWwGCB9ty7OfljZdKiFF4my0K/iWQE8UFciIACLqg4SGBJ+4eeOOugS/cLTDCXQIz3BxY4aYAB1cHuLgqIMHFASkuCmhwdkCLswIWfBmw4tOABz4MeOE9UCr178ITBwC8AfjNJ+Z1qeUoAAAAAElFTkSuQmCC" width="20" height="20"
           aria-hidden="true" style="display:block;" alt="" />
      <span class="slds-assistive-text">Open in SIID</span>
    </span>`;

  // ── Click handler ─────────────────────────────────────────────────────────

  button.addEventListener('click', async (e) => {
    e.preventDefault();
    e.stopPropagation();

    // Derive org alias from current URL (same logic as background.js)
    const hostname = new URL(window.location.href).hostname;
    const firstSeg = hostname.split('.')[0];
    const orgAlias = firstSeg.split('-')[0] || 'myorg';
    const orgKey   = `orgPath_${orgAlias}`;

    // Check if this org already has a saved path
    const stored = await chrome.storage.local.get([orgKey]);

    if (!stored[orgKey]) {
      // First time for this org — open the popup so user can set the path
      chrome.storage.local.set({ [`pendingOpen_${orgAlias}`]: true }).then(() => chrome.runtime.sendMessage({ action: 'openPopup' }));
      return;
    }

    // Path already saved — proceed directly
    button.disabled = true;
    const originalHTML = button.innerHTML;

    // Loading spinner
    button.innerHTML = `
      <span class="slds-icon_container">
        <svg class="slds-icon slds-icon-text-default slds-icon_small slds-icon-spin"
             aria-hidden="true" width="20" height="20" viewBox="0 0 52 52">
          <circle cx="26" cy="26" r="23" fill="none"
                  stroke="currentColor" stroke-width="4" opacity="0.3"/>
          <path fill="none" stroke="currentColor" stroke-width="4"
                d="M49 26c0-12.7-10.3-23-23-23" stroke-linecap="round">
            <animateTransform attributeName="transform" type="rotate"
              from="0 26 26" to="360 26 26" dur="1s" repeatCount="indefinite"/>
          </path>
        </svg>
      </span>`;

    try {
      await openInSIID();

      // Success tick
      button.innerHTML = `
        <span class="slds-icon_container">
          <svg class="slds-icon slds-icon-text-success slds-icon_small"
               aria-hidden="true" width="20" height="20" viewBox="0 0 52 52">
            <path fill="currentColor"
              d="M21.5 38.5l-14-14c-0.6-0.6-0.6-1.5 0-2.1l2.1-2.1c0.6-0.6
                 1.5-0.6 2.1 0l10.8 10.8 23.3-23.3c0.6-0.6 1.5-0.6 2.1 0
                 l2.1 2.1c0.6 0.6 0.6 1.5 0 2.1L23.6 38.5c-0.6 0.6-1.5 0.6-2.1 0z"/>
          </svg>
        </span>`;

      setTimeout(() => { button.disabled = false; button.innerHTML = originalHTML; }, 2000);

    } catch (error) {
      console.error('[salesforce-setup] Error opening SIID:', error);

      // Error X
      button.innerHTML = `
        <span class="slds-icon_container">
          <svg class="slds-icon slds-icon-text-error slds-icon_small"
               aria-hidden="true" width="20" height="20" viewBox="0 0 52 52">
            <path fill="currentColor"
              d="M26 2C12.7 2 2 12.7 2 26s10.7 24 24 24 24-10.7 24-24S39.3 2
                 26 2zm12.7 33.3L35.3 38.7 26 29.4l-9.3 9.3-3.4-3.4L22.6 26
                 l-9.3-9.3 3.4-3.4L26 22.6l9.3-9.3 3.4 3.4L29.4 26l9.3 9.3z"/>
          </svg>
        </span>`;

      setTimeout(() => { button.disabled = false; button.innerHTML = originalHTML; }, 2000);
    }
  });

  iconContainer.appendChild(button);

  const firstIcon = utilityBar.querySelector('li');
  firstIcon
    ? utilityBar.insertBefore(iconContainer, firstIcon)
    : utilityBar.appendChild(iconContainer);

  console.log('[salesforce-setup] SIID button injected successfully');
}

// ─── Message to background ────────────────────────────────────────────────────

async function openInSIID() {
  const match = window.location.href.match(/https?:\/\/([^\/]+)/);
  if (!match) throw new Error('Could not determine Salesforce instance URL');

  const instanceUrl = `https://${match[1]}`;

  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(
      { action: 'openInSIID', instanceUrl },
      (response) => {
        if (response?.success) resolve();
        else reject(new Error(response?.error || 'Failed to open SIID'));
      }
    );
  });
}

// ─── Init & retry ─────────────────────────────────────────────────────────────

function init() { injectSIIDButton(); }

document.readyState === 'loading'
  ? document.addEventListener('DOMContentLoaded', init)
  : init();

// SPA navigation: Salesforce Lightning re-renders without a full page reload
let lastUrl = location.href;
const observer = new MutationObserver(() => {
  const currentUrl = location.href;
  if (currentUrl !== lastUrl) {
    lastUrl = currentUrl;
    setTimeout(init, 1000); // give Lightning time to re-render
  }
  if (!document.querySelector('.siid-connector-icon')) init();
});
observer.observe(document.body, { childList: true, subtree: true });

// Retry for up to 10 s in case the header loads slowly
let retryCount = 0;
const retryInterval = setInterval(() => {
  if (retryCount++ >= 5) { clearInterval(retryInterval); return; }
  if (!document.querySelector('.siid-connector-icon')) init();
  else clearInterval(retryInterval);
}, 2000);
