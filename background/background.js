importScripts('../utils/logger.js');

let campaignQueue = [];
let lastInjectedPrompt = null;
let isCampaignRunning = false;
let currentTabId = null;
let activeCampaignName = null;
let lastActivityTime = Date.now();

// Auto-Connect State
let autoConnectEnabled = true;
let pollInterval = null;
let currentStatus = "Idle";

function updateStatusAndBadge(msg, badgeText, badgeColor) {
  currentStatus = msg;
  if (chrome.action) {
    chrome.action.setBadgeText({ text: badgeText || "" });
    if (badgeColor) {
      chrome.action.setBadgeBackgroundColor({ color: badgeColor });
    }
  }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'busy_safety_lock') {
    if (currentTabId || currentStatus === "Injecting prompt...") {
      Logger.warn("Safety Alarm: Worker stuck in BUSY state. Resetting lock...");
      currentTabId = null;
      chrome.storage.local.remove(['active_prompt', 'active_tab_id', 'validation_retry_count']);
      updateStatusAndBadge("Idle (Alarm Reset)", "IDLE", "#64748b");
      if (autoConnectEnabled) {
        startPolling();
      }
    }
  }
});

// Worker Identification State
let workerId = 'worker_unknown';

chrome.storage.local.get(['worker_id'], (result) => {
  if (result.worker_id) {
    workerId = result.worker_id;
    Logger.info(`Worker ID loaded from storage: ${workerId}`);
  } else {
    const randStr = Math.random().toString(36).substring(2, 6).toUpperCase();
    workerId = `Worker_${randStr}`;
    chrome.storage.local.set({ worker_id: workerId }, () => {
      Logger.info(`Generated and saved new Worker ID: ${workerId}`);
    });
  }
  if (autoConnectEnabled) {
    startPolling();
    updateStatusAndBadge("Polling backend...", "POLL", "#2563eb");
  } else {
    updateStatusAndBadge("Idle", "IDLE", "#64748b");
  }
});

// Delay Settings
let delaySeconds = 60;
let isRandomDelay = true;
let delayTimeout = null;
let isPaused = false;
let isRecoveringReload = false;

// Command Polling State
let commandPollInterval = null;

// ---- Country Auto-Rotation ----
const COUNTRY_ROTATION = [
  { code: 'US', name: 'United States' },
  { code: 'GB', name: 'United Kingdom' },
  { code: 'CA', name: 'Canada' },
  { code: 'AU', name: 'Australia' },
  { code: 'NZ', name: 'New Zealand' },
  { code: 'SG', name: 'Singapore' },
  { code: 'IE', name: 'Ireland' },
  { code: 'AE', name: 'United Arab Emirates' },
  { code: 'ZA', name: 'South Africa' },
  { code: 'MT', name: 'Malta' }
];
let currentCountryIndex = 0;
let isTrendsFetching = false;
let shouldWriteSkipped = false;

function fetchTrendsFromCountry(index) {
  if (index >= COUNTRY_ROTATION.length) {
    Logger.info('All countries exhausted. No new keywords found.');
    broadcastProgress(100, 'All countries checked. No new keywords found.');
    isTrendsFetching = false;
    return;
  }
  currentCountryIndex = index;
  const country = COUNTRY_ROTATION[index];
  isTrendsFetching = true;
  Logger.info(`Auto-rotation: Fetching trends from ${country.name} (${country.code}) [${index + 1}/${COUNTRY_ROTATION.length}]`);
  broadcastProgress(10, `Checking ${country.name} trends... (${index + 1}/${COUNTRY_ROTATION.length})`);
  chrome.tabs.create({ url: `https://trends.google.com/trending?geo=${country.code}&hours=4&status=active` });
}

chrome.runtime.onInstalled.addListener(() => {
  Logger.info("Extension installed and ready.");
});

// In Manifest V3, service workers sleep after 30s. 
// We must restart our polling intervals every time the worker wakes up.
startCommandPolling();
// (startPolling is now triggered after workerId resolves in storage callback)
// Restore queue from storage on service worker wake-up
restoreQueueFromStorage();

// ---- Queue Persistence (survives extension reload) ----
function saveQueueToStorage() {
  chrome.storage.local.set({
    campaignQueue: campaignQueue,
    isCampaignRunning: isCampaignRunning,
    isPaused: isPaused,
    activeCampaignName: activeCampaignName
  });
}

