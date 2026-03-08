// background.js — Service worker for the Salesforce Setup SIID Connector
console.log('[salesforce-setup] Background service worker loaded');

// ─── Message listener (from content.js and popup.js) ─────────────────────────

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'openInSIID') {
    handleOpenInSIID(request.instanceUrl, sender.tab.id)
      .then(() => sendResponse({ success: true }))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true; // Keep channel open for async response
  }

  if (request.action === 'openPopup') {
    chrome.action.openPopup();
    return true;
  }
});

// ─── Main orchestrator ────────────────────────────────────────────────────────

async function handleOpenInSIID(instanceUrl, tabId) {
  try {
    // Step 1: Normalise the URL to standard Salesforce instance format
    instanceUrl = convertToInstanceUrl(instanceUrl);
    console.log('[salesforce-setup] Instance URL:', instanceUrl);

    // Step 2: Grab the session ID from the browser cookie store
    const sessionId = await getSessionId(instanceUrl);
    if (!sessionId) {
      chrome.notifications.create({
        type: 'basic',
        title: 'Authentication Required',
        message: 'Could not find a Salesforce session. Please make sure you are logged in.',
        iconUrl: 'icons/icon128.png'
      });
      throw new Error('No Salesforce session found. Please log in and try again.');
    }

    // Step 3: Derive a clean org name from the URL
    const orgAlias = getOrgNameFromUrl(instanceUrl);

    // Step 4: Read saved settings (per-org path takes priority)
    const orgKey = `orgPath_${orgAlias}`;
    const config = await chrome.storage.local.get(['projectPath', 'autoRetrieve', orgKey]);
    const projectPath  = config[orgKey] || config.projectPath;
    const autoRetrieve = config.autoRetrieve !== false; // default: true

    // Step 5: Build the project folder name and full path
    const projectName     = sanitizeFolderName(orgAlias);
    const fullProjectPath = `${projectPath}/${projectName}`;

    console.log('[salesforce-setup] Config:', { instanceUrl, orgAlias, projectName, fullProjectPath, autoRetrieve });

    // Step 6: "Opening" notification
    chrome.notifications.create({
      type: 'basic',
      title: '🚀 Opening in SIID...',
      message: `Setting up project: ${projectName}`,
      iconUrl: 'icons/icon128.png',
      priority: 2
    });

    // Step 7: Build SF CLI commands (kept for logging; SIID extension runs them)
    const commands = buildSFCommands(instanceUrl, sessionId, orgAlias, fullProjectPath, autoRetrieve);

    // Step 8: Fire the siid:// URI
    await openInSIID(fullProjectPath, commands, tabId, instanceUrl, sessionId, orgAlias, projectName);

    // Step 9: Success notification
    setTimeout(() => {
      chrome.notifications.create({
        type: 'basic',
        title: '✅ SIID Setup Started',
        message: `Check the SIID terminal for progress. Project: ${projectName}`,
        iconUrl: 'icons/icon128.png',
        priority: 1
      });
    }, 2000);

  } catch (error) {
    console.error('[salesforce-setup] Error:', error);
    chrome.notifications.create({
      type: 'basic',
      title: '❌ Error Opening SIID',
      message: error.message || 'An unknown error occurred.',
      iconUrl: 'icons/icon128.png',
      priority: 2
    });
    throw error;
  }
}

// ─── URL normaliser ───────────────────────────────────────────────────────────
// Converts any Salesforce URL variant to the canonical *.my.salesforce.com form
// required by the Salesforce CLI.

function convertToInstanceUrl(url) {
  try {
    const urlObj = new URL(url);
    let hostname = urlObj.hostname;

    if (hostname.includes('.develop.lightning.force.com')) {
      hostname = hostname.replace('.develop.lightning.force.com', '.develop.my.salesforce.com');
    } else if (hostname.includes('.lightning.force.com')) {
      hostname = hostname.replace('.lightning.force.com', '.my.salesforce.com');
    } else if (hostname.includes('.visual.force.com')) {
      hostname = hostname.replace('.visual.force.com', '.my.salesforce.com');
    }
    // Sandbox / Production URLs are already correct

    const instanceUrl = `https://${hostname}`;
    console.log(`[salesforce-setup] URL conversion: ${url} → ${instanceUrl}`);
    return instanceUrl;

  } catch (error) {
    console.error('[salesforce-setup] Error converting URL:', error);
    return url;
  }
}

// ─── SF CLI command builder ───────────────────────────────────────────────────
// These commands are passed to the SIID extension via URI params so it can
// run them in the integrated terminal.

function buildSFCommands(instanceUrl, accessToken, alias, projectPath, autoRetrieve) {
  const commands = [];

  commands.push(
    `if [ ! -d "${projectPath}" ]; then ` +
    `mkdir -p "$(dirname "${projectPath}")" && ` +
    `sf project generate --name "${alias}-project" --output-dir "$(dirname "${projectPath}")"; fi`
  );
  commands.push(`cd "${projectPath}"`);
  commands.push(
    `sf org login access-token ` +
    `--instance-url "${instanceUrl}" ` +
    `--access-token "${accessToken}" ` +
    `--alias "${alias}" --no-prompt`
  );
  commands.push(`sf config set target-org=${alias}`);

  if (autoRetrieve) {
    commands.push(`echo "📥 Retrieving metadata from ${alias}..."`);
    commands.push(`sf project retrieve start --target-org ${alias}`);
  }

  commands.push(`echo "✅ Setup complete! Org ${alias} is ready in SIID."`);
  return commands;
}

