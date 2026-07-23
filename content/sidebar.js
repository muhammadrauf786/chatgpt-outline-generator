const SidebarManager = {
  container: null,

  init() {
    Logger.info("Initializing automated sidebar...");
    this.createSidebarHTML();
    this.attachEventListeners();
    
    // Fetch Worker ID from background
    chrome.runtime.sendMessage({ action: "GET_WORKER_ID" }, (response) => {
      const input = document.getElementById('ai-seo-worker-id-input');
      if (input && response && response.worker_id) {
        input.value = response.worker_id;
      }
    });



    // Keep background script service worker alive by pinging every 10 seconds
    setInterval(() => {
      chrome.runtime.sendMessage({ action: "KEEP_ALIVE" }).catch(() => {});
    }, 10000);
  },

  createSidebarHTML() {
    if (document.getElementById('ai-seo-sidebar')) return;

    this.container = document.createElement('div');
    this.container.id = 'ai-seo-sidebar';
    
    this.container.innerHTML = `
      <div id="ai-seo-header">
        Outline Generator
        <button id="ai-seo-close">&times;</button>
      </div>
      <div id="ai-seo-worker-badge" style="padding: 8px 10px; background: #e0f2fe; color: #0369a1; font-weight: bold; font-size: 11px; text-align: center; border-bottom: 1px solid #bae6fd; display: flex; align-items: center; justify-content: center; gap: 4px;">
        Worker ID: <input type="text" id="ai-seo-worker-id-input" style="width: 110px; padding: 2px 4px; font-size: 11px; border: 1px solid #bae6fd; border-radius: 3px; font-weight: bold; color: #0369a1; background: #fff;" value="Loading...">
        <button id="ai-seo-save-worker-id" style="font-size: 10px; padding: 2px 5px; background: #0369a1; color: #fff; border: none; border-radius: 3px; cursor: pointer; font-weight: bold;">Save</button>
      </div>
      <div id="ai-seo-content" style="padding: 15px;">
        <div style="font-size: 13px; color: #555; margin-bottom: 15px; text-align: center;">
          This instance is running as a fully automated background worker. Prompts will be fetched and processed automatically.
        </div>
        <div id="ai-seo-progress-container" style="display: none; margin: 15px 0; background: #e0e0e0; border-radius: 4px; overflow: hidden; height: 8px;">
          <div id="ai-seo-progress-bar" style="width: 0%; height: 8px; background: #28a745; transition: width 0.3s;"></div>
        </div>
        <div id="ai-seo-progress-text" style="font-size: 11px; color: #666; text-align: center; margin-bottom: 15px; display: none;"></div>
        
        <div id="ai-seo-status" style="font-weight: 600; color: #333; text-align: center; padding: 10px; border: 1px solid #e2e8f0; border-radius: 6px; background: #f8fafc;">
          Status: Polling backend...
        </div>
      </div>
    `;

    document.body.appendChild(this.container);
  },

  attachEventListeners() {
    document.getElementById('ai-seo-close').addEventListener('click', () => {
      this.toggle(false);
    });
    
    document.getElementById('ai-seo-save-worker-id').addEventListener('click', () => {
      const inputVal = document.getElementById('ai-seo-worker-id-input').value.trim();
      if (inputVal) {
        chrome.runtime.sendMessage({ action: "SET_WORKER_ID", worker_id: inputVal }, (response) => {
          alert("Worker ID updated to: " + inputVal + ". Please reload the tab/page to apply.");
        });
      }
    });
  },

  toggle(forceState) {
    if (!this.container) this.init();
    
    if (typeof forceState === "boolean") {
      this.container.classList.toggle('open', forceState);
    } else {
      this.container.classList.toggle('open');
    }
  },

  updateStatus(msg) {
    const statusEl = document.getElementById('ai-seo-status');
    if (statusEl) {
      statusEl.innerText = "Status: " + msg;
    }
  }
};

if (typeof window !== 'undefined') window.SidebarManager = SidebarManager;

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "TOGGLE_SIDEBAR") {
    if (window.SidebarManager) {
      window.SidebarManager.toggle();
      sendResponse({ status: "success" });
    }
  } else if (request.action === "UPDATE_QUEUE_UI") {
    if (window.SidebarManager) {
      window.SidebarManager.updateStatus(request.data.status);
    }
  } else if (request.action === "SET_PROGRESS") {
    const container = document.getElementById('ai-seo-progress-container');
    const bar = document.getElementById('ai-seo-progress-bar');
    const text = document.getElementById('ai-seo-progress-text');
    
    if (container && bar && text) {
      container.style.display = 'block';
      text.style.display = 'block';
      bar.style.width = request.data.percent + '%';
      text.innerText = request.data.message;
      
      if (request.data.percent === 100) {
        setTimeout(() => {
          container.style.display = 'none';
          text.style.display = 'none';
        }, 5000);
      }
    }
  }
});