function restoreQueueFromStorage() {
  chrome.storage.local.get(['campaignQueue', 'isCampaignRunning', 'isPaused', 'activeCampaignName'], (result) => {
    if (result.campaignQueue && result.campaignQueue.length > 0) {
      activeCampaignName = result.activeCampaignName || null;
      campaignQueue = result.campaignQueue.map(p => {
        if (typeof p === 'string') {
          return { prompt_text: p, status: 'pending' };
        } else if (p && typeof p === 'object') {
          return {
            prompt_text: p.prompt_text || p.prompt || '',
            status: p.status || 'pending'
          };
        }
        return p;
      }).filter(Boolean);
      isCampaignRunning = result.isCampaignRunning || false;
      isPaused = result.isPaused || false;
      
      Logger.info(`Restored ${campaignQueue.length} prompts from storage. Active campaign: ${activeCampaignName}. Running: ${isCampaignRunning}`);
      
      if (!isCampaignRunning || isPaused) {
        // Only broadcast restore UI if it's paused. If it's running, let the UI handle itself.
        setTimeout(() => {
          chrome.tabs.query({}, (tabs) => {
            tabs.forEach(t => {
              chrome.tabs.sendMessage(t.id, {
                action: "RESTORED_QUEUE",
                data: { prompts: campaignQueue }
              }).catch(() => {});
            });
          });
        }, 1500);
      }
    }
  });
}

function startCommandPolling() {
  if (commandPollInterval) clearInterval(commandPollInterval);
  commandPollInterval = setInterval(async () => {
    try {
      const response = await fetch("http://localhost:5004/api/get-command");
      const data = await response.json();
      if (data.status === "success" && data.command) {
        Logger.info(`Received remote command: ${data.command}`);
        handleRemoteCommand(data.command);
      }
    } catch (error) {
      // Ignore fetch errors to avoid spamming the console when server is down
    }
  }, 2000); // Check every 2 seconds
}

function handleRemoteCommand(command) {
  // Handle both string commands (legacy) and object commands
  let cmdType = typeof command === 'string' ? command : command.type;
  let cmdData = typeof command === 'object' ? command : {};

  if (cmdType === "START_FETCH_TRENDS") {
    stopAndClearCampaign();
    // Reset rotation to start from the geo selected in sidebar (or AE default)
    const requestedGeo = cmdData.geo || 'AE';
    const startIdx = COUNTRY_ROTATION.findIndex(c => c.code === requestedGeo);
    currentCountryIndex = startIdx >= 0 ? startIdx : 0;
    fetchTrendsFromCountry(currentCountryIndex);
    broadcastProgress(10, `Fetching Trends from ${COUNTRY_ROTATION[currentCountryIndex].name}...`);
  } 
  else if (cmdType === "TOGGLE_PAUSE") {
    if (!isCampaignRunning && !isPaused && campaignQueue.length === 0) return;
    
    isPaused = !isPaused;
    if (isPaused) {
      Logger.info("Remote Command: Pausing campaign...");
      isCampaignRunning = false;
      if (delayTimeout) {
        clearTimeout(delayTimeout);
        delayTimeout = null;
      }
      if (currentTabId) {
        chrome.tabs.sendMessage(currentTabId, {
          action: "UPDATE_QUEUE_UI",
          data: { prompts: campaignQueue, status: "Campaign Paused (Remote)." }
        });
      }
    } else {
      Logger.info("Remote Command: Resuming campaign...");
      isCampaignRunning = true;
      processNextPrompt();
    }
  }
  else if (cmdType === "STOP_CAMPAIGN") {
    Logger.info("Remote Command: Stopping campaign...");
    stopAndClearCampaign();
  }
  else if (cmdType === "UPDATE_PROGRESS") {
    broadcastProgress(cmdData.percent, cmdData.message);
  }
  else if (cmdType === "LOAD_PROMPTS") {
    const rawPrompts = cmdData.prompts || [];
    campaignQueue = rawPrompts.map(p => {
      if (typeof p === 'string') {
        return { prompt_text: p, status: 'pending' };
      } else if (p && typeof p === 'object') {
        return {
          prompt_text: p.prompt_text || p.prompt || '',
          status: p.status || 'pending'
        };
      }
      return p;
    }).filter(Boolean);
    broadcastProgress(100, "Prompts loaded! Ready to start.");
    if (currentTabId) {
      chrome.tabs.sendMessage(currentTabId, {
        action: "UPDATE_QUEUE_UI",
        data: { prompts: campaignQueue, status: "Prompts loaded! Please click Start Campaign." }
      });
    } else {
      // Broadcast to all tabs if currentTabId is null
      chrome.tabs.query({}, (tabs) => {
        tabs.forEach(t => chrome.tabs.sendMessage(t.id, {
          action: "UPDATE_QUEUE_UI",
          data: { prompts: campaignQueue, status: "Prompts loaded! Please click Start Campaign." }
        }));
      });
    }
  }
}