// ─── siid:// URI trigger ──────────────────────────────────────────────────────
// Builds a siid://ConscendoTechInc.salesforce-setup/authorize URI and
// injects a hidden anchor click into the active Salesforce tab.
// The OS hands the siid:// scheme to SIID, which activates the extension.

async function openInSIID(projectPath, commands, tabId, instanceUrl, accessToken, alias, projectName) {
  const extensionId = 'ConscendoTechInc.salesforce-setup';

  const params = new URLSearchParams({
    instanceUrl,
    accessToken,
    alias,
    projectName,
    retrieve: 'true'
  });

  const siidUri = `siid://${extensionId}/authorize?${params.toString()}`;

  console.log('[salesforce-setup] Firing URI:', siidUri);

  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: (uri) => {
        const link = document.createElement('a');
        link.href = uri;
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        setTimeout(() => link.remove(), 1000);
      },
      args: [siidUri]
    });
  } catch (error) {
    console.error('[salesforce-setup] Error firing URI:', error);
    throw new Error(
      'Failed to open SIID. ' +
      'Make sure SIID is installed and the Salesforce Setup extension is active.'
    );
  }
}

// ─── Session cookie helper ────────────────────────────────────────────────────

async function getSessionId(instanceUrl) {
  try {
    const domain = instanceUrl.replace(/^https?:\/\//, '');

    // Try exact domain first
    const cookies  = await chrome.cookies.getAll({ domain });
    let sidCookie  = cookies.find(c => c.name === 'sid');
    if (sidCookie) {
      console.log('[salesforce-setup] Found sid cookie for:', domain);
      return sidCookie.value;
    }

    // Fallback: scan all cookies for any Salesforce session
    const all = await chrome.cookies.getAll({});
    sidCookie = all.find(c =>
      c.name === 'sid' &&
      (c.domain.includes('salesforce.com') || c.domain.includes('force.com'))
    );
    if (sidCookie) {
      console.log('[salesforce-setup] Found sid cookie via fallback');
      return sidCookie.value;
    }

    console.warn('[salesforce-setup] No sid cookie found');
    return null;
  } catch (error) {
    console.error('[salesforce-setup] Error reading cookies:', error);
    return null;
  }
}

// ─── URL / name utilities ─────────────────────────────────────────────────────

// e.g. https://conscendo-dev-ed.develop.my.salesforce.com → "conscendo"
function getOrgNameFromUrl(url) {
  try {
    const hostname    = new URL(url).hostname;
    const firstSeg    = hostname.split('.')[0];   // "conscendo-dev-ed"
    const orgName     = firstSeg.split('-')[0];   // "conscendo"
    console.log('[salesforce-setup] Org name:', orgName);
    return orgName || 'myorg';
  } catch (error) {
    console.error('[salesforce-setup] Error extracting org name:', error);
    return 'myorg';
  }
}

function sanitizeFolderName(name) {
  return name
    .toLowerCase()
    .replace(/[<>:"\/\\|?*\s]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    || 'salesforce-org';
}

function getDefaultProjectPath() {
  const isWindows = navigator.platform.toLowerCase().includes('win');
  if (isWindows) {
    const m = navigator.userAgent.match(/Windows NT \d+\.\d+; (.+?)\)/);
    return `C:/Users/${m ? m[1] : 'User'}/salesforce-projects`;
  }
  return '~/salesforce-projects';
}

// ─── Chrome event listeners ───────────────────────────────────────────────────

chrome.notifications.onButtonClicked.addListener(async (notificationId, buttonIndex) => {
  if (buttonIndex === 0) {
    const { clipboardCommands } = await chrome.storage.local.get('clipboardCommands');
    if (clipboardCommands) {
      await navigator.clipboard.writeText(clipboardCommands);
      chrome.notifications.create({
        type: 'basic',
        title: '✅ Copied!',
        message: 'Commands copied to clipboard. Paste them in the SIID terminal.',
        iconUrl: 'icons/icon128.png'
      });
    }
  }
});

// Toolbar icon click (alternative entry point to the injected Salesforce button)
chrome.action.onClicked.addListener(async (tab) => {
  if (tab.url && (tab.url.includes('salesforce.com') || tab.url.includes('force.com'))) {
    try {
      await handleOpenInSIID(new URL(tab.url).origin, tab.id);
    } catch (error) {
      console.error('[salesforce-setup] Icon click error:', error);
    }
  } else {
    chrome.notifications.create({
      type: 'basic',
      title: 'Salesforce Page Required',
      message: 'Please navigate to a Salesforce page first, then click this button.',
      iconUrl: 'icons/icon128.png'
    });
  }
});

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') {
    console.log('[salesforce-setup] Extension installed');
    chrome.notifications.create({
      type: 'basic',
      title: '🎉 Salesforce Setup Installed',
      message: 'Look for the SIID icon in the Salesforce toolbar to get started!',
      iconUrl: 'icons/icon128.png'
    });
  }
});