function broadcastProgress(percent, message) {
  if (currentTabId) {
    chrome.tabs.sendMessage(currentTabId, {
      action: "SET_PROGRESS",
      data: { percent, message }
    });
  } else {
    chrome.tabs.query({}, (tabs) => {
      tabs.forEach(t => chrome.tabs.sendMessage(t.id, {
        action: "SET_PROGRESS",
        data: { percent, message }
      }));
    });
  }
}

function stopAndClearCampaign() {
  isCampaignRunning = false;
  campaignQueue = [];
  isPaused = false;
  isRecoveringReload = false;
  activeCampaignName = null;
  if (delayTimeout) {
    clearTimeout(delayTimeout);
    delayTimeout = null;
  }
  saveQueueToStorage();
  if (currentTabId) {
    chrome.tabs.sendMessage(currentTabId, {
      action: "UPDATE_QUEUE_UI",
      data: { prompts: [], status: "Queue Cleared." }
    });
  }
  currentTabId = null;
}

chrome.action.onClicked.addListener((tab) => {
  chrome.tabs.sendMessage(tab.id, { action: "TOGGLE_SIDEBAR" });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === "GENERATION_FINISHED" || message.action === "GENERATION_FAILED" || message.action === "GENERATION_SKIPPED") {
    chrome.alarms.clear('busy_safety_lock');
  }

  if (message.action === "UPDATE_ACTIVITY_TIME") {
    lastActivityTime = Date.now();
    sendResponse({ status: "success" });
    return true;
  }
  else if (message.action === "START_CAMPAIGN") {
    Logger.info("Starting manual campaign mode with prompts: ", message.data.prompts.length);
    activeCampaignName = message.data.campaignName || null;
    campaignQueue = message.data.prompts.map(p => {
      if (typeof p === 'string') {
        return { prompt_text: p, status: 'pending' };
      } else if (p && typeof p === 'object') {
        return {
          prompt_text: p.prompt_text || p.prompt || '',
          status: p.status || 'pending'
        };
      }
      return p;
    }).filter(Boolean);
    isCampaignRunning = true;
    isPaused = false;
    isRecoveringReload = false;
    currentTabId = sender.tab.id;
    lastActivityTime = Date.now();
    saveQueueToStorage();
    sendResponse({ status: "Campaign started." });
    processNextPrompt();
  } 
  else if (message.action === "GENERATION_FINISHED") {
    // Clear state recovery storage
    chrome.storage.local.remove(['active_prompt', 'active_tab_id']);
    if (isCampaignRunning) {
      Logger.info("Generation finished. Scheduling next prompt...");
      lastActivityTime = Date.now();
      if (lastInjectedPrompt) {
        lastInjectedPrompt.status = 'completed';
        saveQueueToStorage();
        
        const endpoint = activeCampaignName 
          ? "http://localhost:5004/api/campaigns/update-prompt"
          : "http://localhost:5004/api/mark-prompt-completed";
          
        const bodyData = activeCampaignName
          ? { campaign_name: activeCampaignName, prompt_text: lastInjectedPrompt.prompt_text, status: "completed", worker_id: workerId }
          : { prompt_text: lastInjectedPrompt.prompt_text, worker_id: workerId };

        // Notify Python backend to update the JSON file on disk
        fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(bodyData)
        })
        .then(res => res.json())
        .then(data => Logger.info("Python backend update status:", data))
        .catch(err => Logger.error("Failed to update status on Python backend:", err));
      }
      
      let waitTimeSec = delaySeconds;
      if (isRandomDelay) {
        // Random between 5 and 10 seconds
        const minDelay = 5;
        const maxDelay = 10;
        waitTimeSec = Math.floor(Math.random() * (maxDelay - minDelay + 1)) + minDelay;
      }
      
      Logger.info(`Waiting ${waitTimeSec} seconds before next prompt...`);
      
      // Broadcast countdown tick every second
      let remaining = waitTimeSec;
      function tickCountdown() {
        if (!isCampaignRunning) return; // Aborted
        if (currentTabId) {
          chrome.tabs.sendMessage(currentTabId, {
            action: "COUNTDOWN_TICK",
            data: { remaining, total: waitTimeSec }
          });
        }
        if (remaining > 0) {
          remaining--;
          delayTimeout = setTimeout(tickCountdown, 1000);
        } else {
          processNextPrompt();
        }
      }
      tickCountdown();
      
    } else if (autoConnectEnabled) {
      // In auto mode, we release the tab lock and let the next poll catch the next prompt
      Logger.info("Generation finished in Auto-Connect mode. Waiting for next poll cycle.");
      updateStatusAndBadge("Task Completed", "DONE", "#22c55e");
      currentTabId = null; 
    }
  }
  else if (message.action === "GENERATION_FAILED") {
    updateStatusAndBadge("Generation Failed", "ERR", "#ef4444");
    if (isCampaignRunning && lastInjectedPrompt) {
      Logger.warn("Generation failed (invalid HTML). Retrying...");
      lastActivityTime = Date.now();
      
      if (currentTabId) {
        chrome.tabs.sendMessage(currentTabId, {
          action: "UPDATE_QUEUE_UI",
          data: { prompts: campaignQueue, status: `Failed! Retrying in 10s...` }
        });
      }
      
      // Retry after 10 seconds
      delayTimeout = setTimeout(() => {
        processNextPrompt();
      }, 10000);
    } else if (autoConnectEnabled) {
      Logger.warn("Generation failed in Auto-Connect mode. Releasing tab lock.");
      currentTabId = null;
      chrome.storage.local.remove(['active_prompt', 'active_tab_id', 'validation_retry_count']);
    }
  }
  else if (message.action === "GENERATION_SKIPPED") {
    chrome.storage.local.remove(['active_prompt', 'active_tab_id', 'validation_retry_count']);
    updateStatusAndBadge("Generation Skipped", "SKIP", "#f97316");
    
    if (isCampaignRunning && lastInjectedPrompt) {
      Logger.warn("Generation failed repeatedly. Skipping this prompt...");
      lastActivityTime = Date.now();
      
      lastInjectedPrompt.status = 'skipped';
      saveQueueToStorage();
      
      const endpoint = activeCampaignName 
        ? "http://localhost:5004/api/campaigns/update-prompt"
        : "http://localhost:5004/api/mark-prompt-completed";
        
      const bodyData = activeCampaignName
        ? { campaign_name: activeCampaignName, prompt_text: lastInjectedPrompt.prompt_text, status: "skipped", worker_id: workerId }
        : { prompt_text: lastInjectedPrompt.prompt_text, worker_id: workerId, status: "skipped" };

      fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bodyData)
      })
      .then(res => res.json())
      .then(data => Logger.info("Python backend skip status updated:", data))
      .catch(err => Logger.error("Failed to update skip status on Python backend:", err));

      if (currentTabId) {
        chrome.tabs.sendMessage(currentTabId, {
          action: "UPDATE_QUEUE_UI",
          data: { prompts: campaignQueue, status: `Skipped! Loading next...` }
        });
      }

      delayTimeout = setTimeout(() => {
        processNextPrompt();
      }, 5000);
      
    } else if (autoConnectEnabled) {
      Logger.info("Generation skipped in Auto-Connect mode. Notifying server and freeing tab...");
      currentTabId = null;
      
      const promptText = (message.data && message.data.prompt) || 'unknown';
      fetch("http://localhost:5004/api/mark-prompt-completed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt_text: promptText, worker_id: workerId, status: "skipped" })
      })
      .then(res => res.json())
      .then(data => Logger.info("Auto-Connect skip recorded:", data))
      .catch(err => Logger.error("Failed to record skip for Auto-Connect:", err));
    }
  }
  else if (message.action === "TOGGLE_PAUSE") {
    if (!isCampaignRunning && !isPaused && campaignQueue.length === 0) {
      sendResponse({ status: "Nothing to pause.", isPaused: false });
      return true;
    }
    
    isPaused = !isPaused;
    if (isPaused) {
      Logger.info("Pausing campaign manually...");
      isCampaignRunning = false;
      if (delayTimeout) {
        clearTimeout(delayTimeout);
        delayTimeout = null;
      }
      
      if (currentTabId) {
        chrome.tabs.sendMessage(currentTabId, {
          action: "UPDATE_QUEUE_UI",
          data: { prompts: campaignQueue, status: "Campaign Paused." }
        });
      }
      saveQueueToStorage();
      sendResponse({ status: "Campaign paused.", isPaused: true });
    } else {
      Logger.info("Resuming campaign...");
      // Re-capture the tab ID from sender in case service worker was restarted
      if (sender && sender.tab && sender.tab.id) {
        currentTabId = sender.tab.id;
      }
      isCampaignRunning = true;
      isPaused = false;
      lastActivityTime = Date.now();
      saveQueueToStorage();
      sendResponse({ status: "Campaign resumed.", isPaused: false });
      processNextPrompt();
    }
  }
  else if (message.action === "STOP_CAMPAIGN") {
    Logger.info("Stopping campaign manually...");
    stopAndClearCampaign();
    sendResponse({ status: "Campaign stopped." });
  }
  else if (message.action === "CLEAR_QUEUE_STORAGE") {
    Logger.info("Clearing saved queue from storage...");
    stopAndClearCampaign(); // This already sets campaignQueue = [] and saves to storage
    sendResponse({ status: "Queue cleared." });
  }
  else if (message.action === "GET_WORKER_ID") {
    sendResponse({ worker_id: workerId });
  }
  else if (message.action === "SET_WORKER_ID") {
    workerId = message.worker_id;
    chrome.storage.local.set({ worker_id: workerId }, () => {
      Logger.info(`Updated Worker ID manually to: ${workerId}`);
      sendResponse({ status: "success" });
    });
    return true; // Keep message channel open for async response
  }
  else if (message.action === "GET_CURRENT_STATUS") {
    sendResponse({ status: currentStatus });
  }
  else if (message.action === "UPDATE_DELAY_SETTINGS") {
    delaySeconds = message.data.seconds;
    isRandomDelay = message.data.isRandom;
    Logger.info(`Delay settings updated: ${delaySeconds}s (Random: ${isRandomDelay})`);
    sendResponse({ status: "success" });
  }
  else if (message.action === "TOGGLE_AUTO_CONNECT") {
    autoConnectEnabled = message.data.enabled;
    Logger.info("Auto-Connect mode toggled: ", autoConnectEnabled);
    if (autoConnectEnabled) {
      startPolling();
    } else {
      stopPolling();
    }
    sendResponse({ status: "success" });
  }
  else if (message.action === "START_FETCH_TRENDS") {
    Logger.info("Starting Google Trends Fetch Process. Clearing queues...");
    stopAndClearCampaign();
    shouldWriteSkipped = (message.data && message.data.writeSkipped) || false;
    const requestedGeo = (message.data && message.data.geo) ? message.data.geo : 'AE';
    const startIdx = COUNTRY_ROTATION.findIndex(c => c.code === requestedGeo);
    currentCountryIndex = startIdx >= 0 ? startIdx : 0;
    fetchTrendsFromCountry(currentCountryIndex);
    sendResponse({ status: "Fetching trends..." });
  }
  else if (message.action === "TRENDS_EXTRACTED") {
    Logger.info("Received trends from content script!", message.data.keywords);
    broadcastProgress(30, "Trends Extracted. Sending to Backend...");
    const tabToClose = sender.tab.id;
    // Send to Python
    fetch("http://localhost:5004/api/process-trends", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keywords: message.data.keywords, writeSkipped: shouldWriteSkipped })
    })
    .then(res => res.json())
    .then(data => {
      chrome.tabs.remove(tabToClose);
      if (data.status === 'skipped' || data.status === 'blocked') {
        // All keywords already seen or blocked — try next country
        Logger.info(`${COUNTRY_ROTATION[currentCountryIndex]?.name}: no new keywords. Trying next country...`);
        broadcastProgress(20, `No new keywords in ${COUNTRY_ROTATION[currentCountryIndex]?.name}. Switching...`);
        setTimeout(() => fetchTrendsFromCountry(currentCountryIndex + 1), 2000);
      } else {
        Logger.info("New keywords found! Sending to ChatGPT...");
        broadcastProgress(50, `New keywords from ${COUNTRY_ROTATION[currentCountryIndex]?.name}! Building SEO Strategy...`);
        isTrendsFetching = false;
      }
    })
    .catch(err => {
      Logger.error("Failed to send trends to Python.", err);
      chrome.tabs.remove(tabToClose);
      isTrendsFetching = false;
    });
  }
  else if (message.action === "TRENDS_FAILED") {
    Logger.warn("Trends extraction failed.", message.data);
    chrome.tabs.remove(sender.tab.id);
    // Try next country on failure too
    setTimeout(() => fetchTrendsFromCountry(currentCountryIndex + 1), 2000);
  }
  else if (message.action === "TRIGGER_NEW_CHAT_RELOAD") {
    Logger.info("Content script requested new chat reload (bypassed).");
    sendResponse({ status: "success" });
  }
  return true;
});

function startPolling() {
  if (pollInterval) return;
  Logger.info("Starting Auto-Connect Polling...");
  pollBackend();
  pollInterval = setInterval(pollBackend, 5000); // Poll every 5 seconds (reduced from 1s)
}

function stopPolling() {
  if (pollInterval) {
    clearInterval(pollInterval);
    pollInterval = null;
  }
  Logger.info("Stopped Auto-Connect Polling.");
}

async function pollBackend() {
  if (!workerId || workerId === 'worker_unknown') {
    Logger.info("Auto-Connect: Worker ID is not initialized yet. Skipping poll.");
    return;
  }
  if (!navigator.onLine) {
    updateStatusAndBadge("Internet Offline", "OFF", "#ef4444");
    return;
  }
  if (isCampaignRunning || currentTabId) {
    // Wait if manual campaign or an auto-task is currently executing
    return; 
  }
  
  try {
    updateStatusAndBadge("Polling backend...", "POLL", "#2563eb");
    const res = await fetch(`http://localhost:5004/api/get-prompt?worker_id=${workerId}`);
    const data = await res.json();
    
    if (data.status === "success" && data.prompt) {
      Logger.info(`Auto-Connect found a new task for ${workerId}!`, data.prompt);
      updateStatusAndBadge("Injecting prompt...", "BUSY", "#eab308");
      
      // Set safety alarm to unlock if worker gets stuck in BUSY (6 mins limit)
      chrome.alarms.create('busy_safety_lock', { delayInMinutes: 6.0 });

      chrome.storage.local.set({
        active_prompt: data.prompt,
        active_worker_id: workerId
      }, async () => {
        await executeAutoTask(data.prompt);
      });
    } else {
      if (data.message && data.message.includes("Internet Offline")) {
        Logger.warn("Auto-Connect: Server reports internet is offline.");
        updateStatusAndBadge("Internet Offline (Server)", "OFF", "#ef4444");
      } else if (data.message && (data.message.includes("cooldown") || data.message.includes("Wait"))) {
        // Extract the remaining seconds (e.g. "Wait 29s" -> "29s")
        let secondsMatch = data.message.match(/Wait\s*(\d+)s/i);
        let badgeText = "WAIT";
        if (secondsMatch) {
          badgeText = secondsMatch[1] + "s";
        }
        updateStatusAndBadge(data.message, badgeText, "#f97316"); // Orange color for cooldown
        
        // Update sidebar UI on all open tabs
        chrome.tabs.query({ url: "*://chatgpt.com/*" }, (tabs) => {
          tabs.forEach(t => {
            chrome.tabs.sendMessage(t.id, {
              action: "UPDATE_QUEUE_UI",
              data: { prompts: [], status: data.message }
            }).catch(() => {});
          });
        });
      } else {
        Logger.info("Auto-Connect: Queue is empty.");
        updateStatusAndBadge("Queue Empty", "IDLE", "#64748b");
        
        chrome.tabs.query({ url: "*://chatgpt.com/*" }, (tabs) => {
          tabs.forEach(t => {
            chrome.tabs.sendMessage(t.id, {
              action: "UPDATE_QUEUE_UI",
              data: { prompts: [], status: "Queue Empty. Polling..." }
            }).catch(() => {});
          });
        });
      }
    }
  } catch (err) {
    Logger.warn("Auto-Connect fetch failed (is server running?).", err);
    updateStatusAndBadge("Server Offline", "OFF", "#ef4444");
  }
}

async function executeAutoTask(prompt) {
  // 1. Check if a ChatGPT tab is open
  chrome.tabs.query({ url: "*://chatgpt.com/*" }, (tabs) => {
    if (tabs.length > 0) {
      Logger.info("Found existing ChatGPT tab. Using it...");
      currentTabId = tabs[0].id;
      chrome.storage.local.set({ active_tab_id: currentTabId });
      chrome.tabs.update(currentTabId, { active: true });

      // Check if the tab is inside a conversation — if so, navigate to chatgpt.com first
      const tabUrl = tabs[0].url || "";
      const isInsideConversation = tabUrl.includes("/c/") || tabUrl.includes("/g/");

      if (isInsideConversation) {
        Logger.info("Tab is inside a conversation. Navigating to chatgpt.com directly from background...");
        chrome.tabs.update(currentTabId, { url: "https://chatgpt.com/" });
        chrome.tabs.onUpdated.addListener(function waitForHome(tid, info) {
          if (tid === currentTabId && info.status === "complete") {
            chrome.tabs.onUpdated.removeListener(waitForHome);
            Logger.info("Tab loaded chatgpt.com. Injecting prompt in 3s...");
            setTimeout(() => injectAutoPrompt(currentTabId, prompt), 3000);
          }
        });
      } else {
        // Already on chatgpt.com home — inject directly
        injectAutoPrompt(currentTabId, prompt);
      }
    } else {
      Logger.info("No ChatGPT tab found. Opening a new one...");
      chrome.tabs.create({ url: "https://chatgpt.com/" }, (newTab) => {
        currentTabId = newTab.id;
        chrome.storage.local.set({ active_tab_id: currentTabId });
        chrome.tabs.onUpdated.addListener(function listener(tabId, info) {
          if (tabId === newTab.id && info.status === "complete") {
            chrome.tabs.onUpdated.removeListener(listener);
            setTimeout(() => injectAutoPrompt(newTab.id, prompt), 3000);
          }
        });
      });
    }
  });
}

function injectAutoPrompt(tabId, promptText) {
  Logger.info(`Injecting Auto-Connect prompt into tab ${tabId} with worker_id ${workerId}`);
  chrome.tabs.sendMessage(tabId, { 
    action: "INJECT_PROMPT", 
    data: { prompt: promptText, workerId: workerId } 
  })
  .then((response) => {
    if (response && response.status === "navigating") {
      // Page is doing fallback navigation to chatgpt.com — wait for it to load then re-inject
      Logger.info("Page is navigating to new chat. Waiting for tab to reload before re-injecting...");
      chrome.tabs.onUpdated.addListener(function waitForReload(tid, info) {
        if (tid === tabId && info.status === 'complete') {
          chrome.tabs.onUpdated.removeListener(waitForReload);
          Logger.info("Tab reloaded after navigation. Re-injecting prompt...");
          setTimeout(() => injectAutoPrompt(tabId, promptText), 3000);
        }
      });
    } else {
      Logger.info("Injection response received successfully:", response);
    }
  })
  .catch((err) => {
    Logger.warn("Injection failed. Will open a fresh ChatGPT tab on next poll cycle.");
    // Don't reload — just clear tab state and let pollBackend open a new tab
    currentTabId = null;
    isRecoveringReload = false;
    chrome.storage.local.remove(['active_prompt', 'active_tab_id', 'validation_retry_count']);
    updateStatusAndBadge("Retrying...", "RETRY", "#f97316");
    // Open a fresh ChatGPT tab immediately and retry
    setTimeout(() => {
      if (!currentTabId) {
        chrome.tabs.create({ url: "https://chatgpt.com/" }, (newTab) => {
          currentTabId = newTab.id;
          chrome.storage.local.set({ active_tab_id: currentTabId });
          chrome.tabs.onUpdated.addListener(function listener(tid, info) {
            if (tid === newTab.id && info.status === 'complete') {
              chrome.tabs.onUpdated.removeListener(listener);
              setTimeout(() => injectAutoPrompt(newTab.id, promptText), 4000);
            }
          });
        });
      }
    }, 2000);
  });
}

function processNextPrompt() {
  if (!isCampaignRunning || !currentTabId) return;

  // Find the first pending prompt
  const pendingIndex = campaignQueue.findIndex(p => p.status === 'pending');

  if (pendingIndex === -1) {
    Logger.info("Campaign completed!");
    isCampaignRunning = false;
    saveQueueToStorage();
    chrome.tabs.sendMessage(currentTabId, {
      action: "UPDATE_QUEUE_UI",
      data: { prompts: campaignQueue, status: "Campaign Finished!" }
    });
    currentTabId = null;
    return;
  }

  const nextPromptObj = campaignQueue[pendingIndex];
  lastInjectedPrompt = nextPromptObj;
  lastActivityTime = Date.now();
  chrome.storage.local.set({
    active_prompt: nextPromptObj.prompt_text,
    active_tab_id: currentTabId,
    active_worker_id: workerId
  });
  saveQueueToStorage(); // Save after each prompt is consumed
  
  const pendingCount = campaignQueue.filter(p => p.status === 'pending').length;
  Logger.info(`Injecting prompt: ${nextPromptObj.prompt_text}`);
  
  chrome.tabs.sendMessage(currentTabId, {
    action: "UPDATE_QUEUE_UI",
    data: { prompts: campaignQueue, status: `Injecting prompt... (${pendingCount} left)` }
  });

  chrome.tabs.sendMessage(currentTabId, { 
    action: "INJECT_PROMPT", 
    data: { prompt: nextPromptObj.prompt_text } 
  });
}

// Global Tab Load/Updated Listener for Auto-Resume Recovery
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (tabId === currentTabId && changeInfo.status === 'complete') {
    chrome.storage.local.get(['active_prompt', 'active_worker_id'], (result) => {
      if (result.active_prompt && isRecoveringReload) {
        Logger.info("[State Recovery] Tab loaded completely. Re-injecting active prompt in 5s...");
        isRecoveringReload = false;
        setTimeout(() => {
          if (currentTabId === tabId) {
            injectAutoPrompt(tabId, result.active_prompt);
          }
        }, 5000);
      } else if (isCampaignRunning && !isPaused && isRecoveringReload) {
        Logger.info("[Self-Healing] Tab loaded completely. Resuming campaign in 5s...");
        isRecoveringReload = false;
        setTimeout(() => {
          if (isCampaignRunning && !isPaused && tabId === currentTabId) {
            processNextPrompt();
          }
        }, 5000);
      }
    });
  }
});

// Clear state if tab is closed — then immediately try to open a new ChatGPT tab
chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === currentTabId) {
    Logger.info("Active worker tab was closed. Will reopen ChatGPT automatically.");
    currentTabId = null;
    isRecoveringReload = false;
    chrome.storage.local.remove(['active_prompt', 'active_tab_id']);
    updateStatusAndBadge("Tab closed. Reopening...", "OPEN", "#f97316");
    // Give it 3 seconds then let pollBackend handle opening a new tab
    setTimeout(() => {
      if (autoConnectEnabled && !currentTabId && !isCampaignRunning) {
        pollBackend();
      }
    }, 3000);
  }
});

// Periodic Heartbeat to Python Backend
setInterval(() => {
  if (isCampaignRunning && !isPaused) {
    const elapsed = Math.floor((Date.now() - lastActivityTime) / 1000);
    fetch("http://localhost:5004/api/heartbeat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        campaign_name: activeCampaignName || "default",
        status: isPaused ? "PAUSED" : (isCampaignRunning ? "RUNNING" : "IDLE"),
        seconds_since_last_activity: elapsed
      })
    })
    .catch(err => {
      // Quiet down logs if server is temporarily offline
    });
  }
}, 5000);
